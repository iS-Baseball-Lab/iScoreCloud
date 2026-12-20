// filepath: src/lib/liff/umpire-schema.ts
import { compareJa } from "@/lib/intl-fast";
import type { MatchDayOps, MatchStaffRoleAssignment } from "@/types/match";
import {
  resolveAdultMemberGroupAffiliation,
  type TeamRoleDefinition,
} from "@/lib/roles";
import { normalizeUnifiedStaffRoles, parseMatchDayOpsJson } from "./match-day-ops";

export type UmpireHubTabId =
  | "positioning"
  | "cheatsheet"
  | "assignments"
  | "skills";

export type UmpireCertificationId =
  | "jsbb_1"
  | "jsbb_2"
  | "jsbb_3"
  | "league_cert"
  | "club_exp"
  | "beginner"
  | "none";

export type UmpirePlateScope = "official" | "practice_only" | "none";

export type UmpireGearId =
  | "shirt"
  | "cap"
  | "indicator"
  | "brush"
  | "ball_bag"
  | "shoes"
  | "mask"
  | "protector"
  | "leg_guards";

export type UmpireCrewSize = 1 | 2 | 3 | 4;

export type UmpirePositionCode =
  | "P"
  | "1B"
  | "2B"
  | "3B"
  | "SUB"
  | "CLINIC";

export type MatchUmpireSlotSource =
  | "my_team"
  | "opponent"
  | "league"
  | "unset";

export type MatchUmpireArrangementMode =
  | "mutual"
  | "team_accompany"
  | "self_all"
  | "league_assigned";

export type UmpireDispatchType =
  | "league_game"
  | "tournament_hq"
  | "exchange_support"
  | "clinic";

export type UmpireDispatchStatus = "scheduled" | "completed" | "cancelled";

export interface UmpireCertificationMeta {
  id: UmpireCertificationId;
  label: string;
  shortLabel: string;
  rank: number;
  badgeTone: "amber" | "primary" | "teal" | "emerald" | "slate";
}

export const UMPIRE_CERTIFICATION_OPTIONS: ReadonlyArray<UmpireCertificationMeta> = [
  {
    id: "jsbb_1",
    label: "公認審判員 1級（JSBB・連盟公認）",
    shortLabel: "公認1級",
    rank: 6,
    badgeTone: "amber",
  },
  {
    id: "jsbb_2",
    label: "公認審判員 2級（JSBB・連盟公認）",
    shortLabel: "公認2級",
    rank: 5,
    badgeTone: "amber",
  },
  {
    id: "jsbb_3",
    label: "公認審判員 3級（JSBB・連盟公認）",
    shortLabel: "公認3級",
    rank: 4,
    badgeTone: "amber",
  },
  {
    id: "league_cert",
    label: "地区・支部連盟 審判講習修了",
    shortLabel: "連盟講習済",
    rank: 3,
    badgeTone: "teal",
  },
  {
    id: "club_exp",
    label: "チーム審判経験あり（資格なし）",
    shortLabel: "経験あり",
    rank: 2,
    badgeTone: "primary",
  },
  {
    id: "beginner",
    label: "初心者・塁審から練習中",
    shortLabel: "練習中",
    rank: 1,
    badgeTone: "emerald",
  },
  {
    id: "none",
    label: "未設定・未経験",
    shortLabel: "未登録",
    rank: 0,
    badgeTone: "slate",
  },
];

export interface UmpirePlateScopeMeta {
  id: UmpirePlateScope;
  label: string;
  shortLabel: string;
}

export const UMPIRE_PLATE_SCOPE_OPTIONS: ReadonlyArray<UmpirePlateScopeMeta> = [
  {
    id: "official",
    label: "公式戦・練習試合とも球審OK",
    shortLabel: "公式球審◎",
  },
  {
    id: "practice_only",
    label: "練習試合・低学年戦なら球審OK",
    shortLabel: "OP球審○",
  },
  {
    id: "none",
    label: "球審は不可（塁審専門・未経験）",
    shortLabel: "塁審のみ",
  },
];

export interface UmpireGearMeta {
  id: UmpireGearId;
  label: string;
  shortLabel: string;
  category: "wear" | "plate_armor";
}

export const UMPIRE_GEAR_OPTIONS: ReadonlyArray<UmpireGearMeta> = [
  { id: "shirt", label: "審判服（連盟シャツ・スラックス）", shortLabel: "審判服", category: "wear" },
  { id: "cap", label: "審判帽", shortLabel: "審判帽", category: "wear" },
  { id: "indicator", label: "インジケーター", shortLabel: "インジケーター", category: "wear" },
  { id: "brush", label: "ハケ（ホームベース用）", shortLabel: "ハケ", category: "wear" },
  { id: "ball_bag", label: "ボール袋", shortLabel: "ボール袋", category: "wear" },
  { id: "shoes", label: "審判靴（黒シューズ）", shortLabel: "審判靴", category: "wear" },
  { id: "mask", label: "球審マスク（SG基準）", shortLabel: "マスク", category: "plate_armor" },
  { id: "protector", label: "インサイドプロテクター", shortLabel: "プロテクター", category: "plate_armor" },
  { id: "leg_guards", label: "球審用レガース", shortLabel: "レガース", category: "plate_armor" },
];

export const UMPIRE_POSITION_META: Readonly<
  Record<
    UmpirePositionCode,
    { code: UmpirePositionCode; label: string; shortLabel: string }
  >
> = {
  P: { code: "P", label: "球審", shortLabel: "球審" },
  "1B": { code: "1B", label: "1塁審", shortLabel: "1塁審" },
  "2B": { code: "2B", label: "2塁審", shortLabel: "2塁審" },
  "3B": { code: "3B", label: "3塁審", shortLabel: "3塁審" },
  SUB: { code: "SUB", label: "控え・予備審", shortLabel: "予備審" },
  CLINIC: { code: "CLINIC", label: "講習受講", shortLabel: "講習" },
};

export const MATCH_ARRANGEMENT_MODE_OPTIONS: ReadonlyArray<{
  id: MatchUmpireArrangementMode;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    id: "mutual",
    label: "相互審判（自チーム＋相手で分担）",
    shortLabel: "相互審判",
    description: "練習試合・交流戦で一般的（例: 後攻が球審、先攻・後攻から塁審各1〜2名）",
  },
  {
    id: "team_accompany",
    label: "公式戦・帯同審判提出",
    shortLabel: "帯同審判",
    description: "大会本部＋両チームから帯同審判（1・3塁審等）を出す形式",
  },
  {
    id: "self_all",
    label: "自チームで全枠担当",
    shortLabel: "自チーム全枠",
    description: "自チーム主催試合・紅白戦など全ポジションを自チームで担当",
  },
  {
    id: "league_assigned",
    label: "連盟・本部派遣のみ（自チーム審判なし）",
    shortLabel: "連盟派遣のみ",
    description: "上部大会等で公認審判員が全枠を担当し、自チームからの審判出しが不要な試合",
  },
];

export const UMPIRE_DISPATCH_TYPE_OPTIONS: ReadonlyArray<{
  id: UmpireDispatchType;
  label: string;
  shortLabel: string;
}> = [
  { id: "league_game", label: "連盟公式戦・他試合派遣", shortLabel: "連盟派遣" },
  { id: "tournament_hq", label: "大会本部・ブロック割当", shortLabel: "本部割当" },
  { id: "exchange_support", label: "交流戦・他チーム応援審判", shortLabel: "応援審判" },
  { id: "clinic", label: "審判講習会・伝達講習", shortLabel: "審判講習" },
];

export const UMPIRE_DISPATCH_STATUS_OPTIONS: ReadonlyArray<{
  id: UmpireDispatchStatus;
  label: string;
}> = [
  { id: "scheduled", label: "派遣予定" },
  { id: "completed", label: "実績確定（完了）" },
  { id: "cancelled", label: "雨天中止・取消" },
];

export const UMPIRE_UNIFORM_PRESETS: readonly string[] = [
  "連盟公式審判服・紺または黒ズボン・黒靴・ハケ・インジケーター必携",
  "審判シャツ（水色/紺）・審判帽・インジケーター・ハケ持参",
  "動きやすい服装（ジャージ/チームポロ可）・運動靴・インジケーター",
  "球審防具一式（チーム共用バッグ持参）＋ハケ・インジケーター",
];

export type UmpireMemberCategoryKey =
  | "staff"
  | "father"
  | "mother"
  | "player"
  | "other";

export type UmpireMemberCategoryOverride = "auto" | UmpireMemberCategoryKey;

export interface UmpireMemberCategoryMeta {
  id: UmpireMemberCategoryKey;
  label: string;
  shortLabel: string;
  emoji: string;
  description: string;
  badgeTone: "primary" | "teal" | "amber" | "emerald" | "slate";
}

export const UMPIRE_MEMBER_CATEGORY_OPTIONS: ReadonlyArray<UmpireMemberCategoryMeta> = [
  {
    id: "staff",
    label: "スタッフ（監督・コーチ・審判等）",
    shortLabel: "スタッフ",
    emoji: "🧢",
    description: "監督・コーチ・審判・スコアラー・スタッフ",
    badgeTone: "primary",
  },
  {
    id: "father",
    label: "父（お父さん保護者）",
    shortLabel: "父",
    emoji: "👨",
    description: "お子様が在籍するお父さん（お父さんコーチも該当）",
    badgeTone: "teal",
  },
  {
    id: "mother",
    label: "母（お母さん保護者）",
    shortLabel: "母",
    emoji: "👩",
    description: "お子様が在籍するお母さん",
    badgeTone: "amber",
  },
  {
    id: "player",
    label: "選手（草野球・学生の選手審判等）",
    shortLabel: "選手",
    emoji: "⚾",
    description: "在籍選手（草野球・中学・高校等の選手審判に対応）",
    badgeTone: "emerald",
  },
  {
    id: "other",
    label: "その他（OB・外部協力者等）",
    shortLabel: "その他",
    emoji: "👤",
    description: "OB・審判協力者など上記以外のメンバー",
    badgeTone: "slate",
  },
];

export const DEFAULT_ENABLED_UMPIRE_SKILL_CATEGORIES: ReadonlyArray<UmpireMemberCategoryKey> =
  ["staff", "father", "other"];

export interface TeamUmpireSettings {
  enabledSkillCategories: UmpireMemberCategoryKey[];
  alwaysIncludeUmpireRole: boolean;
  alwaysIncludeRegisteredSkills: boolean;
}

export interface UmpireAdultMemberSummary {
  id: string;
  name: string;
  nameKana: string;
  memberType: string;
  role: string;
  subRoles?: string[];
  subLabel?: string | null;
  childSummary?: string | null;
  effectiveCategories?: UmpireMemberCategoryKey[];
  primaryCategory?: UmpireMemberCategoryKey;
  hasUmpireRole?: boolean;
  isFatherOrStaff: boolean;
  isMe: boolean;
}

export interface TeamUmpireSkillProfile {
  id: string;
  memberId: string;
  memberName: string;
  memberCategory?: UmpireMemberCategoryOverride;
  certification: UmpireCertificationId;
  canPlate: boolean;
  plateScope: UmpirePlateScope;
  canFirstThird: boolean;
  canSecond: boolean;
  canLeagueDispatch: boolean;
  experienceYears: number | null;
  ownedGear: UmpireGearId[];
  availabilityNote: string;
  updatedAtIso: string | null;
}

export interface MatchUmpireSlot {
  position: "P" | "1B" | "2B" | "3B" | "SUB";
  source: MatchUmpireSlotSource;
  memberId: string | null;
  assigneeName: string;
  note?: string;
}

export interface MatchUmpirePlanItem {
  matchId: string;
  date: string;
  opponent: string;
  matchType: string;
  status: string;
  battingOrder: string;
  tournamentName: string | null;
  venueName: string | null;
  crewSize: UmpireCrewSize;
  arrangementMode: MatchUmpireArrangementMode;
  slots: MatchUmpireSlot[];
  groundRuleMemo: string;
  hasExplicitPlan: boolean;
  fallbackOpsAssignees: string[];
  fallbackOpsNote: string;
  isOpsNone: boolean;
  myTeamAssigneeNames: string[];
  updatedByName: string | null;
}

export interface UmpireDispatchAssignment {
  memberId: string | null;
  memberName: string;
  position: UmpirePositionCode;
  gameCount: number;
  allowanceNote?: string;
}

export interface UmpireDispatchRecordItem {
  id: string;
  dispatchDate: string;
  startTime: string | null;
  endTime: string | null;
  dispatchType: UmpireDispatchType;
  status: UmpireDispatchStatus;
  title: string;
  leagueOrTournament: string;
  venueName: string;
  matchCardText: string;
  crewSize: UmpireCrewSize;
  assignments: UmpireDispatchAssignment[];
  belongingsOrUniform: string;
  importantNotice: string;
  notes: string;
  createdByName: string | null;
  updatedAtIso: string | null;
  canDelete?: boolean;
}

export interface MemberUmpireTrackRecord {
  memberKey: string;
  memberId: string | null;
  memberName: string;
  certification: UmpireCertificationId;
  plateScope: UmpirePlateScope;
  canAnyBase: boolean;
  canLeagueDispatch: boolean;
  hasFullPlateArmor: boolean;
  totalGames: number;
  completedGames: number;
  upcomingGames: number;
  teamMatchGames: number;
  dispatchGames: number;
  plateCount: number;
  baseCount: number;
  clinicCount: number;
  lastAssignedDate: string | null;
}

export interface UmpireHubBundle {
  myMemberId: string | null;
  umpireSettings: TeamUmpireSettings;
  adultMembers: UmpireAdultMemberSummary[];
  skillProfiles: TeamUmpireSkillProfile[];
  matchPlans: MatchUmpirePlanItem[];
  dispatches: UmpireDispatchRecordItem[];
  trackRecords: MemberUmpireTrackRecord[];
}

const VALID_MEMBER_CATEGORIES = new Set<UmpireMemberCategoryKey>(
  UMPIRE_MEMBER_CATEGORY_OPTIONS.map((c) => c.id)
);
const VALID_CERTS = new Set<UmpireCertificationId>(
  UMPIRE_CERTIFICATION_OPTIONS.map((o) => o.id)
);
const VALID_PLATE_SCOPES = new Set<UmpirePlateScope>([
  "official",
  "practice_only",
  "none",
]);
const VALID_GEARS = new Set<UmpireGearId>(UMPIRE_GEAR_OPTIONS.map((g) => g.id));
const VALID_ARRANGEMENT_MODES = new Set<MatchUmpireArrangementMode>([
  "mutual",
  "team_accompany",
  "self_all",
  "league_assigned",
]);
const VALID_SLOT_SOURCES = new Set<MatchUmpireSlotSource>([
  "my_team",
  "opponent",
  "league",
  "unset",
]);
const VALID_DISPATCH_TYPES = new Set<UmpireDispatchType>([
  "league_game",
  "tournament_hq",
  "exchange_support",
  "clinic",
]);
const VALID_DISPATCH_STATUSES = new Set<UmpireDispatchStatus>([
  "scheduled",
  "completed",
  "cancelled",
]);
const VALID_POSITION_CODES = new Set<UmpirePositionCode>([
  "P",
  "1B",
  "2B",
  "3B",
  "SUB",
  "CLINIC",
]);

export function getUmpireMemberCategoryMeta(
  cat: UmpireMemberCategoryKey
): UmpireMemberCategoryMeta {
  return (
    UMPIRE_MEMBER_CATEGORY_OPTIONS.find((c) => c.id === cat) ||
    UMPIRE_MEMBER_CATEGORY_OPTIONS[UMPIRE_MEMBER_CATEGORY_OPTIONS.length - 1]
  );
}

export function normalizeUmpireMemberCategoryOverride(
  raw: unknown
): UmpireMemberCategoryOverride {
  if (
    typeof raw === "string" &&
    VALID_MEMBER_CATEGORIES.has(raw as UmpireMemberCategoryKey)
  ) {
    return raw as UmpireMemberCategoryKey;
  }
  return "auto";
}

export function parseTeamUmpireSettings(raw: unknown): TeamUmpireSettings {
  let obj: Record<string, unknown> | null = null;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  } else if (typeof raw === "string" && raw.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      obj = null;
    }
  }

  let enabledSkillCategories: UmpireMemberCategoryKey[] = [
    ...DEFAULT_ENABLED_UMPIRE_SKILL_CATEGORIES,
  ];
  if (obj && Array.isArray(obj.enabledSkillCategories)) {
    const requested = new Set<UmpireMemberCategoryKey>();
    for (const item of obj.enabledSkillCategories) {
      if (
        typeof item === "string" &&
        VALID_MEMBER_CATEGORIES.has(item as UmpireMemberCategoryKey)
      ) {
        requested.add(item as UmpireMemberCategoryKey);
      }
    }
    if (requested.size > 0) {
      enabledSkillCategories = UMPIRE_MEMBER_CATEGORY_OPTIONS.map(
        (c) => c.id
      ).filter((id) => requested.has(id));
    }
  }

  return {
    enabledSkillCategories,
    alwaysIncludeUmpireRole:
      obj && typeof obj.alwaysIncludeUmpireRole === "boolean"
        ? obj.alwaysIncludeUmpireRole
        : true,
    alwaysIncludeRegisteredSkills:
      obj && typeof obj.alwaysIncludeRegisteredSkills === "boolean"
        ? obj.alwaysIncludeRegisteredSkills
        : true,
  };
}

export function serializeTeamUmpireSettings(
  settings: Partial<TeamUmpireSettings> | null | undefined
): string {
  return JSON.stringify(parseTeamUmpireSettings(settings || {}));
}

function normalizeSubRoleStrings(
  raw: readonly string[] | string | null | undefined
): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw
      .filter((s): s is string => typeof s === "string")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed)) {
          return parsed
            .filter((s): s is string => typeof s === "string")
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean);
        }
      } catch {
        // fallback to comma split
      }
    }
    return trimmed
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
  }
  return [];
}

export interface ClassifyUmpireMemberInput {
  memberType?: string | null;
  role?: string | null;
  subRoles?: readonly string[] | string | null;
  name?: string | null;
  subLabel?: string | null;
  hasKids?: boolean;
  categoryOverride?: UmpireMemberCategoryOverride | string | null;
  roleDefinitions?: ReadonlyArray<TeamRoleDefinition> | null;
}

export interface ClassifiedUmpireMemberResult {
  autoCategories: UmpireMemberCategoryKey[];
  effectiveCategories: UmpireMemberCategoryKey[];
  primaryCategory: UmpireMemberCategoryKey;
  hasUmpireRole: boolean;
}

/**
 * チームメンバーの属性（memberType・役職・兼務・氏名・親子紐付け・個別区分上書き）から
 * 審判スキル設定一覧用のメンバーカテゴリー（スタッフ / 父 / 母 / 選手 / その他）を判定する
 */
export function classifyUmpireMemberCategories(
  input: ClassifyUmpireMemberInput
): ClassifiedUmpireMemberResult {
  const memberType = (input.memberType || "").trim().toLowerCase();
  const roleLower = (input.role || "").trim().toLowerCase();
  const subRoleList = normalizeSubRoleStrings(input.subRoles);
  const allRoles = new Set<string>(
    [roleLower, ...subRoleList].filter(Boolean)
  );
  const cleanName = (input.name || "").trim();
  const cleanSubLabel = (input.subLabel || "").trim();
  const hasKids = Boolean(input.hasKids);

  const hasUmpireRole =
    allRoles.has("umpire") || cleanSubLabel === "審判";

  const isPlayerAuto =
    memberType === "player" || allRoles.has("player");

  const affiliation = resolveAdultMemberGroupAffiliation({
    role: input.role,
    subRoles: subRoleList,
    memberType: input.memberType,
    name: cleanName,
    hasKids,
    roleDefinitions: input.roleDefinitions,
  });

  const isMotherAuto =
    memberType === "mother" ||
    allRoles.has("mother") ||
    /(?:母|ママ|お母さん|妻)/.test(cleanName);

  const autoSet = new Set<UmpireMemberCategoryKey>();

  if (affiliation.hasAdminRole) {
    if (affiliation.primaryGroup === "staff") {
      autoSet.add("staff");
    } else if (affiliation.primaryGroup === "parent") {
      autoSet.add(affiliation.isMother ? "mother" : "father");
    }
    if (isPlayerAuto) {
      autoSet.add("player");
    }
    if (autoSet.size === 0) {
      autoSet.add("other");
    }
  } else {
    const isFatherKeyword = /(?:父|パパ|お父さん|夫)/.test(cleanName);

    // 母メンバーが「スコアラー」「管理者」を兼務しているケースでは、母OFF時に誤ってスタッフ枠へ混入しないよう配慮
    const isStaffRoleOrKeyword = isMotherAuto
      ? memberType === "staff" ||
        allRoles.has("manager") ||
        allRoles.has("coach") ||
        allRoles.has("umpire") ||
        /(?:監督|コーチ|代表)/.test(cleanName)
      : memberType === "staff" ||
        allRoles.has("manager") ||
        allRoles.has("coach") ||
        allRoles.has("scorer") ||
        allRoles.has("umpire") ||
        allRoles.has("staff") ||
        /(?:監督|コーチ|代表)/.test(cleanName);

    const isParentContext =
      memberType === "parent" ||
      hasKids ||
      (memberType !== "other" &&
        memberType !== "staff" &&
        memberType !== "player" &&
        allRoles.has("parent"));

    if (isStaffRoleOrKeyword) {
      autoSet.add("staff");
    }
    if (isMotherAuto) {
      autoSet.add("mother");
    } else if (isFatherKeyword || (isParentContext && !isPlayerAuto)) {
      autoSet.add("father");
    }
    if (isPlayerAuto) {
      autoSet.add("player");
    }
    if (autoSet.size === 0) {
      autoSet.add("other");
    }
  }

  const autoCategories = UMPIRE_MEMBER_CATEGORY_OPTIONS.map(
    (c) => c.id
  ).filter((id) => autoSet.has(id));

  const override = normalizeUmpireMemberCategoryOverride(
    input.categoryOverride
  );
  const effectiveCategories: UmpireMemberCategoryKey[] =
    override !== "auto" ? [override] : autoCategories;

  let primaryCategory: UmpireMemberCategoryKey = "other";
  if (override !== "auto") {
    primaryCategory = override;
  } else if (isMotherAuto && autoSet.has("mother")) {
    primaryCategory = "mother";
  } else if (autoSet.has("staff")) {
    primaryCategory = "staff";
  } else if (autoSet.has("father")) {
    primaryCategory = "father";
  } else if (autoSet.has("player")) {
    primaryCategory = "player";
  } else {
    primaryCategory = autoCategories[0] || "other";
  }

  return {
    autoCategories,
    effectiveCategories,
    primaryCategory,
    hasUmpireRole,
  };
}

export function hasRegisteredUmpireSkill(
  profile: TeamUmpireSkillProfile | null | undefined
): boolean {
  if (!profile) return false;
  return (
    profile.certification !== "none" ||
    profile.canPlate ||
    profile.plateScope !== "none" ||
    profile.canFirstThird ||
    profile.canSecond ||
    profile.canLeagueDispatch ||
    profile.ownedGear.length > 0 ||
    Boolean(profile.availabilityNote && profile.availabilityNote.trim())
  );
}

export function resolveMemberEffectiveCategories(
  member: UmpireAdultMemberSummary,
  profile?: TeamUmpireSkillProfile | null
): {
  effectiveCategories: UmpireMemberCategoryKey[];
  primaryCategory: UmpireMemberCategoryKey;
  hasUmpireRole: boolean;
} {
  const override = normalizeUmpireMemberCategoryOverride(
    profile?.memberCategory
  );
  if (override !== "auto") {
    return {
      effectiveCategories: [override],
      primaryCategory: override,
      hasUmpireRole: Boolean(
        member.hasUmpireRole ||
          member.role === "umpire" ||
          member.subRoles?.includes("umpire") ||
          member.subLabel === "審判"
      ),
    };
  }
  if (member.effectiveCategories && member.effectiveCategories.length > 0) {
    return {
      effectiveCategories: member.effectiveCategories,
      primaryCategory:
        member.primaryCategory || member.effectiveCategories[0] || "other",
      hasUmpireRole: Boolean(member.hasUmpireRole),
    };
  }
  return classifyUmpireMemberCategories({
    memberType: member.memberType,
    role: member.role,
    subRoles: member.subRoles,
    name: member.name,
    subLabel: member.subLabel,
    hasKids: Boolean(member.childSummary),
  });
}

/**
 * チームの審判カテゴリー表示設定に基づき、スキル設定一覧（および候補ピッカー）に表示するか判定する
 */
export function isMemberVisibleInUmpireSkillList(params: {
  member: UmpireAdultMemberSummary;
  profile?: TeamUmpireSkillProfile | null;
  settings: TeamUmpireSettings;
}): boolean {
  const { member, profile, settings } = params;
  const enabledSet = new Set(settings.enabledSkillCategories);
  const resolved = resolveMemberEffectiveCategories(member, profile);

  if (resolved.effectiveCategories.some((cat) => enabledSet.has(cat))) {
    return true;
  }
  if (settings.alwaysIncludeUmpireRole && resolved.hasUmpireRole) {
    return true;
  }
  if (
    settings.alwaysIncludeRegisteredSkills &&
    hasRegisteredUmpireSkill(profile)
  ) {
    return true;
  }
  return false;
}

export function normalizeUmpireCertification(raw: unknown): UmpireCertificationId {
  if (typeof raw === "string" && VALID_CERTS.has(raw as UmpireCertificationId)) {
    return raw as UmpireCertificationId;
  }
  return "none";
}

export function getCertificationMeta(cert: UmpireCertificationId): UmpireCertificationMeta {
  return (
    UMPIRE_CERTIFICATION_OPTIONS.find((c) => c.id === cert) ||
    UMPIRE_CERTIFICATION_OPTIONS[UMPIRE_CERTIFICATION_OPTIONS.length - 1]
  );
}

export function normalizeUmpirePlateScope(
  rawScope: unknown,
  fallbackCanPlate?: boolean
): UmpirePlateScope {
  if (
    typeof rawScope === "string" &&
    VALID_PLATE_SCOPES.has(rawScope as UmpirePlateScope)
  ) {
    return rawScope as UmpirePlateScope;
  }
  return fallbackCanPlate ? "practice_only" : "none";
}

export function normalizeOwnedGearList(raw: unknown): UmpireGearId[] {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === "string" && raw.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      arr = [];
    }
  }
  const seen = new Set<UmpireGearId>();
  const result: UmpireGearId[] = [];
  for (const item of arr) {
    if (typeof item === "string" && VALID_GEARS.has(item as UmpireGearId)) {
      const typed = item as UmpireGearId;
      if (!seen.has(typed)) {
        seen.add(typed);
        result.push(typed);
      }
    }
  }
  return result;
}

export function hasFullPlateArmorGear(gear: readonly UmpireGearId[]): boolean {
  const s = new Set(gear);
  return s.has("mask") && s.has("protector") && s.has("leg_guards");
}

export function normalizeCrewSize(raw: unknown, fallback: UmpireCrewSize = 4): UmpireCrewSize {
  const n = Number(raw);
  if (n === 1 || n === 2 || n === 3 || n === 4) return n;
  return fallback;
}

export function normalizeArrangementMode(raw: unknown): MatchUmpireArrangementMode {
  if (
    typeof raw === "string" &&
    VALID_ARRANGEMENT_MODES.has(raw as MatchUmpireArrangementMode)
  ) {
    return raw as MatchUmpireArrangementMode;
  }
  return "mutual";
}

export function normalizeDispatchType(raw: unknown): UmpireDispatchType {
  if (
    typeof raw === "string" &&
    VALID_DISPATCH_TYPES.has(raw as UmpireDispatchType)
  ) {
    return raw as UmpireDispatchType;
  }
  return "league_game";
}

export function normalizeDispatchStatus(raw: unknown): UmpireDispatchStatus {
  if (
    typeof raw === "string" &&
    VALID_DISPATCH_STATUSES.has(raw as UmpireDispatchStatus)
  ) {
    return raw as UmpireDispatchStatus;
  }
  return "scheduled";
}

/**
 * 1/2/3/4人制に応じた標準ポジション枠を返す
 * - 1人制: P
 * - 2人制: P, 1B（塁審1名）
 * - 3人制: P, 1B, 3B（JSBB 3人制標準: 球審・一塁審・三塁審）
 * - 4人制: P, 1B, 2B, 3B
 */
export function getStandardPositionsForCrewSize(
  crewSize: UmpireCrewSize
): ReadonlyArray<"P" | "1B" | "2B" | "3B"> {
  switch (crewSize) {
    case 1:
      return ["P"];
    case 2:
      return ["P", "1B"];
    case 3:
      return ["P", "1B", "3B"];
    case 4:
    default:
      return ["P", "1B", "2B", "3B"];
  }
}

export function getSlotPositionDisplayLabel(
  pos: "P" | "1B" | "2B" | "3B" | "SUB",
  crewSize: UmpireCrewSize
): string {
  if (pos === "P") return "球審";
  if (pos === "SUB") return "控え・予備審";
  if (crewSize === 2 && pos === "1B") return "塁審（1名）";
  return UMPIRE_POSITION_META[pos].label;
}

export function normalizeMatchUmpireSlots(
  raw: unknown,
  crewSize: UmpireCrewSize
): MatchUmpireSlot[] {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === "string" && raw.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      arr = [];
    }
  }

  const parsedMap = new Map<"P" | "1B" | "2B" | "3B" | "SUB", MatchUmpireSlot>();
  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const pos = rec.position;
    if (pos !== "P" && pos !== "1B" && pos !== "2B" && pos !== "3B" && pos !== "SUB") {
      continue;
    }
    const rawSource = typeof rec.source === "string" ? rec.source : "unset";
    const assigneeName =
      typeof rec.assigneeName === "string" ? rec.assigneeName.trim().slice(0, 40) : "";
    const memberId =
      typeof rec.memberId === "string" && rec.memberId.trim()
        ? rec.memberId.trim()
        : null;
    const source: MatchUmpireSlotSource = VALID_SLOT_SOURCES.has(
      rawSource as MatchUmpireSlotSource
    )
      ? (rawSource as MatchUmpireSlotSource)
      : assigneeName
      ? "my_team"
      : "unset";
    const note =
      typeof rec.note === "string" && rec.note.trim()
        ? rec.note.trim().slice(0, 80)
        : undefined;

    parsedMap.set(pos, {
      position: pos,
      source: source === "my_team" && !assigneeName ? "unset" : source,
      memberId: source === "my_team" ? memberId : null,
      assigneeName: source === "my_team" ? assigneeName : "",
      note,
    });
  }

  const requiredPositions = getStandardPositionsForCrewSize(crewSize);
  const result: MatchUmpireSlot[] = requiredPositions.map((pos) => {
    const existing = parsedMap.get(pos);
    if (existing) return existing;
    return {
      position: pos,
      source: "unset",
      memberId: null,
      assigneeName: "",
    };
  });

  const sub = parsedMap.get("SUB");
  if (sub && (sub.source !== "unset" || sub.assigneeName || sub.note)) {
    result.push(sub);
  }

  return result;
}

export function normalizeDispatchAssignments(raw: unknown): UmpireDispatchAssignment[] {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === "string" && raw.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      arr = [];
    }
  }

  const result: UmpireDispatchAssignment[] = [];
  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const memberName =
      typeof rec.memberName === "string" ? rec.memberName.trim().slice(0, 40) : "";
    if (!memberName) continue;
    const memberId =
      typeof rec.memberId === "string" && rec.memberId.trim()
        ? rec.memberId.trim()
        : null;
    const rawPos = typeof rec.position === "string" ? rec.position.trim() : "1B";
    const position: UmpirePositionCode = VALID_POSITION_CODES.has(
      rawPos as UmpirePositionCode
    )
      ? (rawPos as UmpirePositionCode)
      : "1B";
    const rawCount = Number(rec.gameCount);
    const gameCount = Number.isFinite(rawCount)
      ? Math.max(1, Math.min(6, Math.round(rawCount)))
      : 1;
    const allowanceNote =
      typeof rec.allowanceNote === "string" && rec.allowanceNote.trim()
        ? rec.allowanceNote.trim().slice(0, 60)
        : undefined;

    result.push({
      memberId,
      memberName,
      position,
      gameCount,
      allowanceNote,
    });
  }
  return result;
}

function normalizeNameKey(raw: string | null | undefined): string {
  return (raw || "")
    .replace(/[\s　()（）【】［］\[\]]+/g, "")
    .replace(/(?:さん|様)$/g, "")
    .trim();
}

export function buildMatchUmpireOpsSummaryNote(params: {
  crewSize: UmpireCrewSize;
  arrangementMode: MatchUmpireArrangementMode;
  slots: readonly MatchUmpireSlot[];
  groundRuleMemo?: string | null;
}): string {
  const { crewSize, arrangementMode, slots, groundRuleMemo } = params;
  if (arrangementMode === "league_assigned") {
    return groundRuleMemo?.trim()
      ? `連盟派遣審判 / ${groundRuleMemo.trim()}`
      : "連盟・本部派遣審判（自チーム出し不要）";
  }

  const slotParts: string[] = [];
  for (const slot of slots) {
    const posLabel = getSlotPositionDisplayLabel(slot.position, crewSize);
    if (slot.source === "my_team" && slot.assigneeName.trim()) {
      slotParts.push(`${posLabel}:${slot.assigneeName.trim()}`);
    } else if (slot.source === "opponent") {
      slotParts.push(`${posLabel}:相手`);
    } else if (slot.source === "league") {
      slotParts.push(`${posLabel}:本部`);
    }
  }

  const prefix = `${crewSize}人制`;
  const body = slotParts.length > 0 ? `${prefix}（${slotParts.join("・")}）` : prefix;
  if (groundRuleMemo?.trim()) {
    return `${body} / ${groundRuleMemo.trim()}`.slice(0, 120);
  }
  return body.slice(0, 120);
}

/**
 * 試合の審判クルー割当（match_umpire_plans）を既存の matches.match_day_ops（「審判」ロール枠）へ非破壊で同期する
 * - 集合時間・服装・弁当・スコアラー・LINE速報・カスタム枠など他のフィールドは100%保持する
 */
export function syncMatchDayOpsWithUmpirePlan(
  existingRawOps: unknown,
  plan: {
    crewSize: UmpireCrewSize;
    arrangementMode: MatchUmpireArrangementMode;
    slots: readonly MatchUmpireSlot[];
    groundRuleMemo?: string | null;
  }
): MatchDayOps {
  const baseOps = parseMatchDayOpsJson(existingRawOps);
  const otherRoles = normalizeUnifiedStaffRoles(baseOps.staffRoles).filter(
    (r) => r.roleKey !== "umpire" && r.roleLabel.trim() !== "審判"
  );

  const myTeamAssignees: string[] = [];
  const seen = new Set<string>();
  if (plan.arrangementMode !== "league_assigned") {
    for (const slot of plan.slots) {
      if (slot.source === "my_team" && slot.assigneeName.trim()) {
        const clean = slot.assigneeName.trim();
        if (!seen.has(clean)) {
          seen.add(clean);
          myTeamAssignees.push(clean);
        }
      }
    }
  }

  const summaryNote = buildMatchUmpireOpsSummaryNote(plan);
  const nextRoles: MatchStaffRoleAssignment[] = [...otherRoles];

  if (plan.arrangementMode === "league_assigned") {
    nextRoles.unshift({
      roleKey: "umpire",
      roleLabel: "審判",
      assignees: [],
      isNone: true,
      note: summaryNote,
    });
  } else if (
    myTeamAssignees.length > 0 ||
    plan.slots.some((s) => s.source !== "unset") ||
    Boolean(plan.groundRuleMemo?.trim())
  ) {
    nextRoles.unshift({
      roleKey: "umpire",
      roleLabel: "審判",
      assignees: myTeamAssignees,
      note: summaryNote,
    });
  }

  return {
    ...baseOps,
    staffRoles: nextRoles.length > 0 ? normalizeUnifiedStaffRoles(nextRoles) : undefined,
  };
}

export function normalizeMatchDateKey(raw: string | null | undefined): string {
  if (!raw) return "";
  const m = raw.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (!m) return raw.trim().slice(0, 10);
  return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
}

export function formatJaShortDate(dateStr: string): string {
  const norm = normalizeMatchDateKey(dateStr);
  const m = norm.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return dateStr;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const wd = ["日", "月", "火", "水", "木", "金", "土"][dt.getDay()] || "";
  return `${Number(m[2])}/${Number(m[3])}(${wd})`;
}

export function resolveEffectiveMatchUmpirePlan(params: {
  match: {
    id: string;
    date: string;
    opponent: string;
    matchType: string;
    status: string;
    battingOrder: string;
    tournamentName?: string | null;
    venueName?: string | null;
    matchDayOps?: unknown;
  };
  savedPlan?: {
    crewSize: number;
    arrangementMode: string;
    slotsJson: string;
    groundRuleMemo?: string | null;
    updatedByName?: string | null;
  } | null;
  adultMembers: ReadonlyArray<{ id: string; name: string }>;
}): MatchUmpirePlanItem {
  const { match, savedPlan, adultMembers } = params;
  const parsedOps = parseMatchDayOpsJson(match.matchDayOps);
  const umpireOpsRole = normalizeUnifiedStaffRoles(parsedOps.staffRoles).find(
    (r) => r.roleKey === "umpire" || r.roleLabel.trim() === "審判"
  );
  const fallbackOpsAssignees = umpireOpsRole?.assignees ? [...umpireOpsRole.assignees] : [];
  const fallbackOpsNote = umpireOpsRole?.note || "";
  const isOpsNone = Boolean(umpireOpsRole?.isNone);

  const memberByNormName = new Map<string, string>();
  for (const m of adultMembers) {
    const k = normalizeNameKey(m.name);
    if (k && !memberByNormName.has(k)) {
      memberByNormName.set(k, m.id);
    }
  }

  if (savedPlan) {
    const crewSize = normalizeCrewSize(savedPlan.crewSize, 4);
    const arrangementMode = normalizeArrangementMode(savedPlan.arrangementMode);
    const slots = normalizeMatchUmpireSlots(savedPlan.slotsJson, crewSize).map((s) => {
      if (s.source === "my_team" && s.assigneeName && !s.memberId) {
        const matchedId = memberByNormName.get(normalizeNameKey(s.assigneeName)) || null;
        return { ...s, memberId: matchedId };
      }
      return s;
    });
    const myTeamAssigneeNames = Array.from(
      new Set(
        slots
          .filter((s) => s.source === "my_team" && s.assigneeName.trim())
          .map((s) => s.assigneeName.trim())
      )
    );

    return {
      matchId: match.id,
      date: normalizeMatchDateKey(match.date),
      opponent: match.opponent,
      matchType: match.matchType,
      status: match.status,
      battingOrder: match.battingOrder,
      tournamentName: match.tournamentName || null,
      venueName: match.venueName || null,
      crewSize,
      arrangementMode,
      slots,
      groundRuleMemo: savedPlan.groundRuleMemo?.trim() || "",
      hasExplicitPlan: true,
      fallbackOpsAssignees,
      fallbackOpsNote,
      isOpsNone,
      myTeamAssigneeNames,
      updatedByName: savedPlan.updatedByName || null,
    };
  }

  // 未保存時は match_day_ops の「審判」ロール設定から初期ビューを自動構成
  const defaultCrewSize: UmpireCrewSize = match.matchType === "official" ? 4 : 2;
  const defaultMode: MatchUmpireArrangementMode = isOpsNone
    ? "league_assigned"
    : match.matchType === "official"
    ? "team_accompany"
    : "mutual";

  const baseSlots = normalizeMatchUmpireSlots([], defaultCrewSize);
  if (!isOpsNone && fallbackOpsAssignees.length > 0) {
    const preferredOrder: Array<"P" | "1B" | "2B" | "3B"> =
      match.matchType === "official" ? ["1B", "3B", "2B", "P"] : ["P", "1B", "3B", "2B"];
    let cursor = 0;
    for (const person of fallbackOpsAssignees) {
      const targetPos = preferredOrder[cursor];
      const slotIdx = targetPos
        ? baseSlots.findIndex((s) => s.position === targetPos)
        : -1;
      const matchedId = memberByNormName.get(normalizeNameKey(person)) || null;
      if (slotIdx >= 0 && baseSlots[slotIdx].source === "unset") {
        baseSlots[slotIdx] = {
          position: baseSlots[slotIdx].position,
          source: "my_team",
          memberId: matchedId,
          assigneeName: person,
        };
      } else {
        baseSlots.push({
          position: "SUB",
          source: "my_team",
          memberId: matchedId,
          assigneeName: person,
        });
      }
      cursor += 1;
    }
  }

  return {
    matchId: match.id,
    date: normalizeMatchDateKey(match.date),
    opponent: match.opponent,
    matchType: match.matchType,
    status: match.status,
    battingOrder: match.battingOrder,
    tournamentName: match.tournamentName || null,
    venueName: match.venueName || null,
    crewSize: defaultCrewSize,
    arrangementMode: defaultMode,
    slots: baseSlots,
    groundRuleMemo: "",
    hasExplicitPlan: false,
    fallbackOpsAssignees,
    fallbackOpsNote,
    isOpsNone,
    myTeamAssigneeNames: fallbackOpsAssignees,
    updatedByName: null,
  };
}

/**
 * 自チーム試合の審判割当 ＋ 連盟派遣・講習実績から、メンバーごとの年間・通算実績と負担偏りを集計する
 */
export function computeMemberUmpireTrackRecords(params: {
  adultMembers: readonly UmpireAdultMemberSummary[];
  skillProfiles: readonly TeamUmpireSkillProfile[];
  matchPlans: readonly MatchUmpirePlanItem[];
  dispatches: readonly UmpireDispatchRecordItem[];
  yearFilter?: string | null; // "all" or "2026"
  todayDateKey: string;
}): MemberUmpireTrackRecord[] {
  const {
    adultMembers,
    skillProfiles,
    matchPlans,
    dispatches,
    yearFilter,
    todayDateKey,
  } = params;

  const targetYear =
    yearFilter && yearFilter !== "all" && /^\d{4}$/.test(yearFilter)
      ? yearFilter
      : null;

  const matchesYear = (dateKey: string): boolean => {
    if (!targetYear) return true;
    return normalizeMatchDateKey(dateKey).startsWith(`${targetYear}-`);
  };

  const memberById = new Map<string, UmpireAdultMemberSummary>();
  const memberIdByNormName = new Map<string, string>();
  for (const m of adultMembers) {
    memberById.set(m.id, m);
    const nk = normalizeNameKey(m.name);
    if (nk && !memberIdByNormName.has(nk)) {
      memberIdByNormName.set(nk, m.id);
    }
  }

  const profileByMemberId = new Map<string, TeamUmpireSkillProfile>();
  for (const p of skillProfiles) {
    profileByMemberId.set(p.memberId, p);
  }

  const accMap = new Map<string, MemberUmpireTrackRecord>();

  const ensureEntry = (
    rawMemberId: string | null | undefined,
    rawName: string
  ): MemberUmpireTrackRecord | null => {
    const cleanName = rawName.trim();
    const normName = normalizeNameKey(cleanName);
    const resolvedMemberId =
      (rawMemberId && memberById.has(rawMemberId) ? rawMemberId : null) ||
      (normName ? memberIdByNormName.get(normName) || null : null);

    const key = resolvedMemberId ? `id:${resolvedMemberId}` : `name:${normName}`;
    if (!resolvedMemberId && !normName) return null;

    const existing = accMap.get(key);
    if (existing) return existing;

    const memberMeta = resolvedMemberId ? memberById.get(resolvedMemberId) : undefined;
    const prof = resolvedMemberId ? profileByMemberId.get(resolvedMemberId) : undefined;

    const created: MemberUmpireTrackRecord = {
      memberKey: key,
      memberId: resolvedMemberId,
      memberName: memberMeta?.name || prof?.memberName || cleanName,
      certification: prof?.certification || "none",
      plateScope: prof?.plateScope || "none",
      canAnyBase: Boolean(prof?.canFirstThird || prof?.canSecond || prof?.canPlate),
      canLeagueDispatch: Boolean(prof?.canLeagueDispatch),
      hasFullPlateArmor: prof ? hasFullPlateArmorGear(prof.ownedGear) : false,
      totalGames: 0,
      completedGames: 0,
      upcomingGames: 0,
      teamMatchGames: 0,
      dispatchGames: 0,
      plateCount: 0,
      baseCount: 0,
      clinicCount: 0,
      lastAssignedDate: null,
    };
    accMap.set(key, created);
    return created;
  };

  // スキル登録済みメンバーは実績0件でも一覧に出るように事前シード
  for (const prof of skillProfiles) {
    const hasAnySkill =
      prof.certification !== "none" ||
      prof.canPlate ||
      prof.canFirstThird ||
      prof.canSecond ||
      prof.canLeagueDispatch ||
      prof.ownedGear.length > 0;
    if (hasAnySkill) {
      ensureEntry(prof.memberId, prof.memberName);
    }
  }

  // 1. 自チーム試合（雨天中止・連盟派遣のみ試合は除外）
  for (const plan of matchPlans) {
    if (plan.status === "rainout") continue;
    if (plan.arrangementMode === "league_assigned") continue;
    const dKey = normalizeMatchDateKey(plan.date);
    if (!matchesYear(dKey)) continue;

    const isUpcoming =
      plan.status === "scheduled" && (!dKey || dKey >= todayDateKey);

    if (plan.hasExplicitPlan) {
      const countedInMatch = new Set<string>();
      for (const slot of plan.slots) {
        if (slot.source !== "my_team" || !slot.assigneeName.trim()) continue;
        const entry = ensureEntry(slot.memberId, slot.assigneeName);
        if (!entry) continue;
        if (!countedInMatch.has(entry.memberKey)) {
          countedInMatch.add(entry.memberKey);
          entry.totalGames += 1;
          entry.teamMatchGames += 1;
          if (isUpcoming) {
            entry.upcomingGames += 1;
          } else {
            entry.completedGames += 1;
          }
          if (dKey && (!entry.lastAssignedDate || dKey > entry.lastAssignedDate)) {
            entry.lastAssignedDate = dKey;
          }
        }
        if (slot.position === "P") {
          entry.plateCount += 1;
        } else {
          entry.baseCount += 1;
        }
      }
    } else if (!plan.isOpsNone && plan.fallbackOpsAssignees.length > 0) {
      const countedInMatch = new Set<string>();
      for (const person of plan.fallbackOpsAssignees) {
        const entry = ensureEntry(null, person);
        if (!entry || countedInMatch.has(entry.memberKey)) continue;
        countedInMatch.add(entry.memberKey);
        entry.totalGames += 1;
        entry.teamMatchGames += 1;
        entry.baseCount += 1;
        if (isUpcoming) {
          entry.upcomingGames += 1;
        } else {
          entry.completedGames += 1;
        }
        if (dKey && (!entry.lastAssignedDate || dKey > entry.lastAssignedDate)) {
          entry.lastAssignedDate = dKey;
        }
      }
    }
  }

  // 2. 連盟派遣・大会本部・講習会（取消は除外）
  for (const disp of dispatches) {
    if (disp.status === "cancelled") continue;
    const dKey = normalizeMatchDateKey(disp.dispatchDate);
    if (!matchesYear(dKey)) continue;

    const isClinic = disp.dispatchType === "clinic";
    const isUpcoming =
      disp.status === "scheduled" && (!dKey || dKey >= todayDateKey);

    for (const asg of disp.assignments) {
      const entry = ensureEntry(asg.memberId, asg.memberName);
      if (!entry) continue;
      const games = Math.max(1, asg.gameCount || 1);

      if (isClinic || asg.position === "CLINIC") {
        entry.clinicCount += 1;
      } else {
        entry.totalGames += games;
        entry.dispatchGames += games;
        if (isUpcoming) {
          entry.upcomingGames += games;
        } else {
          entry.completedGames += games;
        }
        if (asg.position === "P") {
          entry.plateCount += games;
        } else {
          entry.baseCount += games;
        }
      }

      if (dKey && (!entry.lastAssignedDate || dKey > entry.lastAssignedDate)) {
        entry.lastAssignedDate = dKey;
      }
    }
  }

  return Array.from(accMap.values()).sort((a, b) => {
    if (b.totalGames !== a.totalGames) return b.totalGames - a.totalGames;
    if (b.dispatchGames !== a.dispatchGames) return b.dispatchGames - a.dispatchGames;
    if (b.plateCount !== a.plateCount) return b.plateCount - a.plateCount;
    if (b.clinicCount !== a.clinicCount) return b.clinicCount - a.clinicCount;
    const rankDiff =
      getCertificationMeta(b.certification).rank -
      getCertificationMeta(a.certification).rank;
    if (rankDiff !== 0) return rankDiff;
    return compareJa(a.memberName, b.memberName);
  });
}

export function buildMatchUmpirePlanShareText(
  teamName: string,
  plan: MatchUmpirePlanItem
): string {
  const lines: string[] = [];
  lines.push(`⚾ 【審判割当連絡】${teamName}`);
  lines.push(
    `📅 ${formatJaShortDate(plan.date)} vs ${plan.opponent}${
      plan.tournamentName ? `（${plan.tournamentName}）` : ""
    }`
  );
  if (plan.venueName) {
    lines.push(`📍 会場: ${plan.venueName}`);
  }
  const modeMeta = MATCH_ARRANGEMENT_MODE_OPTIONS.find(
    (m) => m.id === plan.arrangementMode
  );
  lines.push(`⚖️ 体制: ${plan.crewSize}人制（${modeMeta?.shortLabel || "審判割当"}）`);

  if (plan.arrangementMode === "league_assigned") {
    lines.push("・自チームからの審判出しはありません（連盟派遣審判）");
  } else {
    for (const slot of plan.slots) {
      const posLabel = getSlotPositionDisplayLabel(slot.position, plan.crewSize);
      if (slot.source === "my_team" && slot.assigneeName) {
        lines.push(`・${posLabel}: ${slot.assigneeName}`);
      } else if (slot.source === "opponent") {
        lines.push(`・${posLabel}: 相手チーム`);
      } else if (slot.source === "league") {
        lines.push(`・${posLabel}: 大会本部・連盟`);
      } else {
        lines.push(`・${posLabel}: 未定`);
      }
    }
  }

  if (plan.groundRuleMemo) {
    lines.push(`📌 試合規定・確認メモ: ${plan.groundRuleMemo}`);
  }
  return lines.join("\n");
}

export function buildUmpireDispatchShareText(
  teamName: string,
  disp: UmpireDispatchRecordItem
): string {
  const typeMeta = UMPIRE_DISPATCH_TYPE_OPTIONS.find(
    (t) => t.id === disp.dispatchType
  );
  const timeRange =
    disp.startTime && disp.endTime
      ? ` ${disp.startTime}〜${disp.endTime}`
      : disp.startTime
      ? ` ${disp.startTime}〜`
      : "";

  const lines: string[] = [];
  lines.push(`🚩 【${typeMeta?.shortLabel || "審判派遣"}案内】${teamName}`);
  lines.push(`📋 ${disp.title}`);
  lines.push(`📅 ${formatJaShortDate(disp.dispatchDate)}${timeRange}`);
  if (disp.leagueOrTournament) {
    lines.push(`🏆 大会・主催: ${disp.leagueOrTournament}`);
  }
  if (disp.venueName) {
    lines.push(`📍 会場: ${disp.venueName}`);
  }
  if (disp.matchCardText) {
    lines.push(`⚾ 担当枠: ${disp.matchCardText}（${disp.crewSize}人制）`);
  }
  if (disp.assignments.length > 0) {
    lines.push("👥 派遣メンバー:");
    for (const a of disp.assignments) {
      const posLabel = UMPIRE_POSITION_META[a.position]?.shortLabel || a.position;
      const countText =
        a.position !== "CLINIC" && a.gameCount > 1 ? `（${a.gameCount}試合）` : "";
      lines.push(`・${a.memberName}［${posLabel}${countText}］`);
    }
  }
  if (disp.belongingsOrUniform) {
    lines.push(`👕 服装・持ち物: ${disp.belongingsOrUniform}`);
  }
  if (disp.importantNotice) {
    lines.push(`⚠️ 注意事項: ${disp.importantNotice}`);
  }
  if (disp.notes) {
    lines.push(`📝 備考: ${disp.notes}`);
  }
  return lines.join("\n");
}

export function buildUmpireTrackRecordShareText(params: {
  teamName: string;
  yearLabel: string;
  records: readonly MemberUmpireTrackRecord[];
}): string {
  const { teamName, yearLabel, records } = params;
  const active = records.filter((r) => r.totalGames > 0 || r.clinicCount > 0);
  const totalTeamGames = active.reduce((s, r) => s + r.teamMatchGames, 0);
  const totalDispatchGames = active.reduce((s, r) => s + r.dispatchGames, 0);

  const lines: string[] = [];
  lines.push(`⚖️ 【審判協力・派遣実績集計】${teamName}（${yearLabel}）`);
  lines.push(
    `📊 延べ担当: 計${totalTeamGames + totalDispatchGames}枠（チーム試合 ${totalTeamGames} / 連盟派遣 ${totalDispatchGames}）`
  );
  lines.push("");
  for (const r of active) {
    const parts: string[] = [];
    if (r.plateCount > 0) parts.push(`球審${r.plateCount}`);
    if (r.baseCount > 0) parts.push(`塁審${r.baseCount}`);
    if (r.dispatchGames > 0) parts.push(`派遣${r.dispatchGames}`);
    if (r.clinicCount > 0) parts.push(`講習${r.clinicCount}`);
    lines.push(
      `・${r.memberName}: 計${r.totalGames}試合（${parts.join(" / ") || "記録あり"}）`
    );
  }
  lines.push("");
  lines.push("いつもグラウンドでの審判ご協力ありがとうございます！");
  return lines.join("\n");
}

export function buildUmpireTrackRecordCsv(
  records: readonly MemberUmpireTrackRecord[]
): string {
  const escapeCsv = (val: string | number): string => {
    const raw = String(val ?? "");
    const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    if (/[",\r\n]/.test(safe)) {
      return `"${safe.replace(/"/g, '""')}"`;
    }
    return safe;
  };

  const header = [
    "氏名",
    "公認資格・区分",
    "球審対応",
    "合計担当試合数",
    "うち自チーム試合",
    "うち連盟・外部派遣",
    "球審回数",
    "塁審回数",
    "講習受講数",
    "今後の予定枠",
    "最終担当日",
  ];

  const rows = records.map((r) => {
    const certLabel = getCertificationMeta(r.certification).shortLabel;
    const plateLabel =
      UMPIRE_PLATE_SCOPE_OPTIONS.find((o) => o.id === r.plateScope)?.shortLabel ||
      "塁審のみ";
    return [
      r.memberName,
      certLabel,
      plateLabel,
      r.totalGames,
      r.teamMatchGames,
      r.dispatchGames,
      r.plateCount,
      r.baseCount,
      r.clinicCount,
      r.upcomingGames,
      r.lastAssignedDate || "",
    ]
      .map(escapeCsv)
      .join(",");
  });

  return `\uFEFF${[header.map(escapeCsv).join(","), ...rows].join("\r\n")}`;
}

/**
 * 体験デモ（demo-team）用の初期データバンドル
 */
export function buildDemoUmpireHubBundle(todayDateKey = "2026-11-01"): UmpireHubBundle {
  const rawMembers: Array<
    Omit<
      UmpireAdultMemberSummary,
      "effectiveCategories" | "primaryCategory" | "hasUmpireRole" | "isFatherOrStaff"
    >
  > = [
    {
      id: "demo-m-1",
      name: "山下 監督",
      nameKana: "やました かんとく",
      memberType: "staff",
      role: "manager",
      subRoles: [],
      subLabel: "指導者",
      childSummary: null,
      isMe: false,
    },
    {
      id: "demo-m-2",
      name: "田中 パパ",
      nameKana: "たなか ぱぱ",
      memberType: "staff",
      role: "umpire",
      subRoles: ["coach"],
      subLabel: "審判",
      childSummary: "田中 健太",
      isMe: false,
    },
    {
      id: "demo-m-3",
      name: "渡辺 パパ",
      nameKana: "わたなべ ぱぱ",
      memberType: "staff",
      role: "coach",
      subRoles: ["umpire"],
      subLabel: "審判",
      childSummary: "渡辺 陽向",
      isMe: false,
    },
    {
      id: "demo-m-4",
      name: "鈴木 パパ",
      nameKana: "すずき ぱぱ",
      memberType: "parent",
      role: "parent",
      subRoles: [],
      subLabel: "2班",
      childSummary: "鈴木 蓮",
      isMe: true,
    },
    {
      id: "demo-m-7",
      name: "高橋 父",
      nameKana: "たかはし ちち",
      memberType: "parent",
      role: "parent",
      subRoles: [],
      subLabel: "2班",
      childSummary: "高橋 陸",
      isMe: false,
    },
    {
      id: "demo-m-8",
      name: "山本 父",
      nameKana: "やまもと ちち",
      memberType: "parent",
      role: "parent",
      subRoles: [],
      subLabel: "1班",
      childSummary: "山本 大翔",
      isMe: false,
    },
    {
      id: "demo-m-9",
      name: "佐藤 ママ",
      nameKana: "さとう まま",
      memberType: "parent",
      role: "parent",
      subRoles: ["scorer"],
      subLabel: "1班",
      childSummary: "佐藤 翔太",
      isMe: false,
    },
    {
      id: "demo-m-10",
      name: "鈴木 ママ",
      nameKana: "すずき まま",
      memberType: "parent",
      role: "parent",
      subRoles: [],
      subLabel: "2班",
      childSummary: "鈴木 蓮",
      isMe: false,
    },
    {
      id: "demo-m-11",
      name: "中村 OB",
      nameKana: "なかむら おーびー",
      memberType: "other",
      role: "other",
      subRoles: [],
      subLabel: "審判協力",
      childSummary: null,
      isMe: false,
    },
    {
      id: "player:demo-p-1",
      name: "鈴木 蓮",
      nameKana: "すずき れん",
      memberType: "player",
      role: "player",
      subRoles: [],
      subLabel: "#6",
      childSummary: null,
      isMe: false,
    },
    {
      id: "player:demo-p-2",
      name: "田中 健太",
      nameKana: "たなか けんた",
      memberType: "player",
      role: "player",
      subRoles: [],
      subLabel: "#10",
      childSummary: null,
      isMe: false,
    },
  ];

  const adultMembers: UmpireAdultMemberSummary[] = rawMembers.map((m) => {
    const cls = classifyUmpireMemberCategories({
      memberType: m.memberType,
      role: m.role,
      subRoles: m.subRoles,
      name: m.name,
      subLabel: m.subLabel,
      hasKids: Boolean(m.childSummary),
    });
    return {
      ...m,
      effectiveCategories: cls.effectiveCategories,
      primaryCategory: cls.primaryCategory,
      hasUmpireRole: cls.hasUmpireRole,
      isFatherOrStaff:
        cls.effectiveCategories.includes("staff") ||
        cls.effectiveCategories.includes("father"),
    };
  });

  const skillProfiles: TeamUmpireSkillProfile[] = [
    {
      id: "demo-up-1",
      memberId: "demo-m-2",
      memberName: "田中 パパ",
      certification: "jsbb_3",
      canPlate: true,
      plateScope: "official",
      canFirstThird: true,
      canSecond: true,
      canLeagueDispatch: true,
      experienceYears: 4,
      ownedGear: [
        "shirt",
        "cap",
        "indicator",
        "brush",
        "ball_bag",
        "shoes",
        "mask",
        "protector",
        "leg_guards",
      ],
      availabilityNote: "連盟登録審判員（第1・第3日曜は終日派遣OK）",
      updatedAtIso: "2026-10-15T09:00:00.000Z",
    },
    {
      id: "demo-up-2",
      memberId: "demo-m-3",
      memberName: "渡辺 パパ",
      certification: "league_cert",
      canPlate: true,
      plateScope: "official",
      canFirstThird: true,
      canSecond: true,
      canLeagueDispatch: true,
      experienceYears: 2,
      ownedGear: ["shirt", "cap", "indicator", "brush", "ball_bag", "shoes"],
      availabilityNote: "球審防具はチーム共用バッグを使用",
      updatedAtIso: "2026-10-12T09:00:00.000Z",
    },
    {
      id: "demo-up-3",
      memberId: "demo-m-4",
      memberName: "鈴木 パパ",
      certification: "club_exp",
      canPlate: true,
      plateScope: "practice_only",
      canFirstThird: true,
      canSecond: false,
      canLeagueDispatch: false,
      experienceYears: 1,
      ownedGear: ["indicator", "brush"],
      availabilityNote: "1・3塁審メイン。練習試合の球審も勉強中！",
      updatedAtIso: "2026-10-20T09:00:00.000Z",
    },
    {
      id: "demo-up-4",
      memberId: "demo-m-7",
      memberName: "高橋 父",
      certification: "beginner",
      canPlate: false,
      plateScope: "none",
      canFirstThird: true,
      canSecond: false,
      canLeagueDispatch: false,
      experienceYears: 1,
      ownedGear: ["indicator"],
      availabilityNote: "一塁審・三塁審からサポート参加可能",
      updatedAtIso: "2026-10-18T09:00:00.000Z",
    },
  ];

  const matchPlans: MatchUmpirePlanItem[] = [
    {
      matchId: "demo-match-3",
      date: "2026-11-08",
      opponent: "レッドソックス",
      matchType: "official",
      status: "scheduled",
      battingOrder: "first",
      tournamentName: "秋季大会 2回戦",
      venueName: "多摩川緑地野球場",
      crewSize: 4,
      arrangementMode: "team_accompany",
      slots: [
        { position: "P", source: "league", memberId: null, assigneeName: "" },
        {
          position: "1B",
          source: "my_team",
          memberId: "demo-m-2",
          assigneeName: "田中 パパ",
        },
        { position: "2B", source: "opponent", memberId: null, assigneeName: "" },
        {
          position: "3B",
          source: "my_team",
          memberId: "demo-m-4",
          assigneeName: "鈴木 パパ",
        },
      ],
      groundRuleMemo: "7回または1時間30分制限・1日70球規定確認",
      hasExplicitPlan: true,
      fallbackOpsAssignees: ["田中 パパ", "鈴木 パパ"],
      fallbackOpsNote: "",
      isOpsNone: false,
      myTeamAssigneeNames: ["田中 パパ", "鈴木 パパ"],
      updatedByName: "田中 パパ",
    },
    {
      matchId: "demo-match-1",
      date: "2026-10-25",
      opponent: "ブルーウェーブ",
      matchType: "practice",
      status: "finished",
      battingOrder: "second",
      tournamentName: null,
      venueName: "桜本小学校グラウンド",
      crewSize: 2,
      arrangementMode: "mutual",
      slots: [
        {
          position: "P",
          source: "my_team",
          memberId: "demo-m-3",
          assigneeName: "渡辺 パパ",
        },
        { position: "1B", source: "opponent", memberId: null, assigneeName: "" },
      ],
      groundRuleMemo: "後攻チーム球審・先攻チーム塁審の2人制",
      hasExplicitPlan: true,
      fallbackOpsAssignees: ["渡辺 パパ"],
      fallbackOpsNote: "",
      isOpsNone: false,
      myTeamAssigneeNames: ["渡辺 パパ"],
      updatedByName: "山下 監督",
    },
  ];

  const dispatches: UmpireDispatchRecordItem[] = [
    {
      id: "demo-disp-1",
      dispatchDate: "2026-11-15",
      startTime: "08:30",
      endTime: "12:30",
      dispatchType: "league_game",
      status: "scheduled",
      title: "秋季区民大会 準決勝（A面 第1・第2試合）",
      leagueOrTournament: "区軟式野球連盟 学童部",
      venueName: "市民球場 A面",
      matchCardText: "第1試合（2塁審）・第2試合（球審）",
      crewSize: 4,
      assignments: [
        {
          memberId: "demo-m-2",
          memberName: "田中 パパ",
          position: "P",
          gameCount: 2,
          allowanceNote: "弁当支給あり",
        },
        {
          memberId: "demo-m-3",
          memberName: "渡辺 パパ",
          position: "3B",
          gameCount: 2,
          allowanceNote: "弁当支給あり",
        },
      ],
      belongingsOrUniform:
        "連盟公式審判服・紺ズボン・黒靴・ハケ・インジケーター必携",
      importantNotice: "08:00 本部席前で審判ミーティング点呼あり（駐車証をダッシュボードに掲示）",
      notes: "雨天時は当日06:30に連盟連絡網で決定",
      createdByName: "田中 パパ",
      updatedAtIso: "2026-10-28T10:00:00.000Z",
      canDelete: true,
    },
    {
      id: "demo-disp-2",
      dispatchDate: "2026-04-12",
      startTime: "09:00",
      endTime: "15:00",
      dispatchType: "clinic",
      status: "completed",
      title: "春季 連盟審判技術・3人制ローテーション伝達講習会",
      leagueOrTournament: "区軟式野球連盟 審判部",
      venueName: "総合運動公園 野球場",
      matchCardText: "実技講習（投球判定・ボーク・3人制A/B/C/D移動）",
      crewSize: 3,
      assignments: [
        {
          memberId: "demo-m-2",
          memberName: "田中 パパ",
          position: "CLINIC",
          gameCount: 1,
        },
        {
          memberId: "demo-m-3",
          memberName: "渡辺 パパ",
          position: "CLINIC",
          gameCount: 1,
        },
        {
          memberId: "demo-m-4",
          memberName: "鈴木 パパ",
          position: "CLINIC",
          gameCount: 1,
        },
      ],
      belongingsOrUniform: "審判服またはチームジャージ・インジケーター・ハケ持参",
      importantNotice: "",
      notes: "連盟年間義務講習（3名受講完了）",
      createdByName: "田中 パパ",
      updatedAtIso: "2026-04-12T16:00:00.000Z",
      canDelete: true,
    },
  ];

  const trackRecords = computeMemberUmpireTrackRecords({
    adultMembers,
    skillProfiles,
    matchPlans,
    dispatches,
    yearFilter: "all",
    todayDateKey,
  });

  return {
    myMemberId: "demo-m-4",
    umpireSettings: parseTeamUmpireSettings(null),
    adultMembers,
    skillProfiles,
    matchPlans,
    dispatches,
    trackRecords,
  };
}
