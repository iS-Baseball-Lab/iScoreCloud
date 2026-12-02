// filepath: src/lib/line/chat-bot-shared.ts
/* 💡 iScoreCloud LINE公式アカウント 1対1トークチャットボット 共通型・ユーティリティ・Flexプリミティブ */

import {
  type AttendanceGroupKey,
  type EventGroupAttendanceMap,
  type GroupStatusConfigSummary,
  type GroupStatusLabelItem,
  type NormalizedAttendanceBucket,
} from "@/lib/liff/group-attendance";
import type { WorkerEnv } from "@/types/api";

export const JST_OFFSET_MS = 9 * 3600_000;
export const MAX_CAROUSEL_EVENTS = 5;
export const MAX_LINE_POSTBACK_BYTES = 300;

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// A-3 ソリッドカラー定数（LINE Flex 用）
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
export const COLOR_DARK_CAP = "#0F172A";
export const COLOR_DARK_TEXT = "#F8FAFC";
export const COLOR_DARK_SUB = "#CBD5E1";
export const COLOR_LINE_GREEN = "#06C755";
export const COLOR_PRIMARY = "#2563EB";
export const COLOR_TEAL = "#0D9488";
export const COLOR_ABSENT = "#DC2626";
export const COLOR_AMBER = "#D97706";
export const COLOR_SLATE_BTN = "#475569";
export const COLOR_GOOGLE_BLUE = "#1A73E8";
export const COLOR_YOUTUBE_RED = "#FF0000";
export const COLOR_SURFACE = "#F1F5F9";
export const COLOR_BORDER = "#CBD5E1";
export const COLOR_TEXT = "#0F172A";
export const COLOR_MUTED = "#64748B";

// ミニアプリ（出欠表・スケジュール）共通の出欠ステータスカラー
export const COLOR_STATUS_DUTY = "#EF4444"; // bg-red-500（◎ 出席・当番）
export const COLOR_STATUS_HELP = "#2563EB"; // bg-blue-600（○ ヘルプ）
export const COLOR_STATUS_SETUP = "#F59E0B"; // bg-amber-500（▲ 設営撤収）
export const COLOR_STATUS_GAME = "#059669"; // bg-emerald-600（△ 試合のみ）
export const COLOR_STATUS_ABSENT = "#475569"; // bg-slate-600（× 欠席）
export const COLOR_STATUS_PENDING = "#64748B"; // slate-500（－・⏳ 未回答）

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 型定義
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export type DirectChatIntent =
  | "weekend"
  | "attendance"
  | "unanswered"
  | "carpool"
  | "matches"
  | "duty"
  | "notices"
  | "venues"
  | "fees"
  | "stats"
  | "special_events"
  | "faq_rules"
  | "teams"
  | "menu"
  | "unknown";

export type TeamScopedMenuAction =
  | "weekend"
  | "events"
  | "unanswered"
  | "carpool"
  | "matches"
  | "duty"
  | "notices"
  | "venues"
  | "fees"
  | "stats"
  | "special_events"
  | "faq_rules"
  | "menu";

export type ChatAttendanceStatusValue =
  | "duty"
  | "help"
  | "setup"
  | "game"
  | "absent"
  | "pending";

export type ChatPostbackAction =
  | { action: "weekend"; teamId: string }
  | { action: "events"; teamId: string }
  | { action: "unanswered"; teamId: string }
  | { action: "carpool"; teamId: string }
  | { action: "matches"; teamId: string }
  | { action: "duty"; teamId: string }
  | { action: "notices"; teamId: string }
  | { action: "notice_ack"; teamId: string; noticeId: string }
  | { action: "venues"; teamId: string }
  | { action: "fees"; teamId: string }
  | { action: "stats"; teamId: string }
  | { action: "special_events"; teamId: string }
  | { action: "faq_rules"; teamId: string; query?: string }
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
  | {
      action: "switch_team";
      teamId: string;
      nextAction?: TeamScopedMenuAction;
    }
  | { action: "teams" }
  | { action: "menu"; teamId?: string };

export interface ActiveTeamSummary {
  id: string;
  teamName: string;
  orgName: string | null;
  organizationId: string | null;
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
  needsSnack?: boolean;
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
  // 制御文字（改行・タブ以外）を除去して LINE Flex 400 エラーを防止
  const cleaned = (raw ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

export function truncateLabel(raw: string, maxLen: number): string {
  const clean = safeFlexText(raw, "");
  if (clean.length <= maxLen) return clean;
  if (maxLen <= 1) return clean.slice(0, maxLen);
  return `${clean.slice(0, maxLen - 1)}…`;
}

export function formatNameList(names: string[], limit = 18): string {
  if (names.length === 0) return "なし";
  if (names.length <= limit) return names.join("・");
  return `${names.slice(0, limit).join("・")} ほか${names.length - limit}名`;
}

export function sanitizeHttpsUri(raw: string | null | undefined): string | null {
  const trimmed = (raw || "").trim();
  if (!trimmed) return null;
  if (/^https:\/\//i.test(trimmed)) return trimmed;
  return null;
}

export function buildGoogleMapsSearchUrl(query: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    query.trim()
  )}`;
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

/**
 * 出欠ステータスごとのボタン背景色（ミニアプリの出欠表・スケジュールと完全一致）
 * - duty  (◎ 出席・当番): bg-red-500 (#EF4444) / 選択中 red-600 (#DC2626)
 * - help  (○ ヘルプ):     bg-blue-600 (#2563EB) / 選択中 blue-700 (#1D4ED8)
 * - setup (▲ 設営撤収):   bg-amber-500 (#F59E0B) / 選択中 amber-600 (#D97706)
 * - game  (△ 試合のみ):   bg-emerald-600 (#059669) / 選択中 emerald-700 (#047857)
 * - absent(× 欠席):       bg-slate-600 (#475569) / 選択中 slate-700 (#334155)
 * - pending(－ 未回答):   slate-500 (#64748B) / 選択中 slate-600 (#475569)
 */
export function resolveAttendanceStatusButtonColor(
  statusId: ChatAttendanceStatusValue,
  isSelected = false
): string {
  switch (statusId) {
    case "duty":
      return isSelected ? "#DC2626" : COLOR_STATUS_DUTY;
    case "help":
      return isSelected ? "#1D4ED8" : COLOR_STATUS_HELP;
    case "setup":
      return isSelected ? "#D97706" : COLOR_STATUS_SETUP;
    case "game":
      return isSelected ? "#047857" : COLOR_STATUS_GAME;
    case "absent":
      return isSelected ? "#334155" : COLOR_STATUS_ABSENT;
    default:
      return isSelected ? "#475569" : COLOR_STATUS_PENDING;
  }
}

/**
 * 白/淡色背景上で読みやすい出欠ステータス文字色（ミニアプリと同じ色相）
 */
export function resolveAttendanceStatusTextColor(
  statusId: ChatAttendanceStatusValue
): string {
  switch (statusId) {
    case "duty":
      return "#DC2626";
    case "help":
      return COLOR_STATUS_HELP;
    case "setup":
      return "#D97706";
    case "game":
      return COLOR_STATUS_GAME;
    case "absent":
      return COLOR_STATUS_ABSENT;
    default:
      return COLOR_STATUS_PENDING;
  }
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
  teamId?: string | null,
  extraParams?: Record<string, string>
): string {
  const cleanSub = subPath
    ? subPath.startsWith("/")
      ? subPath
      : `/${subPath}`
    : "";
  const search = new URLSearchParams();
  if (teamId && teamId.trim()) {
    search.set("teamId", teamId.trim());
  }
  if (extraParams) {
    for (const [k, v] of Object.entries(extraParams)) {
      if (v && v.trim()) search.set(k, v.trim());
    }
  }
  const query = search.toString() ? `?${search.toString()}` : "";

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
// キーワード判定（全14インテント・優先順位整理済み）
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export function parseDirectChatIntent(rawText: string): DirectChatIntent {
  const normalized = (rawText || "")
    .normalize("NFKC")
    .trim()
    .toLowerCase();

  if (!normalized) return "menu";

  // 1. 未回答チェック
  if (/(未回答|未入力|未提出|リマインド|誰が未|まだの人)/.test(normalized)) {
    return "unanswered";
  }

  // 2. 配車確認
  if (/(配車|何号車|号車|道具車|車出し|乗合|乗り合い|送迎|^車$)/.test(normalized)) {
    return "carpool";
  }

  // 3. 集金・会費
  if (/(集金|会費|部費|月謝|未払い|支払い|支払|入金|お金)/.test(normalized)) {
    return "fees";
  }

  // 4. お知らせ・未読連絡
  if (/(お知らせ|連絡|掲示板|回覧|未読|未確認)/.test(normalized)) {
    return "notices";
  }

  // 5. 球場・駐車場・Googleマップ
  if (/(球場|グラウンド|グランド|地図|マップ|駐車場|駐車|アクセス|スパイク)/.test(normalized)) {
    return "venues";
  }

  // 6. 個人成績
  if (/(成績|打率|防御率|スタッツ|ヒット|本塁打|ホームラン|打点|出塁率)/.test(normalized)) {
    return "stats";
  }

  // 7. 当番・役割担当
  if (/(当番|役割|審判|スコアラー|担当|ブザー|アナウンス|動画撮影|bso)/.test(normalized)) {
    return "duty";
  }

  // 8. 特別イベント・懇親会・合宿
  if (/(イベント|合宿|懇親会|忘年会|新年会|卒団|親子レク|アンケート|打ち上げ)/.test(normalized)) {
    return "special_events";
  }

  // 9. ルール・FAQ検索
  if (/(ルール|faq|よくある質問|規定|規約|雨天|雨|中止|持ち物|服装|ユニフォーム|マナー)/.test(normalized)) {
    return "faq_rules";
  }

  // 10. 試合結果・試合予定（明示的に「出欠」を含む場合は出欠確認を優先）
  if (/(試合|結果|スコア|戦績|勝敗|ライブ|速報)/.test(normalized) && !/出欠/.test(normalized)) {
    return "matches";
  }

  // 11. チーム切替
  if (/(チーム切替|チーム変更|チーム選択|チーム一覧|チームを変|チームを切|^チーム$)/.test(normalized)) {
    return "teams";
  }

  // 12. メニュー・ヘルプ
  if (/(メニュー|ヘルプ|^help$|使い方|ガイド|スタート|はじめ|\?|？)/.test(normalized)) {
    return "menu";
  }

  // 13. 今週末まとめ・当日しおり
  if (/(今週末|週末|明日|今日|まとめ|しおり|当日)/.test(normalized)) {
    // 「今週末の出欠確認」など明示的に出欠・回答を含む場合は出欠回答画面を優先
    if (/(出欠|出席|欠席|回答)/.test(normalized)) {
      return "attendance";
    }
    return "weekend";
  }

  // 14. 出欠・予定確認＆回答
  if (/(出欠|出席|欠席|予定|スケジュール|今週|来週|次回|次の予定|回答|参加|不参加)/.test(normalized)) {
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
    case "weekend":
      params.set("a", "wk");
      params.set("t", payload.teamId);
      break;
    case "events":
      params.set("a", "ev");
      params.set("t", payload.teamId);
      break;
    case "unanswered":
      params.set("a", "un");
      params.set("t", payload.teamId);
      break;
    case "carpool":
      params.set("a", "cp");
      params.set("t", payload.teamId);
      break;
    case "matches":
      params.set("a", "mt");
      params.set("t", payload.teamId);
      break;
    case "duty":
      params.set("a", "du");
      params.set("t", payload.teamId);
      break;
    case "notices":
      params.set("a", "nt");
      params.set("t", payload.teamId);
      break;
    case "notice_ack":
      params.set("a", "na");
      params.set("t", payload.teamId);
      params.set("n", payload.noticeId);
      break;
    case "venues":
      params.set("a", "vn");
      params.set("t", payload.teamId);
      break;
    case "fees":
      params.set("a", "fe");
      params.set("t", payload.teamId);
      break;
    case "stats":
      params.set("a", "sr");
      params.set("t", payload.teamId);
      break;
    case "special_events":
      params.set("a", "sp");
      params.set("t", payload.teamId);
      break;
    case "faq_rules":
      params.set("a", "fq");
      params.set("t", payload.teamId);
      if (payload.query && payload.query.trim()) {
        params.set("q", payload.query.trim().slice(0, 24));
      }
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
    case "switch_team": {
      params.set("a", "sw");
      params.set("t", payload.teamId);
      if (payload.nextAction) {
        const code = MENU_ACTION_TO_SHORT_CODE[payload.nextAction];
        if (code) params.set("nx", code);
      }
      break;
    }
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

const MENU_ACTION_TO_SHORT_CODE: Record<TeamScopedMenuAction, string> = {
  weekend: "wk",
  events: "ev",
  unanswered: "un",
  carpool: "cp",
  matches: "mt",
  duty: "du",
  notices: "nt",
  venues: "vn",
  fees: "fe",
  stats: "sr",
  special_events: "sp",
  faq_rules: "fq",
  menu: "mn",
};

const SHORT_CODE_TO_MENU_ACTION: Record<string, TeamScopedMenuAction> = {
  wk: "weekend",
  ev: "events",
  un: "unanswered",
  cp: "carpool",
  mt: "matches",
  du: "duty",
  nt: "notices",
  vn: "venues",
  fe: "fees",
  sr: "stats",
  sp: "special_events",
  fq: "faq_rules",
  mn: "menu",
};

export function decodeChatPostback(raw: string): ChatPostbackAction | null {
  if (!raw || raw.length > MAX_LINE_POSTBACK_BYTES) return null;
  try {
    const params = new URLSearchParams(raw);
    const a = (params.get("a") || "").trim();
    const t = (params.get("t") || "").trim();
    const e = (params.get("e") || "").trim();

    switch (a) {
      case "wk":
        return t ? { action: "weekend", teamId: t } : null;
      case "ev":
        return t ? { action: "events", teamId: t } : null;
      case "un":
        return t ? { action: "unanswered", teamId: t } : null;
      case "cp":
        return t ? { action: "carpool", teamId: t } : null;
      case "mt":
        return t ? { action: "matches", teamId: t } : null;
      case "du":
        return t ? { action: "duty", teamId: t } : null;
      case "nt":
        return t ? { action: "notices", teamId: t } : null;
      case "na": {
        const n = (params.get("n") || "").trim();
        return t && n ? { action: "notice_ack", teamId: t, noticeId: n } : null;
      }
      case "vn":
        return t ? { action: "venues", teamId: t } : null;
      case "fe":
        return t ? { action: "fees", teamId: t } : null;
      case "sr":
        return t ? { action: "stats", teamId: t } : null;
      case "sp":
        return t ? { action: "special_events", teamId: t } : null;
      case "fq": {
        if (!t) return null;
        const q = (params.get("q") || "").trim();
        return q
          ? { action: "faq_rules", teamId: t, query: q }
          : { action: "faq_rules", teamId: t };
      }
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
      case "sw": {
        if (!t) return null;
        const nxCode = (params.get("nx") || "").trim();
        const nextAction = nxCode ? SHORT_CODE_TO_MENU_ACTION[nxCode] : undefined;
        return nextAction
          ? { action: "switch_team", teamId: t, nextAction }
          : { action: "switch_team", teamId: t };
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
// Quick Reply ビルダー（最大13個まで・横スクロールで全主要機能に1タップ）
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export function buildStandardQuickReply(params: {
  teamId?: string | null;
  hasMultipleTeams?: boolean;
}): LineQuickReply {
  const tid = params.teamId || null;
  const makeItem = (
    label: string,
    action: TeamScopedMenuAction,
    fallbackText: string
  ): LineQuickReplyItem => ({
    type: "action",
    action: tid
      ? {
          type: "postback",
          label: truncateLabel(label, 20),
          data: encodeChatPostback({ action, teamId: tid }),
          displayText: fallbackText,
        }
      : {
          type: "message",
          label: truncateLabel(label, 20),
          text: fallbackText,
        },
  });

  const items: LineQuickReplyItem[] = [
    makeItem("🎒 今週末まとめ", "weekend", "今週末まとめ"),
    makeItem("📅 出欠・回答", "events", "出欠"),
    makeItem("🚗 配車", "carpool", "配車"),
    makeItem("⚾ 試合", "matches", "試合"),
    makeItem("🧢 当番", "duty", "当番"),
    makeItem("📢 お知らせ", "notices", "お知らせ"),
    makeItem("🏟️ 球場", "venues", "球場"),
    makeItem("⏳ 未回答", "unanswered", "未回答"),
    makeItem("💴 集金", "fees", "集金"),
    makeItem("📊 成績", "stats", "成績"),
    makeItem("🎉 イベント", "special_events", "イベント"),
  ];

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

  items.push(makeItem("❓ 全メニュー", "menu", "メニュー"));

  return { items: items.slice(0, 13) };
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 共通 Flex プリミティブ（A-3 ソリッド規格）
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export function buildDarkHeader(params: {
  eyebrow: string;
  title: string;
  subtitle?: string | null;
  accentColor?: string;
}): Record<string, unknown> {
  const accent = params.accentColor || COLOR_PRIMARY;
  const eyebrowColor =
    accent === COLOR_LINE_GREEN
      ? "#4ADE80"
      : accent === COLOR_TEAL
        ? "#5EEAD4"
        : accent === COLOR_AMBER
          ? "#FCD34D"
          : accent === COLOR_ABSENT
            ? "#FDA4AF"
            : "#93C5FD";

  const headerContents: Record<string, unknown>[] = [
    {
      type: "text",
      text: safeFlexText(params.eyebrow),
      size: "xs",
      weight: "bold",
      color: eyebrowColor,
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
      text: safeFlexText(params.subtitle),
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
    contents: headerContents,
  };
}

export function buildAccentBar(color: string): Record<string, unknown> {
  return {
    type: "box",
    layout: "vertical",
    height: "3px",
    backgroundColor: color,
    contents: [],
  };
}

export function buildEmptyFeatureFlexMessage(params: {
  eyebrow: string;
  title: string;
  message: string;
  accentColor?: string;
  ctaLabel: string;
  ctaUrl: string;
  teamId: string;
  hasMultipleTeams: boolean;
}): LineFlexMessage {
  const accent = params.accentColor || COLOR_SLATE_BTN;
  return {
    type: "flex",
    altText: `${params.title}：${truncateLabel(params.message, 80)}`,
    contents: {
      type: "bubble",
      header: buildDarkHeader({
        eyebrow: params.eyebrow,
        title: params.title,
        accentColor: accent,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(accent),
          {
            type: "box",
            layout: "vertical",
            paddingAll: "14px",
            contents: [
              {
                type: "text",
                text: safeFlexText(params.message),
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
              label: truncateLabel(params.ctaLabel, 24),
              uri: params.ctaUrl,
            },
          },
        ],
      },
    },
    quickReply: buildStandardQuickReply({
      teamId: params.teamId,
      hasMultipleTeams: params.hasMultipleTeams,
    }),
  };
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
    return {
      success: false,
      error: "Missing replyToken, accessToken, or messages",
    };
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
