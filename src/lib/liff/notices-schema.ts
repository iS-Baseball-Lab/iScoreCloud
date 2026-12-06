// filepath: src/lib/liff/notices-schema.ts
import {
  buildParentToChildrenMap,
  type RosterParentChildRow,
} from "@/lib/liff/group-attendance";
import {
  resolveEffectivePlayerConditionOnDate,
  type PlayerConditionPeriod,
} from "@/lib/liff/player-condition";
import {
  DEFAULT_ROLE_LABELS,
  parseMemberSubRoles,
  resolveAdultMemberGroupAffiliation,
  type Role,
  type TeamRoleDefinition,
} from "@/lib/roles";
import type { LiffSelectOption } from "@/components/liff/LiffSelect";

function parseSubRolesSafe(raw: string | null | undefined): string[] {
  return parseMemberSubRoles(raw);
}

export type NoticeCategory =
  | "urgent"
  | "schedule"
  | "match"
  | "carpool_duty"
  | "fee_docs"
  | "equipment"
  | "event"
  | "general";

export type NoticeTargetScope =
  | "all"
  | "parents_and_staff"
  | "parents"
  | "staff"
  | "players"
  | "selected";

export type NoticeRecipientGroup = "staff" | "parent" | "player" | "other";

export interface NoticeCategoryMeta {
  id: NoticeCategory;
  label: string;
  shortLabel: string;
  icon: string;
  badgeClass: string;
  capBorderClass: string;
}

export const NOTICE_CATEGORIES: readonly NoticeCategoryMeta[] = [
  {
    id: "urgent",
    label: "緊急・重要連絡",
    shortLabel: "重要連絡",
    icon: "🚨",
    badgeClass:
      "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/35",
    capBorderClass: "border-rose-500",
  },
  {
    id: "schedule",
    label: "予定・時間変更",
    shortLabel: "予定変更",
    icon: "📅",
    badgeClass:
      "bg-teal-500/12 text-teal-700 dark:text-teal-300 border-teal-500/30",
    capBorderClass: "border-teal-500",
  },
  {
    id: "match",
    label: "試合・遠征連絡",
    shortLabel: "試合・遠征",
    icon: "🏆",
    badgeClass: "bg-primary/12 text-primary border-primary/30",
    capBorderClass: "border-primary",
  },
  {
    id: "carpool_duty",
    label: "配車・当番連絡",
    shortLabel: "配車・当番",
    icon: "🚗",
    badgeClass:
      "bg-teal-500/12 text-teal-700 dark:text-teal-300 border-teal-500/30",
    capBorderClass: "border-teal-500",
  },
  {
    id: "fee_docs",
    label: "集金・提出物",
    shortLabel: "集金・提出",
    icon: "💴",
    badgeClass:
      "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
    capBorderClass: "border-emerald-500",
  },
  {
    id: "equipment",
    label: "用具・ユニフォーム",
    shortLabel: "用具・採寸",
    icon: "⚾",
    badgeClass:
      "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35",
    capBorderClass: "border-amber-500",
  },
  {
    id: "event",
    label: "行事・保護者会",
    shortLabel: "行事・総会",
    icon: "🎉",
    badgeClass:
      "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35",
    capBorderClass: "border-amber-500",
  },
  {
    id: "general",
    label: "一般連絡・回覧",
    shortLabel: "回覧連絡",
    icon: "📋",
    badgeClass:
      "bg-slate-500/12 text-slate-700 dark:text-slate-300 border-slate-500/30",
    capBorderClass: "border-amber-500",
  },
] as const;

export const NOTICE_CATEGORY_SELECT_OPTIONS: ReadonlyArray<LiffSelectOption> =
  NOTICE_CATEGORIES.map((c) => ({
    value: c.id,
    label: `${c.icon} ${c.label}`,
    badge: c.shortLabel,
    badgeTone:
      c.id === "urgent"
        ? "rose"
        : c.id === "schedule" || c.id === "carpool_duty"
        ? "teal"
        : c.id === "fee_docs"
        ? "emerald"
        : c.id === "match"
        ? "primary"
        : "amber",
  }));

export interface NoticeTargetScopeMeta {
  id: NoticeTargetScope;
  label: string;
  shortLabel: string;
  description: string;
}

export const NOTICE_TARGET_SCOPES: readonly NoticeTargetScopeMeta[] = [
  {
    id: "all",
    label: "チーム全員",
    shortLabel: "全員",
    description: "指導者・スタッフ・保護者・選手の全メンバー",
  },
  {
    id: "parents_and_staff",
    label: "保護者・指導者・スタッフ",
    shortLabel: "保護者・スタッフ",
    description: "大人メンバー全員（選手個人アカウントを除く）",
  },
  {
    id: "parents",
    label: "保護者のみ",
    shortLabel: "保護者",
    description: "保護者ロールおよびお子様紐付けのあるメンバー",
  },
  {
    id: "staff",
    label: "指導者・スタッフのみ",
    shortLabel: "指導者・スタッフ",
    description: "監督・コーチ・スコアラー・審判・スタッフ",
  },
  {
    id: "players",
    label: "選手・保護者",
    shortLabel: "選手・家庭",
    description: "在籍選手本人および紐付け保護者",
  },
  {
    id: "selected",
    label: "対象メンバーを個別指定",
    shortLabel: "個別指定",
    description: "特定の学年・役員・遠征対象者のみを選択して回覧",
  },
] as const;

export const NOTICE_TARGET_SCOPE_OPTIONS: ReadonlyArray<LiffSelectOption> =
  NOTICE_TARGET_SCOPES.map((s) => ({
    value: s.id,
    label: s.label,
    sublabel: s.description,
    badge: s.shortLabel,
    badgeTone: s.id === "selected" ? "primary" : "slate",
  }));

export interface NoticeQuickTemplate {
  id: string;
  chipLabel: string;
  category: NoticeCategory;
  targetScope: NoticeTargetScope;
  isPinned: boolean;
  title: string;
  content: string;
}

export const NOTICE_QUICK_TEMPLATES: readonly NoticeQuickTemplate[] = [
  {
    id: "rain_change",
    chipLabel: "🌧️ 雨天・予定変更",
    category: "schedule",
    targetScope: "all",
    isPinned: true,
    title: "【重要】天候不良に伴う活動予定・集合時間の変更について",
    content:
      "お疲れ様です。グラウンド状況および天候予報を踏まえ、本日の予定を以下の通り変更いたします。\n\n・変更後の時間：\n・場所：\n・持ち物：室内シューズ・着替え・タオル\n\n内容をご確認のうえ、下の「確認しました」ボタンをタップしてください。",
  },
  {
    id: "tournament_guide",
    chipLabel: "🏆 大会・遠征要項",
    category: "match",
    targetScope: "all",
    isPinned: true,
    title: "公式戦・遠征の大会要項および当日の注意事項",
    content:
      "今週末の試合について、連盟からの大会要項・会場ルールを共有いたします。\n\n・集合時間：\n・ユニフォーム：\n・駐車場台数制限あり（乗り合わせ厳守）\n・添付のPDFまたは案内画像もあわせてご確認ください。",
  },
  {
    id: "doc_submission",
    chipLabel: "📄 提出物・同意書",
    category: "fee_docs",
    targetScope: "parents",
    isPinned: false,
    title: "【提出のお願い】各種申込書・同意書のご確認について",
    content:
      "保護者の皆様へ\n添付の資料をご確認いただき、期限までのご提出・ご対応をお願いいたします。\n\n・提出期限：\n・提出先：\n・ご不明点があればスタッフまでお声がけください。",
  },
  {
    id: "staff_meeting",
    chipLabel: "🧢 スタッフ連絡",
    category: "general",
    targetScope: "staff",
    isPinned: false,
    title: "【指導者・スタッフ】週末の練習メニュー・審判体制の確認",
    content:
      "指導者・スタッフの皆様\n今週末のグラウンド割りおよび指導・審判分担について事前共有いたします。\n\n・重点テーマ：\n・用具準備：\n・審判担当：",
  },
] as const;

export function getNoticeCategoryMeta(
  raw: string | null | undefined
): NoticeCategoryMeta {
  const found = NOTICE_CATEGORIES.find((c) => c.id === raw);
  return found ?? NOTICE_CATEGORIES[NOTICE_CATEGORIES.length - 1];
}

export function normalizeNoticeCategory(raw: unknown): NoticeCategory {
  if (
    typeof raw === "string" &&
    NOTICE_CATEGORIES.some((c) => c.id === raw)
  ) {
    return raw as NoticeCategory;
  }
  return "general";
}

export function getNoticeTargetScopeMeta(
  raw: string | null | undefined
): NoticeTargetScopeMeta {
  const found = NOTICE_TARGET_SCOPES.find((s) => s.id === raw);
  return found ?? NOTICE_TARGET_SCOPES[0];
}

export function normalizeNoticeTargetScope(raw: unknown): NoticeTargetScope {
  if (
    typeof raw === "string" &&
    NOTICE_TARGET_SCOPES.some((s) => s.id === raw)
  ) {
    return raw as NoticeTargetScope;
  }
  return "all";
}

export function normalizeTargetMemberIds(raw: unknown): string[] {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === "string" && raw.trim().startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      arr = [];
    }
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    if (typeof item !== "string") continue;
    const clean = item.trim().slice(0, 96);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 300) break;
  }
  return out;
}

export function sanitizeOptionalIsoDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

export function isNoticeEffectivelyPinned(
  isPinned: boolean | number | null | undefined,
  pinUntilDate: string | null | undefined,
  todayKey: string
): boolean {
  const pinnedFlag = isPinned === true || isPinned === 1;
  if (!pinnedFlag) return false;
  if (pinUntilDate && /^\d{4}-\d{2}-\d{2}$/.test(pinUntilDate)) {
    return pinUntilDate >= todayKey;
  }
  return true;
}

export interface NoticeRecipientItem {
  memberKey: string;
  name: string;
  roleLabel: string;
  group: NoticeRecipientGroup;
  childNames: string[];
  isOnLeave: boolean;
}

export interface NoticeReadStampItem {
  memberKey: string;
  readerName: string;
  group: NoticeRecipientGroup;
  roleLabel: string;
  confirmedAtSec: number;
  confirmedAtLabel: string;
}

export interface NoticeDetailItem {
  id: string;
  teamId: string;
  title: string;
  content: string;
  category: NoticeCategory;
  categoryLabel: string;
  categoryShortLabel: string;
  categoryIcon: string;
  isPinned: boolean;
  isEffectivelyPinned: boolean;
  pinUntilDate: string | null;
  targetScope: NoticeTargetScope;
  targetScopeLabel: string;
  targetScopeShortLabel: string;
  targetMemberIds: string[];
  requireAck: boolean;
  imageUrl: string | null;
  pdfUrl: string | null;
  pdfName: string | null;
  createdByUserId: string | null;
  createdByName: string | null;
  createdAtSec: number;
  updatedAtSec: number;
  createdAtLabel: string;
  isMyTarget: boolean;
  myConfirmed: boolean;
  myConfirmedAtLabel: string | null;
  targetCount: number;
  confirmedCount: number;
  unconfirmedCount: number;
  confirmedRecipients: NoticeReadStampItem[];
  unconfirmedRecipients: NoticeRecipientItem[];
  extraConfirmedStamps: NoticeReadStampItem[];
}

export interface HubPinnedNoticeSummary {
  id: string;
  title: string;
  contentPreview: string;
  category: NoticeCategory;
  categoryShortLabel: string;
  categoryIcon: string;
  targetScopeShortLabel: string;
  pinUntilDate: string | null;
  hasImage: boolean;
  hasPdf: boolean;
  requireAck: boolean;
  isMyTarget: boolean;
  myConfirmed: boolean;
  confirmedCount: number;
  targetCount: number;
  createdAtSec: number;
  createdAtLabel: string;
}

export interface RawNoticeDbRow {
  id: string;
  teamId: string;
  title: string;
  content: string;
  category: string;
  isPinned: boolean | number;
  pinUntilDate: string | null;
  targetScope: string;
  targetMemberIdsJson: string | null;
  requireAck: boolean | number;
  imageUrl: string | null;
  pdfUrl: string | null;
  pdfName: string | null;
  createdByUserId: string | null;
  createdByName: string | null;
  createdAt: Date | number | string | null;
  updatedAt: Date | number | string | null;
}

export interface RawNoticeReadDbRow {
  id: string;
  noticeId: string;
  teamId: string;
  memberId: string;
  userId: string | null;
  readerName: string;
  confirmedAt: Date | number | string | null;
}

export interface NoticeRosterMemberInput {
  id: string;
  userId?: string | null;
  name?: string | null;
  nameKana?: string | null;
  memberType?: string | null;
  role?: string | null;
  subRoles?: string | null;
  status?: string | null;
}

export interface NoticeRosterPlayerInput {
  id: string;
  name?: string | null;
  nameKana?: string | null;
  uniformNumber?: string | null;
  userId?: string | null;
  isActive?: boolean | number | null;
  conditionStatus?: string | null;
  conditionPeriods?: readonly PlayerConditionPeriod[];
}

function normalizePersonName(raw: string | null | undefined): string {
  return (raw || "")
    .replace(/[\s　()（）【】［］\[\]]+/g, "")
    .replace(/(?:さん|様)$/g, "")
    .trim();
}

export function toUnixSeconds(raw: Date | number | string | null | undefined): number {
  if (!raw) return 0;
  if (raw instanceof Date) {
    const ms = raw.getTime();
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return raw > 1e11 ? Math.floor(raw / 1000) : Math.floor(raw);
  }
  if (typeof raw === "string") {
    const num = Number(raw);
    if (Number.isFinite(num) && num > 0) {
      return num > 1e11 ? Math.floor(num / 1000) : Math.floor(num);
    }
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0;
  }
  return 0;
}

export function formatJstShortDateTime(unixSec: number): string {
  if (!unixSec || unixSec <= 0) return "";
  try {
    const parts = new Intl.DateTimeFormat("ja-JP", {
      timeZone: "Asia/Tokyo",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date(unixSec * 1000));
    const m = parts.find((p) => p.type === "month")?.value || "";
    const d = parts.find((p) => p.type === "day")?.value || "";
    const hh = parts.find((p) => p.type === "hour")?.value || "00";
    const mm = parts.find((p) => p.type === "minute")?.value || "00";
    return m && d ? `${m}/${d} ${hh}:${mm}` : "";
  } catch {
    return "";
  }
}

function resolveMemberRoleLabel(
  role: string | null | undefined,
  memberType: string | null | undefined,
  hasChildren: boolean
): string {
  const cleanRole = (role || "").trim().toLowerCase();
  if (cleanRole && cleanRole in DEFAULT_ROLE_LABELS) {
    return DEFAULT_ROLE_LABELS[cleanRole as Role];
  }
  if (memberType === "player") return "選手";
  if (hasChildren) return "保護者";
  return "メンバー";
}

function classifyRecipientGroup(params: {
  role: string | null | undefined;
  subRoles: readonly string[];
  memberType: string | null | undefined;
  name: string;
  hasChildren: boolean;
  roleDefinitions?: ReadonlyArray<TeamRoleDefinition> | null;
}): NoticeRecipientGroup {
  const primary = (params.role || "").trim().toLowerCase();
  if (primary === "viewer") return "other";
  if (params.memberType === "player" || primary === "player") {
    return "player";
  }
  const affiliation = resolveAdultMemberGroupAffiliation({
    role: params.role,
    subRoles: params.subRoles,
    memberType: params.memberType,
    name: params.name,
    hasKids: params.hasChildren,
    roleDefinitions: params.roleDefinitions,
  });
  if (affiliation.primaryGroup === "staff") {
    return "staff";
  }
  if (affiliation.primaryGroup === "parent") {
    if (
      !affiliation.hasAdminRole &&
      primary !== "parent" &&
      affiliation.parentRoleKeys.length === 0 &&
      params.memberType !== "parent" &&
      params.memberType !== "mother" &&
      !params.hasChildren &&
      !/(?:父|母|パパ|ママ|保護者)/.test(params.name)
    ) {
      return "other";
    }
    return "parent";
  }
  return "other";
}

export function buildTeamNoticeRecipients(params: {
  teamMembers: readonly NoticeRosterMemberInput[];
  players: readonly NoticeRosterPlayerInput[];
  relations: readonly RosterParentChildRow[];
  candidateUserIds: readonly string[];
  callerPrimaryUserId?: string;
  callerUserName?: string;
  todayKey: string;
  roleDefinitions?: ReadonlyArray<TeamRoleDefinition> | null;
}): {
  recipients: NoticeRecipientItem[];
  myRecipientKey: string | null;
  myDisplayName: string;
} {
  const activeMembers = params.teamMembers.filter(
    (m) =>
      (m.status === "active" || !m.status) &&
      (m.role || "").toLowerCase() !== "viewer" &&
      Boolean(m.name?.trim())
  );

  const activePlayers = params.players.filter(
    (p) => p.isActive !== false && p.isActive !== 0 && Boolean(p.name?.trim())
  );

  const playerById = new Map(activePlayers.map((p) => [p.id, p]));
  const playerOnLeaveMap = new Map<string, boolean>();
  for (const p of activePlayers) {
    const eff = resolveEffectivePlayerConditionOnDate({
      conditionPeriods: p.conditionPeriods || [],
      fallbackStatus: p.conditionStatus,
      dateKey: params.todayKey,
      todayKey: params.todayKey,
    });
    playerOnLeaveMap.set(p.id, eff.status === "on_leave");
  }

  const parentToChildren = buildParentToChildrenMap({
    players: activePlayers.map((p) => ({
      id: p.id,
      name: p.name || "",
      isActive: true,
    })),
    teamMembers: activeMembers.map((m) => ({
      id: m.id,
      userId: m.userId || null,
      name: m.name || "",
      memberType: m.memberType || null,
      role: m.role || null,
      subRoles: m.subRoles || null,
      status: m.status || "active",
    })),
    relations: params.relations,
  });

  const recipients: NoticeRecipientItem[] = [];
  const representedPlayerUserIds = new Set<string>();
  const representedPlayerNames = new Set<string>();

  for (const m of activeMembers) {
    const subRoles = parseSubRolesSafe(m.subRoles);
    const linkedChildIds = parentToChildren.get(m.id) || [];
    const childNames: string[] = [];
    let activeChildCount = 0;
    let onLeaveChildCount = 0;

    for (const cid of linkedChildIds) {
      const pl = playerById.get(cid);
      if (!pl || !pl.name) continue;
      childNames.push(pl.name.trim());
      if (playerOnLeaveMap.get(cid)) {
        onLeaveChildCount += 1;
      } else {
        activeChildCount += 1;
      }
    }

    const group = classifyRecipientGroup({
      role: m.role,
      subRoles,
      memberType: m.memberType,
      name: m.name || "",
      hasChildren: childNames.length > 0,
      roleDefinitions: params.roleDefinitions,
    });

    // 紐づくお子様が全員休部中の保護者（指導者兼務を除く）は休部中扱いとして未確認母数から除外
    let isOnLeave = false;
    if (group === "parent" && onLeaveChildCount > 0 && activeChildCount === 0) {
      isOnLeave = true;
    } else if (group === "player") {
      const matchedPl = activePlayers.find(
        (p) =>
          (m.userId && p.userId === m.userId) ||
          normalizePersonName(p.name) === normalizePersonName(m.name)
      );
      if (matchedPl && playerOnLeaveMap.get(matchedPl.id)) {
        isOnLeave = true;
      }
    }

    if (group === "player") {
      if (m.userId) representedPlayerUserIds.add(m.userId);
      representedPlayerNames.add(normalizePersonName(m.name));
    }

    recipients.push({
      memberKey: m.id,
      name: (m.name || "メンバー").trim(),
      roleLabel: resolveMemberRoleLabel(m.role, m.memberType, childNames.length > 0),
      group,
      childNames,
      isOnLeave,
    });
  }

  // 本人LINEアカウントが紐づいている選手で team_members に未登録の場合は選手本人枠を補完
  for (const p of activePlayers) {
    if (!p.userId || representedPlayerUserIds.has(p.userId)) continue;
    if (representedPlayerNames.has(normalizePersonName(p.name))) continue;
    recipients.push({
      memberKey: `player:${p.id}`,
      name: (p.name || "選手").trim(),
      roleLabel: p.uniformNumber ? `選手 #${p.uniformNumber}` : "選手",
      group: "player",
      childNames: [],
      isOnLeave: Boolean(playerOnLeaveMap.get(p.id)),
    });
  }

  const groupOrder: Record<NoticeRecipientGroup, number> = {
    staff: 0,
    parent: 1,
    player: 2,
    other: 3,
  };
  recipients.sort((a, b) => {
    if (a.isOnLeave !== b.isOnLeave) return a.isOnLeave ? 1 : -1;
    const gDiff = groupOrder[a.group] - groupOrder[b.group];
    if (gDiff !== 0) return gDiff;
    return a.name.localeCompare(b.name, "ja");
  });

  // 呼び出し元ユーザーの本人 memberKey を解決
  const candidateSet = new Set(params.candidateUserIds.filter(Boolean));
  if (params.callerPrimaryUserId) {
    candidateSet.add(params.callerPrimaryUserId);
  }

  let myRecipientKey: string | null = null;
  let myDisplayName = (params.callerUserName || "").trim() || "メンバー";

  if (candidateSet.size > 0) {
    const matchedMembers = activeMembers.filter(
      (m) => m.userId && candidateSet.has(m.userId)
    );
    const canonical =
      matchedMembers.find((m) => !m.id.startsWith("tm_")) || matchedMembers[0];
    if (canonical) {
      myRecipientKey = canonical.id;
      myDisplayName = (canonical.name || myDisplayName).trim();
    } else {
      const matchedPlayer = activePlayers.find(
        (p) => p.userId && candidateSet.has(p.userId)
      );
      if (matchedPlayer) {
        myRecipientKey = `player:${matchedPlayer.id}`;
        myDisplayName = (matchedPlayer.name || myDisplayName).trim();
      }
    }
  }

  if (!myRecipientKey && params.callerUserName) {
    const normCaller = normalizePersonName(params.callerUserName);
    if (normCaller.length >= 2) {
      const exactMatches = activeMembers.filter(
        (m) => normalizePersonName(m.name) === normCaller
      );
      if (exactMatches.length === 1) {
        myRecipientKey = exactMatches[0].id;
        myDisplayName = (exactMatches[0].name || myDisplayName).trim();
      }
    }
  }

  if (!myRecipientKey && params.callerPrimaryUserId) {
    myRecipientKey = `user:${params.callerPrimaryUserId}`;
  }

  return {
    recipients,
    myRecipientKey,
    myDisplayName,
  };
}

export function isRecipientInTargetScope(
  recipient: NoticeRecipientItem,
  targetScope: NoticeTargetScope,
  selectedSet: ReadonlySet<string>
): boolean {
  switch (targetScope) {
    case "all":
      return true;
    case "parents_and_staff":
      return (
        recipient.group === "staff" ||
        recipient.group === "parent" ||
        recipient.group === "other"
      );
    case "parents":
      return recipient.group === "parent" || recipient.childNames.length > 0;
    case "staff":
      return recipient.group === "staff";
    case "players":
      return (
        recipient.group === "player" ||
        recipient.group === "parent" ||
        recipient.childNames.length > 0
      );
    case "selected":
      return selectedSet.has(recipient.memberKey);
    default:
      return true;
  }
}

export function buildNoticeDetailItemsFromRaw(params: {
  noticeRows: readonly RawNoticeDbRow[];
  readRows: readonly RawNoticeReadDbRow[];
  recipients: readonly NoticeRecipientItem[];
  myRecipientKey: string | null;
  candidateUserIds?: readonly string[];
  todayKey: string;
}): NoticeDetailItem[] {
  const recipientByKey = new Map(
    params.recipients.map((r) => [r.memberKey, r])
  );
  const candidateSet = new Set((params.candidateUserIds || []).filter(Boolean));

  const readsByNoticeId = new Map<string, RawNoticeReadDbRow[]>();
  for (const r of params.readRows) {
    const list = readsByNoticeId.get(r.noticeId) || [];
    list.push(r);
    readsByNoticeId.set(r.noticeId, list);
  }

  const items: NoticeDetailItem[] = params.noticeRows.map((row) => {
    const category = normalizeNoticeCategory(row.category);
    const catMeta = getNoticeCategoryMeta(category);
    const targetScope = normalizeNoticeTargetScope(row.targetScope);
    const scopeMeta = getNoticeTargetScopeMeta(targetScope);
    const targetMemberIds = normalizeTargetMemberIds(row.targetMemberIdsJson);
    const selectedSet = new Set(targetMemberIds);
    const isPinned = row.isPinned === true || row.isPinned === 1;
    const pinUntilDate = sanitizeOptionalIsoDate(row.pinUntilDate);
    const isEffectivelyPinned = isNoticeEffectivelyPinned(
      isPinned,
      pinUntilDate,
      params.todayKey
    );
    const requireAck =
      row.requireAck === undefined || row.requireAck === null
        ? true
        : row.requireAck === true || row.requireAck === 1;

    const createdAtSec = toUnixSeconds(row.createdAt);
    const updatedAtSec = toUnixSeconds(row.updatedAt) || createdAtSec;

    // 対象メンバー（休部中メンバーは未確認母数から除外。ただし個別指定で明示選択された場合は含める）
    const targetRecipients = params.recipients.filter((rec) => {
      if (!isRecipientInTargetScope(rec, targetScope, selectedSet)) {
        return false;
      }
      if (rec.isOnLeave && targetScope !== "selected") {
        return false;
      }
      return true;
    });
    const targetKeySet = new Set(targetRecipients.map((r) => r.memberKey));

    const noticeReads = readsByNoticeId.get(row.id) || [];
    const readByMemberKey = new Map<string, RawNoticeReadDbRow>();
    for (const rd of noticeReads) {
      const existing = readByMemberKey.get(rd.memberId);
      if (
        !existing ||
        toUnixSeconds(rd.confirmedAt) >= toUnixSeconds(existing.confirmedAt)
      ) {
        readByMemberKey.set(rd.memberId, rd);
      }
    }

    const confirmedRecipients: NoticeReadStampItem[] = [];
    const unconfirmedRecipients: NoticeRecipientItem[] = [];

    for (const target of targetRecipients) {
      const readRow = readByMemberKey.get(target.memberKey);
      if (readRow) {
        const sec = toUnixSeconds(readRow.confirmedAt);
        confirmedRecipients.push({
          memberKey: target.memberKey,
          readerName: target.name || readRow.readerName,
          group: target.group,
          roleLabel: target.roleLabel,
          confirmedAtSec: sec,
          confirmedAtLabel: formatJstShortDateTime(sec),
        });
      } else {
        unconfirmedRecipients.push(target);
      }
    }

    confirmedRecipients.sort((a, b) => b.confirmedAtSec - a.confirmedAtSec);

    // 対象外や user:* キーから確認スタンプを押したメンバーも漏れなく表示
    const extraConfirmedStamps: NoticeReadStampItem[] = [];
    for (const [mKey, rd] of readByMemberKey.entries()) {
      if (targetKeySet.has(mKey)) continue;
      const known = recipientByKey.get(mKey);
      const sec = toUnixSeconds(rd.confirmedAt);
      extraConfirmedStamps.push({
        memberKey: mKey,
        readerName: known?.name || rd.readerName || "メンバー",
        group: known?.group || "other",
        roleLabel: known?.roleLabel || "確認済",
        confirmedAtSec: sec,
        confirmedAtLabel: formatJstShortDateTime(sec),
      });
    }
    extraConfirmedStamps.sort((a, b) => b.confirmedAtSec - a.confirmedAtSec);

    const myDirectRead =
      (params.myRecipientKey ? readByMemberKey.get(params.myRecipientKey) : undefined) ||
      noticeReads.find((r) => Boolean(r.userId && candidateSet.has(r.userId)));

    const myConfirmed = Boolean(myDirectRead);
    const myConfirmedSec = myDirectRead ? toUnixSeconds(myDirectRead.confirmedAt) : 0;

    const myRecipientObj = params.myRecipientKey
      ? recipientByKey.get(params.myRecipientKey)
      : undefined;
    const isMyTarget = myRecipientObj
      ? isRecipientInTargetScope(myRecipientObj, targetScope, selectedSet) &&
        (!myRecipientObj.isOnLeave || targetScope === "selected")
      : targetScope === "all" || targetScope === "parents_and_staff";

    return {
      id: row.id,
      teamId: row.teamId,
      title: row.title,
      content: row.content,
      category,
      categoryLabel: catMeta.label,
      categoryShortLabel: catMeta.shortLabel,
      categoryIcon: catMeta.icon,
      isPinned,
      isEffectivelyPinned,
      pinUntilDate,
      targetScope,
      targetScopeLabel: scopeMeta.label,
      targetScopeShortLabel: scopeMeta.shortLabel,
      targetMemberIds,
      requireAck,
      imageUrl: row.imageUrl || null,
      pdfUrl: row.pdfUrl || null,
      pdfName: row.pdfName || null,
      createdByUserId: row.createdByUserId || null,
      createdByName: row.createdByName || null,
      createdAtSec,
      updatedAtSec,
      createdAtLabel: formatJstShortDateTime(createdAtSec),
      isMyTarget,
      myConfirmed,
      myConfirmedAtLabel: myConfirmedSec ? formatJstShortDateTime(myConfirmedSec) : null,
      targetCount: targetRecipients.length,
      confirmedCount: confirmedRecipients.length,
      unconfirmedCount: unconfirmedRecipients.length,
      confirmedRecipients,
      unconfirmedRecipients,
      extraConfirmedStamps,
    };
  });

  items.sort((a, b) => {
    if (a.isEffectivelyPinned !== b.isEffectivelyPinned) {
      return a.isEffectivelyPinned ? -1 : 1;
    }
    if (b.createdAtSec !== a.createdAtSec) {
      return b.createdAtSec - a.createdAtSec;
    }
    return a.id.localeCompare(b.id);
  });

  return items;
}

export function toHubPinnedNoticeSummaries(
  notices: readonly NoticeDetailItem[],
  maxItems = 5
): HubPinnedNoticeSummary[] {
  return notices
    .filter((n) => n.isEffectivelyPinned)
    .slice(0, maxItems)
    .map((n) => ({
      id: n.id,
      title: n.title,
      contentPreview: n.content.replace(/\s+/g, " ").trim().slice(0, 90),
      category: n.category,
      categoryShortLabel: n.categoryShortLabel,
      categoryIcon: n.categoryIcon,
      targetScopeShortLabel: n.targetScopeShortLabel,
      pinUntilDate: n.pinUntilDate,
      hasImage: Boolean(n.imageUrl),
      hasPdf: Boolean(n.pdfUrl),
      requireAck: n.requireAck,
      isMyTarget: n.isMyTarget,
      myConfirmed: n.myConfirmed,
      confirmedCount: n.confirmedCount,
      targetCount: n.targetCount,
      createdAtSec: n.createdAtSec,
      createdAtLabel: n.createdAtLabel,
    }));
}

export function buildNoticeLineShareText(
  notice: Pick<
    NoticeDetailItem,
    | "id"
    | "title"
    | "content"
    | "categoryIcon"
    | "categoryLabel"
    | "targetScopeLabel"
    | "isEffectivelyPinned"
    | "requireAck"
    | "imageUrl"
    | "pdfUrl"
    | "pdfName"
  >,
  options?: { teamName?: string; appUrl?: string }
): string {
  const lines: string[] = [];
  const headerPrefix = notice.isEffectivelyPinned ? "📌【重要連絡】" : "📢【お知らせ】";
  if (options?.teamName) {
    lines.push(`${headerPrefix}${options.teamName}`);
  } else {
    lines.push(headerPrefix);
  }
  lines.push(`■ ${notice.title}`);
  lines.push(`区分：${notice.categoryIcon} ${notice.categoryLabel}（対象：${notice.targetScopeLabel}）`);
  lines.push("");
  lines.push(notice.content.trim());

  if (notice.pdfUrl || notice.imageUrl) {
    lines.push("");
    if (notice.pdfUrl) {
      lines.push(`📄 添付PDF：${notice.pdfName || "添付資料.pdf"}`);
    }
    if (notice.imageUrl) {
      lines.push("🖼️ 添付画像あり（ミニアプリ内で拡大確認できます）");
    }
  }

  if (notice.requireAck) {
    lines.push("");
    lines.push("✅ 内容をご確認後、ミニアプリ内の「確認しました」ボタンを1タップしてください。");
  }
  if (options?.appUrl) {
    lines.push(options.appUrl);
  }
  return lines.join("\n");
}

export function buildNoticeUnconfirmedReminderLineText(
  notice: Pick<
    NoticeDetailItem,
    | "title"
    | "targetScopeLabel"
    | "confirmedCount"
    | "targetCount"
    | "unconfirmedCount"
    | "unconfirmedRecipients"
  >,
  options?: { includeNames?: boolean; appUrl?: string }
): string {
  const lines: string[] = [
    `📢【回覧・ご確認のお願い】`,
    `「${notice.title}」`,
    `現在の確認状況：${notice.confirmedCount} / ${notice.targetCount}名 確認済み（未確認 ${notice.unconfirmedCount}名）`,
  ];

  if (options?.includeNames && notice.unconfirmedRecipients.length > 0) {
    lines.push("");
    lines.push("▼ 未確認の方");
    lines.push(notice.unconfirmedRecipients.map((r) => `・${r.name}`).join("\n"));
  }

  lines.push("");
  lines.push("お手数ですが内容をご確認のうえ、ミニアプリから「確認しました」の1タップをお願いいたします🙇");
  if (options?.appUrl) {
    lines.push(options.appUrl);
  }
  return lines.join("\n");
}

// ==========================================
// 体験デモ（demo-team）用サンプルデータ生成
// ==========================================
export const DEMO_NOTICES_STORAGE_KEY = "iscore_demo_notices_v1";

export function buildDemoNoticesBundle(todayKey = "2026-11-29"): {
  recipients: NoticeRecipientItem[];
  myRecipientKey: string;
  myDisplayName: string;
  notices: NoticeDetailItem[];
  pinnedSummaries: HubPinnedNoticeSummary[];
} {
  const recipients: NoticeRecipientItem[] = [
    {
      memberKey: "demo-m-manager",
      name: "佐藤 監督",
      roleLabel: "監督",
      group: "staff",
      childNames: [],
      isOnLeave: false,
    },
    {
      memberKey: "demo-m-coach1",
      name: "高橋 コーチ",
      roleLabel: "コーチ",
      group: "staff",
      childNames: [],
      isOnLeave: false,
    },
    {
      memberKey: "demo-m-parent1",
      name: "鈴木 母",
      roleLabel: "保護者",
      group: "parent",
      childNames: ["鈴木 翔太"],
      isOnLeave: false,
    },
    {
      memberKey: "demo-m-parent2",
      name: "田中 父",
      roleLabel: "保護者",
      group: "parent",
      childNames: ["田中 蓮"],
      isOnLeave: false,
    },
    {
      memberKey: "demo-m-parent3",
      name: "山本 母",
      roleLabel: "保護者",
      group: "parent",
      childNames: ["山本 陽向"],
      isOnLeave: false,
    },
    {
      memberKey: "demo-m-parent4",
      name: "渡辺 母",
      roleLabel: "保護者",
      group: "parent",
      childNames: ["渡辺 陸"],
      isOnLeave: false,
    },
  ];

  const myRecipientKey = "demo-m-parent1";
  const baseSec = 1795740000;

  const rawNotices: RawNoticeDbRow[] = [
    {
      id: "demo-notice-1",
      teamId: "demo-team",
      title: "【重要】日曜・秋季大会2回戦の集合時間および駐車場制限について",
      content:
        "お疲れ様です！日曜日の秋季大会2回戦につきまして、会場の市民球場は1チームあたり駐車許可証5台までの制限があります。\n\n・集合：07:45 本拠地グラウンド集合（配車乗り合い出発）\n・服装：公式戦セカンドユニフォーム着用\n・ポイントスパイク厳守（金具スパイク不可）\n\n配車表をご確認のうえ、内容を確認された方は下の「確認しました」を1タップしてください。",
      category: "urgent",
      isPinned: true,
      pinUntilDate: null,
      targetScope: "all",
      targetMemberIdsJson: "[]",
      requireAck: true,
      imageUrl: null,
      pdfUrl: null,
      pdfName: null,
      createdByUserId: "demo-u-manager",
      createdByName: "佐藤 監督",
      createdAt: baseSec,
      updatedAt: baseSec,
    },
    {
      id: "demo-notice-2",
      teamId: "demo-team",
      title: "冬用グラウンドコート・練習帽子の追加注文受付について",
      content:
        "保護者の皆様へ\n冬季練習に向けて、チーム指定グラウンドコートおよび練習帽子の追加注文を受け付けます。\n\n・申込期限：今週末 20:00まで\n・代金は「集金・会費台帳」から支払申告いただけます。\n・サイズ目安表をご確認いただき、希望されるご家庭はスタッフまでお知らせください。",
      category: "equipment",
      isPinned: false,
      pinUntilDate: null,
      targetScope: "parents",
      targetMemberIdsJson: "[]",
      requireAck: true,
      imageUrl: null,
      pdfUrl: null,
      pdfName: null,
      createdByUserId: "demo-u-parent-chair",
      createdByName: "事務局・父母会",
      createdAt: baseSec - 86400,
      updatedAt: baseSec - 86400,
    },
  ];

  const rawReads: RawNoticeReadDbRow[] = [
    {
      id: "demo-read-1",
      noticeId: "demo-notice-1",
      teamId: "demo-team",
      memberId: "demo-m-manager",
      userId: "demo-u-manager",
      readerName: "佐藤 監督",
      confirmedAt: baseSec + 300,
    },
    {
      id: "demo-read-2",
      noticeId: "demo-notice-1",
      teamId: "demo-team",
      memberId: "demo-m-coach1",
      userId: "demo-u-coach1",
      readerName: "高橋 コーチ",
      confirmedAt: baseSec + 900,
    },
    {
      id: "demo-read-3",
      noticeId: "demo-notice-1",
      teamId: "demo-team",
      memberId: "demo-m-parent2",
      userId: "demo-u-parent2",
      readerName: "田中 父",
      confirmedAt: baseSec + 1800,
    },
    {
      id: "demo-read-4",
      noticeId: "demo-notice-2",
      teamId: "demo-team",
      memberId: "demo-m-parent1",
      userId: "demo-u-parent1",
      readerName: "鈴木 母",
      confirmedAt: baseSec - 40000,
    },
    {
      id: "demo-read-5",
      noticeId: "demo-notice-2",
      teamId: "demo-team",
      memberId: "demo-m-parent3",
      userId: "demo-u-parent3",
      readerName: "山本 母",
      confirmedAt: baseSec - 36000,
    },
  ];

  const notices = buildNoticeDetailItemsFromRaw({
    noticeRows: rawNotices,
    readRows: rawReads,
    recipients,
    myRecipientKey,
    todayKey,
  });

  return {
    recipients,
    myRecipientKey,
    myDisplayName: "鈴木 母",
    notices,
    pinnedSummaries: toHubPinnedNoticeSummaries(notices),
  };
}
