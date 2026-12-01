// filepath: src/lib/line/chat-bot.ts
/* 💡 iScoreCloud LINE公式アカウント 1対1トーク応答＆ワンタップ出欠回答エンジン
   1. キーワード・ボタン（Postback / Quick Reply）で出欠確認・未回答チェック・予定確認・チーム切替に即時応答（Reply API＝無料通数対象外）。
   2. チームごとの `attendanceStatusConfig`・親子紐付け・休部期間除外（`classifyTeamAttendanceRosters`）を LIFF 本編と100%一致させる。
   3. 厳格なマルチチーム隔離：送信者の `lineUserId` に紐づく承認済み（active）所属チーム＆本人/家族メンバーのみ参照・更新を許可する。 */

import { drizzle } from "drizzle-orm/d1";
import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import * as schema from "@/db/schema";
import { ensureAllSchemasOnce } from "@/lib/db-helper";
import {
  ATTENDANCE_GROUP_META,
  classifyTeamAttendanceRosters,
  computeEventGroupAttendance,
  normalizeGroupStatusSummaryConfig,
  type AttendanceGroupKey,
  type EventGroupAttendanceMap,
  type GroupStatusConfigSummary,
  type GroupStatusLabelItem,
  type NormalizedAttendanceBucket,
  type RosterPlayerRow,
  type RosterTeamMemberRow,
} from "@/lib/liff/group-attendance";
import {
  formatJstEventDateTimeLabels,
  resolveJstClockParts,
} from "@/lib/line/weekend-reminder";
import { loadTeamPlayerConditionPeriodsMap } from "@/lib/player-roster-cleanup";
import { expandLinkedUserIds } from "@/lib/team-access";
import type { WorkerEnv } from "@/types/api";
import type { LineWebhookEvent } from "@/types/match";

const {
  teams,
  organizations,
  events,
  attendances,
  players,
  teamMembers,
  organizationMembers,
  parentChildRelations,
  eventCarpools,
  user: authUsers,
} = schema;

const JST_OFFSET_MS = 9 * 3600_000;
const MAX_CAROUSEL_EVENTS = 5;
const MAX_LINE_POSTBACK_BYTES = 300;

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// A-3 ソリッドカラー定数（LINE Flex 用）
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const COLOR_DARK_CAP = "#0F172A";
const COLOR_DARK_TEXT = "#F8FAFC";
const COLOR_DARK_SUB = "#CBD5E1";
const COLOR_LINE_GREEN = "#06C755";
const COLOR_PRIMARY = "#2563EB";
const COLOR_ABSENT = "#DC2626";
const COLOR_AMBER = "#D97706";
const COLOR_SLATE_BTN = "#475569";
const COLOR_SURFACE = "#F1F5F9";
const COLOR_BORDER = "#CBD5E1";
const COLOR_TEXT = "#0F172A";
const COLOR_MUTED = "#64748B";

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 型定義
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export type DirectChatIntent =
  | "attendance"
  | "unanswered"
  | "teams"
  | "menu"
  | "unknown";

export type ChatAttendanceStatusValue =
  | "duty"
  | "help"
  | "setup"
  | "game"
  | "absent"
  | "pending";

export type ChatPostbackAction =
  | { action: "events"; teamId: string }
  | { action: "unanswered"; teamId: string }
  | { action: "detail"; teamId: string; eventId: string }
  | { action: "pick"; teamId: string; eventId: string }
  | {
      action: "set";
      teamId: string;
      eventId: string;
      targetKind: "p" | "m";
      targetId: string;
      status: ChatAttendanceStatusValue;
    }
  | {
      action: "set_all";
      teamId: string;
      eventId: string;
      mode: "attend" | "absent";
    }
  | { action: "teams" }
  | { action: "menu"; teamId?: string };

export interface ActiveTeamSummary {
  id: string;
  teamName: string;
  orgName: string | null;
  displayName: string;
}

export interface DirectChatFamilyTarget {
  kind: "p" | "m";
  id: string;
  name: string;
  groupKey: AttendanceGroupKey;
  uniformNumber?: string | null;
  role?: string | null;
}

export interface DirectChatEventRosterEntry {
  kind: "p" | "m";
  id: string;
  name: string;
  groupKey: AttendanceGroupKey;
  status: NormalizedAttendanceBucket;
  statusMark: string;
  statusLabel: string;
  hasCar: boolean;
}

export interface DirectChatEventSummary {
  id: string;
  teamId: string;
  title: string;
  dateLabel: string;
  timeLabel: string;
  isoDate: string;
  location: string | null;
  targetGroup: string | null;
  dutyGroup: string | null;
  needsLunch: boolean;
  importantNotice: string | null;
  carCount: number;
  carOfferCount: number;
  groupCounts: EventGroupAttendanceMap;
  familyStatuses: Array<{
    target: DirectChatFamilyTarget;
    status: NormalizedAttendanceBucket;
    statusMark: string;
    statusLabel: string;
  }>;
  unansweredPlayerNames: string[];
  rosterEntries: DirectChatEventRosterEntry[];
}

export interface DirectChatTeamSnapshot {
  team: ActiveTeamSummary;
  statusConfig: GroupStatusConfigSummary;
  familyTargets: DirectChatFamilyTarget[];
  events: DirectChatEventSummary[];
}

export type LineAction =
  | {
      type: "postback";
      label: string;
      data: string;
      displayText?: string;
    }
  | {
      type: "message";
      label: string;
      text: string;
    }
  | {
      type: "uri";
      label: string;
      uri: string;
    };

export interface LineQuickReplyItem {
  type: "action";
  action: LineAction;
}

export interface LineQuickReply {
  items: LineQuickReplyItem[];
}

export interface LineFlexMessage {
  type: "flex";
  altText: string;
  contents: Record<string, unknown>;
  quickReply?: LineQuickReply;
}

export interface LineTextMessage {
  type: "text";
  text: string;
  quickReply?: LineQuickReply;
}

export type LineReplyMessage = LineFlexMessage | LineTextMessage;

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 文字列・URL・ステータス共通ユーティリティ
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export function safeFlexText(raw: string | null | undefined, fallback = "-"): string {
  const cleaned = (raw ?? "").trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

export function truncateLabel(raw: string, maxLen: number): string {
  const clean = raw.trim();
  if (clean.length <= maxLen) return clean;
  if (maxLen <= 1) return clean.slice(0, maxLen);
  return `${clean.slice(0, maxLen - 1)}…`;
}

export function normalizeChatBucket(
  raw: string | null | undefined
): NormalizedAttendanceBucket {
  switch ((raw || "").trim()) {
    case "duty":
      return "duty";
    case "help":
    case "present":
      return "help";
    case "setup":
    case "late":
    case "partial":
      return "setup";
    case "game":
      return "game";
    case "absent":
      return "absent";
    default:
      return "pending";
  }
}

export function resolveStatusBadgeInfo(
  groupKey: AttendanceGroupKey,
  status: NormalizedAttendanceBucket,
  config: GroupStatusConfigSummary
): { mark: string; label: string; isAttending: boolean } {
  if (status === "pending") {
    return { mark: "⏳", label: "未回答", isAttending: false };
  }
  const items = config[groupKey] || [];
  const found = items.find((it) => it.id === status);
  if (found) {
    return {
      mark: found.mark,
      label: found.label,
      isAttending: status !== "absent",
    };
  }
  if (status === "absent") {
    return { mark: "×", label: "欠席", isAttending: false };
  }
  return { mark: "◎", label: "参加", isAttending: true };
}

export function resolveEnabledStatusOptionsForGroup(
  groupKey: AttendanceGroupKey,
  config: GroupStatusConfigSummary
): GroupStatusLabelItem[] {
  const items = (config[groupKey] || []).filter((it) => it.enabled);
  if (items.length > 0) return items;
  return [
    { id: "duty", mark: "◎", label: "出席", enabled: true },
    { id: "absent", mark: "×", label: "欠席", enabled: true },
  ];
}

/**
 * 「全員まとめて参加」時に各メンバーへ割り当てる既定の参加ステータスを決定する。
 * - 選手：有効な先頭の参加ステータス（通常 `duty` = ◎出席）
 * - 大人（母/父/スタッフ）：意図せず「◎当番」へ入らないよう `help`（○ヘルプ／指導参加）が有効なら優先し、なければ先頭の参加ステータス
 */
export function resolveDefaultAttendStatusForGroup(
  groupKey: AttendanceGroupKey,
  config: GroupStatusConfigSummary
): ChatAttendanceStatusValue {
  const enabledNonAbsent = resolveEnabledStatusOptionsForGroup(
    groupKey,
    config
  ).filter((it) => it.id !== "absent");

  if (groupKey !== "player") {
    const helpOpt = enabledNonAbsent.find((it) => it.id === "help");
    if (helpOpt) return helpOpt.id;
  }
  if (enabledNonAbsent.length > 0) {
    return enabledNonAbsent[0].id;
  }
  return groupKey === "player" ? "duty" : "help";
}

export function buildLiffAppUrl(
  env: Pick<
    WorkerEnv,
    | "NEXT_PUBLIC_LINE_MINIAPP_URL"
    | "LINE_MINIAPP_URL"
    | "NEXT_PUBLIC_LIFF_ID"
    | "LIFF_ID"
    | "BETTER_AUTH_URL"
    | "NEXT_PUBLIC_API_URL"
  >,
  subPath = "",
  teamId?: string | null
): string {
  const cleanSub = subPath
    ? subPath.startsWith("/")
      ? subPath
      : `/${subPath}`
    : "";
  const query =
    teamId && teamId.trim()
      ? `?teamId=${encodeURIComponent(teamId.trim())}`
      : "";

  const miniAppUrl = (
    env.NEXT_PUBLIC_LINE_MINIAPP_URL ||
    env.LINE_MINIAPP_URL ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");
  if (miniAppUrl && /^https:\/\//i.test(miniAppUrl)) {
    return `${miniAppUrl}${cleanSub}${query}`;
  }

  const liffId = (env.NEXT_PUBLIC_LIFF_ID || env.LIFF_ID || "").trim();
  if (liffId) {
    return `https://liff.line.me/${encodeURIComponent(liffId)}${cleanSub}${query}`;
  }

  const origin = (
    env.BETTER_AUTH_URL ||
    env.NEXT_PUBLIC_API_URL ||
    "https://iscorecloud.com"
  )
    .trim()
    .replace(/\/+$/, "");
  return `${origin}/liff${cleanSub}${query}`;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// キーワード判定（純粋関数）
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export function parseDirectChatIntent(rawText: string): DirectChatIntent {
  const normalized = (rawText || "")
    .normalize("NFKC")
    .trim()
    .toLowerCase();

  if (!normalized) return "menu";

  // 1. 未回答チェック
  if (
    /(未回答|未入力|未提出|リマインド|誰が未|まだの人)/.test(normalized)
  ) {
    return "unanswered";
  }

  // 2. チーム切替
  if (
    /(チーム切替|チーム変更|チーム選択|チーム一覧|チームを変|チームを切|^チーム$)/.test(
      normalized
    )
  ) {
    return "teams";
  }

  // 3. メニュー・ヘルプ
  if (
    /(メニュー|ヘルプ|^help$|使い方|ガイド|スタート|はじめ|\?|？)/.test(
      normalized
    )
  ) {
    return "menu";
  }

  // 4. 出欠・予定確認＆回答
  if (
    /(出欠|出席|欠席|予定|スケジュール|今週末|今週|来週|次回|次の試合|次の予定|回答|参加|不参加)/.test(
      normalized
    )
  ) {
    return "attendance";
  }

  return "unknown";
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Postback エンコード / デコード（300バイト制限厳守）
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const VALID_POSTBACK_STATUSES = new Set<ChatAttendanceStatusValue>([
  "duty",
  "help",
  "setup",
  "game",
  "absent",
  "pending",
]);

export function encodeChatPostback(payload: ChatPostbackAction): string {
  const params = new URLSearchParams();
  switch (payload.action) {
    case "events":
      params.set("a", "ev");
      params.set("t", payload.teamId);
      break;
    case "unanswered":
      params.set("a", "un");
      params.set("t", payload.teamId);
      break;
    case "detail":
      params.set("a", "dt");
      params.set("t", payload.teamId);
      params.set("e", payload.eventId);
      break;
    case "pick":
      params.set("a", "pk");
      params.set("t", payload.teamId);
      params.set("e", payload.eventId);
      break;
    case "set":
      params.set("a", "st");
      params.set("t", payload.teamId);
      params.set("e", payload.eventId);
      params.set("k", payload.targetKind);
      params.set("id", payload.targetId);
      params.set("s", payload.status);
      break;
    case "set_all":
      params.set("a", "sa");
      params.set("t", payload.teamId);
      params.set("e", payload.eventId);
      params.set("s", payload.mode);
      break;
    case "teams":
      params.set("a", "tm");
      break;
    case "menu":
      params.set("a", "mn");
      if (payload.teamId) params.set("t", payload.teamId);
      break;
  }
  const encoded = params.toString();
  if (encoded.length > MAX_LINE_POSTBACK_BYTES) {
    throw new Error(`Postback data exceeds ${MAX_LINE_POSTBACK_BYTES} bytes`);
  }
  return encoded;
}

export function decodeChatPostback(raw: string): ChatPostbackAction | null {
  if (!raw || raw.length > MAX_LINE_POSTBACK_BYTES) return null;
  try {
    const params = new URLSearchParams(raw);
    const a = (params.get("a") || "").trim();
    const t = (params.get("t") || "").trim();
    const e = (params.get("e") || "").trim();

    switch (a) {
      case "ev":
        return t ? { action: "events", teamId: t } : null;
      case "un":
        return t ? { action: "unanswered", teamId: t } : null;
      case "dt":
        return t && e ? { action: "detail", teamId: t, eventId: e } : null;
      case "pk":
        return t && e ? { action: "pick", teamId: t, eventId: e } : null;
      case "st": {
        const k = (params.get("k") || "").trim();
        const id = (params.get("id") || "").trim();
        const s = (params.get("s") || "").trim() as ChatAttendanceStatusValue;
        if (
          !t ||
          !e ||
          !id ||
          (k !== "p" && k !== "m") ||
          !VALID_POSTBACK_STATUSES.has(s)
        ) {
          return null;
        }
        return {
          action: "set",
          teamId: t,
          eventId: e,
          targetKind: k,
          targetId: id,
          status: s,
        };
      }
      case "sa": {
        const s = (params.get("s") || "").trim();
        if (!t || !e || (s !== "attend" && s !== "absent")) {
          return null;
        }
        return {
          action: "set_all",
          teamId: t,
          eventId: e,
          mode: s,
        };
      }
      case "tm":
        return { action: "teams" };
      case "mn":
        return t ? { action: "menu", teamId: t } : { action: "menu" };
      default:
        return null;
    }
  } catch {
    return null;
  }
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Quick Reply ビルダー
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export function buildStandardQuickReply(params: {
  teamId?: string | null;
  hasMultipleTeams?: boolean;
}): LineQuickReply {
  const items: LineQuickReplyItem[] = [];

  if (params.teamId) {
    items.push({
      type: "action",
      action: {
        type: "postback",
        label: "📅 出欠確認・回答",
        data: encodeChatPostback({ action: "events", teamId: params.teamId }),
        displayText: "出欠確認・回答",
      },
    });
    items.push({
      type: "action",
      action: {
        type: "postback",
        label: "⏳ 未回答チェック",
        data: encodeChatPostback({
          action: "unanswered",
          teamId: params.teamId,
        }),
        displayText: "未回答チェック",
      },
    });
  } else {
    items.push({
      type: "action",
      action: {
        type: "message",
        label: "📅 出欠確認・回答",
        text: "出欠",
      },
    });
    items.push({
      type: "action",
      action: {
        type: "message",
        label: "⏳ 未回答チェック",
        text: "未回答",
      },
    });
  }

  if (params.hasMultipleTeams) {
    items.push({
      type: "action",
      action: {
        type: "postback",
        label: "🔄 チーム切替",
        data: encodeChatPostback({ action: "teams" }),
        displayText: "チーム切替",
      },
    });
  }

  items.push({
    type: "action",
    action: params.teamId
      ? {
          type: "postback",
          label: "❓ メニュー",
          data: encodeChatPostback({ action: "menu", teamId: params.teamId }),
          displayText: "メニュー",
        }
      : {
          type: "message",
          label: "❓ メニュー",
          text: "メニュー",
        },
  });

  return { items };
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Flex Message UI ビルダー（A-3 ソリッド規格）
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function buildDarkHeader(params: {
  eyebrow: string;
  title: string;
  subtitle?: string | null;
  accentColor?: string;
}): Record<string, unknown> {
  const accent = params.accentColor || COLOR_PRIMARY;
  const headerContents: Record<string, unknown>[] = [
    {
      type: "text",
      text: safeFlexText(params.eyebrow),
      size: "xs",
      weight: "bold",
      color: accent === COLOR_LINE_GREEN ? "#4ADE80" : "#93C5FD",
      wrap: true,
    },
    {
      type: "text",
      text: safeFlexText(params.title),
      size: "md",
      weight: "bold",
      color: COLOR_DARK_TEXT,
      wrap: true,
      margin: "xs",
    },
  ];
  if (params.subtitle && params.subtitle.trim()) {
    headerContents.push({
      type: "text",
      text: params.subtitle.trim(),
      size: "xs",
      color: COLOR_DARK_SUB,
      wrap: true,
      margin: "xs",
    });
  }
  return {
    type: "box",
    layout: "vertical",
    backgroundColor: COLOR_DARK_CAP,
    paddingAll: "14px",
    borderColor: accent,
    contents: headerContents,
  };
}

function buildAccentBar(color: string): Record<string, unknown> {
  return {
    type: "box",
    layout: "vertical",
    height: "3px",
    backgroundColor: color,
    contents: [],
  };
}

function resolveButtonColorForStatus(
  statusId: ChatAttendanceStatusValue,
  isSelected: boolean
): string {
  if (statusId === "absent") {
    return isSelected ? COLOR_ABSENT : "#E11D48";
  }
  if (statusId === "duty") {
    return isSelected ? "#059669" : COLOR_LINE_GREEN;
  }
  if (statusId === "help") {
    return isSelected ? "#1D4ED8" : COLOR_PRIMARY;
  }
  if (statusId === "pending") {
    return COLOR_SLATE_BTN;
  }
  return isSelected ? "#0F172A" : "#334155";
}

export function buildUnlinkedUserFlexMessage(
  appUrl: string,
  isFollowEvent = false
): LineFlexMessage {
  const title = isFollowEvent
    ? "友だち追加ありがとうございます！"
    : "チーム連携がまだ完了していません";
  const bodyLines = isFollowEvent
    ? "iScoreCloud公式LINEでは、トーク上からチームの出欠確認・未回答チェック・1タップ出欠回答ができます。\nまずは下のボタンからアプリを開いてチームに参加（またはログイン）してください。"
    : "このLINEアカウントに紐づく承認済みチームが見つかりませんでした。\n下のボタンからアプリを開き、チーム招待リンクでの参加（または承認完了）後に「出欠」と送ってください。";

  return {
    type: "flex",
    altText: `${title} - iScoreCloud`,
    contents: {
      type: "bubble",
      header: buildDarkHeader({
        eyebrow: "⚾ iScoreCloud 公式LINE",
        title,
        accentColor: COLOR_LINE_GREEN,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(COLOR_LINE_GREEN),
          {
            type: "box",
            layout: "vertical",
            paddingAll: "14px",
            spacing: "sm",
            contents: [
              {
                type: "text",
                text: bodyLines,
                size: "sm",
                color: COLOR_TEXT,
                wrap: true,
              },
            ],
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        paddingAll: "12px",
        contents: [
          {
            type: "button",
            style: "primary",
            color: COLOR_LINE_GREEN,
            height: "sm",
            action: {
              type: "uri",
              label: "📱 iScoreCloud を開く",
              uri: appUrl,
            },
          },
        ],
      },
    },
    quickReply: buildStandardQuickReply({ hasMultipleTeams: false }),
  };
}

export function buildMenuFlexMessage(params: {
  team: ActiveTeamSummary;
  hasMultipleTeams: boolean;
  appUrl: string;
  isFollowEvent?: boolean;
  isFallback?: boolean;
}): LineFlexMessage {
  const eyebrow = params.isFollowEvent
    ? "⚾ 友だち追加ありがとうございます！"
    : params.isFallback
      ? "⚾ トークメニュー案内"
      : "⚾ iScoreCloud チャットメニュー";

  const leadText = params.isFallback
    ? "下のボタンをタップするか、「出欠」「未回答」「予定」などのキーワードを送ると、トーク上で確認・1タップ回答ができます。"
    : "下のボタンから、直近予定の出欠確認や1タップ出欠回答がすぐに行えます。";

  const footerButtons: Record<string, unknown>[] = [
    {
      type: "button",
      style: "primary",
      color: COLOR_LINE_GREEN,
      height: "sm",
      action: {
        type: "postback",
        label: "📅 出欠確認・1タップ回答",
        data: encodeChatPostback({ action: "events", teamId: params.team.id }),
        displayText: "出欠確認・回答",
      },
    },
    {
      type: "button",
      style: "primary",
      color: COLOR_PRIMARY,
      height: "sm",
      action: {
        type: "postback",
        label: "⏳ 未回答メンバー確認",
        data: encodeChatPostback({
          action: "unanswered",
          teamId: params.team.id,
        }),
        displayText: "未回答チェック",
      },
    },
  ];

  if (params.hasMultipleTeams) {
    footerButtons.push({
      type: "button",
      style: "secondary",
      height: "sm",
      action: {
        type: "postback",
        label: "🔄 チームを切り替える",
        data: encodeChatPostback({ action: "teams" }),
        displayText: "チーム切替",
      },
    });
  }

  footerButtons.push({
    type: "button",
    style: "secondary",
    height: "sm",
    action: {
      type: "uri",
      label: "📱 iScoreCloud アプリを開く",
      uri: params.appUrl,
    },
  });

  return {
    type: "flex",
    altText: `【${params.team.displayName}】出欠確認・回答メニュー`,
    contents: {
      type: "bubble",
      header: buildDarkHeader({
        eyebrow,
        title: params.team.displayName,
        accentColor: COLOR_LINE_GREEN,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(COLOR_LINE_GREEN),
          {
            type: "box",
            layout: "vertical",
            paddingAll: "14px",
            spacing: "sm",
            contents: [
              {
                type: "text",
                text: leadText,
                size: "sm",
                color: COLOR_TEXT,
                wrap: true,
              },
              {
                type: "box",
                layout: "vertical",
                backgroundColor: COLOR_SURFACE,
                cornerRadius: "8px",
                paddingAll: "10px",
                margin: "sm",
                spacing: "xs",
                contents: [
                  {
                    type: "text",
                    text: "💬 対応キーワード",
                    size: "xs",
                    weight: "bold",
                    color: COLOR_MUTED,
                  },
                  {
                    type: "text",
                    text: "「出欠」「予定」「未回答」「チーム」「メニュー」",
                    size: "xs",
                    weight: "bold",
                    color: COLOR_TEXT,
                    wrap: true,
                  },
                ],
              },
            ],
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        paddingAll: "12px",
        contents: footerButtons,
      },
    },
    quickReply: buildStandardQuickReply({
      teamId: params.team.id,
      hasMultipleTeams: params.hasMultipleTeams,
    }),
  };
}

export function buildTeamPickerFlexMessage(params: {
  teams: ActiveTeamSummary[];
  targetAction: "events" | "unanswered" | "menu";
  appUrl: string;
}): LineFlexMessage {
  const actionTitle =
    params.targetAction === "unanswered"
      ? "未回答を確認するチームを選択"
      : params.targetAction === "menu"
        ? "表示するチームを選択"
        : "出欠確認・回答するチームを選択";

  const buttons: Record<string, unknown>[] = params.teams
    .slice(0, 8)
    .map((team) => ({
      type: "button",
      style: "primary",
      color: COLOR_PRIMARY,
      height: "sm",
      action: {
        type: "postback",
        label: truncateLabel(team.displayName, 20),
        data: encodeChatPostback({
          action: params.targetAction,
          teamId: team.id,
        }),
        displayText: `${team.displayName} を選択`,
      },
    }));

  buttons.push({
    type: "button",
    style: "secondary",
    height: "sm",
    action: {
      type: "uri",
      label: "📱 アプリで開く",
      uri: params.appUrl,
    },
  });

  return {
    type: "flex",
    altText: `${actionTitle}（${params.teams.length}チーム）`,
    contents: {
      type: "bubble",
      header: buildDarkHeader({
        eyebrow: "🔄 チーム選択",
        title: actionTitle,
        subtitle: `所属チーム：${params.teams.length}件`,
        accentColor: COLOR_PRIMARY,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(COLOR_PRIMARY),
          {
            type: "box",
            layout: "vertical",
            paddingAll: "14px",
            contents: [
              {
                type: "text",
                text: "複数チームに所属しています。確認・回答したいチームを選んでください。",
                size: "sm",
                color: COLOR_TEXT,
                wrap: true,
              },
            ],
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        paddingAll: "12px",
        contents: buttons,
      },
    },
    quickReply: buildStandardQuickReply({ hasMultipleTeams: true }),
  };
}

function buildEventBubble(params: {
  ev: DirectChatEventSummary;
  team: ActiveTeamSummary;
  statusConfig: GroupStatusConfigSummary;
  scheduleUrl: string;
}): Record<string, unknown> {
  const { ev, team, statusConfig, scheduleUrl } = params;
  const targetTag =
    ev.targetGroup && ev.targetGroup !== "全体" ? ` [${ev.targetGroup}]` : "";
  const subtitleParts: string[] = [
    `🕒 ${ev.timeLabel}`,
    ev.location ? `📍 ${ev.location}` : "📍 場所未定",
  ];
  if (ev.needsLunch) subtitleParts.push("🍙 弁当あり");

  const bodyItems: Record<string, unknown>[] = [];

  // 特記事項があれば最上部に強調
  if (ev.importantNotice && ev.importantNotice.trim()) {
    bodyItems.push({
      type: "box",
      layout: "vertical",
      backgroundColor: "#FEF3C7",
      cornerRadius: "8px",
      paddingAll: "8px",
      contents: [
        {
          type: "text",
          text: `⚠️ ${truncateLabel(ev.importantNotice.trim(), 60)}`,
          size: "xs",
          weight: "bold",
          color: "#92400E",
          wrap: true,
        },
      ],
    });
  }

  // チーム全体の出欠集計
  const pc = ev.groupCounts.player;
  const adultPresent =
    ev.groupCounts.mother.present +
    ev.groupCounts.father.present +
    ev.groupCounts.staff.present;
  const adultAbsent =
    ev.groupCounts.mother.absent +
    ev.groupCounts.father.absent +
    ev.groupCounts.staff.absent;
  const adultTotal =
    ev.groupCounts.mother.total +
    ev.groupCounts.father.total +
    ev.groupCounts.staff.total;

  const summaryRows: Record<string, unknown>[] = [
    {
      type: "text",
      text: `⚾ 選手：参加 ${pc.present} / 欠席 ${pc.absent} / 未回答 ${pc.pending}`,
      size: "xs",
      weight: "bold",
      color: COLOR_TEXT,
      wrap: true,
    },
  ];
  if (adultTotal > 0) {
    summaryRows.push({
      type: "text",
      text: `👥 大人：参加 ${adultPresent} / 欠席 ${adultAbsent}`,
      size: "xs",
      color: COLOR_MUTED,
      wrap: true,
      margin: "xs",
    });
  }
  const opsParts: string[] = [];
  if (ev.dutyGroup && ev.dutyGroup !== "なし") {
    opsParts.push(`当番:${ev.dutyGroup}`);
  }
  if (ev.carCount > 0) {
    opsParts.push(`配車確定:${ev.carCount}台`);
  } else if (ev.carOfferCount > 0) {
    opsParts.push(`車出し可:${ev.carOfferCount}台`);
  }
  if (opsParts.length > 0) {
    summaryRows.push({
      type: "text",
      text: `🚗 ${opsParts.join(" / ")}`,
      size: "xs",
      color: COLOR_MUTED,
      wrap: true,
      margin: "xs",
    });
  }

  bodyItems.push({
    type: "box",
    layout: "vertical",
    backgroundColor: COLOR_SURFACE,
    cornerRadius: "8px",
    paddingAll: "10px",
    contents: summaryRows,
  });

  // 自分・家族の現在ステータス
  if (ev.familyStatuses.length > 0) {
    const familyRows: Record<string, unknown>[] = [
      {
        type: "text",
        text: "あなたの回答状況",
        size: "xxs",
        weight: "bold",
        color: COLOR_MUTED,
      },
    ];
    for (const fs of ev.familyStatuses.slice(0, 5)) {
      const icon = ATTENDANCE_GROUP_META[fs.target.groupKey]?.icon || "👤";
      const statusColor =
        fs.status === "pending"
          ? COLOR_AMBER
          : fs.status === "absent"
            ? COLOR_ABSENT
            : "#059669";
      familyRows.push({
        type: "box",
        layout: "horizontal",
        margin: "xs",
        contents: [
          {
            type: "text",
            text: `${icon} ${truncateLabel(fs.target.name, 14)}`,
            size: "xs",
            weight: "bold",
            color: COLOR_TEXT,
            flex: 3,
          },
          {
            type: "text",
            text: `${fs.statusMark} ${fs.statusLabel}`,
            size: "xs",
            weight: "bold",
            color: statusColor,
            align: "end",
            flex: 2,
          },
        ],
      });
    }
    bodyItems.push({
      type: "box",
      layout: "vertical",
      borderWidth: "1px",
      borderColor: COLOR_BORDER,
      cornerRadius: "8px",
      paddingAll: "10px",
      contents: familyRows,
    });
  }

  // フッター：1タップ出欠回答ボタン
  const footerContents: Record<string, unknown>[] = [];

  if (ev.familyStatuses.length === 1) {
    const single = ev.familyStatuses[0];
    const options = resolveEnabledStatusOptionsForGroup(
      single.target.groupKey,
      statusConfig
    );
    // 1行に最大3つ（参加系先頭1〜2個 + 欠席）を並べて真の1タップ回答にする
    const nonAbsent = options.filter((o) => o.id !== "absent");
    const absentOpt = options.find((o) => o.id === "absent") || {
      id: "absent" as const,
      mark: "×",
      label: "欠席",
      enabled: true,
    };
    const quickButtons = [...nonAbsent.slice(0, 2), absentOpt];

    footerContents.push({
      type: "box",
      layout: "horizontal",
      spacing: "xs",
      contents: quickButtons.map((opt) => {
        const isCurrent = single.status === opt.id;
        return {
          type: "button",
          style: "primary",
          color: resolveButtonColorForStatus(opt.id, isCurrent),
          height: "sm",
          flex: 1,
          adjustMode: "shrink-to-fit",
          action: {
            type: "postback",
            label: truncateLabel(`${opt.mark}${opt.label}`, 10),
            data: encodeChatPostback({
              action: "set",
              teamId: team.id,
              eventId: ev.id,
              targetKind: single.target.kind,
              targetId: single.target.id,
              status: opt.id,
            }),
            displayText: `${ev.dateLabel} ${single.target.name}：${opt.mark} ${opt.label}`,
          },
        };
      }),
    });

    if (options.length > 3) {
      footerContents.push({
        type: "button",
        style: "secondary",
        height: "sm",
        action: {
          type: "postback",
          label: "📝 その他の区分で回答",
          data: encodeChatPostback({
            action: "pick",
            teamId: team.id,
            eventId: ev.id,
          }),
          displayText: `${ev.dateLabel} 出欠回答を開く`,
        },
      });
    }
  } else if (ev.familyStatuses.length >= 2) {
    footerContents.push({
      type: "box",
      layout: "horizontal",
      spacing: "xs",
      contents: [
        {
          type: "button",
          style: "primary",
          color: COLOR_LINE_GREEN,
          height: "sm",
          flex: 1,
          action: {
            type: "postback",
            label: "◎ 全員参加",
            data: encodeChatPostback({
              action: "set_all",
              teamId: team.id,
              eventId: ev.id,
              mode: "attend",
            }),
            displayText: `${ev.dateLabel} 家族全員まとめて参加`,
          },
        },
        {
          type: "button",
          style: "primary",
          color: COLOR_ABSENT,
          height: "sm",
          flex: 1,
          action: {
            type: "postback",
            label: "× 全員欠席",
            data: encodeChatPostback({
              action: "set_all",
              teamId: team.id,
              eventId: ev.id,
              mode: "absent",
            }),
            displayText: `${ev.dateLabel} 家族全員まとめて欠席`,
          },
        },
      ],
    });
    footerContents.push({
      type: "button",
      style: "primary",
      color: COLOR_PRIMARY,
      height: "sm",
      action: {
        type: "postback",
        label: "📝 家族ごとに回答・変更",
        data: encodeChatPostback({
          action: "pick",
          teamId: team.id,
          eventId: ev.id,
        }),
        displayText: `${ev.dateLabel} 家族ごとの出欠回答`,
      },
    });
  } else {
    footerContents.push({
      type: "button",
      style: "primary",
      color: COLOR_LINE_GREEN,
      height: "sm",
      action: {
        type: "uri",
        label: "📱 アプリで出欠回答",
        uri: scheduleUrl,
      },
    });
  }

  footerContents.push({
    type: "button",
    style: "secondary",
    height: "sm",
    action: {
      type: "postback",
      label: "👥 みんなの回答を見る",
      data: encodeChatPostback({
        action: "detail",
        teamId: team.id,
        eventId: ev.id,
      }),
      displayText: `${ev.dateLabel} みんなの回答を見る`,
    },
  });

  return {
    type: "bubble",
    size: "kilo",
    header: buildDarkHeader({
      eyebrow: `📅 ${ev.dateLabel} ・ ${truncateLabel(team.displayName, 20)}`,
      title: `${ev.title}${targetTag}`,
      subtitle: subtitleParts.join("  "),
      accentColor: COLOR_PRIMARY,
    }),
    body: {
      type: "box",
      layout: "vertical",
      paddingAll: "0px",
      contents: [
        buildAccentBar(COLOR_PRIMARY),
        {
          type: "box",
          layout: "vertical",
          paddingAll: "12px",
          spacing: "sm",
          contents: bodyItems,
        },
      ],
    },
    footer: {
      type: "box",
      layout: "vertical",
      spacing: "xs",
      paddingAll: "10px",
      contents: footerContents,
    },
  };
}

export function buildUpcomingEventsCarouselMessage(params: {
  snapshot: DirectChatTeamSnapshot;
  hasMultipleTeams: boolean;
  scheduleUrl: string;
}): LineFlexMessage {
  const { snapshot, hasMultipleTeams, scheduleUrl } = params;
  const quickReply = buildStandardQuickReply({
    teamId: snapshot.team.id,
    hasMultipleTeams,
  });

  if (snapshot.events.length === 0) {
    return {
      type: "flex",
      altText: `【${snapshot.team.displayName}】今後の登録予定はありません`,
      contents: {
        type: "bubble",
        header: buildDarkHeader({
          eyebrow: "📅 出欠確認・回答",
          title: snapshot.team.displayName,
          accentColor: COLOR_SLATE_BTN,
        }),
        body: {
          type: "box",
          layout: "vertical",
          paddingAll: "0px",
          contents: [
            buildAccentBar(COLOR_SLATE_BTN),
            {
              type: "box",
              layout: "vertical",
              paddingAll: "14px",
              contents: [
                {
                  type: "text",
                  text: "現在、今日以降の予定は登録されていません。\nアプリから新しい予定を追加できます。",
                  size: "sm",
                  color: COLOR_TEXT,
                  wrap: true,
                },
              ],
            },
          ],
        },
        footer: {
          type: "box",
          layout: "vertical",
          paddingAll: "12px",
          contents: [
            {
              type: "button",
              style: "primary",
              color: COLOR_LINE_GREEN,
              height: "sm",
              action: {
                type: "uri",
                label: "📱 スケジュールを開く",
                uri: scheduleUrl,
              },
            },
          ],
        },
      },
      quickReply,
    };
  }

  const bubbles = snapshot.events.slice(0, MAX_CAROUSEL_EVENTS).map((ev) =>
    buildEventBubble({
      ev,
      team: snapshot.team,
      statusConfig: snapshot.statusConfig,
      scheduleUrl,
    })
  );

  return {
    type: "flex",
    altText: `【${snapshot.team.displayName}】直近の予定・出欠（${bubbles.length}件）`,
    contents:
      bubbles.length === 1
        ? bubbles[0]
        : {
            type: "carousel",
            contents: bubbles,
          },
    quickReply,
  };
}

export function buildFamilyPickerFlexMessage(params: {
  team: ActiveTeamSummary;
  ev: DirectChatEventSummary;
  statusConfig: GroupStatusConfigSummary;
  hasMultipleTeams: boolean;
  scheduleUrl: string;
}): LineFlexMessage {
  const { team, ev, statusConfig, hasMultipleTeams, scheduleUrl } = params;
  const bodyBlocks: Record<string, unknown>[] = [];

  if (ev.familyStatuses.length === 0) {
    bodyBlocks.push({
      type: "text",
      text: "このチームに紐づく選手・メンバーが見つかりませんでした。アプリ画面から回答してください。",
      size: "sm",
      color: COLOR_TEXT,
      wrap: true,
    });
  } else {
    for (const fs of ev.familyStatuses.slice(0, 6)) {
      const icon = ATTENDANCE_GROUP_META[fs.target.groupKey]?.icon || "👤";
      const options = resolveEnabledStatusOptionsForGroup(
        fs.target.groupKey,
        statusConfig
      );
      const statusColor =
        fs.status === "pending"
          ? COLOR_AMBER
          : fs.status === "absent"
            ? COLOR_ABSENT
            : "#059669";

      // 3個ずつ行に分割して崩れ防止
      const rows: GroupStatusLabelItem[][] = [];
      for (let i = 0; i < options.length; i += 3) {
        rows.push(options.slice(i, i + 3));
      }

      const buttonRowNodes: Record<string, unknown>[] = rows.map((row) => ({
        type: "box",
        layout: "horizontal",
        spacing: "xs",
        margin: "xs",
        contents: row.map((opt) => {
          const isCurrent = fs.status === opt.id;
          return {
            type: "button",
            style: "primary",
            color: resolveButtonColorForStatus(opt.id, isCurrent),
            height: "sm",
            flex: 1,
            adjustMode: "shrink-to-fit",
            action: {
              type: "postback",
              label: truncateLabel(`${opt.mark}${opt.label}`, 10),
              data: encodeChatPostback({
                action: "set",
                teamId: team.id,
                eventId: ev.id,
                targetKind: fs.target.kind,
                targetId: fs.target.id,
                status: opt.id,
              }),
              displayText: `${ev.dateLabel} ${fs.target.name}：${opt.mark} ${opt.label}`,
            },
          };
        }),
      }));

      bodyBlocks.push({
        type: "box",
        layout: "vertical",
        backgroundColor: COLOR_SURFACE,
        cornerRadius: "8px",
        paddingAll: "10px",
        contents: [
          {
            type: "box",
            layout: "horizontal",
            contents: [
              {
                type: "text",
                text: `${icon} ${truncateLabel(fs.target.name, 16)}`,
                size: "sm",
                weight: "bold",
                color: COLOR_TEXT,
                flex: 3,
              },
              {
                type: "text",
                text: `現在：${fs.statusMark} ${fs.statusLabel}`,
                size: "xs",
                weight: "bold",
                color: statusColor,
                align: "end",
                flex: 2,
              },
            ],
          },
          ...buttonRowNodes,
        ],
      });
    }
  }

  const footerContents: Record<string, unknown>[] = [];
  if (ev.familyStatuses.length >= 2) {
    footerContents.push({
      type: "box",
      layout: "horizontal",
      spacing: "xs",
      contents: [
        {
          type: "button",
          style: "primary",
          color: COLOR_LINE_GREEN,
          height: "sm",
          flex: 1,
          action: {
            type: "postback",
            label: "◎ 全員参加",
            data: encodeChatPostback({
              action: "set_all",
              teamId: team.id,
              eventId: ev.id,
              mode: "attend",
            }),
            displayText: `${ev.dateLabel} 家族全員まとめて参加`,
          },
        },
        {
          type: "button",
          style: "primary",
          color: COLOR_ABSENT,
          height: "sm",
          flex: 1,
          action: {
            type: "postback",
            label: "× 全員欠席",
            data: encodeChatPostback({
              action: "set_all",
              teamId: team.id,
              eventId: ev.id,
              mode: "absent",
            }),
            displayText: `${ev.dateLabel} 家族全員まとめて欠席`,
          },
        },
      ],
    });
  }

  footerContents.push({
    type: "button",
    style: "secondary",
    height: "sm",
    action: {
      type: "uri",
      label: "🚗 車出し・コメントはアプリで",
      uri: scheduleUrl,
    },
  });

  return {
    type: "flex",
    altText: `【${ev.dateLabel} ${ev.title}】1タップ出欠回答`,
    contents: {
      type: "bubble",
      header: buildDarkHeader({
        eyebrow: `📝 1タップ出欠回答 ・ ${ev.dateLabel}`,
        title: ev.title,
        subtitle: `${ev.timeLabel}${ev.location ? ` ＠${ev.location}` : ""}`,
        accentColor: COLOR_LINE_GREEN,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(COLOR_LINE_GREEN),
          {
            type: "box",
            layout: "vertical",
            paddingAll: "12px",
            spacing: "sm",
            contents: bodyBlocks,
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "xs",
        paddingAll: "10px",
        contents: footerContents,
      },
    },
    quickReply: buildStandardQuickReply({
      teamId: team.id,
      hasMultipleTeams,
    }),
  };
}

export function buildAttendanceConfirmFlexMessage(params: {
  team: ActiveTeamSummary;
  ev: DirectChatEventSummary;
  updatedItems: Array<{
    name: string;
    groupKey: AttendanceGroupKey;
    mark: string;
    label: string;
  }>;
  hasMultipleTeams: boolean;
  scheduleUrl: string;
}): LineFlexMessage {
  const { team, ev, updatedItems, hasMultipleTeams, scheduleUrl } = params;
  const pc = ev.groupCounts.player;

  const updatedRows: Record<string, unknown>[] = updatedItems.map((item) => {
    const icon = ATTENDANCE_GROUP_META[item.groupKey]?.icon || "👤";
    return {
      type: "text",
      text: `${icon} ${item.name} ➔ ${item.mark} ${item.label}`,
      size: "sm",
      weight: "bold",
      color: COLOR_TEXT,
      wrap: true,
    };
  });

  const bodyItems: Record<string, unknown>[] = [
    {
      type: "box",
      layout: "vertical",
      backgroundColor: "#ECFDF5",
      borderWidth: "1px",
      borderColor: "#A7F3D0",
      cornerRadius: "8px",
      paddingAll: "10px",
      spacing: "xs",
      contents: updatedRows,
    },
    {
      type: "box",
      layout: "vertical",
      backgroundColor: COLOR_SURFACE,
      cornerRadius: "8px",
      paddingAll: "10px",
      contents: [
        {
          type: "text",
          text: `⚾ 最新の選手出欠：参加 ${pc.present} / 欠席 ${pc.absent} / 未回答 ${pc.pending}`,
          size: "xs",
          weight: "bold",
          color: COLOR_TEXT,
          wrap: true,
        },
      ],
    },
  ];

  // ほかに未回答の家族がいれば案内する
  const remainingUnanswered = ev.familyStatuses.filter(
    (fs) => fs.status === "pending"
  );
  if (remainingUnanswered.length > 0) {
    bodyItems.push({
      type: "box",
      layout: "vertical",
      backgroundColor: "#FEF3C7",
      cornerRadius: "8px",
      paddingAll: "8px",
      contents: [
        {
          type: "text",
          text: `⏳ ほかに未回答の家族：${remainingUnanswered
            .map((fs) => fs.target.name)
            .join("・")}`,
          size: "xs",
          weight: "bold",
          color: "#92400E",
          wrap: true,
        },
      ],
    });
  }

  const footerButtons: Record<string, unknown>[] = [
    {
      type: "button",
      style: "primary",
      color: COLOR_PRIMARY,
      height: "sm",
      action: {
        type: "postback",
        label:
          remainingUnanswered.length > 0
            ? "📝 ほかの家族も回答する"
            : "🔄 回答を変更する",
        data: encodeChatPostback({
          action: "pick",
          teamId: team.id,
          eventId: ev.id,
        }),
        displayText: `${ev.dateLabel} 回答を変更`,
      },
    },
    {
      type: "box",
      layout: "horizontal",
      spacing: "xs",
      contents: [
        {
          type: "button",
          style: "secondary",
          height: "sm",
          flex: 1,
          action: {
            type: "postback",
            label: "👥 出欠一覧",
            data: encodeChatPostback({
              action: "detail",
              teamId: team.id,
              eventId: ev.id,
            }),
            displayText: `${ev.dateLabel} みんなの回答`,
          },
        },
        {
          type: "button",
          style: "secondary",
          height: "sm",
          flex: 1,
          action: {
            type: "postback",
            label: "📅 ほかの予定",
            data: encodeChatPostback({ action: "events", teamId: team.id }),
            displayText: "ほかの予定を見る",
          },
        },
      ],
    },
    {
      type: "button",
      style: "secondary",
      height: "sm",
      action: {
        type: "uri",
        label: "🚗 車出し・コメントはアプリで",
        uri: scheduleUrl,
      },
    },
  ];

  const summaryShort = updatedItems
    .map((u) => `${u.name}:${u.mark}${u.label}`)
    .join(" / ");

  return {
    type: "flex",
    altText: `✅ 出欠を登録しました（${ev.dateLabel} ${summaryShort}）`,
    contents: {
      type: "bubble",
      header: buildDarkHeader({
        eyebrow: "✅ 出欠を登録しました",
        title: `${ev.dateLabel} ${ev.title}`,
        subtitle: team.displayName,
        accentColor: COLOR_LINE_GREEN,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(COLOR_LINE_GREEN),
          {
            type: "box",
            layout: "vertical",
            paddingAll: "12px",
            spacing: "sm",
            contents: bodyItems,
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "xs",
        paddingAll: "10px",
        contents: footerButtons,
      },
    },
    quickReply: buildStandardQuickReply({
      teamId: team.id,
      hasMultipleTeams,
    }),
  };
}

function formatNameList(names: string[], limit = 18): string {
  if (names.length === 0) return "なし";
  if (names.length <= limit) return names.join("・");
  return `${names.slice(0, limit).join("・")} ほか${names.length - limit}名`;
}

export function buildEventDetailFlexMessage(params: {
  team: ActiveTeamSummary;
  ev: DirectChatEventSummary;
  hasMultipleTeams: boolean;
  scheduleUrl: string;
}): LineFlexMessage {
  const { team, ev, hasMultipleTeams, scheduleUrl } = params;

  const playerEntries = ev.rosterEntries.filter((r) => r.kind === "p");
  const adultEntries = ev.rosterEntries.filter((r) => r.kind === "m");

  const playerPresent = playerEntries
    .filter((r) => r.status !== "absent" && r.status !== "pending")
    .map((r) =>
      r.status === "duty" ? r.name : `${r.name}(${r.statusMark})`
    );
  const playerAbsent = playerEntries
    .filter((r) => r.status === "absent")
    .map((r) => r.name);
  const playerPending = playerEntries
    .filter((r) => r.status === "pending")
    .map((r) => r.name);

  const adultPresent = adultEntries
    .filter((r) => r.status !== "absent" && r.status !== "pending")
    .map((r) => `${r.name}(${r.statusMark}${r.hasCar ? "🚗" : ""})`);
  const adultAbsent = adultEntries
    .filter((r) => r.status === "absent")
    .map((r) => r.name);
  const adultPendingCount = adultEntries.filter(
    (r) => r.status === "pending"
  ).length;

  const bodyBlocks: Record<string, unknown>[] = [
    {
      type: "box",
      layout: "vertical",
      backgroundColor: COLOR_SURFACE,
      cornerRadius: "8px",
      paddingAll: "10px",
      spacing: "xs",
      contents: [
        {
          type: "text",
          text: `⚾ 選手（参加 ${playerPresent.length} / 欠席 ${playerAbsent.length} / 未回答 ${playerPending.length}）`,
          size: "xs",
          weight: "bold",
          color: COLOR_TEXT,
        },
        {
          type: "text",
          text: `◎ 参加：${formatNameList(playerPresent)}`,
          size: "xs",
          color: "#047857",
          wrap: true,
        },
        {
          type: "text",
          text: `× 欠席：${formatNameList(playerAbsent)}`,
          size: "xs",
          color: COLOR_ABSENT,
          wrap: true,
        },
        {
          type: "text",
          text: `⏳ 未回答：${formatNameList(playerPending)}`,
          size: "xs",
          color: COLOR_AMBER,
          wrap: true,
        },
      ],
    },
  ];

  if (adultEntries.length > 0) {
    bodyBlocks.push({
      type: "box",
      layout: "vertical",
      borderWidth: "1px",
      borderColor: COLOR_BORDER,
      cornerRadius: "8px",
      paddingAll: "10px",
      spacing: "xs",
      contents: [
        {
          type: "text",
          text: `👥 大人・スタッフ（参加 ${adultPresent.length} / 欠席 ${adultAbsent.length} / 未回答 ${adultPendingCount}）`,
          size: "xs",
          weight: "bold",
          color: COLOR_TEXT,
        },
        {
          type: "text",
          text: `参加：${formatNameList(adultPresent, 16)}`,
          size: "xs",
          color: COLOR_TEXT,
          wrap: true,
        },
        ...(adultAbsent.length > 0
          ? [
              {
                type: "text",
                text: `欠席：${formatNameList(adultAbsent, 12)}`,
                size: "xs",
                color: COLOR_MUTED,
                wrap: true,
              },
            ]
          : []),
      ],
    });
  }

  const footerContents: Record<string, unknown>[] = [];
  if (ev.familyStatuses.length > 0) {
    footerContents.push({
      type: "button",
      style: "primary",
      color: COLOR_LINE_GREEN,
      height: "sm",
      action: {
        type: "postback",
        label: "📝 自分の出欠を回答・変更",
        data: encodeChatPostback({
          action: "pick",
          teamId: team.id,
          eventId: ev.id,
        }),
        displayText: `${ev.dateLabel} 自分の出欠を回答`,
      },
    });
  }
  footerContents.push({
    type: "button",
    style: "secondary",
    height: "sm",
    action: {
      type: "uri",
      label: "📱 アプリで詳細・コメントを見る",
      uri: scheduleUrl,
    },
  });

  return {
    type: "flex",
    altText: `【${ev.dateLabel} ${ev.title}】出欠状況一覧（選手参加${playerPresent.length}名）`,
    contents: {
      type: "bubble",
      header: buildDarkHeader({
        eyebrow: `👥 出欠状況一覧 ・ ${ev.dateLabel}`,
        title: ev.title,
        subtitle: `${ev.timeLabel}${ev.location ? ` ＠${ev.location}` : ""}`,
        accentColor: COLOR_PRIMARY,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(COLOR_PRIMARY),
          {
            type: "box",
            layout: "vertical",
            paddingAll: "12px",
            spacing: "sm",
            contents: bodyBlocks,
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "xs",
        paddingAll: "10px",
        contents: footerContents,
      },
    },
    quickReply: buildStandardQuickReply({
      teamId: team.id,
      hasMultipleTeams,
    }),
  };
}

export function buildUnansweredSummaryMessage(params: {
  snapshot: DirectChatTeamSnapshot;
  hasMultipleTeams: boolean;
  scheduleUrl: string;
}): LineFlexMessage {
  const { snapshot, hasMultipleTeams, scheduleUrl } = params;
  const quickReply = buildStandardQuickReply({
    teamId: snapshot.team.id,
    hasMultipleTeams,
  });

  const targetEvents = snapshot.events.slice(0, MAX_CAROUSEL_EVENTS);
  const blocks: Record<string, unknown>[] = [];
  let firstUnansweredOwnEventId: string | null = null;

  if (targetEvents.length === 0) {
    blocks.push({
      type: "text",
      text: "今日以降の登録予定はありません。",
      size: "sm",
      color: COLOR_TEXT,
      wrap: true,
    });
  } else {
    for (const ev of targetEvents) {
      const hasOwnPending = ev.familyStatuses.some(
        (fs) => fs.status === "pending"
      );
      if (hasOwnPending && !firstUnansweredOwnEventId) {
        firstUnansweredOwnEventId = ev.id;
      }

      const unansweredText =
        ev.unansweredPlayerNames.length === 0
          ? "✅ 選手全員が回答済みです！"
          : `⏳ 未回答（${ev.unansweredPlayerNames.length}名）：${formatNameList(
              ev.unansweredPlayerNames,
              12
            )}`;

      blocks.push({
        type: "box",
        layout: "vertical",
        backgroundColor: COLOR_SURFACE,
        cornerRadius: "8px",
        paddingAll: "10px",
        spacing: "xs",
        contents: [
          {
            type: "text",
            text: `📅 ${ev.dateLabel} ${ev.title}`,
            size: "xs",
            weight: "bold",
            color: COLOR_TEXT,
            wrap: true,
          },
          {
            type: "text",
            text: unansweredText,
            size: "xs",
            weight: ev.unansweredPlayerNames.length > 0 ? "bold" : "regular",
            color:
              ev.unansweredPlayerNames.length > 0 ? COLOR_AMBER : "#047857",
            wrap: true,
          },
        ],
      });
    }
  }

  const footerContents: Record<string, unknown>[] = [];
  if (firstUnansweredOwnEventId) {
    footerContents.push({
      type: "button",
      style: "primary",
      color: COLOR_LINE_GREEN,
      height: "sm",
      action: {
        type: "postback",
        label: "📝 未回答の予定に今すぐ回答",
        data: encodeChatPostback({
          action: "pick",
          teamId: snapshot.team.id,
          eventId: firstUnansweredOwnEventId,
        }),
        displayText: "未回答の予定に回答する",
      },
    });
  }
  footerContents.push({
    type: "button",
    style: "primary",
    color: COLOR_PRIMARY,
    height: "sm",
    action: {
      type: "postback",
      label: "📅 予定・出欠一覧を見る",
      data: encodeChatPostback({
        action: "events",
        teamId: snapshot.team.id,
      }),
      displayText: "予定・出欠一覧を見る",
    },
  });
  footerContents.push({
    type: "button",
    style: "secondary",
    height: "sm",
    action: {
      type: "uri",
      label: "📱 アプリで出欠表を開く",
      uri: scheduleUrl,
    },
  });

  return {
    type: "flex",
    altText: `【${snapshot.team.displayName}】出欠未回答チェック`,
    contents: {
      type: "bubble",
      header: buildDarkHeader({
        eyebrow: "⏳ 出欠未回答チェック",
        title: snapshot.team.displayName,
        subtitle: `直近 ${targetEvents.length}件の予定（休部中を除く）`,
        accentColor: COLOR_AMBER,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(COLOR_AMBER),
          {
            type: "box",
            layout: "vertical",
            paddingAll: "12px",
            spacing: "sm",
            contents: blocks,
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "xs",
        paddingAll: "10px",
        contents: footerContents,
      },
    },
    quickReply,
  };
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// DB データ取得 ＆ 厳格認可ロジック
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

async function resolveLineUserActiveTeams(
  d1: D1Database,
  lineUserId: string
): Promise<{
  candidateUserIds: string[];
  validDbUserId: string | null;
  activeTeams: ActiveTeamSummary[];
}> {
  await ensureAllSchemasOnce(d1);
  const db = drizzle(d1);
  const candidateUserIds = await expandLinkedUserIds(db, [lineUserId]);

  if (candidateUserIds.length === 0) {
    return { candidateUserIds: [], validDbUserId: null, activeTeams: [] };
  }

  const candidateSet = new Set(candidateUserIds);

  const [dbUsers, memberRows, createdTeamsRows, orgMemberRows, playerRows] =
    await db.batch([
      db
        .select({ id: authUsers.id })
        .from(authUsers)
        .where(inArray(authUsers.id, candidateUserIds)),
      db
        .select({
          teamId: teamMembers.teamId,
          role: teamMembers.role,
          status: teamMembers.status,
        })
        .from(teamMembers)
        .where(inArray(teamMembers.userId, candidateUserIds)),
      db
        .select({
          id: teams.id,
          organizationId: teams.organizationId,
          createdBy: teams.createdBy,
        })
        .from(teams)
        .where(inArray(teams.createdBy, candidateUserIds)),
      db
        .select({
          organizationId: organizationMembers.organizationId,
          role: organizationMembers.role,
          status: organizationMembers.status,
        })
        .from(organizationMembers)
        .where(inArray(organizationMembers.userId, candidateUserIds)),
      db
        .select({ teamId: players.teamId })
        .from(players)
        .where(inArray(players.userId, candidateUserIds)),
    ]);

  const validDbUserId = dbUsers[0]?.id ?? null;
  const activeTeamIds = new Set<string>();
  const blockedTeamIds = new Set<string>();

  for (const ct of createdTeamsRows) {
    if (ct.id && ct.createdBy && candidateSet.has(ct.createdBy)) {
      activeTeamIds.add(ct.id);
    }
  }

  for (const m of memberRows) {
    if (!m.teamId) continue;
    const st = (m.status || "active").toLowerCase();
    const role = (m.role || "parent").toLowerCase();
    if (st !== "active" || role === "pending") {
      blockedTeamIds.add(m.teamId);
      continue;
    }
    activeTeamIds.add(m.teamId);
  }

  const adminOrgIds: string[] = [];
  for (const om of orgMemberRows) {
    const st = (om.status || "active").toLowerCase();
    const r = (om.role || "").toUpperCase();
    if (
      st === "active" &&
      (r === "OWNER" || r === "ADMIN" || r === "MANAGER" || r === "IT_ADMIN")
    ) {
      adminOrgIds.push(om.organizationId);
    }
  }

  if (adminOrgIds.length > 0) {
    const orgTeams = await db
      .select({ id: teams.id })
      .from(teams)
      .where(inArray(teams.organizationId, adminOrgIds))
      .all();
    for (const ot of orgTeams) {
      activeTeamIds.add(ot.id);
    }
  }

  for (const p of playerRows) {
    if (p.teamId && !blockedTeamIds.has(p.teamId)) {
      activeTeamIds.add(p.teamId);
    }
  }

  activeTeamIds.delete("demo-team");

  const finalIds = Array.from(activeTeamIds);
  if (finalIds.length === 0) {
    return { candidateUserIds, validDbUserId, activeTeams: [] };
  }

  const teamRows = await db
    .select({
      id: teams.id,
      name: teams.name,
      year: teams.year,
      orgName: organizations.name,
    })
    .from(teams)
    .leftJoin(organizations, eq(teams.organizationId, organizations.id))
    .where(inArray(teams.id, finalIds))
    .all();

  const activeTeams: ActiveTeamSummary[] = teamRows
    .sort((a, b) => (b.year || 0) - (a.year || 0) || a.name.localeCompare(b.name, "ja"))
    .map((t) => ({
      id: t.id,
      teamName: t.name,
      orgName: t.orgName || null,
      displayName: t.orgName ? `${t.orgName}（${t.name}）` : t.name,
    }));

  return { candidateUserIds, validDbUserId, activeTeams };
}

function getStartOfTodayJstUtc(now: Date): Date {
  const jst = new Date(now.getTime() + JST_OFFSET_MS);
  const startUtcMs =
    Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate(), 0, 0, 0) -
    JST_OFFSET_MS;
  return new Date(startUtcMs);
}

async function loadDirectChatTeamSnapshot(params: {
  d1: D1Database;
  team: ActiveTeamSummary;
  candidateUserIds: string[];
  now: Date;
  specificEventId?: string | null;
}): Promise<DirectChatTeamSnapshot | null> {
  const { d1, team, candidateUserIds, now, specificEventId } = params;
  const db = drizzle(d1, { schema });
  const candidateSet = new Set(candidateUserIds);
  const startOfToday = getStartOfTodayJstUtc(now);
  const todayClock = resolveJstClockParts(now);

  const [
    teamConfigRow,
    upcomingEventsRaw,
    rosterPlayersRaw,
    rosterMembersRaw,
    relationsRaw,
    periodsByPlayerId,
  ] = await Promise.all([
    db
      .select({
        id: teams.id,
        attendanceStatusConfig: teams.attendanceStatusConfig,
      })
      .from(teams)
      .where(eq(teams.id, team.id))
      .get(),
    specificEventId
      ? db
          .select()
          .from(events)
          .where(and(eq(events.teamId, team.id), eq(events.id, specificEventId)))
          .all()
      : db
          .select()
          .from(events)
          .where(
            and(eq(events.teamId, team.id), gte(events.startAt, startOfToday))
          )
          .orderBy(asc(events.startAt))
          .limit(10)
          .all(),
    db
      .select({
        id: players.id,
        name: players.name,
        uniformNumber: players.uniformNumber,
        userId: players.userId,
        isActive: players.isActive,
        conditionStatus: players.conditionStatus,
      })
      .from(players)
      .where(eq(players.teamId, team.id))
      .all(),
    db
      .select({
        id: teamMembers.id,
        userId: teamMembers.userId,
        name: teamMembers.name,
        memberType: teamMembers.memberType,
        role: teamMembers.role,
        subRoles: teamMembers.subRoles,
        status: teamMembers.status,
      })
      .from(teamMembers)
      .where(eq(teamMembers.teamId, team.id))
      .all(),
    db
      .select({
        parentId: parentChildRelations.parentId,
        childId: parentChildRelations.childId,
      })
      .from(parentChildRelations)
      .where(eq(parentChildRelations.teamId, team.id))
      .all(),
    loadTeamPlayerConditionPeriodsMap(d1, team.id),
  ]);

  if (!teamConfigRow) return null;

  const statusConfig = normalizeGroupStatusSummaryConfig(
    teamConfigRow.attendanceStatusConfig
  );

  const activeEvents = upcomingEventsRaw
    .filter((ev) => ev.status !== "rainout")
    .slice(0, MAX_CAROUSEL_EVENTS);
  const eventIds = activeEvents.map((ev) => ev.id);

  const [attRows, carCountRows] =
    eventIds.length > 0
      ? await Promise.all([
          db
            .select({
              eventId: attendances.eventId,
              playerId: attendances.playerId,
              memberId: attendances.memberId,
              userId: attendances.userId,
              status: attendances.status,
              hasCar: attendances.hasCar,
            })
            .from(attendances)
            .where(inArray(attendances.eventId, eventIds))
            .all(),
          db
            .select({
              eventId: eventCarpools.eventId,
              count: sql<number>`count(*)`,
            })
            .from(eventCarpools)
            .where(inArray(eventCarpools.eventId, eventIds))
            .groupBy(eventCarpools.eventId)
            .all(),
        ])
      : [[], []];

  const carCountByEvent = new Map<string, number>();
  for (const r of carCountRows) {
    carCountByEvent.set(r.eventId, Number(r.count) || 0);
  }

  const enrichedPlayers: RosterPlayerRow[] = rosterPlayersRaw.map((p) => ({
    ...p,
    conditionPeriods: periodsByPlayerId.get(p.id) || [],
  }));
  const enrichedMembers: RosterTeamMemberRow[] = rosterMembersRaw;

  const baseRoster = classifyTeamAttendanceRosters({
    players: enrichedPlayers,
    teamMembers: enrichedMembers,
    relations: relationsRaw,
    dateKey: todayClock.isoDate,
    todayKey: todayClock.isoDate,
  });

  const playerById = new Map(rosterPlayersRaw.map((p) => [p.id, p]));
  const memberById = new Map(rosterMembersRaw.map((m) => [m.id, m]));

  const resolveMemberGroupKey = (memberId: string): AttendanceGroupKey => {
    if (baseRoster.staffIds.includes(memberId)) return "staff";
    if (baseRoster.motherIds.includes(memberId)) return "mother";
    return "father";
  };

  // 本人・家族の回答対象を特定（選手優先、次いで保護者/スタッフ本人）
  const ownMembers = rosterMembersRaw.filter(
    (m) =>
      m.userId &&
      candidateSet.has(m.userId) &&
      (m.status || "active").toLowerCase() === "active" &&
      (m.role || "").toLowerCase() !== "pending"
  );

  const familyPlayerIdSet = new Set<string>();
  for (const p of rosterPlayersRaw) {
    if (p.isActive !== false && p.userId && candidateSet.has(p.userId)) {
      familyPlayerIdSet.add(p.id);
    }
  }
  for (const om of ownMembers) {
    const childIds = baseRoster.parentToChildrenMap.get(om.id) || [];
    for (const cid of childIds) {
      const child = playerById.get(cid);
      if (child && child.isActive !== false) {
        familyPlayerIdSet.add(cid);
      }
    }
  }

  const familyTargets: DirectChatFamilyTarget[] = [];
  for (const pid of familyPlayerIdSet) {
    const p = playerById.get(pid);
    if (!p) continue;
    familyTargets.push({
      kind: "p",
      id: p.id,
      name: p.name || "選手",
      groupKey: "player",
      uniformNumber: p.uniformNumber || null,
    });
  }
  for (const om of ownMembers) {
    if (om.memberType === "player") continue;
    familyTargets.push({
      kind: "m",
      id: om.id,
      name: om.name || "メンバー",
      groupKey: resolveMemberGroupKey(om.id),
      role: om.role || null,
    });
  }

  const eventSummaries: DirectChatEventSummary[] = activeEvents.map((ev) => {
    const dt = formatJstEventDateTimeLabels(
      new Date(ev.startAt),
      ev.endAt ? new Date(ev.endAt) : null
    );
    const evRoster = classifyTeamAttendanceRosters({
      players: enrichedPlayers,
      teamMembers: enrichedMembers,
      relations: relationsRaw,
      dateKey: dt.isoDate,
      todayKey: todayClock.isoDate,
    });
    const evAtts = attRows.filter((a) => a.eventId === ev.id);
    const { groupAttendCount } = computeEventGroupAttendance(evRoster, evAtts);

    const statusByPlayerId = new Map<string, NormalizedAttendanceBucket>();
    const statusByMemberId = new Map<string, NormalizedAttendanceBucket>();
    const carByMemberId = new Set<string>();
    let carOfferCount = 0;

    for (const a of evAtts) {
      const bucket = normalizeChatBucket(a.status);
      if (a.playerId) {
        statusByPlayerId.set(a.playerId, bucket);
      } else if (a.memberId) {
        statusByMemberId.set(a.memberId, bucket);
        if (a.hasCar && bucket !== "absent" && bucket !== "pending") {
          carByMemberId.add(a.memberId);
          carOfferCount += 1;
        }
      }
    }

    const familyStatuses = familyTargets.map((target) => {
      const st =
        target.kind === "p"
          ? statusByPlayerId.get(target.id) || "pending"
          : statusByMemberId.get(target.id) || "pending";
      const badge = resolveStatusBadgeInfo(target.groupKey, st, statusConfig);
      return {
        target,
        status: st,
        statusMark: badge.mark,
        statusLabel: badge.label,
      };
    });

    const unansweredPlayerNames: string[] = [];
    const rosterEntries: DirectChatEventRosterEntry[] = [];

    for (const pid of evRoster.playerIds) {
      const p = playerById.get(pid);
      if (!p) continue;
      const st = statusByPlayerId.get(pid) || "pending";
      const badge = resolveStatusBadgeInfo("player", st, statusConfig);
      if (st === "pending") {
        unansweredPlayerNames.push(p.name || "選手");
      }
      rosterEntries.push({
        kind: "p",
        id: pid,
        name: p.name || "選手",
        groupKey: "player",
        status: st,
        statusMark: badge.mark,
        statusLabel: badge.label,
        hasCar: false,
      });
    }

    const adultGroups: Array<{ ids: string[]; groupKey: AttendanceGroupKey }> = [
      { ids: evRoster.staffIds, groupKey: "staff" },
      { ids: evRoster.motherIds, groupKey: "mother" },
      { ids: evRoster.fatherIds, groupKey: "father" },
    ];
    for (const grp of adultGroups) {
      for (const mid of grp.ids) {
        const m = memberById.get(mid);
        if (!m) continue;
        const st = statusByMemberId.get(mid) || "pending";
        const badge = resolveStatusBadgeInfo(grp.groupKey, st, statusConfig);
        rosterEntries.push({
          kind: "m",
          id: mid,
          name: m.name || "メンバー",
          groupKey: grp.groupKey,
          status: st,
          statusMark: badge.mark,
          statusLabel: badge.label,
          hasCar: carByMemberId.has(mid),
        });
      }
    }

    return {
      id: ev.id,
      teamId: ev.teamId,
      title: ev.title,
      dateLabel: dt.dateLabel,
      timeLabel: dt.timeLabel,
      isoDate: dt.isoDate,
      location: ev.location || null,
      targetGroup: ev.targetGroup || null,
      dutyGroup: ev.dutyGroup || null,
      needsLunch: Boolean(ev.needsLunch),
      importantNotice: ev.importantNotice || null,
      carCount: carCountByEvent.get(ev.id) || 0,
      carOfferCount,
      groupCounts: groupAttendCount,
      familyStatuses,
      unansweredPlayerNames,
      rosterEntries,
    };
  });

  return {
    team,
    statusConfig,
    familyTargets,
    events: eventSummaries,
  };
}

/**
 * 出欠1件を非破壊 Upsert（既存の carId / hasCar / comment / selectedGroupId を保持）
 */
async function upsertDirectChatAttendanceRecord(params: {
  d1: D1Database;
  eventId: string;
  target: DirectChatFamilyTarget;
  status: ChatAttendanceStatusValue;
  validDbUserId: string | null;
}): Promise<void> {
  const { d1, eventId, target, status, validDbUserId } = params;
  const db = drizzle(d1, { schema });
  const now = new Date();

  if (target.kind === "p") {
    const existing = await db
      .select({ id: attendances.id })
      .from(attendances)
      .where(
        and(eq(attendances.eventId, eventId), eq(attendances.playerId, target.id))
      )
      .get();

    if (existing) {
      await db
        .update(attendances)
        .set({ status, updatedAt: now })
        .where(eq(attendances.id, existing.id));
    } else {
      try {
        await db.insert(attendances).values({
          id: `att_${crypto.randomUUID().replace(/-/g, "")}`,
          eventId,
          playerId: target.id,
          memberId: null,
          userId: validDbUserId,
          status,
          roleInEvent: "player",
          hasCar: false,
          carId: null,
          comment: null,
          updatedAt: now,
        });
      } catch {
        await db
          .update(attendances)
          .set({ status, updatedAt: now })
          .where(
            and(
              eq(attendances.eventId, eventId),
              eq(attendances.playerId, target.id)
            )
          );
      }
    }
  } else {
    const existing = await db
      .select({ id: attendances.id })
      .from(attendances)
      .where(
        and(eq(attendances.eventId, eventId), eq(attendances.memberId, target.id))
      )
      .get();

    if (existing) {
      await db
        .update(attendances)
        .set({ status, updatedAt: now })
        .where(eq(attendances.id, existing.id));
    } else {
      const roleInEvent = target.groupKey === "staff" ? "staff" : "parent";
      try {
        await db.insert(attendances).values({
          id: `att_${crypto.randomUUID().replace(/-/g, "")}`,
          eventId,
          playerId: null,
          memberId: target.id,
          userId: validDbUserId,
          status,
          roleInEvent,
          hasCar: false,
          carId: null,
          comment: null,
          updatedAt: now,
        });
      } catch {
        await db
          .update(attendances)
          .set({ status, updatedAt: now })
          .where(
            and(
              eq(attendances.eventId, eventId),
              eq(attendances.memberId, target.id)
            )
          );
      }
    }
  }
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// LINE Reply API 送信
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export async function sendLineReplyMessages(
  replyToken: string,
  messages: LineReplyMessage[],
  accessToken: string
): Promise<{ success: boolean; error?: string }> {
  if (!replyToken || !accessToken || messages.length === 0) {
    return { success: false, error: "Missing replyToken, accessToken, or messages" };
  }

  try {
    const res = await fetch("https://api.line.me/v2/bot/message/reply", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        replyToken,
        messages: messages.slice(0, 5),
      }),
    });

    if (!res.ok) {
      const errBody = await res.text();
      console.error(`[LINE Reply Error]: ${res.status} - ${errBody}`);
      return { success: false, error: `LINE Reply Error: ${res.status}` };
    }

    return { success: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Unknown network error";
    console.error(`[LINE Reply Exception]: ${msg}`);
    return { success: false, error: msg };
  }
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// メインハンドラ（1対1トーク専用）
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export async function handleLineDirectUserEvent(
  event: LineWebhookEvent,
  env: WorkerEnv,
  now: Date = new Date()
): Promise<void> {
  const accessToken = (env.LINE_CHANNEL_ACCESS_TOKEN || "").trim();
  const replyToken = (event.replyToken || "").trim();
  const lineUserId = (event.source?.userId || "").trim();

  if (!accessToken || !replyToken || !lineUserId) {
    return;
  }

  // 対応イベント種別のみ処理
  const isFollow = event.type === "follow";
  const isTextMessage =
    event.type === "message" && event.message?.type === "text";
  const isPostback =
    event.type === "postback" && Boolean(event.postback?.data);

  if (!isFollow && !isTextMessage && !isPostback) {
    return;
  }

  const { candidateUserIds, validDbUserId, activeTeams } =
    await resolveLineUserActiveTeams(env.DB, lineUserId);
  const rootAppUrl = buildLiffAppUrl(env, "");

  // 未連携・未所属ユーザーは安全にアプリ誘導のみ返却（実チーム情報ゼロ）
  if (activeTeams.length === 0) {
    await sendLineReplyMessages(
      replyToken,
      [buildUnlinkedUserFlexMessage(rootAppUrl, isFollow)],
      accessToken
    );
    return;
  }

  const hasMultipleTeams = activeTeams.length > 1;
  const teamById = new Map(activeTeams.map((t) => [t.id, t]));

  // 1. 友だち追加イベント
  if (isFollow) {
    const primaryTeam = activeTeams[0];
    const msg = buildMenuFlexMessage({
      team: primaryTeam,
      hasMultipleTeams,
      appUrl: buildLiffAppUrl(env, "/schedule", primaryTeam.id),
      isFollowEvent: true,
    });
    await sendLineReplyMessages(replyToken, [msg], accessToken);
    return;
  }

  // 2. Postback（ボタンタップ）イベント
  if (isPostback && event.postback?.data) {
    const action = decodeChatPostback(event.postback.data);
    if (!action) {
      const fallbackTeam = activeTeams[0];
      await sendLineReplyMessages(
        replyToken,
        [
          buildMenuFlexMessage({
            team: fallbackTeam,
            hasMultipleTeams,
            appUrl: buildLiffAppUrl(env, "/schedule", fallbackTeam.id),
            isFallback: true,
          }),
        ],
        accessToken
      );
      return;
    }

    if (action.action === "teams") {
      await sendLineReplyMessages(
        replyToken,
        [
          buildTeamPickerFlexMessage({
            teams: activeTeams,
            targetAction: "events",
            appUrl: rootAppUrl,
          }),
        ],
        accessToken
      );
      return;
    }

    if (action.action === "menu") {
      const team =
        (action.teamId ? teamById.get(action.teamId) : null) || activeTeams[0];
      await sendLineReplyMessages(
        replyToken,
        [
          buildMenuFlexMessage({
            team,
            hasMultipleTeams,
            appUrl: buildLiffAppUrl(env, "/schedule", team.id),
          }),
        ],
        accessToken
      );
      return;
    }

    // 以下は teamId の所属認可を厳格検証
    const team = teamById.get(action.teamId);
    if (!team) {
      await sendLineReplyMessages(
        replyToken,
        [
          {
            type: "text",
            text: "このチームの操作権限が確認できませんでした。チームを選び直してください。",
            quickReply: buildStandardQuickReply({ hasMultipleTeams }),
          },
        ],
        accessToken
      );
      return;
    }

    const scheduleUrl = buildLiffAppUrl(env, "/schedule", team.id);

    if (action.action === "events" || action.action === "unanswered") {
      const snapshot = await loadDirectChatTeamSnapshot({
        d1: env.DB,
        team,
        candidateUserIds,
        now,
      });
      if (!snapshot) return;
      const msg =
        action.action === "unanswered"
          ? buildUnansweredSummaryMessage({
              snapshot,
              hasMultipleTeams,
              scheduleUrl,
            })
          : buildUpcomingEventsCarouselMessage({
              snapshot,
              hasMultipleTeams,
              scheduleUrl,
            });
      await sendLineReplyMessages(replyToken, [msg], accessToken);
      return;
    }

    if (action.action === "detail" || action.action === "pick") {
      const snapshot = await loadDirectChatTeamSnapshot({
        d1: env.DB,
        team,
        candidateUserIds,
        now,
        specificEventId: action.eventId,
      });
      const ev = snapshot?.events[0];
      if (!snapshot || !ev) {
        await sendLineReplyMessages(
          replyToken,
          [
            {
              type: "text",
              text: "指定された予定が見つかりませんでした（削除または中止された可能性があります）。",
              quickReply: buildStandardQuickReply({
                teamId: team.id,
                hasMultipleTeams,
              }),
            },
          ],
          accessToken
        );
        return;
      }

      const msg =
        action.action === "detail"
          ? buildEventDetailFlexMessage({
              team,
              ev,
              hasMultipleTeams,
              scheduleUrl,
            })
          : buildFamilyPickerFlexMessage({
              team,
              ev,
              statusConfig: snapshot.statusConfig,
              hasMultipleTeams,
              scheduleUrl,
            });
      await sendLineReplyMessages(replyToken, [msg], accessToken);
      return;
    }

    if (action.action === "set") {
      const snapshot = await loadDirectChatTeamSnapshot({
        d1: env.DB,
        team,
        candidateUserIds,
        now,
        specificEventId: action.eventId,
      });
      const ev = snapshot?.events[0];
      if (!snapshot || !ev) {
        await sendLineReplyMessages(
          replyToken,
          [
            {
              type: "text",
              text: "指定された予定が見つかりませんでした。",
              quickReply: buildStandardQuickReply({
                teamId: team.id,
                hasMultipleTeams,
              }),
            },
          ],
          accessToken
        );
        return;
      }

      // 厳格認可：本人・家族対象リストに含まれている場合のみ更新を許可
      const authorizedTarget = snapshot.familyTargets.find(
        (t) => t.kind === action.targetKind && t.id === action.targetId
      );
      if (!authorizedTarget) {
        await sendLineReplyMessages(
          replyToken,
          [
            {
              type: "text",
              text: "本人または家族以外の出欠はチャットから変更できません。",
              quickReply: buildStandardQuickReply({
                teamId: team.id,
                hasMultipleTeams,
              }),
            },
          ],
          accessToken
        );
        return;
      }

      await upsertDirectChatAttendanceRecord({
        d1: env.DB,
        eventId: ev.id,
        target: authorizedTarget,
        status: action.status,
        validDbUserId,
      });

      const refreshed = await loadDirectChatTeamSnapshot({
        d1: env.DB,
        team,
        candidateUserIds,
        now,
        specificEventId: ev.id,
      });
      const updatedEv = refreshed?.events[0] || ev;
      const badge = resolveStatusBadgeInfo(
        authorizedTarget.groupKey,
        normalizeChatBucket(action.status),
        snapshot.statusConfig
      );

      await sendLineReplyMessages(
        replyToken,
        [
          buildAttendanceConfirmFlexMessage({
            team,
            ev: updatedEv,
            updatedItems: [
              {
                name: authorizedTarget.name,
                groupKey: authorizedTarget.groupKey,
                mark: badge.mark,
                label: badge.label,
              },
            ],
            hasMultipleTeams,
            scheduleUrl,
          }),
        ],
        accessToken
      );
      return;
    }

    if (action.action === "set_all") {
      const snapshot = await loadDirectChatTeamSnapshot({
        d1: env.DB,
        team,
        candidateUserIds,
        now,
        specificEventId: action.eventId,
      });
      const ev = snapshot?.events[0];
      if (!snapshot || !ev || snapshot.familyTargets.length === 0) {
        await sendLineReplyMessages(
          replyToken,
          [
            {
              type: "text",
              text: "対象の予定または家族メンバーが見つかりませんでした。",
              quickReply: buildStandardQuickReply({
                teamId: team.id,
                hasMultipleTeams,
              }),
            },
          ],
          accessToken
        );
        return;
      }

      const updatedItems: Array<{
        name: string;
        groupKey: AttendanceGroupKey;
        mark: string;
        label: string;
      }> = [];

      for (const target of snapshot.familyTargets) {
        const nextStatus: ChatAttendanceStatusValue =
          action.mode === "absent"
            ? "absent"
            : resolveDefaultAttendStatusForGroup(
                target.groupKey,
                snapshot.statusConfig
              );
        await upsertDirectChatAttendanceRecord({
          d1: env.DB,
          eventId: ev.id,
          target,
          status: nextStatus,
          validDbUserId,
        });
        const badge = resolveStatusBadgeInfo(
          target.groupKey,
          normalizeChatBucket(nextStatus),
          snapshot.statusConfig
        );
        updatedItems.push({
          name: target.name,
          groupKey: target.groupKey,
          mark: badge.mark,
          label: badge.label,
        });
      }

      const refreshed = await loadDirectChatTeamSnapshot({
        d1: env.DB,
        team,
        candidateUserIds,
        now,
        specificEventId: ev.id,
      });

      await sendLineReplyMessages(
        replyToken,
        [
          buildAttendanceConfirmFlexMessage({
            team,
            ev: refreshed?.events[0] || ev,
            updatedItems,
            hasMultipleTeams,
            scheduleUrl,
          }),
        ],
        accessToken
      );
      return;
    }
  }

  // 3. テキストキーワード応答
  if (isTextMessage) {
    const intent = parseDirectChatIntent(event.message?.text || "");

    if (intent === "teams") {
      if (hasMultipleTeams) {
        await sendLineReplyMessages(
          replyToken,
          [
            buildTeamPickerFlexMessage({
              teams: activeTeams,
              targetAction: "events",
              appUrl: rootAppUrl,
            }),
          ],
          accessToken
        );
      } else {
        const single = activeTeams[0];
        await sendLineReplyMessages(
          replyToken,
          [
            buildMenuFlexMessage({
              team: single,
              hasMultipleTeams: false,
              appUrl: buildLiffAppUrl(env, "/schedule", single.id),
            }),
          ],
          accessToken
        );
      }
      return;
    }

    if (intent === "attendance" || intent === "unanswered") {
      if (hasMultipleTeams) {
        await sendLineReplyMessages(
          replyToken,
          [
            buildTeamPickerFlexMessage({
              teams: activeTeams,
              targetAction: intent === "unanswered" ? "unanswered" : "events",
              appUrl: rootAppUrl,
            }),
          ],
          accessToken
        );
        return;
      }

      const team = activeTeams[0];
      const scheduleUrl = buildLiffAppUrl(env, "/schedule", team.id);
      const snapshot = await loadDirectChatTeamSnapshot({
        d1: env.DB,
        team,
        candidateUserIds,
        now,
      });
      if (!snapshot) return;

      const msg =
        intent === "unanswered"
          ? buildUnansweredSummaryMessage({
              snapshot,
              hasMultipleTeams: false,
              scheduleUrl,
            })
          : buildUpcomingEventsCarouselMessage({
              snapshot,
              hasMultipleTeams: false,
              scheduleUrl,
            });
      await sendLineReplyMessages(replyToken, [msg], accessToken);
      return;
    }

    // menu または unknown
    const primaryTeam = activeTeams[0];
    await sendLineReplyMessages(
      replyToken,
      [
        buildMenuFlexMessage({
          team: primaryTeam,
          hasMultipleTeams,
          appUrl: buildLiffAppUrl(env, "/schedule", primaryTeam.id),
          isFallback: intent === "unknown",
        }),
      ],
      accessToken
    );
  }
}
