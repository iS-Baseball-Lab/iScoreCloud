// filepath: src/app/liff/schedule/board/page.tsx
"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef, Suspense } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { LiffHeader } from "@/components/liff/LiffHeader";
import { LiffDataLoadErrorCard } from "@/components/liff/LiffDataLoadErrorCard";
import { ImportantNoticeBanner } from "@/components/liff/ImportantNoticeBanner";
import { useLiff, useLiffPermissions } from "@/components/liff/LiffProvider";

const AttendanceSummaryShareModal = dynamic(
  () =>
    import("@/components/liff/AttendanceSummaryShareModal").then(
      (m) => m.AttendanceSummaryShareModal
    ),
  { ssr: false }
);
const LineTextShareModal = dynamic(
  () =>
    import("@/components/liff/LineTextShareModal").then(
      (m) => m.LineTextShareModal
    ),
  { ssr: false }
);
import { fetchLiffJsonSWR, invalidateLiffApiCache, peekLiffApiCache } from "@/lib/liff/api-cache";
import { buildShareableLiffPageUrl } from "@/lib/liff/liff-client";
import { canGoBackInLiff, navigateToLiffRoot } from "@/lib/liff/navigation";
import { getJapaneseHolidayNameFromDateStr } from "@/lib/liff/japanese-holidays";
import {
  PLAYER_CONDITION_META,
  comparePlayersByConditionAndUniform,
  formatConditionPeriodRange,
  loadDemoPlayerConditionOverrides,
  normalizePlayerConditionStatus,
  resolveEffectivePlayerConditionOnDate,
  type PlayerConditionPeriod,
  type PlayerConditionStatus,
} from "@/lib/liff/player-condition";
import { buildParentToChildrenMap } from "@/lib/liff/group-attendance";
import {
  formatAttendanceGroupLabel,
  type AttendanceGroupOverride,
  type ResolvedAttendanceCategory,
} from "@/lib/roles";
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  ChevronLeft,
  Check,
  X,
  MessageSquare,
  ClipboardCopy,
  Lock,
  Unlock,
  Loader2,
  RefreshCw,
  Search,
  AlertCircle,
  HelpCircle,
  Info,
  Eye,
  EyeOff,
  ArrowUpDown,
  ChevronUp,
  ChevronDown,
  FileText,
  GripVertical,
  SlidersHorizontal,
  ClipboardCheck,
  Tag,
  Share2,
  Users,
} from "lucide-react";
import { Reorder, useDragControls } from "motion/react";
import { toast } from "sonner";

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 🏷️ 出欠ステータス定義 (ユーザー要望の5種＋未回答)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
type AttendanceMarkType = "duty" | "help" | "setup" | "game" | "absent" | "pending";

interface AttendanceStatusConfig {
  id: AttendanceMarkType;
  mark: string;
  label: string;
  shortLabel: string;
  badgeClass: string;
  buttonClass: string;
  description: string;
}

const ATTENDANCE_STATUSES: Record<AttendanceMarkType, AttendanceStatusConfig> = {
  duty: {
    id: "duty",
    mark: "◎",
    label: "出席（当番）",
    shortLabel: "当番",
    badgeClass: "bg-red-500 text-white font-black shadow-xs",
    buttonClass: "border-border bg-card text-foreground hover:bg-muted active:scale-95",
    description: "お茶当番・鍵当番・救急当番など",
  },
  help: {
    id: "help",
    mark: "○",
    label: "出席（ヘルプ）",
    shortLabel: "ヘルプ",
    badgeClass: "bg-blue-600 text-white font-black shadow-xs",
    buttonClass: "border-border bg-card text-foreground hover:bg-muted active:scale-95",
    description: "通常の練習・試合参加、車出し手伝いなど",
  },
  setup: {
    id: "setup",
    mark: "▲",
    label: "出席（設営・撤収のみ）",
    shortLabel: "設営撤収",
    badgeClass: "bg-amber-500 text-white font-black shadow-xs",
    buttonClass: "border-border bg-card text-foreground hover:bg-muted active:scale-95",
    description: "朝のグラウンド作り、または夕方の片付けのみ",
  },
  game: {
    id: "game",
    mark: "△",
    label: "出席（試合のみ）",
    shortLabel: "試合のみ",
    badgeClass: "bg-emerald-600 text-white font-black shadow-xs",
    buttonClass: "border-border bg-card text-foreground hover:bg-muted active:scale-95",
    description: "公式戦・練習試合の時間帯のみ参加",
  },
  absent: {
    id: "absent",
    mark: "×",
    label: "欠席",
    shortLabel: "欠席",
    badgeClass: "bg-slate-600 dark:bg-slate-500 text-white font-black shadow-xs",
    buttonClass: "border-border bg-card text-foreground hover:bg-muted active:scale-95",
    description: "終日不参加",
  },
  pending: {
    id: "pending",
    mark: "－",
    label: "未定・未回答",
    shortLabel: "未回答",
    badgeClass: "bg-slate-100 dark:bg-slate-800/70 text-slate-400 dark:text-slate-500 font-medium border border-border",
    buttonClass: "border-border bg-card text-foreground hover:bg-muted active:scale-95",
    description: "調整中または回答前",
  },
};

type GroupTabType = "all" | "player" | "parent" | "mother" | "father" | "staff";
type SortGroupKey = "player" | "mother" | "father" | "staff";

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 🏷️ グループ別 出欠ステータス設定定義
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
interface StatusSettingItem {
  id: AttendanceMarkType;
  mark: string;
  label: string;
  description?: string;
  enabled: boolean;
  bgClass: string;
}

type GroupStatusConfigMap = Record<SortGroupKey, StatusSettingItem[]>;

const STATUS_BG_CLASS_BY_ID: Record<AttendanceMarkType, string> = {
  duty: "bg-red-500",
  help: "bg-blue-600",
  setup: "bg-amber-500",
  game: "bg-emerald-600",
  absent: "bg-slate-600 dark:bg-slate-500",
  pending: "bg-slate-100 dark:bg-slate-800/70",
};

const DEFAULT_GROUP_STATUS_CONFIG: GroupStatusConfigMap = {
  player: [
    {
      id: "duty",
      mark: "◎",
      label: "出席",
      description: "終日参加（通常の練習・試合すべて参加）",
      enabled: true,
      bgClass: "bg-red-500",
    },
    {
      id: "help",
      mark: "○",
      label: "ヘルプ",
      description: "一部時間帯のみ参加・サポート参加",
      enabled: false,
      bgClass: "bg-blue-600",
    },
    {
      id: "setup",
      mark: "▲",
      label: "設営撤収",
      description: "準備・片付けの時間帯のみ参加",
      enabled: false,
      bgClass: "bg-amber-500",
    },
    {
      id: "game",
      mark: "△",
      label: "試合のみ",
      description: "試合の時間帯のみ参加（午前のみ・午後のみ等はコメントへ）",
      enabled: true,
      bgClass: "bg-emerald-600",
    },
    {
      id: "absent",
      mark: "×",
      label: "欠席",
      description: "終日お休み（理由があればコメント欄へ）",
      enabled: true,
      bgClass: "bg-slate-600 dark:bg-slate-500",
    },
  ],
  mother: [
    {
      id: "duty",
      mark: "◎",
      label: "当番",
      description: "お茶・救急・見守りなどの当番担当として参加",
      enabled: true,
      bgClass: "bg-red-500",
    },
    {
      id: "help",
      mark: "○",
      label: "ヘルプ",
      description: "車出し・配車協力・応援・お手伝い参加",
      enabled: true,
      bgClass: "bg-blue-600",
    },
    {
      id: "setup",
      mark: "▲",
      label: "設営撤収",
      description: "朝の準備または夕方の片付けのみ参加",
      enabled: true,
      bgClass: "bg-amber-500",
    },
    {
      id: "game",
      mark: "△",
      label: "試合のみ",
      description: "公式戦・練習試合の時間帯のみ応援・手伝い参加",
      enabled: true,
      bgClass: "bg-emerald-600",
    },
    {
      id: "absent",
      mark: "×",
      label: "欠席",
      description: "終日不参加（当番日の欠席はコメント欄へ）",
      enabled: true,
      bgClass: "bg-slate-600 dark:bg-slate-500",
    },
  ],
  father: [
    {
      id: "duty",
      mark: "◎",
      label: "当番",
      description: "審判・グラウンド当番・運営担当として参加",
      enabled: true,
      bgClass: "bg-red-500",
    },
    {
      id: "help",
      mark: "○",
      label: "ヘルプ",
      description: "練習手伝い・車出し・審判や記録のサポート参加",
      enabled: true,
      bgClass: "bg-blue-600",
    },
    {
      id: "setup",
      mark: "▲",
      label: "設営撤収",
      description: "朝のグラウンド設営または夕方の撤収のみ参加",
      enabled: true,
      bgClass: "bg-amber-500",
    },
    {
      id: "game",
      mark: "△",
      label: "試合のみ",
      description: "公式戦・練習試合の時間帯のみ帯同・協力",
      enabled: true,
      bgClass: "bg-emerald-600",
    },
    {
      id: "absent",
      mark: "×",
      label: "欠席",
      description: "終日不参加",
      enabled: true,
      bgClass: "bg-slate-600 dark:bg-slate-500",
    },
  ],
  staff: [
    {
      id: "duty",
      mark: "◎",
      label: "当番",
      description: "終日帯同・当番責任者として参加",
      enabled: true,
      bgClass: "bg-red-500",
    },
    {
      id: "help",
      mark: "○",
      label: "指導参加",
      description: "通常の練習・試合の指導参加",
      enabled: true,
      bgClass: "bg-blue-600",
    },
    {
      id: "setup",
      mark: "▲",
      label: "設営撤収",
      description: "グラウンド設営・撤収の時間帯のみ参加",
      enabled: true,
      bgClass: "bg-amber-500",
    },
    {
      id: "game",
      mark: "△",
      label: "試合のみ",
      description: "試合の時間帯のみベンチ入り・帯同",
      enabled: true,
      bgClass: "bg-emerald-600",
    },
    {
      id: "absent",
      mark: "×",
      label: "欠席",
      description: "終日不在",
      enabled: true,
      bgClass: "bg-slate-600 dark:bg-slate-500",
    },
  ],
};

function normalizeGroupStatusColors(
  config: Partial<GroupStatusConfigMap> | null | undefined
): GroupStatusConfigMap {
  const keys: SortGroupKey[] = ["player", "mother", "father", "staff"];
  const normalized: GroupStatusConfigMap = {
    player: DEFAULT_GROUP_STATUS_CONFIG.player,
    mother: DEFAULT_GROUP_STATUS_CONFIG.mother,
    father: DEFAULT_GROUP_STATUS_CONFIG.father,
    staff: DEFAULT_GROUP_STATUS_CONFIG.staff,
  };
  for (const key of keys) {
    const rawList = Array.isArray(config?.[key]) ? config?.[key] : null;
    const defaults = DEFAULT_GROUP_STATUS_CONFIG[key];
    normalized[key] = defaults.map((defItem) => {
      const found = rawList?.find((it) => it && it.id === defItem.id);
      return {
        id: defItem.id,
        mark: found?.mark || defItem.mark,
        label: typeof found?.label === "string" && found.label.trim() ? found.label : defItem.label,
        description:
          typeof found?.description === "string"
            ? found.description
            : defItem.description || "",
        enabled: typeof found?.enabled === "boolean" ? found.enabled : defItem.enabled,
        bgClass: STATUS_BG_CLASS_BY_ID[defItem.id] || defItem.bgClass,
      };
    });
  }
  return normalized;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 型定義
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
interface EventItem {
  id: string;
  title: string;
  description?: string;
  importantNotice?: string;
  dateStr: string;
  date: string;
  dayOfWeek: string;
  dutyGroup: string;
  location: string;
  eventType: string;
  statusSummary: {
    duty: number;
    help: number;
    setup: number;
    game: number;
    absent: number;
    totalPresent: number;
  };
}

interface MemberPerson {
  id: string;
  name: string;
  uniformNumber?: string;
  subText?: string;
  groupType: "player" | "parent" | "mother" | "father" | "staff";
  conditionStatus?: PlayerConditionStatus;
  conditionPeriods?: PlayerConditionPeriod[];
  linkedChildIds?: string[];
}

type MemberSortOrderMap = {
  player?: string[];
  mother?: string[];
  father?: string[];
  staff?: string[];
};

interface MatrixMyInfoPayload {
  memberId?: string | null;
  memberIds?: string[];
  playerIds?: string[];
  isITAdmin?: boolean;
  isManager?: boolean;
  groupType?: string;
  name?: string;
}

export interface AdultCategorySettingItem {
  id: string;
  name: string;
  roleLabel: string;
  subText: string;
  attendanceGroup: AttendanceGroupOverride;
  autoResolvedGroup: ResolvedAttendanceCategory;
  effectiveGroup: ResolvedAttendanceCategory;
}

interface AttendanceMatrixApiResponse {
  success: boolean;
  isDemo?: boolean;
  includesOnLeave?: boolean;
  error?: string;
  events?: EventItem[];
  groups?: {
    players?: MemberPerson[];
    parents?: MemberPerson[];
    mothers?: MemberPerson[];
    fathers?: MemberPerson[];
    staff?: MemberPerson[];
  };
  matrix?: Record<string, Record<string, { status: AttendanceMarkType; comment: string }>>;
  myInfo?: MatrixMyInfoPayload;
  attendanceStatusConfig?: Partial<GroupStatusConfigMap> | null;
  memberSortOrder?: MemberSortOrderMap;
  memberSubLabels?: Record<string, string>;
  adultCategorySettings?: AdultCategorySettingItem[];
}

interface MatrixSaveApiResponse {
  success?: boolean;
  error?: string;
}

function getTodayJST(): string {
  const d = new Date();
  const jstFormatter = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = jstFormatter.formatToParts(d);
  const y = parts.find(p => p.type === "year")?.value || String(d.getFullYear());
  const m = parts.find(p => p.type === "month")?.value || String(d.getMonth() + 1).padStart(2, "0");
  const day = parts.find(p => p.type === "day")?.value || String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 🔀 並び替え可能なメンバー行コンポーネント (Drag & Drop + ボタン)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
function SortableMemberRow({
  person,
  index,
  total,
  onMoveUp,
  onMoveDown,
}: {
  person: MemberPerson;
  index: number;
  total: number;
  onMoveUp: () => void;
  onMoveDown: () => void;
}) {
  const controls = useDragControls();

  return (
    <Reorder.Item
      as="div"
      value={person}
      id={person.id}
      dragListener={false}
      dragControls={controls}
      className="flex items-center justify-between p-1.5 rounded-xl bg-card border border-border hover:border-primary/40 shadow-xs transition-colors select-none"
      whileDrag={{
        scale: 1.02,
        boxShadow: "0 10px 25px -5px rgba(0, 0, 0, 0.25), 0 8px 10px -6px rgba(0, 0, 0, 0.2)",
        borderColor: "var(--primary)",
        backgroundColor: "var(--card)",
        zIndex: 50,
      }}
    >
      <div className="flex items-center gap-1.5 min-w-0 flex-1">
        {/* ドラッグハンドル */}
        <div
          onPointerDown={(e) => controls.start(e)}
          className="p-1 -ml-0.5 text-muted-foreground/60 hover:text-foreground active:text-primary cursor-grab active:cursor-grabbing touch-none shrink-0 rounded-md hover:bg-muted"
          title="ドラッグして並び替え"
        >
          <GripVertical className="w-4 h-4" />
        </div>

        <span className="w-4 h-4 rounded-full bg-muted text-[9px] font-black flex items-center justify-center text-muted-foreground shrink-0">
          {index + 1}
        </span>
        {person.uniformNumber && (
          <span className="text-[9px] font-black text-primary px-1 py-0.2 rounded bg-primary/10 shrink-0">
            #{person.uniformNumber}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1 min-w-0">
            <p className="text-[11px] font-black text-foreground truncate">{person.name}</p>
            {person.groupType === "player" &&
              normalizePlayerConditionStatus(person.conditionStatus) !== "active" && (
                <span
                  className={`px-1 py-0.2 rounded text-[8.5px] font-black shrink-0 ${
                    PLAYER_CONDITION_META[normalizePlayerConditionStatus(person.conditionStatus)]
                      .softBadgeClass
                  }`}
                >
                  {
                    PLAYER_CONDITION_META[normalizePlayerConditionStatus(person.conditionStatus)]
                      .matrixTag
                  }
                </span>
              )}
          </div>
          {person.subText && (
            <p className="text-[8.5px] text-muted-foreground truncate leading-none">{person.subText}</p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-0.5 shrink-0 ml-1">
        <button
          type="button"
          disabled={index === 0}
          onClick={onMoveUp}
          className="p-1 rounded-md bg-muted hover:bg-muted/80 disabled:opacity-20 disabled:pointer-events-none border border-border text-foreground active:scale-95 transition-all"
          title="1つ上へ"
        >
          <ChevronUp className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={index === total - 1}
          onClick={onMoveDown}
          className="p-1 rounded-md bg-muted hover:bg-muted/80 disabled:opacity-20 disabled:pointer-events-none border border-border text-foreground active:scale-95 transition-all"
          title="1つ下へ"
        >
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
      </div>
    </Reorder.Item>
  );
}

const VALID_GROUP_TABS: readonly GroupTabType[] = [
  "all",
  "player",
  "parent",
  "mother",
  "father",
  "staff",
] as const;

function parseUrlGroupTab(raw: string | null): GroupTabType | null {
  if (!raw) return null;
  return (VALID_GROUP_TABS as readonly string[]).includes(raw)
    ? (raw as GroupTabType)
    : null;
}

function parseUrlMonthParam(raw: string | null): string | null {
  if (!raw) return null;
  return /^\d{4}-\d{2}$/.test(raw) ? raw : null;
}

function AttendanceMatrixBoardContent() {
  const router = useRouter();
  const pathname = usePathname();
  const { liff, profile, currentTeam, isDemo } = useLiff();
  const { canMutate, canEditSchedule, canManageTeam } = useLiffPermissions();
  const effectiveCanMutate = canMutate || isDemo;
  const effectiveCanEditSchedule =
    canEditSchedule || canManageTeam || isDemo;
  const searchParams = useSearchParams();
  const urlGroupTab = parseUrlGroupTab(searchParams.get("group"));
  const urlMonthParam = parseUrlMonthParam(searchParams.get("month"));
  const hasUrlGroupParamRef = useRef<boolean>(Boolean(urlGroupTab));
  const matrixScrollRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const initialCachedMatrix = useMemo<AttendanceMatrixApiResponse | null>(() => {
    if (typeof window === "undefined") return null;
    const tid =
      currentTeam?.id ||
      localStorage.getItem("iscore_selectedTeamId") ||
      "demo-team";
    const rawUid =
      profile?.userId ||
      localStorage.getItem("iscore_user_id") ||
      localStorage.getItem("iscore_userId") ||
      "";
    const effectiveUid = rawUid === "cached-user" ? "" : rawUid;
    const effectiveName = profile?.displayName || localStorage.getItem("iscore_user_name") || "";
    const cachedMemberId = localStorage.getItem(`iscore_member_id_${tid}`) || "";
    const params = new URLSearchParams({
      teamId: tid,
      userId: effectiveUid,
      userName: effectiveName,
    });
    if (cachedMemberId) params.set("memberId", cachedMemberId);
    const hit = peekLiffApiCache<AttendanceMatrixApiResponse>(
      `/api/liff/attendance-matrix?${params.toString()}`
    );
    if (!hit?.success) return null;
    const hasId = Boolean(
      hit.myInfo?.memberId ||
        (hit.myInfo?.memberIds && hit.myInfo.memberIds.length > 0) ||
        (hit.myInfo?.playerIds && hit.myInfo.playerIds.length > 0) ||
        hit.isDemo
    );
    return hasId ? hit : null;
  }, [currentTeam?.id, profile?.userId, profile?.displayName]);

  const [isLoading, setIsLoading] = useState<boolean>(() => !initialCachedMatrix);
  const [events, setEvents] = useState<EventItem[]>(
    () => initialCachedMatrix?.events ?? []
  );
  const [groups, setGroups] = useState<{
    players: MemberPerson[];
    parents: MemberPerson[];
    mothers: MemberPerson[];
    fathers: MemberPerson[];
    staff: MemberPerson[];
  }>(() => {
    const g = initialCachedMatrix?.groups;
    if (!g) {
      return { players: [], parents: [], mothers: [], fathers: [], staff: [] };
    }
    const demoOverrides = initialCachedMatrix?.isDemo
      ? loadDemoPlayerConditionOverrides()
      : {};
    const hydratedPlayers = (g.players || [])
      .map((p) => {
        const override = demoOverrides[p.id];
        return {
          ...p,
          conditionStatus: override
            ? override.conditionStatus
            : normalizePlayerConditionStatus(p.conditionStatus),
        };
      })
      .sort(comparePlayersByConditionAndUniform);
    const mothers = g.mothers || [];
    const fathers = g.fathers || [];
    return {
      players: hydratedPlayers,
      parents: g.parents || [...mothers, ...fathers],
      mothers,
      fathers,
      staff: g.staff || [],
    };
  });
  const [matrix, setMatrix] = useState<
    Record<string, Record<string, { status: AttendanceMarkType; comment: string }>>
  >(() => initialCachedMatrix?.matrix ?? {});
  const [myInfo, setMyInfo] = useState<{
    memberId: string | null;
    memberIds: string[];
    playerIds: string[];
    isITAdmin: boolean;
    isManager: boolean;
    name: string;
  }>(() => {
    const mi = initialCachedMatrix?.myInfo;
    if (!mi) {
      return {
        memberId: null,
        memberIds: [],
        playerIds: [],
        isITAdmin: false,
        isManager: false,
        name: "",
      };
    }
    const resolvedMemberId = mi.memberId || null;
    return {
      memberId: resolvedMemberId,
      memberIds: Array.isArray(mi.memberIds)
        ? mi.memberIds
        : resolvedMemberId
        ? [resolvedMemberId]
        : [],
      playerIds: mi.playerIds || [],
      isITAdmin: Boolean(mi.isITAdmin),
      isManager: Boolean(mi.isManager),
      name: mi.name || "",
    };
  });

  // UI状態
  const [selectedGroupTab, setSelectedGroupTab] = useState<GroupTabType | null>(() => {
    if (urlGroupTab) return urlGroupTab;
    const gt = initialCachedMatrix?.myInfo?.groupType;
    if (gt === "father" || gt === "mother" || gt === "staff" || gt === "player") {
      return gt;
    }
    return initialCachedMatrix ? "player" : null;
  });
  const [searchQuery, setSearchQuery] = useState("");
  const [isManagerOverrideMode, setIsManagerOverrideMode] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState<string>(() => urlMonthParam || "all");
  const [showPastDates, setShowPastDates] = useState<boolean>(false);

  useEffect(() => {
    if (urlGroupTab) {
      hasUrlGroupParamRef.current = true;
      setSelectedGroupTab(urlGroupTab);
    }
    if (urlMonthParam) {
      setSelectedMonth(urlMonthParam);
    }
  }, [urlGroupTab, urlMonthParam]);

  // メンバー並び順状態
  const [memberSortOrder, setMemberSortOrder] = useState<MemberSortOrderMap>(() => {
    if (typeof window === "undefined") {
      return initialCachedMatrix?.memberSortOrder ?? {};
    }
    const tid =
      currentTeam?.id ||
      localStorage.getItem("iscore_selectedTeamId") ||
      "demo-team";
    let base: MemberSortOrderMap = {};
    try {
      const localSaved = localStorage.getItem(`iscore_matrix_order_${tid}`);
      if (localSaved) {
        base = JSON.parse(localSaved) as MemberSortOrderMap;
      }
    } catch {}
    if (initialCachedMatrix?.memberSortOrder) {
      base = { ...base, ...initialCachedMatrix.memberSortOrder };
    }
    return base;
  });
  const [isOrderModalOpen, setIsOrderModalOpen] = useState(false);
  const [orderModalGroup, setOrderModalGroup] = useState<SortGroupKey>("player");
  const [tempOrders, setTempOrders] = useState<Record<SortGroupKey, MemberPerson[]>>({
    player: [],
    mother: [],
    father: [],
    staff: [],
  });
  const [isSavingOrder, setIsSavingOrder] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const hasMatrixDataRef = useRef<boolean>(Boolean(initialCachedMatrix));
  const prevTeamIdRef = useRef<string | undefined>(currentTeam?.id);

  useEffect(() => {
    setMounted(true);
  }, []);

  // グループ別ステータス設定状態
  const [groupStatusConfig, setGroupStatusConfig] = useState<GroupStatusConfigMap>(() => {
    if (typeof window === "undefined") {
      return normalizeGroupStatusColors(initialCachedMatrix?.attendanceStatusConfig);
    }
    const tid =
      currentTeam?.id ||
      localStorage.getItem("iscore_selectedTeamId") ||
      "demo-team";
    let base: Partial<GroupStatusConfigMap> = {};
    try {
      const localSaved = localStorage.getItem(`iscore_matrix_status_config_${tid}`);
      if (localSaved) {
        base = JSON.parse(localSaved) as Partial<GroupStatusConfigMap>;
      }
    } catch {}
    if (initialCachedMatrix?.attendanceStatusConfig) {
      base = { ...base, ...initialCachedMatrix.attendanceStatusConfig };
    }
    return normalizeGroupStatusColors(base);
  });
  const [isStatusConfigModalOpen, setIsStatusConfigModalOpen] = useState(false);
  const [statusModalGroup, setStatusModalGroup] = useState<SortGroupKey>("player");
  const [tempStatusConfig, setTempStatusConfig] = useState<GroupStatusConfigMap>(DEFAULT_GROUP_STATUS_CONFIG);
  const [isSavingStatusConfig, setIsSavingStatusConfig] = useState(false);
  const [isLegendMeaningOpen, setIsLegendMeaningOpen] = useState(false);

  // 🏷️ メンバーサブラベル（班・役職等）状態
  const [memberSubLabels, setMemberSubLabels] = useState<Record<string, string>>(() => {
    if (typeof window === "undefined") {
      return initialCachedMatrix?.memberSubLabels ?? {};
    }
    const tid =
      currentTeam?.id ||
      localStorage.getItem("iscore_selectedTeamId") ||
      "demo-team";
    let base: Record<string, string> = {};
    try {
      const localSaved = localStorage.getItem(`iscore_matrix_sublabels_${tid}`);
      if (localSaved) {
        base = JSON.parse(localSaved) as Record<string, string>;
      }
    } catch {}
    if (initialCachedMatrix?.memberSubLabels) {
      base = { ...base, ...initialCachedMatrix.memberSubLabels };
    }
    return base;
  });
  const [isSubLabelsModalOpen, setIsSubLabelsModalOpen] = useState(false);
  const [isConfirmClearSubLabelsOpen, setIsConfirmClearSubLabelsOpen] = useState(false);
  const [subLabelsModalGroup, setSubLabelsModalGroup] = useState<SortGroupKey>("player");
  const [tempSubLabels, setTempSubLabels] = useState<Record<string, string>>({});
  const [isSavingSubLabels, setIsSavingSubLabels] = useState(false);

  // 単一メンバーのサブラベル即時編集モーダル
  const [editingSingleSubLabel, setEditingSingleSubLabel] = useState<{
    person: MemberPerson;
    label: string;
  } | null>(null);
  const [isSavingSingleSubLabel, setIsSavingSingleSubLabel] = useState(false);

  // 👥 メンバー出欠カテゴリ一括設定状態
  const [adultCategorySettings, setAdultCategorySettings] = useState<
    AdultCategorySettingItem[]
  >(() => initialCachedMatrix?.adultCategorySettings ?? []);
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [tempCategoryMap, setTempCategoryMap] = useState<
    Record<string, AttendanceGroupOverride>
  >({});
  const [categoryModalFilter, setCategoryModalFilter] = useState<
    "all" | "mother" | "father" | "staff" | "none"
  >("all");
  const [categoryModalSearch, setCategoryModalSearch] = useState("");
  const [isSavingCategories, setIsSavingCategories] = useState(false);

  // 編集モーダル状態
  const [editingCell, setEditingCell] = useState<{
    eventId: string;
    eventTitle: string;
    eventDate: string;
    person: MemberPerson;
    currentStatus: AttendanceMarkType;
    comment: string;
  } | null>(null);
  const [isSavingCell, setIsSavingCell] = useState(false);

  // 💬 コメント閲覧モーダル状態（編集権限がないユーザー用）
  const [viewingComment, setViewingComment] = useState<{
    eventId: string;
    eventTitle: string;
    eventDate: string;
    person: MemberPerson;
    status: AttendanceMarkType;
    comment: string;
  } | null>(null);

  // 日別メモ編集状態
  const [editingDayNote, setEditingDayNote] = useState<{
    eventId: string;
    eventTitle: string;
    eventDate: string;
    description: string;
    importantNotice: string;
  } | null>(null);
  const [isSavingDayNote, setIsSavingDayNote] = useState(false);

  // 📋 出欠集計テキスト作成・共有（コピー＆LINE転送）モーダル状態
  const [sharingSummaryEvent, setSharingSummaryEvent] = useState<EventItem | null>(null);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isToolsSheetOpen, setIsToolsSheetOpen] = useState(false);
  const [isPageShareModalOpen, setIsPageShareModalOpen] = useState(false);

  const handleBackNavigation = useCallback(() => {
    if (canGoBackInLiff()) {
      router.back();
    } else {
      navigateToLiffRoot(router, pathname);
    }
  }, [router, pathname]);

  const handleSelectGroupTab = useCallback((nextTab: GroupTabType) => {
    setSelectedGroupTab(nextTab);
    if (matrixScrollRef.current) {
      matrixScrollRef.current.scrollLeft = 0;
    }
  }, []);

  const handleSelectMonth = useCallback((nextMonth: string) => {
    setSelectedMonth(nextMonth);
    if (matrixScrollRef.current) {
      matrixScrollRef.current.scrollTop = 0;
    }
  }, []);

  const handleShareBoardPage = useCallback(() => {
    setIsToolsSheetOpen(false);
    setIsPageShareModalOpen(true);
  }, []);

  const applyMatrixPayload = useCallback(
    (data: AttendanceMatrixApiResponse, teamId: string, isInitialApply: boolean) => {
      if (!data.success) return;

      setEvents(data.events || []);
      const g = data.groups || {};
      const demoConditionOverrides = data.isDemo ? loadDemoPlayerConditionOverrides() : {};
      const effectivePlayers: MemberPerson[] = (g.players || [])
        .map((p) => {
          const override = demoConditionOverrides[p.id];
          const cond = override
            ? override.conditionStatus
            : normalizePlayerConditionStatus(p.conditionStatus);
          const periods = override ? override.conditionPeriods : p.conditionPeriods || [];
          return {
            ...p,
            conditionStatus: cond,
            conditionPeriods: periods,
          };
        })
        .sort(comparePlayersByConditionAndUniform);

      const rawMothers = g.mothers || [];
      const rawFathers = g.fathers || [];
      const fallbackParentMap = buildParentToChildrenMap({
        players: effectivePlayers.map((ep) => ({
          id: ep.id,
          name: ep.name,
          isActive: true,
          conditionStatus: ep.conditionStatus,
          conditionPeriods: ep.conditionPeriods,
        })),
        teamMembers: [...rawMothers, ...rawFathers].map((m) => ({
          id: m.id,
          name: m.name,
          memberType: "parent",
          status: "active",
        })),
        relations: [],
      });
      const effectivePlayerMap = new Map(effectivePlayers.map((ep) => [ep.id, ep]));
      const enrichParentPerson = (m: MemberPerson): MemberPerson => {
        const cIds =
          Array.isArray(m.linkedChildIds) && m.linkedChildIds.length > 0
            ? m.linkedChildIds
            : fallbackParentMap.get(m.id) || [];
        const allKidsLeaveToday =
          cIds.length > 0 &&
          cIds.every((cid) => effectivePlayerMap.get(cid)?.conditionStatus === "on_leave");
        return {
          ...m,
          linkedChildIds: cIds,
          conditionStatus: allKidsLeaveToday ? "on_leave" : "active",
        };
      };

      const mothers = rawMothers.map(enrichParentPerson);
      const fathers = rawFathers.map(enrichParentPerson);
      const parents = (g.parents || [...mothers, ...fathers]).map(enrichParentPerson);
      setGroups({
        players: effectivePlayers,
        parents: parents,
        mothers: mothers,
        fathers: fathers,
        staff: g.staff || [],
      });
      setMatrix(data.matrix || {});
      if (data.myInfo) {
        const resolvedMemberId = data.myInfo.memberId || null;
        const resolvedMemberIds = Array.isArray(data.myInfo.memberIds)
          ? data.myInfo.memberIds
          : resolvedMemberId
          ? [resolvedMemberId]
          : [];
        setMyInfo({
          memberId: resolvedMemberId,
          memberIds: resolvedMemberIds,
          playerIds: data.myInfo.playerIds || [],
          isITAdmin: !!data.myInfo.isITAdmin,
          isManager: !!data.myInfo.isManager,
          name: data.myInfo.name || "",
        });
        if (typeof window !== "undefined" && !data.isDemo) {
          if (resolvedMemberId) {
            localStorage.setItem(`iscore_member_id_${teamId}`, resolvedMemberId);
          } else {
            localStorage.removeItem(`iscore_member_id_${teamId}`);
          }
        }
        if (isInitialApply) {
          // 🛡️ 初期状態は誤操作防止のため「通常入力（OFF）」
          setIsManagerOverrideMode(false);
        }
      }

      if (isInitialApply && !hasUrlGroupParamRef.current) {
        // 🌟 1. 自分が所属するグループの初期選択 (父・母・スタッフ・選手)
        const myId = data.myInfo?.memberId;
        const myIdsSet = new Set<string>(
          myId
            ? [myId]
            : Array.isArray(data.myInfo?.memberIds)
            ? data.myInfo.memberIds
            : []
        );
        const myGroupType = data.myInfo?.groupType;

        if (myGroupType === "father") {
          setSelectedGroupTab("father");
        } else if (myGroupType === "mother") {
          setSelectedGroupTab("mother");
        } else if (myGroupType === "staff") {
          setSelectedGroupTab("staff");
        } else if (myGroupType === "player") {
          setSelectedGroupTab("player");
        } else if (myIdsSet.size > 0 || (data.myInfo?.playerIds || []).length > 0) {
          const myPlayerIdsSet = new Set<string>(data.myInfo?.playerIds || []);
          if (fathers.some((f: MemberPerson) => myIdsSet.has(f.id))) {
            setSelectedGroupTab("father");
          } else if (mothers.some((m: MemberPerson) => myIdsSet.has(m.id))) {
            setSelectedGroupTab("mother");
          } else if ((g.staff || []).some((s: MemberPerson) => myIdsSet.has(s.id))) {
            setSelectedGroupTab("staff");
          } else if (parents.some((p: MemberPerson) => myIdsSet.has(p.id))) {
            setSelectedGroupTab("father");
          } else if (
            effectivePlayers.some(
              (p: MemberPerson) => myIdsSet.has(p.id) || myPlayerIdsSet.has(p.id)
            )
          ) {
            setSelectedGroupTab("player");
          } else {
            setSelectedGroupTab("player");
          }
        } else {
          setSelectedGroupTab("player");
        }
      }

      // 🌟 2. グループ別ステータス設定の復元（LocalStorage ＆ サーバー設定）
      let effectiveStatusRaw: Partial<GroupStatusConfigMap> = {};
      try {
        const localKey = `iscore_matrix_status_config_${teamId}`;
        const localSaved = localStorage.getItem(localKey);
        if (localSaved) {
          const parsed = JSON.parse(localSaved) as Partial<GroupStatusConfigMap>;
          effectiveStatusRaw = { ...effectiveStatusRaw, ...parsed };
        }
      } catch {}

      if (data.attendanceStatusConfig) {
        effectiveStatusRaw = { ...effectiveStatusRaw, ...data.attendanceStatusConfig };
      }
      const normalizedStatusConfig = normalizeGroupStatusColors(effectiveStatusRaw);
      setGroupStatusConfig(normalizedStatusConfig);
      if (data.attendanceStatusConfig && typeof window !== "undefined") {
        try {
          localStorage.setItem(
            `iscore_matrix_status_config_${teamId}`,
            JSON.stringify(normalizedStatusConfig)
          );
        } catch {}
      }

      // メンバー並び順の復元（LocalStorage ＆ サーバー設定）
      let effectiveOrder: MemberSortOrderMap = {};
      try {
        const localKey = `iscore_matrix_order_${teamId}`;
        const localSaved = localStorage.getItem(localKey);
        if (localSaved) effectiveOrder = JSON.parse(localSaved);
      } catch {}

      if (data.memberSortOrder && Object.keys(data.memberSortOrder).length > 0) {
        effectiveOrder = { ...effectiveOrder, ...data.memberSortOrder };
      }
      setMemberSortOrder(effectiveOrder);

      // 🏷️ メンバーサブラベル（班・役職等）の復元（LocalStorage ＆ サーバー設定）
      let effectiveSubLabels: Record<string, string> = {};
      try {
        const localKey = `iscore_matrix_sublabels_${teamId}`;
        const localSaved = localStorage.getItem(localKey);
        if (localSaved) effectiveSubLabels = JSON.parse(localSaved);
      } catch {}

      if (data.memberSubLabels && Object.keys(data.memberSubLabels).length > 0) {
        effectiveSubLabels = { ...effectiveSubLabels, ...data.memberSubLabels };
      }
      setMemberSubLabels(effectiveSubLabels);
      setAdultCategorySettings(
        Array.isArray(data.adultCategorySettings)
          ? data.adultCategorySettings
          : []
      );
      hasMatrixDataRef.current = true;
      setLoadError(null);
    },
    []
  );

  // チーム切替時: 全モーダルを閉じ、次チームのキャッシュ即時復元または旧チームデータをクリア
  useEffect(() => {
    if (prevTeamIdRef.current === currentTeam?.id) return;
    prevTeamIdRef.current = currentTeam?.id;

    setEditingCell(null);
    setViewingComment(null);
    setEditingDayNote(null);
    setIsOrderModalOpen(false);
    setIsStatusConfigModalOpen(false);
    setIsSubLabelsModalOpen(false);
    setIsConfirmClearSubLabelsOpen(false);
    setEditingSingleSubLabel(null);
    setIsCategoryModalOpen(false);
    setSharingSummaryEvent(null);
    setIsLegendMeaningOpen(false);
    setIsToolsSheetOpen(false);
    setIsPageShareModalOpen(false);
    setIsSearchOpen(false);
    setIsManagerOverrideMode(false);
    setLoadError(null);

    if (typeof window === "undefined") return;
    const nextTid =
      currentTeam?.id ||
      localStorage.getItem("iscore_selectedTeamId") ||
      "demo-team";
    const rawUid =
      profile?.userId ||
      localStorage.getItem("iscore_user_id") ||
      localStorage.getItem("iscore_userId") ||
      "";
    const effectiveUid = rawUid === "cached-user" ? "" : rawUid;
    const effectiveName = profile?.displayName || localStorage.getItem("iscore_user_name") || "";
    const cachedMemberId = localStorage.getItem(`iscore_member_id_${nextTid}`) || "";
    const params = new URLSearchParams({
      teamId: nextTid,
      userId: effectiveUid,
      userName: effectiveName,
    });
    if (cachedMemberId) params.set("memberId", cachedMemberId);
    const nextCached = peekLiffApiCache<AttendanceMatrixApiResponse>(
      `/api/liff/attendance-matrix?${params.toString()}`
    );
    const nextHasId = Boolean(
      nextCached?.success &&
        (nextCached.myInfo?.memberId ||
          (nextCached.myInfo?.memberIds && nextCached.myInfo.memberIds.length > 0) ||
          (nextCached.myInfo?.playerIds && nextCached.myInfo.playerIds.length > 0) ||
          nextCached.isDemo)
    );
    if (nextCached && nextHasId) {
      applyMatrixPayload(nextCached, nextTid, true);
      setIsLoading(false);
    } else {
      hasMatrixDataRef.current = false;
      setEvents([]);
      setGroups({ players: [], parents: [], mothers: [], fathers: [], staff: [] });
      setMatrix({});
      setMemberSortOrder({});
      setMemberSubLabels({});
      setAdultCategorySettings([]);
      setMyInfo({
        memberId: null,
        memberIds: [],
        playerIds: [],
        isITAdmin: false,
        isManager: false,
        name: "",
      });
      setIsLoading(true);
    }
  }, [applyMatrixPayload, currentTeam?.id, profile?.userId, profile?.displayName]);

  // データ取得（SWRキャッシュ即時表示 ＋ バックグラウンド最新化で古い権限キャッシュ固定化を完全防止）
  const loadMatrixData = useCallback(
    async (forceRefresh = false) => {
      const teamId =
        currentTeam?.id ||
        (typeof window !== "undefined" ? localStorage.getItem("iscore_selectedTeamId") : "") ||
        "demo-team";
      const rawUid =
        profile?.userId ||
        (typeof window !== "undefined"
          ? localStorage.getItem("iscore_user_id") || localStorage.getItem("iscore_userId") || ""
          : "");
      const effectiveUid = rawUid === "cached-user" ? "" : rawUid;
      const effectiveName =
        profile?.displayName ||
        (typeof window !== "undefined" ? localStorage.getItem("iscore_user_name") || "" : "");
      const cachedMemberId =
        typeof window !== "undefined" ? localStorage.getItem(`iscore_member_id_${teamId}`) || "" : "";

      const params = new URLSearchParams({
        teamId,
        userId: effectiveUid,
        userName: effectiveName,
      });
      if (cachedMemberId) {
        params.set("memberId", cachedMemberId);
      }
      const endpoint = `/api/liff/attendance-matrix?${params.toString()}`;

      const cached = !forceRefresh ? peekLiffApiCache<AttendanceMatrixApiResponse>(endpoint) : null;
      const cachedHasIdentity = Boolean(
        cached?.myInfo?.memberId ||
          (cached?.myInfo?.memberIds && cached.myInfo.memberIds.length > 0) ||
          (cached?.myInfo?.playerIds && cached.myInfo.playerIds.length > 0) ||
          cached?.isDemo
      );

      if (cached && cachedHasIdentity) {
        applyMatrixPayload(cached, teamId, true);
        setSelectedGroupTab((prev) => prev ?? "player");
        setIsLoading(false);
      } else if (!hasMatrixDataRef.current) {
        setIsLoading(true);
      }
      setLoadError(null);

      try {
        const shouldForce =
          forceRefresh || Boolean(cached && !cachedHasIdentity && (effectiveUid || effectiveName));
        const data = await fetchLiffJsonSWR<AttendanceMatrixApiResponse>(endpoint, {
          forceRefresh: shouldForce,
          freshMs: cached && !cached.includesOnLeave ? 0 : undefined,
          onRevalidate: (fresh) => {
            applyMatrixPayload(fresh, teamId, false);
          },
        });
        applyMatrixPayload(data, teamId, !(cached && cachedHasIdentity));
      } catch (err) {
        console.error("Matrix load error:", err);
        if (!cached) {
          if (!hasMatrixDataRef.current) {
            setLoadError("出欠一覧表データの読み込みに失敗しました");
          }
          toast.error("出欠一覧表データの読み込みに失敗しました");
        }
      } finally {
        setSelectedGroupTab((prev) => prev ?? "player");
        setIsLoading(false);
      }
    },
    [applyMatrixPayload, currentTeam?.id, profile?.userId, profile?.displayName]
  );

  useEffect(() => {
    void loadMatrixData(false);
  }, [loadMatrixData]);

  const todayStr = useMemo(() => getTodayJST(), []);
  const currentMonthStr = useMemo(() => todayStr.slice(0, 7), [todayStr]);

  // 利用可能な月リスト（イベント一覧からユニーク抽出）
  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    if (currentMonthStr) set.add(currentMonthStr);
    for (const ev of events) {
      if (ev.dateStr && ev.dateStr.length >= 7) {
        set.add(ev.dateStr.slice(0, 7));
      }
    }
    return Array.from(set).sort();
  }, [events, currentMonthStr]);

  // 絞り込み済みイベントリスト（月選択 ＆ 過去日表示トグル反映）
  const filteredEvents = useMemo(() => {
    let list = events;

    // 1. 月フィルター
    if (selectedMonth !== "all") {
      list = list.filter(ev => ev.dateStr.startsWith(selectedMonth));
    }

    // 2. 過去日フィルター
    if (!showPastDates) {
      const isSpecificPastMonth = selectedMonth !== "all" && selectedMonth < currentMonthStr;
      if (!isSpecificPastMonth) {
        list = list.filter(ev => ev.dateStr >= todayStr);
      }
    }

    return list;
  }, [events, selectedMonth, showPastDates, todayStr, currentMonthStr]);

  const playerByIdMap = useMemo(
    () => new Map(groups.players.map((p) => [p.id, p])),
    [groups.players]
  );

  const resolvePersonConditionOnDate = useCallback(
    (
      person: MemberPerson,
      dateKey?: string | null
    ): { status: PlayerConditionStatus; period: PlayerConditionPeriod | null } => {
      if (person.groupType === "player") {
        const eff = resolveEffectivePlayerConditionOnDate({
          conditionPeriods: person.conditionPeriods,
          fallbackStatus: person.conditionStatus,
          dateKey,
          todayKey: todayStr,
        });
        return { status: eff.status, period: eff.period };
      }

      if (
        person.groupType === "mother" ||
        person.groupType === "father" ||
        person.groupType === "parent"
      ) {
        const childIds = person.linkedChildIds || [];
        if (childIds.length > 0) {
          let firstLeavePeriod: PlayerConditionPeriod | null = null;
          const allOnLeave = childIds.every((cid) => {
            const child = playerByIdMap.get(cid);
            if (!child) return false;
            const eff = resolveEffectivePlayerConditionOnDate({
              conditionPeriods: child.conditionPeriods,
              fallbackStatus: child.conditionStatus,
              dateKey,
              todayKey: todayStr,
            });
            if (eff.status === "on_leave") {
              if (!firstLeavePeriod && eff.period) {
                firstLeavePeriod = eff.period;
              }
              return true;
            }
            return false;
          });
          if (allOnLeave) {
            return { status: "on_leave", period: firstLeavePeriod };
          }
        }
      }

      return { status: "active", period: null };
    },
    [playerByIdMap, todayStr]
  );

  // 表示中の月・日程リスト全体におけるヘッダー代表コンディション（表示月が休部前/復帰後の場合は通常扱い）
  const resolvePersonHeaderCondition = useCallback(
    (
      person: MemberPerson
    ): { status: PlayerConditionStatus; period: PlayerConditionPeriod | null } => {
      if (filteredEvents.length > 0) {
        const allLeaveInView = filteredEvents.every(
          (ev) => resolvePersonConditionOnDate(person, ev.dateStr).status === "on_leave"
        );
        if (allLeaveInView) {
          return resolvePersonConditionOnDate(person, filteredEvents[0].dateStr);
        }
        if (person.groupType === "player") {
          const anyRehab = filteredEvents.find(
            (ev) => resolvePersonConditionOnDate(person, ev.dateStr).status === "rehab"
          );
          if (anyRehab) return resolvePersonConditionOnDate(person, anyRehab.dateStr);
          const anyRestricted = filteredEvents.find(
            (ev) => resolvePersonConditionOnDate(person, ev.dateStr).status === "restricted"
          );
          if (anyRestricted) return resolvePersonConditionOnDate(person, anyRestricted.dateStr);
        }
        return { status: "active", period: null };
      }
      return resolvePersonConditionOnDate(person, todayStr);
    },
    [filteredEvents, resolvePersonConditionOnDate, todayStr]
  );

  // メンバー並び替えヘルパー関数（カスタム並び順登録済みでも、表示期間全体で休部中の選手・父母は末尾へ配置）
  const sortMembersByCustomOrder = useCallback(
    (members: MemberPerson[], orderIds?: string[]) => {
      const hasCustomOrder = Boolean(orderIds && orderIds.length > 0);
      const orderMap = new Map<string, number>();
      if (orderIds) {
        orderIds.forEach((id, idx) => orderMap.set(id, idx));
      }

      return [...members].sort((a, b) => {
        const aLeave = resolvePersonHeaderCondition(a).status === "on_leave";
        const bLeave = resolvePersonHeaderCondition(b).status === "on_leave";
        if (aLeave !== bLeave) {
          return aLeave ? 1 : -1;
        }
        if (hasCustomOrder) {
          const idxA = orderMap.has(a.id) ? orderMap.get(a.id)! : 9999;
          const idxB = orderMap.has(b.id) ? orderMap.get(b.id)! : 9999;
          if (idxA !== idxB) return idxA - idxB;
        }
        if (a.groupType === "player" && b.groupType === "player") {
          return comparePlayersByConditionAndUniform(
            { ...a, conditionStatus: aLeave ? "on_leave" : "active" },
            { ...b, conditionStatus: bLeave ? "on_leave" : "active" }
          );
        }
        return hasCustomOrder ? a.name.localeCompare(b.name, "ja") : 0;
      });
    },
    [resolvePersonHeaderCondition]
  );

  // 選択されたタブに応じたメンバー一覧（カスタム並び順適用）
  const currentMembers = useMemo(() => {
    let list: MemberPerson[] = [];

    const sortedPlayers = sortMembersByCustomOrder(groups.players, memberSortOrder.player);
    const sortedMothers = sortMembersByCustomOrder(groups.mothers, memberSortOrder.mother);
    const sortedFathers = sortMembersByCustomOrder(groups.fathers, memberSortOrder.father);
    const sortedStaff = sortMembersByCustomOrder(groups.staff, memberSortOrder.staff);
    const otherParents = groups.parents.filter(
      p => !groups.mothers.some(m => m.id === p.id) && !groups.fathers.some(f => f.id === p.id)
    );

    if (selectedGroupTab === "all") {
      const combined = [
        ...sortedPlayers,
        ...sortedMothers,
        ...sortedFathers,
        ...sortedStaff,
        ...otherParents,
      ];
      const seen = new Set<string>();
      list = combined.filter(m => {
        if (seen.has(m.id)) return false;
        seen.add(m.id);
        return true;
      });
    } else if (selectedGroupTab === "player") {
      list = sortedPlayers;
    } else if (selectedGroupTab === "mother") {
      list = sortedMothers;
    } else if (selectedGroupTab === "father") {
      list = sortedFathers;
    } else if (selectedGroupTab === "staff") {
      list = sortedStaff;
    } else if (selectedGroupTab === "parent") {
      list = [...sortedMothers, ...sortedFathers, ...otherParents];
    }

    if (!searchQuery.trim()) return list;
    const q = searchQuery.toLowerCase().trim();
    return list.filter(m => 
      m.name.toLowerCase().includes(q) ||
      (m.subText && m.subText.toLowerCase().includes(q)) ||
      (memberSubLabels[m.id] && memberSubLabels[m.id].toLowerCase().includes(q))
    );
  }, [selectedGroupTab, groups, memberSortOrder, sortMembersByCustomOrder, searchQuery, memberSubLabels]);

  // モーダルを開く処理
  const handleOpenOrderModal = () => {
    setOrderModalGroup(
      !selectedGroupTab || selectedGroupTab === "all" || selectedGroupTab === "parent" ? "player" : selectedGroupTab
    );
    setTempOrders({
      player: sortMembersByCustomOrder(groups.players, memberSortOrder.player),
      mother: sortMembersByCustomOrder(groups.mothers, memberSortOrder.mother),
      father: sortMembersByCustomOrder(groups.fathers, memberSortOrder.father),
      staff: sortMembersByCustomOrder(groups.staff, memberSortOrder.staff),
    });
    setIsOrderModalOpen(true);
  };

  // アイテムの上下移動処理
  const handleMoveItem = (fromIndex: number, direction: -1 | 1) => {
    const toIndex = fromIndex + direction;
    const currentList = tempOrders[orderModalGroup];
    if (toIndex < 0 || toIndex >= currentList.length) return;

    const newList = [...currentList];
    const [moved] = newList.splice(fromIndex, 1);
    newList.splice(toIndex, 0, moved);

    setTempOrders(prev => ({
      ...prev,
      [orderModalGroup]: newList,
    }));
  };

  // プリセット整列処理
  const handlePresetSort = (type: "number" | "name" | "reset") => {
    let original = groups.players;
    if (orderModalGroup === "mother") original = groups.mothers;
    else if (orderModalGroup === "father") original = groups.fathers;
    else if (orderModalGroup === "staff") original = groups.staff;

    const sorted = [...original];
    if (type === "number") {
      sorted.sort(comparePlayersByConditionAndUniform);
    } else if (type === "name") {
      sorted.sort((a, b) => a.name.localeCompare(b.name, "ja"));
    } else if (type === "reset" && orderModalGroup === "player") {
      sorted.sort(comparePlayersByConditionAndUniform);
    }

    setTempOrders(prev => ({
      ...prev,
      [orderModalGroup]: sorted,
    }));
  };

  // 並び順の保存処理
  const handleSaveOrder = async () => {
    setIsSavingOrder(true);
    const newOrder: MemberSortOrderMap = {
      player: tempOrders.player.map(p => p.id),
      mother: tempOrders.mother.map(p => p.id),
      father: tempOrders.father.map(p => p.id),
      staff: tempOrders.staff.map(p => p.id),
    };

    setMemberSortOrder(newOrder);

    const teamId = currentTeam?.id || "demo-team";
    try {
      localStorage.setItem(`iscore_matrix_order_${teamId}`, JSON.stringify(newOrder));
    } catch {}

    try {
      if (teamId && teamId !== "demo-team") {
        const res = await fetch("/api/liff/attendance-matrix/member-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ teamId, memberSortOrder: newOrder }),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
      }
      invalidateLiffApiCache();
      toast.success("メンバー列の並び順を保存しました！");
      setIsOrderModalOpen(false);
    } catch (err: unknown) {
      console.error("Order save error:", err);
      toast.error("並び順のサーバー保存に失敗しました");
    } finally {
      setIsSavingOrder(false);
    }
  };

  // 🏷️ ステータス設定モーダルを開く
  const handleOpenStatusConfigModal = () => {
    setStatusModalGroup(
      !selectedGroupTab || selectedGroupTab === "all" || selectedGroupTab === "parent" ? "player" : selectedGroupTab
    );
    setTempStatusConfig(normalizeGroupStatusColors(JSON.parse(JSON.stringify(groupStatusConfig)) as GroupStatusConfigMap));
    setIsStatusConfigModalOpen(true);
  };

  // ステータスの有効/無効トグル
  const handleToggleStatus = (statusId: AttendanceMarkType) => {
    setTempStatusConfig((prev) => {
      const list = prev[statusModalGroup] || [];
      const updated = list.map((item) =>
        item.id === statusId ? { ...item, enabled: !item.enabled } : item
      );
      return {
        ...prev,
        [statusModalGroup]: updated,
      };
    });
  };

  // ステータスの名称変更
  const handleChangeStatusLabel = (statusId: AttendanceMarkType, newLabel: string) => {
    setTempStatusConfig((prev) => {
      const list = prev[statusModalGroup] || [];
      const updated = list.map((item) =>
        item.id === statusId ? { ...item, label: newLabel } : item
      );
      return {
        ...prev,
        [statusModalGroup]: updated,
      };
    });
  };

  // 確認項目の意味合い（補足説明）変更
  const handleChangeStatusDescription = (
    statusId: AttendanceMarkType,
    newDescription: string
  ) => {
    setTempStatusConfig((prev) => {
      const list = prev[statusModalGroup] || [];
      const updated = list.map((item) =>
        item.id === statusId ? { ...item, description: newDescription } : item
      );
      return {
        ...prev,
        [statusModalGroup]: updated,
      };
    });
  };

  // 別グループ（母⇄父等）の項目設定を反映
  const handleCopyStatusFromGroup = (sourceGroup: SortGroupKey) => {
    const groupLabelMap: Record<SortGroupKey, string> = {
      player: "選手",
      mother: "母",
      father: "父",
      staff: "スタッフ",
    };
    setTempStatusConfig((prev) => ({
      ...prev,
      [statusModalGroup]: (prev[sourceGroup] || DEFAULT_GROUP_STATUS_CONFIG[sourceGroup]).map(
        (item) => ({ ...item })
      ),
    }));
    toast.info(
      `「${groupLabelMap[sourceGroup]}」の項目設定を「${groupLabelMap[statusModalGroup]}」に反映しました`
    );
  };

  // グループのステータス設定をデフォルトにリセット
  const handleResetStatusGroup = () => {
    setTempStatusConfig((prev) => ({
      ...prev,
      [statusModalGroup]: DEFAULT_GROUP_STATUS_CONFIG[statusModalGroup].map((item) => ({
        ...item,
      })),
    }));
    toast.info(
      `${
        statusModalGroup === "player"
          ? "選手"
          : statusModalGroup === "mother"
          ? "母"
          : statusModalGroup === "father"
          ? "父"
          : "スタッフ"
      }の確認項目設定を初期値に戻しました`
    );
  };

  // ステータス設定の保存
  const handleSaveStatusConfig = async () => {
    setIsSavingStatusConfig(true);
    const groupKeys: SortGroupKey[] = ["player", "mother", "father", "staff"];
    const sanitizedConfig: GroupStatusConfigMap = {
      player: [],
      mother: [],
      father: [],
      staff: [],
    };
    for (const key of groupKeys) {
      const defaults = DEFAULT_GROUP_STATUS_CONFIG[key];
      const currentList = tempStatusConfig[key] || defaults;
      sanitizedConfig[key] = defaults.map((defItem) => {
        const found = currentList.find((it) => it.id === defItem.id);
        const trimmedLabel = (found?.label ?? "").trim();
        const trimmedDesc =
          typeof found?.description === "string"
            ? found.description.trim()
            : defItem.description || "";
        return {
          id: defItem.id,
          mark: found?.mark || defItem.mark,
          label: trimmedLabel || defItem.label,
          description: trimmedDesc,
          enabled: typeof found?.enabled === "boolean" ? found.enabled : defItem.enabled,
          bgClass: STATUS_BG_CLASS_BY_ID[defItem.id] || defItem.bgClass,
        };
      });
    }

    setGroupStatusConfig(sanitizedConfig);

    const teamId = currentTeam?.id || "demo-team";
    try {
      localStorage.setItem(
        `iscore_matrix_status_config_${teamId}`,
        JSON.stringify(sanitizedConfig)
      );
    } catch {}

    try {
      if (teamId && teamId !== "demo-team") {
        const res = await fetch("/api/liff/attendance-matrix/status-config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ teamId, statusConfig: sanitizedConfig }),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
      }
      invalidateLiffApiCache();
      toast.success("確認項目の設定を保存しました");
      setIsStatusConfigModalOpen(false);
    } catch (err: unknown) {
      console.error("Failed to save status config:", err);
      toast.error("確認項目の設定保存に失敗しました");
    } finally {
      setIsSavingStatusConfig(false);
    }
  };

  // 🏷️ メンバーサブラベル（班・役職等）一括編集モーダルを開く
  const handleOpenSubLabelsModal = () => {
    setSubLabelsModalGroup(
      !selectedGroupTab || selectedGroupTab === "all" || selectedGroupTab === "parent" ? "player" : selectedGroupTab
    );
    setTempSubLabels({ ...memberSubLabels });
    setIsSubLabelsModalOpen(true);
  };

  // メンバーサブラベルの一括保存処理
  const handleSaveSubLabels = async () => {
    setIsSavingSubLabels(true);
    setMemberSubLabels(tempSubLabels);

    const teamId = currentTeam?.id || "demo-team";
    try {
      localStorage.setItem(`iscore_matrix_sublabels_${teamId}`, JSON.stringify(tempSubLabels));
    } catch {}

    try {
      if (teamId && teamId !== "demo-team") {
        const res = await fetch("/api/liff/attendance-matrix/sub-labels", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ teamId, memberSubLabels: tempSubLabels }),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
      }
      invalidateLiffApiCache();
      toast.success("班・サブラベル設定を保存しました！");
      setIsSubLabelsModalOpen(false);
    } catch (err: unknown) {
      console.error("SubLabels save error:", err);
      toast.error("班・サブラベルの保存に失敗しました");
    } finally {
      setIsSavingSubLabels(false);
    }
  };

  // 単一メンバーのサブラベル編集モーダルを開く
  const handleOpenSingleSubLabelModal = (person: MemberPerson) => {
    setEditingSingleSubLabel({
      person,
      label: memberSubLabels[person.id] || "",
    });
  };

  // 単一メンバーのサブラベル保存処理
  const handleSaveSingleSubLabel = async (newLabel: string) => {
    if (!editingSingleSubLabel) return;
    setIsSavingSingleSubLabel(true);
    const personId = editingSingleSubLabel.person.id;
    const cleanLabel = newLabel.trim();

    const updated = { ...memberSubLabels };
    if (cleanLabel) {
      updated[personId] = cleanLabel;
    } else {
      delete updated[personId];
    }

    setMemberSubLabels(updated);

    const teamId = currentTeam?.id || "demo-team";
    try {
      localStorage.setItem(`iscore_matrix_sublabels_${teamId}`, JSON.stringify(updated));
    } catch {}

    try {
      if (teamId && teamId !== "demo-team") {
        await fetch("/api/liff/attendance-matrix/sub-labels", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ teamId, memberSubLabels: updated }),
        });
      }
      toast.success(`${editingSingleSubLabel.person.name} さんのラベルを更新しました`);
      setEditingSingleSubLabel(null);
    } catch (err: unknown) {
      console.error("Single SubLabel save error:", err);
      toast.success("ラベルを端末に保存しました");
      setEditingSingleSubLabel(null);
    } finally {
      setIsSavingSingleSubLabel(false);
    }
  };

  // 👥 メンバー出欠カテゴリ一括設定モーダルを開く
  const handleOpenCategoryModal = () => {
    const map: Record<string, AttendanceGroupOverride> = {};
    for (const item of adultCategorySettings) {
      map[item.id] = item.attendanceGroup || "auto";
    }
    setTempCategoryMap(map);
    setCategoryModalFilter("all");
    setCategoryModalSearch("");
    setIsCategoryModalOpen(true);
  };

  // 👥 メンバー出欠カテゴリ一括保存処理
  const handleSaveCategories = async () => {
    const updates: Record<string, AttendanceGroupOverride> = {};
    for (const item of adultCategorySettings) {
      const nextVal = tempCategoryMap[item.id] ?? item.attendanceGroup;
      if (nextVal !== item.attendanceGroup) {
        updates[item.id] = nextVal;
      }
    }
    const updateCount = Object.keys(updates).length;
    if (updateCount === 0) {
      setIsCategoryModalOpen(false);
      return;
    }

    const teamId = currentTeam?.id || "demo-team";
    setIsSavingCategories(true);
    try {
      if (teamId === "demo-team") {
        setAdultCategorySettings((prev) =>
          prev.map((item) => {
            const nextOverride = updates[item.id];
            if (!nextOverride) return item;
            return {
              ...item,
              attendanceGroup: nextOverride,
              effectiveGroup:
                nextOverride === "auto" ? item.autoResolvedGroup : nextOverride,
            };
          })
        );
        toast.success("出欠カテゴリ設定を更新しました（デモ）");
        setIsCategoryModalOpen(false);
        return;
      }

      const res = await fetch("/api/liff/attendance-matrix/member-categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamId, updates }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        error?: string;
      };
      if (!res.ok || json.success === false) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      invalidateLiffApiCache();
      await loadMatrixData(true);
      toast.success(`出欠カテゴリ設定（${updateCount}名分）を保存しました！`);
      setIsCategoryModalOpen(false);
    } catch (err: unknown) {
      console.error("Category save error:", err);
      toast.error(
        err instanceof Error
          ? err.message
          : "出欠カテゴリ設定の保存に失敗しました"
      );
    } finally {
      setIsSavingCategories(false);
    }
  };

  // 凡例に表示するアイテム（グループ別に有効なもの）
  const activeLegendItems = useMemo(() => {
    if (!selectedGroupTab) return [];
    if (selectedGroupTab === "all" || selectedGroupTab === "parent") {
      const ORDER: AttendanceMarkType[] = ["duty", "help", "setup", "game", "absent"];
      const targetGroups: SortGroupKey[] =
        selectedGroupTab === "parent"
          ? ["mother", "father"]
          : ["player", "mother", "father", "staff"];
      const merged: StatusSettingItem[] = [];
      for (const id of ORDER) {
        const enabledItems = targetGroups
          .map((gk) => (groupStatusConfig[gk] || []).find((it) => it.id === id))
          .filter((it): it is StatusSettingItem => Boolean(it?.enabled));
        if (enabledItems.length === 0) continue;
        const distinctLabels = Array.from(new Set(enabledItems.map((it) => it.label)));
        merged.push({
          ...enabledItems[0],
          label: distinctLabels.join("／"),
        });
      }
      return merged;
    }
    return (groupStatusConfig[selectedGroupTab] || []).filter((item) => item.enabled);
  }, [selectedGroupTab, groupStatusConfig]);

  // 凡例の「項目の意味」展開パネル用データ（単一グループ時はそのまま、全員表示時はグループ差分を整理）
  const activeLegendMeaningRows = useMemo(() => {
    if (!selectedGroupTab) return [];
    const ORDER: AttendanceMarkType[] = ["duty", "help", "setup", "game", "absent"];
    const groupTitleMap: Record<SortGroupKey, string> = {
      player: "選手",
      mother: "母",
      father: "父",
      staff: "スタッフ",
    };

    if (selectedGroupTab in groupStatusConfig) {
      const list = groupStatusConfig[selectedGroupTab as SortGroupKey] || [];
      return list
        .filter((item) => item.enabled)
        .map((item) => ({
          id: item.id,
          mark: item.mark,
          bgClass: STATUS_BG_CLASS_BY_ID[item.id] || item.bgClass,
          entries: [
            {
              groupTag: null as string | null,
              label: item.label,
              description: item.description?.trim() || "",
            },
          ],
        }));
    }

    const targetGroups: SortGroupKey[] =
      selectedGroupTab === "parent"
        ? ["mother", "father"]
        : ["player", "mother", "father", "staff"];

    const rows: Array<{
      id: AttendanceMarkType;
      mark: string;
      bgClass: string;
      entries: Array<{ groupTag: string | null; label: string; description: string }>;
    }> = [];

    for (const id of ORDER) {
      const groupedBySignature = new Map<
        string,
        { groups: string[]; label: string; description: string; sample: StatusSettingItem }
      >();
      for (const gk of targetGroups) {
        const found = (groupStatusConfig[gk] || []).find((it) => it.id === id && it.enabled);
        if (!found) continue;
        const desc = found.description?.trim() || "";
        const sig = `${found.label}||${desc}`;
        const existing = groupedBySignature.get(sig);
        if (existing) {
          existing.groups.push(groupTitleMap[gk]);
        } else {
          groupedBySignature.set(sig, {
            groups: [groupTitleMap[gk]],
            label: found.label,
            description: desc,
            sample: found,
          });
        }
      }
      if (groupedBySignature.size === 0) continue;
      const buckets = Array.from(groupedBySignature.values());
      const firstSample = buckets[0].sample;
      rows.push({
        id,
        mark: firstSample.mark,
        bgClass: STATUS_BG_CLASS_BY_ID[id] || firstSample.bgClass,
        entries: buckets.map((b) => ({
          groupTag: buckets.length > 1 ? b.groups.join("・") : null,
          label: b.label,
          description: b.description,
        })),
      });
    }
    return rows;
  }, [selectedGroupTab, groupStatusConfig]);

  // 📊 一覧表の出欠集計列に表示するステータス一覧（項目設定で有効なものに連動・非表示設定の列は除外）
  const activeSummaryStatuses = useMemo(() => {
    const ORDER: AttendanceMarkType[] = ["duty", "help", "setup", "game", "absent"];
    const enabledSet = new Set<AttendanceMarkType>();

    if (!selectedGroupTab || selectedGroupTab === "all" || selectedGroupTab === "parent") {
      Object.values(groupStatusConfig).forEach((list) => {
        list.forEach((item) => {
          if (item.enabled) enabledSet.add(item.id);
        });
      });
    } else if (selectedGroupTab in groupStatusConfig) {
      const list = groupStatusConfig[selectedGroupTab as SortGroupKey] || [];
      list.forEach((item) => {
        if (item.enabled) enabledSet.add(item.id);
      });
    }

    return ORDER.filter((id) => enabledSet.has(id)).map((id) => {
      const def = ATTENDANCE_STATUSES[id];
      let customLabel = def?.label || id;
      let customDescription = def?.description || "";
      if (selectedGroupTab && selectedGroupTab in groupStatusConfig) {
        const item = groupStatusConfig[selectedGroupTab as SortGroupKey]?.find(
          (i) => i.id === id
        );
        if (item?.label) customLabel = item.label;
        if (typeof item?.description === "string") customDescription = item.description.trim();
      }

      return {
        id,
        mark: def?.mark || "",
        label: customLabel,
        description: customDescription,
        headerBgClass:
          id === "duty" ? "bg-[#fee2e2] dark:bg-[#450a0a] text-red-700 dark:text-red-300" :
          id === "help" ? "bg-[#dbeafe] dark:bg-[#172554] text-blue-700 dark:text-blue-300" :
          id === "setup" ? "bg-[#fef3c7] dark:bg-[#451a03] text-amber-700 dark:text-amber-300" :
          id === "game" ? "bg-[#d1fae5] dark:bg-[#064e3b] text-emerald-700 dark:text-emerald-300" :
          "bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200",
        cellTextClass:
          id === "duty" ? "text-red-700 dark:text-red-300 bg-red-50/90 dark:bg-red-950/40 font-black" :
          id === "help" ? "text-blue-700 dark:text-blue-300 bg-blue-50/90 dark:bg-blue-950/40 font-black" :
          id === "setup" ? "text-amber-700 dark:text-amber-300 bg-amber-50/90 dark:bg-amber-950/40 font-black" :
          id === "game" ? "text-emerald-700 dark:text-emerald-300 bg-emerald-50/90 dark:bg-emerald-950/40 font-black" :
          "text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800/80 font-black",
        cellMutedClass:
          id === "duty" ? "text-red-400/40 dark:text-red-400/25 bg-red-50/40 dark:bg-red-950/20 font-medium" :
          id === "help" ? "text-blue-400/40 dark:text-blue-400/25 bg-blue-50/40 dark:bg-blue-950/20 font-medium" :
          id === "setup" ? "text-amber-400/40 dark:text-amber-400/25 bg-amber-50/40 dark:bg-amber-950/20 font-medium" :
          id === "game" ? "text-emerald-400/40 dark:text-emerald-400/25 bg-emerald-50/40 dark:bg-emerald-950/20 font-medium" :
          "text-slate-400/50 dark:text-slate-500/40 bg-slate-50 dark:bg-slate-900/40 font-medium",
      };
    });
  }, [selectedGroupTab, groupStatusConfig]);

  // 編集権限チェック
  const canEditPerson = useCallback((personId: string, _groupType: string) => {
    if (!effectiveCanMutate) return false;
    if (isDemo) return true; // デモ時は自由に操作可能
    // 🌟 管理者・指導者・予定編集担当者が「代理入力ON」を有効にしている場合のみ、全メンバーを代理入力可能！
    if (
      (myInfo.isITAdmin || myInfo.isManager || effectiveCanEditSchedule) &&
      isManagerOverrideMode
    ) {
      return true;
    }
    // 通常（OFF時、および一般保護者・選手）は、本人・配偶者・子ども選手の家族単位で編集可能
    if (myInfo.memberId && myInfo.memberId === personId) return true;
    if (myInfo.memberIds && myInfo.memberIds.includes(personId)) return true;
    if (myInfo.playerIds && myInfo.playerIds.includes(personId)) return true;
    return false;
  }, [
    effectiveCanMutate,
    effectiveCanEditSchedule,
    isDemo,
    myInfo,
    isManagerOverrideMode,
  ]);

  // セルクリック時の処理
  const handleCellClick = (event: EventItem, person: MemberPerson) => {
    const isAllowed = canEditPerson(person.id, person.groupType);
    const currentAtt = matrix[event.id]?.[person.id] || { status: "pending", comment: "" };

    if (!isAllowed) {
      // 💬 編集権限がなくても、コメントがある場合はコメント閲覧モーダルを表示！
      if (currentAtt.comment && currentAtt.comment.trim()) {
        setViewingComment({
          eventId: event.id,
          eventTitle: event.title,
          eventDate: `${event.date}(${event.dayOfWeek})`,
          person,
          status: currentAtt.status as AttendanceMarkType,
          comment: currentAtt.comment.trim(),
        });
        return;
      }
      toast.info(`${person.name} さんの出欠変更権限がありません（本人・ご家族または管理者のみ編集可能）`);
      return;
    }

    setEditingCell({
      eventId: event.id,
      eventTitle: event.title,
      eventDate: `${event.date}(${event.dayOfWeek})`,
      person,
      currentStatus: currentAtt.status as AttendanceMarkType,
      comment: currentAtt.comment || "",
    });
  };

  // セル保存処理
  const handleSaveCell = async (newStatus: AttendanceMarkType, newComment: string) => {
    if (!editingCell) return;
    setIsSavingCell(true);

    const { eventId, person } = editingCell;
    const prevCell = matrix[eventId]?.[person.id];

    // 楽観的UI更新
    setMatrix(prev => ({
      ...prev,
      [eventId]: {
        ...prev[eventId],
        [person.id]: {
          status: newStatus,
          comment: newComment,
        },
      },
    }));

    try {
      const rawUid =
        profile?.userId ||
        (typeof window !== "undefined"
          ? localStorage.getItem("iscore_user_id") || localStorage.getItem("iscore_userId") || ""
          : "");
      const effectiveUid = rawUid === "cached-user" ? "" : rawUid;
      const res = await fetch("/api/liff/attendance-matrix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId,
          personId: person.id,
          personType: person.groupType === "player" ? "player" : "member",
          status: newStatus,
          comment: newComment,
          userId: effectiveUid,
        }),
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as MatrixSaveApiResponse;
        throw new Error(data.error || "更新に失敗しました");
      }
      invalidateLiffApiCache();
      toast.success(`${person.name} さんの出欠を更新しました`);
      setEditingCell(null);
    } catch (err: unknown) {
      console.error("Save error:", err);
      toast.error(err instanceof Error ? err.message : "出欠の保存に失敗しました");
      // ロールバック
      if (prevCell) {
        setMatrix(prev => ({
          ...prev,
          [eventId]: {
            ...prev[eventId],
            [person.id]: prevCell,
          },
        }));
      }
    } finally {
      setIsSavingCell(false);
    }
  };

  // 📋 出欠集計テキスト作成・共有（コピー ＆ LINE転送）ダイアログを開く
  const handleOpenShareSummaryModal = useCallback((event: EventItem) => {
    setSharingSummaryEvent(event);
  }, []);

  const activeSharingEvent = useMemo<EventItem | null>(() => {
    if (!sharingSummaryEvent) return null;
    return events.find((ev) => ev.id === sharingSummaryEvent.id) || sharingSummaryEvent;
  }, [events, sharingSummaryEvent]);

  // 日別メモ・注意事項モーダルを開く（編集権限がない場合も登録済み内容の全文閲覧が可能）
  const handleOpenDayNoteModal = (ev: EventItem) => {
    if (!effectiveCanEditSchedule && !ev.description && !ev.importantNotice) return;
    setEditingDayNote({
      eventId: ev.id,
      eventTitle: ev.title,
      eventDate: `${ev.date}(${ev.dayOfWeek})`,
      description: ev.description || "",
      importantNotice: ev.importantNotice || "",
    });
  };

  // 日別メモ・注意事項保存処理
  const handleSaveDayNote = async (newDescription: string, newImportantNotice: string) => {
    if (!editingDayNote || !effectiveCanEditSchedule) return;
    setIsSavingDayNote(true);
    const { eventId } = editingDayNote;
    const trimmedImportant = newImportantNotice.trim();

    // 楽観的更新
    setEvents(prev =>
      prev.map(ev =>
        ev.id === eventId
          ? { ...ev, description: newDescription, importantNotice: trimmedImportant }
          : ev
      )
    );

    try {
      const teamId = currentTeam?.id || "demo-team";
      if (teamId !== "demo-team") {
        const res = await fetch("/api/liff/attendance-matrix/event-note", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            eventId,
            description: newDescription,
            importantNotice: trimmedImportant,
          }),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
      }
      invalidateLiffApiCache();
      toast.success("連絡事項・注意事項を保存しました");
      setEditingDayNote(null);
    } catch (err: unknown) {
      console.error("Save day note error:", err);
      toast.error("保存に失敗しました");
    } finally {
      setIsSavingDayNote(false);
    }
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 h-full w-full overflow-hidden bg-background">
      {/* 共通ヘッダー（チーム切替・プロフィール・トップ導線） */}
      <LiffHeader
        shareData={{
          title: `【出欠一覧表】${currentTeam?.orgName || currentTeam?.name || "チーム"} 出欠・当番状況`,
          text: "月別の活動予定と出欠一覧・当番集計はこちらから確認できます",
        }}
      />

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          ① 上部フル領域：出欠マトリクス表（ヘッダー直下から余白ゼロで配置・縦横2軸固定スクロール）
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <div className="flex-1 min-h-0 w-full flex flex-col overflow-hidden bg-card">
        {isLoading ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 p-6 bg-card">
            <Loader2 className="w-5 h-5 animate-spin text-primary" />
            <p className="text-[11px] text-muted-foreground font-bold">出欠一覧表を読み込み中...</p>
          </div>
        ) : loadError && events.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-4 bg-background">
            <div className="w-full max-w-md">
              <LiffDataLoadErrorCard
                title="出欠一覧表データの取得に失敗しました"
                description="通信状況をご確認のうえ、再読み込みをお試しください。"
                onRetry={() => void loadMatrixData(true)}
              />
            </div>
          </div>
        ) : filteredEvents.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-card">
            <AlertCircle className="w-6 h-6 text-muted-foreground mx-auto mb-1.5" />
            <p className="text-xs font-black text-foreground">表示する予定・イベントがありません</p>
            {events.length > 0 && !showPastDates ? (
              <div className="mt-2 space-y-1.5">
                <p className="text-[10px] text-muted-foreground">過去の予定が非表示になっている可能性があります。</p>
                <button
                  type="button"
                  onClick={() => setShowPastDates(true)}
                  className="px-3 py-1.5 rounded-xl bg-primary/10 hover:bg-primary/15 text-primary border border-primary/25 text-[11px] font-black transition-all active:scale-95 cursor-pointer"
                >
                  過去日の予定を表示する
                </button>
              </div>
            ) : (
              <p className="text-[10px] text-muted-foreground mt-0.5">「活動予定」から予定を追加してください。</p>
            )}
          </div>
        ) : (
          <div
            ref={matrixScrollRef}
            className="flex-1 min-h-0 w-full overflow-auto overscroll-contain relative bg-card"
            style={{ WebkitOverflowScrolling: "touch" }}
          >
            <table
              className="w-max min-w-full text-left border-separate border-spacing-0 select-none"
              style={{ borderCollapse: "separate", borderSpacing: 0 }}
            >
              {/* 📌 ヘッダー行 (縦スクロール時も最上部固定 sticky top-0・不透明ソリッド背景) */}
              <thead>
                <tr className="h-9">
                  {/* 左上コーナー固定セル: イベント情報列 (縦横スクロール双方で固定 z-30) */}
                  <th className="sticky top-0 left-0 z-30 bg-muted border-b-2 border-r border-border w-[124px] min-w-[124px] max-w-[124px] p-1 text-[11px] font-black text-foreground shadow-xs align-middle">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-black truncate">日付 / 班 / イベント</span>
                      <span className="text-[9px] text-muted-foreground font-bold shrink-0 tabular-nums">
                        {filteredEvents.length}日
                      </span>
                    </div>
                  </th>

                  {/* 📊 出欠集計列 (各記号ごとの専用タイトル列・幅25px・項目設定で有効なもののみ動的表示) */}
                  {activeSummaryStatuses.map((st) => (
                    <th
                      key={st.id}
                      className={`sticky top-0 z-20 w-6 min-w-[25px] max-w-[25px] p-0.5 text-center border-b-2 border-r border-border font-black text-[11px] align-middle ${st.headerBgClass}`}
                      title={
                        st.description
                          ? `${st.mark} ${st.label}：${st.description}`
                          : `${st.mark} ${st.label}`
                      }
                    >
                      {st.mark}
                    </th>
                  ))}

                  {/* メンバー列 (超コンパクト・幅35px・縦スクロール時も上端固定＆完全不透明背景) */}
                  {currentMembers.map((person) => {
                    const isMe =
                      person.id === myInfo.memberId ||
                      myInfo.memberIds.includes(person.id) ||
                      myInfo.playerIds.includes(person.id);
                    const subLabel = memberSubLabels[person.id];
                    const headerCond = resolvePersonHeaderCondition(person);
                    const pCond = headerCond.status;
                    const isOnLeave = pCond === "on_leave";
                    const pCondMeta = PLAYER_CONDITION_META[pCond];
                    const periodLabel = headerCond.period
                      ? formatConditionPeriodRange(
                          headerCond.period.startDate,
                          headerCond.period.endDate,
                          { compact: true }
                        )
                      : "";
                    return (
                      <th
                        key={person.id}
                        onClick={
                          effectiveCanMutate && myInfo.isManager
                            ? () => handleOpenSingleSubLabelModal(person)
                            : undefined
                        }
                        style={
                          isMe
                            ? {
                                backgroundColor:
                                  "color-mix(in srgb, var(--primary) 16%, var(--card))",
                              }
                            : undefined
                        }
                        className={`sticky top-0 z-20 w-9 min-w-[35px] max-w-[35px] p-0.5 text-center border-b-2 border-r border-border align-middle transition-colors select-none ${
                          effectiveCanMutate && myInfo.isManager
                            ? "cursor-pointer hover:brightness-95"
                            : ""
                        } ${
                          isMe
                            ? "bg-card text-primary font-black"
                            : isOnLeave
                            ? "bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400"
                            : "bg-muted text-foreground"
                        }`}
                        title={`${person.name}${
                          pCond !== "active"
                            ? `（${pCondMeta.label}${periodLabel ? `: ${periodLabel}` : ""}）`
                            : ""
                        }${effectiveCanMutate && myInfo.isManager ? ": タップして班・ラベルを変更" : ""}`}
                      >
                        <div className="flex flex-col items-center justify-center leading-none py-0.5">
                          {person.uniformNumber ? (
                            <span
                              className={`text-[8.5px] font-black px-0.5 py-0.1 rounded ${
                                isOnLeave
                                  ? "bg-slate-500/20 text-slate-600 dark:text-slate-300"
                                  : pCond === "rehab"
                                  ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                                  : pCond === "restricted"
                                  ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                                  : "bg-primary/10 text-primary"
                              }`}
                            >
                              #{person.uniformNumber}
                              {pCond !== "active" ? pCondMeta.mark : ""}
                            </span>
                          ) : person.groupType === "mother" ? (
                            <span className="text-[8.5px] font-black text-muted-foreground">母</span>
                          ) : person.groupType === "father" ? (
                            <span className="text-[8.5px] font-black text-muted-foreground">父</span>
                          ) : person.groupType === "staff" ? (
                            <span className="text-[8.5px] font-black text-muted-foreground">指導</span>
                          ) : pCond !== "active" ? (
                            <span
                              className={`text-[8px] font-black px-0.5 py-0.1 rounded ${pCondMeta.softBadgeClass}`}
                            >
                              {pCondMeta.matrixTag}
                            </span>
                          ) : (
                            <span className="text-[8.5px] font-black text-muted-foreground">保護</span>
                          )}
                          <span
                            className={`text-[9.5px] font-black truncate max-w-[33px] mt-0.5 ${
                              isMe
                                ? "text-primary font-black"
                                : isOnLeave
                                ? "text-slate-500 dark:text-slate-400"
                                : "text-foreground"
                            }`}
                          >
                            {person.name.length > 3 ? person.name.slice(0, 3) : person.name}
                          </span>
                          {/* 3行目: 班・サブラベル または 在籍コンディションタグ */}
                          <div className="min-h-[14px] flex items-center justify-center mt-0.5">
                            {subLabel ? (
                              <span
                                className={`text-[8px] font-black px-1 py-0.2 rounded truncate max-w-[33px] whitespace-nowrap leading-tight ${
                                  isOnLeave
                                    ? "bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-slate-600"
                                    : "bg-primary/10 text-primary border border-primary/25"
                                }`}
                                title={subLabel}
                              >
                                {subLabel}
                              </span>
                            ) : pCond !== "active" ? (
                              <span
                                className={`text-[7.5px] font-black px-0.5 py-0.1 rounded truncate max-w-[33px] whitespace-nowrap leading-tight ${pCondMeta.softBadgeClass}`}
                                title={pCondMeta.label}
                              >
                                {pCondMeta.matrixTag}
                              </span>
                            ) : myInfo.isManager && effectiveCanMutate ? (
                              <span
                                className="text-[7.5px] font-bold text-muted-foreground/60 hover:text-primary px-0.5 py-0.2 rounded hover:bg-primary/10 leading-tight transition-colors"
                                title="タップして班・ラベルを設定"
                              >
                                +班
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>

              {/* 📌 ボディ行 (イベントごと) */}
              <tbody>
                {filteredEvents.map((ev) => {
                  const holidayName = getJapaneseHolidayNameFromDateStr(ev.dateStr);
                  const isSunday = ev.dayOfWeek === "日";
                  const isRedDay = isSunday || Boolean(holidayName);
                  const isBlueDay = !isRedDay && ev.dayOfWeek === "土";

                  // 🌟 表示中メンバー(currentMembers)に基づいた動的集計を算出
                  let duty = 0;
                  let help = 0;
                  let setup = 0;
                  let game = 0;
                  let absent = 0;
                  const evMatrix = matrix[ev.id] || {};
                  for (const p of currentMembers) {
                    const st = evMatrix[p.id]?.status;
                    if (st === "duty") duty++;
                    else if (st === "help") help++;
                    else if (st === "setup") setup++;
                    else if (st === "game") game++;
                    else if (st === "absent") absent++;
                  }
                  const summary = {
                    duty,
                    help,
                    setup,
                    game,
                    absent,
                    totalPresent: duty + help + setup + game,
                  };

                  return (
                    <tr key={ev.id} className="hover:bg-muted/30 transition-colors group">
                      {/* ① 左側固定セル: 日付・班・イベント (完全不透明bg-card・幅124px・日付幅52px完全統一) */}
                      <td className="sticky left-0 z-10 bg-card border-b border-r border-border w-[124px] min-w-[124px] max-w-[124px] p-1 shadow-xs">
                        <div className="flex items-center justify-between gap-0.5 leading-tight">
                          <div className="flex items-center gap-1 min-w-0">
                            {/* 統一幅の日付バッジ (幅52px固定) */}
                            <span
                              title={holidayName || undefined}
                              className={`w-[52px] min-w-[52px] max-w-[52px] text-center inline-block tabular-nums font-bold text-[10px] py-0.5 px-0.5 rounded shrink-0 ${
                                isRedDay
                                  ? "bg-red-500/10 text-red-500"
                                  : isBlueDay
                                  ? "bg-blue-500/10 text-blue-500"
                                  : "bg-muted text-foreground"
                              }`}
                            >
                              {ev.date}({ev.dayOfWeek})
                            </span>
                            {ev.dutyGroup && ev.dutyGroup !== "なし" && (
                              <span className="w-[28px] min-w-[28px] max-w-[28px] text-center inline-flex items-center justify-center text-[8.5px] font-black py-0.5 rounded bg-amber-500/12 text-amber-700 dark:text-amber-300 border border-amber-500/25 whitespace-nowrap shrink-0">
                                {ev.dutyGroup}
                              </span>
                            )}
                          </div>

                          {/* 出欠集計テキスト作成・コピー・LINE転送ダイアログ起動ボタン */}
                          <button
                            type="button"
                            onClick={() => handleOpenShareSummaryModal(ev)}
                            title="出欠集計テキストの表示・コピー・LINE転送"
                            className="w-6 h-6 flex items-center justify-center text-muted-foreground hover:text-primary active:text-primary bg-muted hover:bg-primary/10 active:bg-primary/20 rounded border border-border active:scale-95 transition-all cursor-pointer shrink-0"
                          >
                            <ClipboardCopy className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <p
                          className="text-[9.5px] font-black text-foreground truncate max-w-[115px] mt-0.5 leading-tight"
                          title={ev.title}
                        >
                          {ev.title}
                        </p>

                        {/* ⚠️ 注意事項・特記事項の強調表示 */}
                        {ev.importantNotice && (
                          <p
                            onClick={() => handleOpenDayNoteModal(ev)}
                            className="text-[8.5px] text-rose-700 dark:text-rose-300 font-black truncate max-w-[115px] mt-0.5 flex items-center gap-0.5 leading-tight bg-rose-500/12 px-1 py-0.5 rounded border border-rose-500/35 border-l-2 border-l-rose-600 cursor-pointer hover:underline"
                            title={
                              effectiveCanEditSchedule
                                ? `注意事項・特記事項: ${ev.importantNotice} (タップして確認・編集)`
                                : `注意事項・特記事項: ${ev.importantNotice} (タップして全文確認)`
                            }
                          >
                            <AlertTriangle className="w-2.5 h-2.5 shrink-0 text-rose-600 dark:text-rose-400" />
                            <span className="truncate">{ev.importantNotice}</span>
                          </p>
                        )}

                        {/* 💬 日別メモ・備考の表示 */}
                        {ev.description && (
                          <p
                            onClick={() => handleOpenDayNoteModal(ev)}
                            className="text-[8.5px] text-amber-700 dark:text-amber-300 font-bold truncate max-w-[115px] mt-0.5 flex items-center gap-0.5 leading-tight bg-amber-500/12 px-1 py-0.5 rounded border border-amber-500/25 cursor-pointer hover:underline"
                            title={
                              effectiveCanEditSchedule
                                ? `連絡事項: ${ev.description} (タップして編集)`
                                : `連絡事項: ${ev.description} (タップして全文確認)`
                            }
                          >
                            <MessageSquare className="w-2 h-2 shrink-0 text-amber-600 dark:text-amber-400" />
                            <span className="truncate">{ev.description}</span>
                          </p>
                        )}
                      </td>

                      {/* ② 出欠集計 各記号ごとの集計値セル (項目設定で有効なもののみ動的表示) */}
                      {activeSummaryStatuses.map((st) => {
                        const count = summary[st.id as keyof typeof summary] || 0;
                        return (
                          <td
                            key={st.id}
                            className={`w-6 min-w-[25px] max-w-[25px] p-0.5 text-center border-b border-r border-border font-black text-[10.5px] ${
                              count > 0 ? st.cellTextClass : st.cellMutedClass
                            }`}
                          >
                            {count}
                          </td>
                        );
                      })}

                      {/* ③ メンバー別 出欠セル (超コンパクト・幅35px・完全不透明背景・記号w-5 h-5・休部期間＆父母連動対応) */}
                      {currentMembers.map((person) => {
                        const att = matrix[ev.id]?.[person.id] || {
                          status: "pending",
                          comment: "",
                        };
                        const condOnEvent = resolvePersonConditionOnDate(person, ev.dateStr);
                        const isPersonOnLeave = condOnEvent.status === "on_leave";
                        const isDefaultOnLeaveCell =
                          isPersonOnLeave && (att.status === "pending" || !att.status);
                        const leavePeriodTip = condOnEvent.period
                          ? ` ${formatConditionPeriodRange(
                              condOnEvent.period.startDate,
                              condOnEvent.period.endDate,
                              { compact: true }
                            )}`
                          : "";
                        const statusConfig =
                          ATTENDANCE_STATUSES[att.status as AttendanceMarkType] ||
                          ATTENDANCE_STATUSES.pending;
                        const isEditable = canEditPerson(person.id, person.groupType);
                        const isMe =
                          person.id === myInfo.memberId ||
                          myInfo.memberIds.includes(person.id) ||
                          myInfo.playerIds.includes(person.id);

                        return (
                          <td
                            key={person.id}
                            onClick={() => handleCellClick(ev, person)}
                            title={
                              isDefaultOnLeaveCell
                                ? `${person.name}（${
                                    person.groupType === "player"
                                      ? "休部期間中"
                                      : "ご家族休部期間中"
                                  }${leavePeriodTip}）`
                                : undefined
                            }
                            className={`w-9 min-w-[35px] max-w-[35px] p-0.5 text-center border-b border-r border-border transition-all overflow-hidden ${
                              isMe
                                ? "bg-primary/5"
                                : isPersonOnLeave
                                ? "bg-slate-50 dark:bg-slate-900/45"
                                : "bg-card"
                            } ${
                              isEditable
                                ? "cursor-pointer hover:bg-primary/10 active:scale-90"
                                : att.comment
                                ? "cursor-pointer hover:bg-primary/10 active:scale-90"
                                : "opacity-90"
                            }`}
                          >
                            <div className="relative z-0 inline-flex items-center justify-center">
                              {isDefaultOnLeaveCell ? (
                                <span
                                  className={`w-5 h-5 rounded-md flex items-center justify-center text-[9.5px] font-black transition-transform bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-300 dark:border-slate-700 ${
                                    isEditable ? "group-hover:scale-105" : ""
                                  }`}
                                >
                                  休
                                </span>
                              ) : (
                                <span
                                  className={`w-5 h-5 rounded-md flex items-center justify-center text-[10.5px] font-black transition-transform ${statusConfig.badgeClass} ${
                                    isEditable ? "group-hover:scale-105" : ""
                                  }`}
                                >
                                  {statusConfig.mark}
                                </span>
                              )}

                              {/* コメント/メモがある場合のドットインジケータ */}
                              {att.comment && (
                                <span
                                  className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-primary border border-card"
                                  title={att.comment}
                                />
                              )}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          ② 下部固定ドック：ボトムナビ代替の切替関連コントロールバー（片手親指操作対応）
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <footer className="shrink-0 bg-card border-t-2 border-border shadow-[0_-2px_10px_rgba(15,23,42,0.06)] z-40 pb-[max(env(safe-area-inset-bottom),8px)] select-none">
        <div className="max-w-2xl mx-auto w-full px-2 pt-1.5 space-y-1.5">
          {/* 🔍 メンバー名・班検索バー（検索トグル展開時のみ表示） */}
          {isSearchOpen && (
            <div className="flex items-center gap-1.5 pb-0.5">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="メンバー名・班で絞り込み..."
                  className="w-full h-8 pl-7 pr-7 text-xs font-bold rounded-xl bg-muted/60 border border-border focus:outline-none focus:border-primary text-foreground placeholder:text-muted-foreground"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                    aria-label="検索キーワードをクリア"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <span className="px-2 py-1 rounded-lg bg-muted text-[10px] font-black text-muted-foreground tabular-nums shrink-0">
                {currentMembers.length}名
              </span>
              <button
                type="button"
                onClick={() => setIsSearchOpen(false)}
                className="h-8 px-2.5 rounded-xl bg-muted hover:bg-muted/80 border border-border text-[10.5px] font-black text-foreground active:scale-95 transition-all shrink-0 cursor-pointer"
              >
                閉じる
              </button>
            </div>
          )}

          {/* 上段：月切替ピル ＋ 過去日・検索・凡例・設定 */}
          <div className="flex items-center justify-between gap-1.5">
            {/* 月単位切替ピル（横スクロール） */}
            <div className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5">
              <button
                type="button"
                onClick={() => handleSelectMonth("all")}
                className={`h-7 px-2.5 rounded-full text-[10.5px] whitespace-nowrap transition-all active:scale-95 shrink-0 cursor-pointer ${
                  selectedMonth === "all"
                    ? "bg-primary text-primary-foreground border border-primary font-black shadow-2xs"
                    : "bg-muted/60 text-muted-foreground border border-border hover:text-foreground font-bold"
                }`}
              >
                全期間
              </button>

              {availableMonths.map((m) => {
                const parts = m.split("-");
                const mNum = parseInt(parts[1], 10);
                const isCurrent = m === currentMonthStr;
                const isSelected = selectedMonth === m;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => handleSelectMonth(m)}
                    className={`h-7 px-2.5 rounded-full text-[10.5px] whitespace-nowrap transition-all active:scale-95 shrink-0 cursor-pointer ${
                      isSelected
                        ? "bg-primary text-primary-foreground border border-primary font-black shadow-2xs"
                        : "bg-muted/60 text-muted-foreground border border-border hover:text-foreground font-bold"
                    }`}
                  >
                    {mNum}月{isCurrent ? "(今月)" : ""}
                  </button>
                );
              })}
            </div>

            {/* 右側クイック切替・ツール群 */}
            <div className="shrink-0 flex items-center gap-1 pl-1.5 border-l border-border">
              {/* 過去日 表示/非表示トグル */}
              <button
                type="button"
                onClick={() => {
                  setShowPastDates((prev) => !prev);
                  if (matrixScrollRef.current) {
                    matrixScrollRef.current.scrollTop = 0;
                  }
                }}
                className={`h-7 px-2 rounded-lg text-[10px] flex items-center gap-1 border transition-all active:scale-95 shrink-0 cursor-pointer ${
                  showPastDates
                    ? "bg-primary/12 text-primary border-primary/35 font-black"
                    : "bg-muted/60 text-muted-foreground border-border hover:text-foreground font-bold"
                }`}
                title={showPastDates ? "過去日の予定を表示中" : "過去日の予定は非表示"}
              >
                {showPastDates ? (
                  <Eye className="w-3 h-3 shrink-0" />
                ) : (
                  <EyeOff className="w-3 h-3 shrink-0" />
                )}
                <span>過去</span>
              </button>

              {/* メンバー名検索トグル */}
              <button
                type="button"
                onClick={() => {
                  setIsSearchOpen((prev) => {
                    const next = !prev;
                    if (next) {
                      setTimeout(() => searchInputRef.current?.focus(), 30);
                    }
                    return next;
                  });
                }}
                className={`relative w-7 h-7 rounded-lg flex items-center justify-center border transition-all active:scale-95 shrink-0 cursor-pointer ${
                  isSearchOpen || searchQuery.trim().length > 0
                    ? "bg-primary/12 text-primary border-primary/35 font-black"
                    : "bg-muted/60 text-muted-foreground border-border hover:text-foreground"
                }`}
                aria-label="メンバー名検索"
                title="メンバー名・班で検索"
              >
                <Search className="w-3.5 h-3.5" />
                {searchQuery.trim().length > 0 && !isSearchOpen && (
                  <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-primary" />
                )}
              </button>

              {/* 凡例・確認項目の意味シート起動 */}
              <button
                type="button"
                onClick={() => setIsLegendMeaningOpen(true)}
                className="h-7 px-2 rounded-lg text-[10px] font-bold bg-muted/60 hover:bg-muted text-foreground border border-border flex items-center gap-0.5 active:scale-95 transition-all shrink-0 cursor-pointer"
                title="記号の凡例・意味合いを確認"
              >
                <HelpCircle className="w-3 h-3 text-teal-600 dark:text-teal-400 shrink-0" />
                <span>凡例</span>
              </button>

              {/* 設定・代理入力・共有シート起動（代理入力ON時はアンバー強調） */}
              <button
                type="button"
                onClick={() => setIsToolsSheetOpen(true)}
                className={`h-7 px-2 rounded-lg text-[10px] flex items-center gap-1 border transition-all active:scale-95 shrink-0 cursor-pointer ${
                  isManagerOverrideMode
                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40 font-black"
                    : "bg-muted/60 hover:bg-muted text-foreground border-border font-bold"
                }`}
                title="表示設定・代理入力切替・LINE共有"
              >
                {isManagerOverrideMode ? (
                  <>
                    <Unlock className="w-3 h-3 shrink-0" />
                    <span>代理ON</span>
                  </>
                ) : (
                  <>
                    <SlidersHorizontal className="w-3 h-3 text-primary shrink-0" />
                    <span>{effectiveCanMutate ? "設定" : "共有"}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* 下段：戻るボタン ＋ 5グループ切替タブ */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              id="btn-attendance-board-back"
              onClick={handleBackNavigation}
              className="h-10 px-2.5 rounded-xl bg-muted hover:bg-muted/80 border border-border text-foreground flex items-center justify-center gap-0.5 active:scale-95 transition-all shrink-0 cursor-pointer"
              aria-label="前の画面へ戻る"
            >
              <ChevronLeft className="w-4 h-4 -ml-0.5 shrink-0" />
              <span className="text-[11px] font-black">戻る</span>
            </button>

            <div className="flex-1 min-w-0 grid grid-cols-5 gap-1 bg-muted p-0.5 rounded-xl border border-border">
              {([
                { id: "player" as GroupTabType, label: "選手", count: groups.players.length },
                { id: "mother" as GroupTabType, label: "母", count: groups.mothers.length },
                { id: "father" as GroupTabType, label: "父", count: groups.fathers.length },
                { id: "staff" as GroupTabType, label: "スタッフ", count: groups.staff.length },
                {
                  id: "all" as GroupTabType,
                  label: "全員",
                  count: new Set(
                    [
                      ...groups.players,
                      ...(groups.parents.length > 0
                        ? groups.parents
                        : [...groups.mothers, ...groups.fathers]),
                      ...groups.staff,
                    ].map((m) => m.id)
                  ).size,
                },
              ]).map((tab) => {
                const isTabActive = !isLoading && selectedGroupTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => handleSelectGroupTab(tab.id)}
                    className={`h-9 rounded-lg flex flex-col items-center justify-center leading-none transition-all active:scale-95 cursor-pointer ${
                      isTabActive
                        ? "bg-card text-foreground shadow-xs border border-border font-black"
                        : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                    }`}
                  >
                    <span className="text-[10.5px] whitespace-nowrap">{tab.label}</span>
                    <span
                      className={`text-[8.5px] tabular-nums mt-0.5 ${
                        isTabActive ? "text-primary font-black" : "text-muted-foreground font-bold"
                      }`}
                    >
                      {isLoading ? "-" : tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </footer>

        {mounted &&
          createPortal(
            <>
        {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
            ✏️ セルタップ時の出欠変更モーダル (ステータス＋メモを1回で同時登録)
            ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
        {editingCell && (() => {
          const editingPlayerCondition: PlayerConditionStatus =
            editingCell.person.groupType === "player"
              ? normalizePlayerConditionStatus(editingCell.person.conditionStatus)
              : "active";
          const isEditingOnLeavePlayer = editingPlayerCondition === "on_leave";
          const personGroup: SortGroupKey =
            editingCell.person.groupType === "father"
              ? "father"
              : editingCell.person.groupType === "mother"
              ? "mother"
              : editingCell.person.groupType === "staff"
              ? "staff"
              : "player";
          const groupSettings =
            groupStatusConfig[personGroup] || DEFAULT_GROUP_STATUS_CONFIG[personGroup];
          const groupSettingsMap = new Map(groupSettings.map((s) => [s.id, s]));
          const selectedBaseStatus =
            ATTENDANCE_STATUSES[editingCell.currentStatus] || ATTENDANCE_STATUSES.pending;
          const selectedSetting = groupSettingsMap.get(editingCell.currentStatus);
          const selectedButtonMark =
            isEditingOnLeavePlayer && editingCell.currentStatus === "pending"
              ? "休"
              : selectedBaseStatus.mark;
          const selectedButtonLabel =
            isEditingOnLeavePlayer && editingCell.currentStatus === "pending"
              ? "休部中（回答なし）"
              : selectedSetting?.label || selectedBaseStatus.shortLabel || selectedBaseStatus.label;
          const selectedBadgeClass =
            isEditingOnLeavePlayer && editingCell.currentStatus === "pending"
              ? "bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-black border border-slate-300 dark:border-slate-700"
              : selectedBaseStatus.badgeClass;
          const selectedDescription =
            isEditingOnLeavePlayer && editingCell.currentStatus === "pending"
              ? "休部期間中のため、一覧表には「休」と表示されます"
              : editingCell.currentStatus === "pending"
              ? selectedBaseStatus.description
              : typeof selectedSetting?.description === "string"
              ? selectedSetting.description.trim()
              : selectedBaseStatus.description;
          const quickCommentChips =
            personGroup === "player"
              ? ["遅刻参加", "早退", "午前のみ", "午後のみ", "別メニュー", "学校行事", "体調不良"]
              : ["車出し可", "午前のみ", "午後のみ", "遅刻参加", "早退", "当番交代済", "仕事"];

          return (
            <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 animate-in fade-in duration-150">
              <div
                className="absolute inset-0"
                onClick={() => !isSavingCell && setEditingCell(null)}
              />

              <div
                className="relative w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col max-h-[88dvh] sm:max-h-[88vh]"
                onClick={(e) => e.stopPropagation()}
              >
                {/* モーダルヘッダー */}
                <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 px-4 py-3 flex items-start justify-between gap-2 shrink-0">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="w-7 h-7 rounded-lg bg-teal-500/20 text-teal-300 border border-teal-400/30 flex items-center justify-center shrink-0 mt-0.5">
                      <ClipboardCheck className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-black text-white">
                          {editingCell.person.name} さんの出欠登録
                        </h3>
                        {editingCell.person.subText && (
                          <span className="text-[10px] text-slate-200 font-bold px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700">
                            {editingCell.person.subText}
                          </span>
                        )}
                        {editingCell.person.groupType === "player" &&
                          normalizePlayerConditionStatus(editingCell.person.conditionStatus) !==
                            "active" && (
                            <span
                              className={`text-[10px] font-black px-1.5 py-0.5 rounded ${
                                PLAYER_CONDITION_META[
                                  normalizePlayerConditionStatus(editingCell.person.conditionStatus)
                                ].solidBadgeClass
                              }`}
                            >
                              {
                                PLAYER_CONDITION_META[
                                  normalizePlayerConditionStatus(editingCell.person.conditionStatus)
                                ].badgeText
                              }
                            </span>
                          )}
                      </div>
                      <p className="text-xs text-slate-300 font-bold mt-0.5">
                        📅 {editingCell.eventDate} : {editingCell.eventTitle}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isSavingCell}
                    onClick={() => setEditingCell(null)}
                    className="p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 active:scale-90 shrink-0 transition-colors cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto no-scrollbar">
                  {editingCell.person.groupType === "player" &&
                    editingPlayerCondition !== "active" && (
                      <div
                        className={`p-2.5 rounded-xl text-[11px] font-bold leading-relaxed ${
                          PLAYER_CONDITION_META[editingPlayerCondition].bannerClass
                        }`}
                      >
                        {editingPlayerCondition === "on_leave"
                          ? "⏸ 休部中：通常の出欠回答は不要（一覧表では「休」表示）ですが、見学・行事参加や復帰予定日などは個別に出欠・メモを登録できます。"
                          : editingPlayerCondition === "rehab"
                          ? "🩹 リハビリ・調整中：試合出場はお休み中ですが、別メニュー練習・ベンチ帯同・配車同乗などの出欠予定を登録できます。"
                          : "⚠️ 一部制限あり：一部プレー制限を設けて活動参加中です。必要に応じてメモ欄にも補足をご記入ください。"}
                      </div>
                    )}

                  {/* 1. ステータス選択ボタン一覧（タップで選択状態に切替・コメントも続けて入力可能） */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-black text-foreground">
                        ① 出欠ステータスを選択
                      </label>
                      <span className="text-[10px] font-bold text-muted-foreground">
                        選択後そのままメモも入力できます
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {(Object.keys(ATTENDANCE_STATUSES) as AttendanceMarkType[])
                        .filter((key) => {
                          if (key === "pending") return true;
                          const setting = groupSettingsMap.get(key);
                          return setting ? setting.enabled || editingCell.currentStatus === key : true;
                        })
                        .map((key) => {
                          const baseItem = ATTENDANCE_STATUSES[key];
                          const setting = groupSettingsMap.get(key);
                          const isLeavePendingOption = isEditingOnLeavePlayer && key === "pending";
                          const customLabel = isLeavePendingOption
                            ? "休部中（回答なし）"
                            : setting?.label || baseItem.label;
                          const customDescription = isLeavePendingOption
                            ? "表に「休」と表示"
                            : key === "pending"
                            ? baseItem.description
                            : typeof setting?.description === "string"
                            ? setting.description.trim()
                            : baseItem.description;
                          const customBadgeClass = isLeavePendingOption
                            ? "bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-black border border-slate-300 dark:border-slate-700"
                            : baseItem.badgeClass;
                          const customMark = isLeavePendingOption ? "休" : baseItem.mark;
                          const isSelected = editingCell.currentStatus === key;

                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() =>
                                setEditingCell((prev) =>
                                  prev ? { ...prev, currentStatus: key } : null
                                )
                              }
                              disabled={isSavingCell}
                              className={`relative flex items-start justify-between gap-1.5 p-2.5 rounded-2xl text-left transition-all active:scale-95 cursor-pointer ${
                                isSelected
                                  ? "border-2 border-primary bg-primary/10 text-primary font-black shadow-xs"
                                  : "border border-border bg-card text-foreground hover:bg-muted"
                              }`}
                            >
                              <div className="flex items-start gap-2 min-w-0 flex-1">
                                <span
                                  className={`w-7 h-7 rounded-xl flex items-center justify-center text-xs shrink-0 mt-0.5 ${customBadgeClass}`}
                                >
                                  {customMark}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <p className="text-xs font-black truncate leading-tight">
                                    {customLabel}
                                  </p>
                                  {customDescription && (
                                    <p className="text-[9.5px] text-muted-foreground font-bold line-clamp-2 leading-tight mt-0.5">
                                      {customDescription}
                                    </p>
                                  )}
                                </div>
                              </div>
                              {isSelected && (
                                <span className="w-5 h-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center shrink-0 mt-0.5">
                                  <Check className="w-3 h-3 stroke-[3]" />
                                </span>
                              )}
                            </button>
                          );
                        })}
                    </div>

                    {/* 選択中ステータスの意味合い全文ガイド（長文でも見切れず確認可能） */}
                    {selectedDescription && (
                      <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-muted/45 border border-border text-[10.5px] leading-snug">
                        <span
                          className={`w-5 h-5 rounded-md flex items-center justify-center text-[10px] shrink-0 mt-0.5 ${selectedBadgeClass}`}
                        >
                          {selectedButtonMark}
                        </span>
                        <div className="min-w-0 flex-1">
                          <span className="font-black text-foreground">
                            {selectedButtonLabel}：
                          </span>
                          <span className="font-bold text-muted-foreground">
                            {selectedDescription}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 2. メモ・備考入力欄（ワンタップ定型チップ＋自由入力） */}
                  <div className="space-y-2 pt-1 border-t border-border">
                    <label className="text-xs font-black text-foreground flex items-center justify-between gap-2">
                      <span>② コメント・備考（任意）</span>
                      <span className="text-[10px] text-muted-foreground font-bold">
                        例: 11時早退、車出し3名可、遅刻など
                      </span>
                    </label>

                    <div className="relative flex items-center">
                      <input
                        type="text"
                        value={editingCell.comment}
                        onChange={(e) =>
                          setEditingCell((prev) =>
                            prev ? { ...prev, comment: e.target.value } : null
                          )
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.nativeEvent.isComposing && !isSavingCell) {
                            e.preventDefault();
                            void handleSaveCell(
                              editingCell.currentStatus,
                              editingCell.comment.trim()
                            );
                          }
                        }}
                        placeholder="早退や車出し可など..."
                        className="w-full pl-3 pr-8 py-2.5 text-xs font-bold rounded-xl bg-muted/35 border border-border focus:outline-none focus:border-primary text-foreground placeholder:text-muted-foreground"
                      />
                      {editingCell.comment && (
                        <button
                          type="button"
                          onClick={() =>
                            setEditingCell((prev) => (prev ? { ...prev, comment: "" } : null))
                          }
                          className="absolute right-2 p-1 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
                          aria-label="コメントをクリア"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {/* ワンタップ定型チップ */}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {quickCommentChips.map((chip) => {
                        const tokens = editingCell.comment
                          .split("・")
                          .map((t) => t.trim())
                          .filter(Boolean);
                        const isActiveChip = tokens.includes(chip);
                        return (
                          <button
                            key={chip}
                            type="button"
                            disabled={isSavingCell}
                            onClick={() => {
                              setEditingCell((prev) => {
                                if (!prev) return null;
                                const cur = prev.comment.trim();
                                if (!cur) return { ...prev, comment: chip };
                                const parts = cur
                                  .split("・")
                                  .map((t) => t.trim())
                                  .filter(Boolean);
                                if (parts.includes(chip)) {
                                  return {
                                    ...prev,
                                    comment: parts.filter((t) => t !== chip).join("・"),
                                  };
                                }
                                return { ...prev, comment: `${cur}・${chip}` };
                              });
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[10.5px] font-black border transition-all active:scale-95 cursor-pointer ${
                              isActiveChip
                                ? "bg-teal-600 text-white border-teal-600 shadow-2xs"
                                : "bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted"
                            }`}
                          >
                            {isActiveChip ? `✓ ${chip}` : `＋ ${chip}`}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* モーダルフッター（Safe Area対応・1タップ一括保存） */}
                <div className="px-4 py-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center justify-between gap-2.5 shrink-0">
                  <button
                    type="button"
                    disabled={isSavingCell}
                    onClick={() => setEditingCell(null)}
                    className="py-2.5 px-4 rounded-xl text-xs font-bold border border-border bg-card text-muted-foreground hover:text-foreground hover:bg-muted active:scale-95 transition-all cursor-pointer disabled:opacity-50"
                  >
                    キャンセル
                  </button>

                  <button
                    type="button"
                    disabled={isSavingCell}
                    onClick={() =>
                      void handleSaveCell(
                        editingCell.currentStatus,
                        editingCell.comment.trim()
                      )
                    }
                    className="flex-1 py-2.5 px-4 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black shadow-xs active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isSavingCell ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span>登録中...</span>
                      </>
                    ) : (
                      <>
                        <Check className="w-4 h-4 shrink-0" />
                        <span className="truncate">
                          「{selectedButtonMark} {selectedButtonLabel}」で登録する
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
            💬 コメント・連絡事項閲覧モーダル (閲覧専用・権限なし時用)
            ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
        {viewingComment && (
          <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 animate-in fade-in duration-150">
            <div
              className="absolute inset-0"
              onClick={() => setViewingComment(null)}
            />
            <div
              className="relative w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col max-h-[88dvh] sm:max-h-[88vh]"
              onClick={(e) => e.stopPropagation()}
            >
              {/* モーダルヘッダー */}
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 px-4 py-3 flex items-start justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-7 h-7 rounded-lg bg-teal-500/20 text-teal-300 border border-teal-400/30 flex items-center justify-center shrink-0">
                    <MessageSquare className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h3 className="text-sm font-black text-white truncate">
                        {viewingComment.person.name} さんの連絡事項
                      </h3>
                      {viewingComment.person.groupType === "player" &&
                        normalizePlayerConditionStatus(viewingComment.person.conditionStatus) !==
                          "active" && (
                          <span
                            className={`text-[10px] font-black px-1.5 py-0.5 rounded shrink-0 ${
                              PLAYER_CONDITION_META[
                                normalizePlayerConditionStatus(
                                  viewingComment.person.conditionStatus
                                )
                              ].solidBadgeClass
                            }`}
                          >
                            {
                              PLAYER_CONDITION_META[
                                normalizePlayerConditionStatus(
                                  viewingComment.person.conditionStatus
                                )
                              ].compactBadgeText
                            }
                          </span>
                        )}
                    </div>
                    <p className="text-[10.5px] text-slate-300 font-bold mt-0.5 truncate">
                      📅 {viewingComment.eventDate} : {viewingComment.eventTitle}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setViewingComment(null)}
                  className="p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 active:scale-90 shrink-0 ml-1 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-3.5 no-scrollbar">
                {/* 出欠ステータス & グループ情報 */}
                <div className="flex items-start justify-between gap-2 p-2.5 rounded-xl bg-muted/35 border border-border">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    {(() => {
                      const statusConfig =
                        ATTENDANCE_STATUSES[viewingComment.status] || ATTENDANCE_STATUSES.pending;
                      const personGroup: SortGroupKey =
                        viewingComment.person.groupType === "father"
                          ? "father"
                          : viewingComment.person.groupType === "mother"
                          ? "mother"
                          : viewingComment.person.groupType === "staff"
                          ? "staff"
                          : "player";
                      const setting = (
                        groupStatusConfig[personGroup] || DEFAULT_GROUP_STATUS_CONFIG[personGroup]
                      ).find((s) => s.id === viewingComment.status);
                      const resolvedMark = setting?.mark || statusConfig.mark;
                      const resolvedLabel = setting?.label || statusConfig.label;
                      const resolvedDesc = setting
                        ? typeof setting.description === "string"
                          ? setting.description.trim()
                          : statusConfig.description
                        : statusConfig.description;
                      const resolvedBadgeClass = setting
                        ? `${STATUS_BG_CLASS_BY_ID[setting.id] || setting.bgClass} text-white font-black shadow-xs`
                        : statusConfig.badgeClass;

                      return (
                        <>
                          <span
                            className={`w-6 h-6 rounded-md flex items-center justify-center text-[10.5px] shrink-0 mt-0.5 ${resolvedBadgeClass}`}
                          >
                            {resolvedMark}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-black text-foreground">
                              {resolvedLabel}
                            </p>
                            <p className="text-[10px] font-bold text-muted-foreground leading-snug mt-0.5">
                              {resolvedDesc || "出欠ステータス"}
                            </p>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                  {viewingComment.person.subText && (
                    <span className="text-[10px] font-bold text-muted-foreground px-2 py-0.5 rounded-full bg-card border border-border shrink-0">
                      {viewingComment.person.subText}
                    </span>
                  )}
                </div>

                {/* コメント本文表示カード */}
                <div className="space-y-1.5">
                  <label className="text-[11px] font-black text-foreground flex items-center gap-1">
                    <span>コメント・備考メモ:</span>
                  </label>
                  <div className="p-3 rounded-xl bg-amber-500/[0.08] dark:bg-amber-500/[0.12] border border-amber-500/30 border-l-4 border-l-amber-500 text-xs font-medium text-foreground whitespace-pre-wrap break-words leading-relaxed select-text">
                    {viewingComment.comment}
                  </div>
                </div>

                {/* 権限注記 */}
                <p className="text-[10px] text-muted-foreground/80 text-center font-bold">
                  ※ 出欠の変更はご本人・ご家族、または管理者のみ可能です
                </p>
              </div>

              <div className="px-4 py-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card shrink-0">
                <button
                  type="button"
                  onClick={() => setViewingComment(null)}
                  className="w-full py-2.5 rounded-xl bg-card hover:bg-muted text-foreground font-black text-xs active:scale-95 transition-all border border-border cursor-pointer"
                >
                  閉じる
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
            📝 日別メモ・備考入力モーダル
            ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
        {editingDayNote && (
          <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 animate-in fade-in duration-150">
            <div
              className="absolute inset-0"
              onClick={() => !isSavingDayNote && setEditingDayNote(null)}
            />

            <div
              className="relative w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col max-h-[88dvh] sm:max-h-[88vh]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 px-4 py-3 flex items-start justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-7 h-7 rounded-lg bg-teal-500/20 text-teal-300 border border-teal-400/30 flex items-center justify-center font-black shrink-0">
                    <FileText className="w-3.5 h-3.5" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-xs font-black text-white">
                      {effectiveCanEditSchedule ? "日別の連絡事項・注意事項" : "日別の連絡事項・注意事項（確認）"}
                    </h3>
                    <p className="text-[10px] text-slate-300 font-bold truncate">
                      📅 {editingDayNote.eventDate} : {editingDayNote.eventTitle}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isSavingDayNote}
                  onClick={() => setEditingDayNote(null)}
                  className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 shrink-0 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 min-h-0 p-4 sm:p-5 space-y-3.5 overflow-y-auto no-scrollbar">
                {!effectiveCanEditSchedule ? (
                  <>
                    <ImportantNoticeBanner notice={editingDayNote.importantNotice} />
                    {editingDayNote.description && (
                      <div className="p-3 rounded-xl bg-muted/35 border border-border space-y-1">
                        <span className="text-[11px] font-black text-muted-foreground flex items-center gap-1">
                          <FileText className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                          <span>連絡事項・備考</span>
                        </span>
                        <p className="text-xs font-bold text-foreground whitespace-pre-wrap leading-relaxed">
                          {editingDayNote.description}
                        </p>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    {/* クイック入力タグ */}
                    <div className="space-y-1">
                      <p className="text-[9.5px] font-bold text-muted-foreground">よく使う定型文・タグ（連絡事項へ追加）:</p>
                      <div className="flex flex-wrap gap-1">
                        {[
                          "持ち物: 弁当・水筒多め",
                          "雨天時は7時までにLINE連絡",
                          "白ユニフォーム着用",
                          "現地8:30集合",
                          "配車3台必要",
                          "アナウンス当番あり",
                        ].map(tag => (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => setEditingDayNote(prev => prev ? {
                              ...prev,
                              description: prev.description ? `${prev.description} / ${tag}` : tag
                            } : null)}
                            className="px-2 py-0.5 rounded-md bg-muted hover:bg-muted/80 text-[9.5px] font-bold text-foreground border border-border active:scale-95 transition-all cursor-pointer"
                          >
                            + {tag}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* メモ本文入力欄 */}
                    <div className="space-y-1">
                      <label className="text-xs font-black text-foreground flex items-center justify-between">
                        <span>連絡事項・備考（任意）:</span>
                        <span className="text-[9.5px] text-muted-foreground font-normal">
                          LINE集計コピーにも反映
                        </span>
                      </label>
                      <textarea
                        rows={2}
                        value={editingDayNote.description}
                        onChange={(e) => setEditingDayNote(prev => prev ? { ...prev, description: e.target.value } : null)}
                        placeholder="例: 雨天時は7時にLINE連絡。持ち物は多めの水分と弁当..."
                        className="w-full px-3 py-2 text-xs font-bold rounded-xl bg-muted/35 border border-border focus:outline-none focus:ring-1 focus:ring-primary text-foreground placeholder:text-muted-foreground resize-none leading-relaxed"
                      />
                    </div>

                    {/* ⚠️ 注意事項・特記事項入力欄 */}
                    <div className="space-y-1 p-2.5 rounded-xl border border-rose-500/30 bg-rose-500/5">
                      <label className="text-xs font-black text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                          <span>注意事項・特記事項（任意）</span>
                        </span>
                        <span className="px-1.5 py-0.2 rounded bg-rose-600 text-white text-[9px] font-black shrink-0">
                          常時強調表示
                        </span>
                      </label>
                      <textarea
                        rows={2}
                        value={editingDayNote.importantNotice}
                        onChange={(e) => setEditingDayNote(prev => prev ? { ...prev, importantNotice: e.target.value } : null)}
                        placeholder="例: 駐車場はチーム4台まで厳守／金属スパイク禁止／周辺道路での乗降禁止など"
                        className="w-full px-3 py-2 text-xs font-bold rounded-xl bg-card border border-rose-500/35 focus:outline-none focus:border-rose-500 text-foreground placeholder:text-muted-foreground resize-none leading-relaxed"
                      />
                    </div>
                  </>
                )}
              </div>

              <div className="px-4 py-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center justify-end gap-2 shrink-0">
                {!effectiveCanEditSchedule ? (
                  <button
                    type="button"
                    onClick={() => setEditingDayNote(null)}
                    className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-card border border-border text-xs font-black text-foreground hover:bg-muted active:scale-95 transition-all cursor-pointer"
                  >
                    閉じる
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setEditingDayNote(null)}
                      className="px-3.5 py-2 rounded-xl bg-card border border-border text-xs font-bold text-foreground hover:bg-muted active:scale-95 transition-all cursor-pointer"
                    >
                      キャンセル
                    </button>
                    <button
                      type="button"
                      disabled={isSavingDayNote}
                      onClick={() => handleSaveDayNote(editingDayNote.description, editingDayNote.importantNotice)}
                      className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-black hover:bg-primary/90 active:scale-95 transition-all flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      {isSavingDayNote ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                      <span>保存する</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
            ⚙️ メンバー並び順設定モーダル
            ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
        {isOrderModalOpen && (
          <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 animate-in fade-in duration-150">
            <div
              className="absolute inset-0"
              onClick={() => !isSavingOrder && setIsOrderModalOpen(false)}
            />
            <div
              className="relative w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col max-h-[88dvh] sm:max-h-[88vh]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 px-4 py-3 flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-7 h-7 rounded-lg bg-teal-500/20 text-teal-300 border border-teal-400/30 flex items-center justify-center font-black shrink-0">
                    <ArrowUpDown className="w-3.5 h-3.5" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-xs font-black text-white">メンバー表示順の設定</h3>
                    <p className="text-[10px] text-slate-300 font-bold">グループ内での列の並び順を変更できます</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsOrderModalOpen(false)}
                  className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 shrink-0 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 min-h-0 p-3.5 space-y-3 overflow-y-auto no-scrollbar">
                {/* グループ切り替えタブ */}
                <div className="flex items-center gap-1 bg-muted p-1 rounded-xl border border-border">
                  {[
                    { key: "player" as const, label: "選手", count: groups.players.length },
                    { key: "mother" as const, label: "母", count: groups.mothers.length },
                    { key: "father" as const, label: "父", count: groups.fathers.length },
                    { key: "staff" as const, label: "スタッフ", count: groups.staff.length },
                  ].map(tab => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setOrderModalGroup(tab.key)}
                      className={`flex-1 py-1 text-center rounded-lg text-[10.5px] transition-all cursor-pointer ${
                        orderModalGroup === tab.key
                          ? "bg-card text-foreground shadow-xs border border-border font-black"
                          : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                      }`}
                    >
                      {tab.label} ({tab.count})
                    </button>
                  ))}
                </div>

                {/* プリセット並び替えボタン */}
                <div className="flex items-center justify-between gap-1 text-[9.5px]">
                  <span className="text-muted-foreground font-bold">自動整列:</span>
                  <div className="flex items-center gap-1">
                    {orderModalGroup === "player" && (
                      <button
                        type="button"
                        onClick={() => handlePresetSort("number")}
                        className="px-2 py-0.5 rounded-md bg-card hover:bg-muted text-foreground border border-border font-bold cursor-pointer"
                      >
                        背番号順
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handlePresetSort("name")}
                      className="px-2 py-0.5 rounded-md bg-card hover:bg-muted text-foreground border border-border font-bold cursor-pointer"
                    >
                      五十音順
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePresetSort("reset")}
                      className="px-2 py-0.5 rounded-md bg-card hover:bg-muted text-muted-foreground hover:text-foreground border border-border cursor-pointer"
                    >
                      初期順
                    </button>
                  </div>
                </div>

                {/* 操作ガイド */}
                <div className="flex items-center gap-1.5 text-[9.5px] text-muted-foreground bg-muted/35 px-2.5 py-1.5 rounded-lg border border-border">
                  <GripVertical className="w-3.5 h-3.5 shrink-0 text-muted-foreground/70" />
                  <span>左側のハンドル（⋮⋮）をつかんでドラッグ＆ドロップで並び替えできます</span>
                </div>

                {/* メンバー並び順リスト (Drag & Drop対応) */}
                <div className="pr-0.5">
                  {(tempOrders[orderModalGroup] || []).length === 0 ? (
                    <div className="py-6 text-center text-xs text-muted-foreground">
                      このグループに所属するメンバーはいません
                    </div>
                  ) : (
                    <Reorder.Group
                      as="div"
                      axis="y"
                      values={tempOrders[orderModalGroup] || []}
                      onReorder={(newList) => {
                        setTempOrders((prev) => ({
                          ...prev,
                          [orderModalGroup]: newList,
                        }));
                      }}
                      className="space-y-1.5"
                    >
                      {(tempOrders[orderModalGroup] || []).map((person, index, arr) => (
                        <SortableMemberRow
                          key={person.id}
                          person={person}
                          index={index}
                          total={arr.length}
                          onMoveUp={() => handleMoveItem(index, -1)}
                          onMoveDown={() => handleMoveItem(index, 1)}
                        />
                      ))}
                    </Reorder.Group>
                  )}
                </div>
              </div>

              {/* フッター操作ボタン */}
              <div className="px-4 py-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsOrderModalOpen(false)}
                  className="px-3.5 py-2 rounded-xl bg-card border border-border text-xs font-bold text-foreground hover:bg-muted active:scale-95 transition-all cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  disabled={isSavingOrder}
                  onClick={handleSaveOrder}
                  className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-black hover:bg-primary/90 active:scale-95 transition-all flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  {isSavingOrder ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  <span>並び順を保存</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
            🏷️ グループ別 確認項目設定モーダル（名称・意味合い・使用有無）
            ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
        {isStatusConfigModalOpen && (
          <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 animate-in fade-in duration-150">
            <div
              className="absolute inset-0"
              onClick={() => !isSavingStatusConfig && setIsStatusConfigModalOpen(false)}
            />

            <div
              className="relative w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col max-h-[88dvh] sm:max-h-[88vh]"
              onClick={(e) => e.stopPropagation()}
            >
              {/* ヘッダー */}
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 px-4 py-3 flex items-start justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-7 h-7 rounded-xl bg-teal-500/20 text-teal-300 border border-teal-400/30 flex items-center justify-center font-black shrink-0">
                    <SlidersHorizontal className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-black text-white">確認項目の設定</h3>
                    <p className="text-[10px] text-slate-300 font-bold">
                      グループごとに記号の名称・意味合い・使用有無を設定
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isSavingStatusConfig}
                  onClick={() => setIsStatusConfigModalOpen(false)}
                  className="p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 active:scale-90 shrink-0 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* 上部固定エリア（グループ切替タブ ＋ 見出し・設定反映ヘルパー） */}
              <div className="px-4 pt-3.5 pb-2.5 space-y-2.5 shrink-0 border-b border-border bg-card">
                <div className="flex items-center gap-1 bg-muted p-1 rounded-xl border border-border">
                  {[
                    { key: "player" as const, label: "選手" },
                    { key: "mother" as const, label: "母" },
                    { key: "father" as const, label: "父" },
                    { key: "staff" as const, label: "スタッフ" },
                  ].map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setStatusModalGroup(tab.key)}
                      className={`flex-1 py-1.5 text-center rounded-lg text-xs transition-all cursor-pointer ${
                        statusModalGroup === tab.key
                          ? "bg-card text-foreground shadow-xs border border-border font-black"
                          : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-muted-foreground px-0.5">
                  <span>確認項目（名称・意味合い）</span>
                  {statusModalGroup === "mother" ? (
                    <button
                      type="button"
                      onClick={() => handleCopyStatusFromGroup("father")}
                      className="px-2 py-0.5 rounded-md bg-muted hover:bg-muted/80 text-[10px] font-black text-foreground border border-border active:scale-95 transition-all cursor-pointer"
                    >
                      「父」の設定を反映
                    </button>
                  ) : statusModalGroup === "father" ? (
                    <button
                      type="button"
                      onClick={() => handleCopyStatusFromGroup("mother")}
                      className="px-2 py-0.5 rounded-md bg-muted hover:bg-muted/80 text-[10px] font-black text-foreground border border-border active:scale-95 transition-all cursor-pointer"
                    >
                      「母」の設定を反映
                    </button>
                  ) : (
                    <span>使用有無</span>
                  )}
                </div>
              </div>

              {/* スクロール可能な確認項目カード一覧 */}
              <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-2.5 no-scrollbar">
                {(tempStatusConfig[statusModalGroup] || []).map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-xl border transition-all ${
                      item.enabled
                        ? "bg-card border-border p-2.5 space-y-2 shadow-2xs"
                        : "bg-muted/35 border-border p-2 opacity-65"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <span
                          className={`w-7 h-7 rounded-lg ${
                            STATUS_BG_CLASS_BY_ID[item.id] || item.bgClass
                          } text-white font-black text-xs flex items-center justify-center shrink-0 shadow-xs`}
                        >
                          {item.mark}
                        </span>
                        <input
                          type="text"
                          maxLength={14}
                          value={item.label}
                          disabled={!item.enabled}
                          onChange={(e) => handleChangeStatusLabel(item.id, e.target.value)}
                          placeholder="項目名を入力（例: 当番、ヘルプ...）"
                          className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-black rounded-lg bg-muted/35 border border-border focus:outline-none focus:border-primary text-foreground placeholder:text-muted-foreground disabled:opacity-40"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => handleToggleStatus(item.id)}
                        className={`px-2.5 py-1.5 rounded-lg text-[10.5px] font-black transition-all shrink-0 active:scale-95 border cursor-pointer ${
                          item.enabled
                            ? "bg-primary/10 text-primary border-primary/25"
                            : "bg-muted text-muted-foreground border-border hover:text-foreground"
                        }`}
                      >
                        {item.enabled ? "使用中" : "非表示"}
                      </button>
                    </div>

                    {item.enabled ? (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2 px-0.5">
                          <span className="text-[10px] font-black text-muted-foreground">
                            意味合い・選ぶ基準（出欠登録時や凡例に表示）
                          </span>
                          {(item.description ?? "").length > 0 && (
                            <button
                              type="button"
                              onClick={() => handleChangeStatusDescription(item.id, "")}
                              className="text-[10px] font-bold text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                              クリア
                            </button>
                          )}
                        </div>
                        <textarea
                          rows={2}
                          maxLength={80}
                          value={item.description ?? ""}
                          onChange={(e) => handleChangeStatusDescription(item.id, e.target.value)}
                          placeholder="この項目を選ぶ基準や意味合いを入力（例: お茶・救急当番として参加）..."
                          className="w-full px-2.5 py-1.5 text-[11px] font-bold leading-snug rounded-lg bg-muted/35 border border-border focus:outline-none focus:border-primary text-foreground placeholder:text-muted-foreground resize-none"
                        />
                      </div>
                    ) : (
                      (item.description ?? "").trim().length > 0 && (
                        <p className="text-[9.5px] font-bold text-muted-foreground truncate pl-9 mt-1">
                          {item.description}
                        </p>
                      )
                    )}
                  </div>
                ))}
              </div>

              {/* フッター操作ボタン（Safe Area対応・下部常時固定） */}
              <div className="px-4 py-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center justify-between gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isSavingStatusConfig}
                  onClick={handleResetStatusGroup}
                  className="px-2.5 py-2 rounded-xl bg-card border border-border text-[11px] font-bold text-muted-foreground hover:text-foreground hover:bg-muted active:scale-95 transition-all cursor-pointer disabled:opacity-50"
                >
                  初期値に戻す
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isSavingStatusConfig}
                    onClick={() => setIsStatusConfigModalOpen(false)}
                    className="px-3.5 py-2 rounded-xl bg-card border border-border text-xs font-bold text-foreground hover:bg-muted active:scale-95 transition-all cursor-pointer disabled:opacity-50"
                  >
                    キャンセル
                  </button>
                  <button
                    type="button"
                    disabled={isSavingStatusConfig}
                    onClick={handleSaveStatusConfig}
                    className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-black hover:bg-primary/90 active:scale-95 transition-all flex items-center gap-1 shadow-xs cursor-pointer disabled:opacity-50"
                  >
                    {isSavingStatusConfig ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    <span>設定を保存</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
            🏷️ メンバー班・サブラベル一括設定モーダル
            ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
        {isSubLabelsModalOpen && (
          <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 animate-in fade-in duration-150">
            <div
              className="absolute inset-0"
              onClick={() => !isSavingSubLabels && setIsSubLabelsModalOpen(false)}
            />
            <div
              className="relative w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col max-h-[88dvh] sm:max-h-[88vh]"
              onClick={(e) => e.stopPropagation()}
            >
              {/* ヘッダー */}
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 px-4 py-3 flex items-start justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-7 h-7 rounded-xl bg-teal-500/20 text-teal-300 border border-teal-400/30 flex items-center justify-center font-black shrink-0">
                    <Tag className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-black text-white">メンバー班・サブラベル設定</h3>
                    <p className="text-[10px] text-slate-300 font-bold">出欠表の氏名の下に表示する班番号（1班等）や役割を設定</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsSubLabelsModalOpen(false)}
                  className="p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 active:scale-90 shrink-0 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 min-h-0 p-4 sm:p-5 space-y-3.5 overflow-y-auto no-scrollbar">
                {/* グループ切り替えタブ */}
                <div className="flex items-center gap-1 bg-muted p-1 rounded-xl border border-border">
                  {[
                    { key: "player" as const, label: "選手", count: groups.players.length },
                    { key: "mother" as const, label: "母", count: groups.mothers.length },
                    { key: "father" as const, label: "父", count: groups.fathers.length },
                    { key: "staff" as const, label: "スタッフ", count: groups.staff.length },
                  ].map(tab => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setSubLabelsModalGroup(tab.key)}
                      className={`flex-1 py-1 text-center rounded-lg text-[10.5px] transition-all cursor-pointer ${
                        subLabelsModalGroup === tab.key
                          ? "bg-card text-foreground shadow-xs border border-border font-black"
                          : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                      }`}
                    >
                      {tab.label} ({tab.count})
                    </button>
                  ))}
                </div>

                {/* クイック入力ガイド */}
                <div className="flex items-center justify-between text-[9.5px] text-muted-foreground px-2 bg-muted/35 py-1.5 rounded-lg border border-border">
                  <span className="font-bold flex items-center gap-1">
                    <Info className="w-3 h-3 text-primary" />
                    各行の [1班]〜[4班] タップで簡単入力
                  </span>
                  <span>全角・半角どちらもOK</span>
                </div>

                {/* メンバー一覧リスト */}
                <div className="space-y-1.5 pr-0.5">
                  {((subLabelsModalGroup === "player"
                    ? groups.players
                    : subLabelsModalGroup === "mother"
                    ? groups.mothers
                    : subLabelsModalGroup === "father"
                    ? groups.fathers
                    : groups.staff) || []).length === 0 ? (
                    <div className="py-8 text-center text-xs text-muted-foreground">
                      このグループに登録されているメンバーはいません
                    </div>
                  ) : (
                    (subLabelsModalGroup === "player"
                      ? groups.players
                      : subLabelsModalGroup === "mother"
                      ? groups.mothers
                      : subLabelsModalGroup === "father"
                      ? groups.fathers
                      : groups.staff
                    ).map((person) => {
                      const currentVal = tempSubLabels[person.id] || "";
                      return (
                        <div
                          key={person.id}
                          className="flex items-center justify-between gap-1.5 p-2 rounded-xl border border-border bg-card hover:border-primary/40 transition-all"
                        >
                          {/* メンバー表示（番号/区分 ＋ 氏名） */}
                          <div className="flex items-center gap-1 min-w-[75px] max-w-[105px] shrink-0">
                            {person.uniformNumber ? (
                              <span className="text-[9px] font-black text-primary px-1 py-0.2 rounded bg-primary/10 shrink-0">
                                #{person.uniformNumber}
                              </span>
                            ) : person.groupType === "mother" ? (
                              <span className="text-[9px] font-black text-muted-foreground shrink-0">母</span>
                            ) : person.groupType === "father" ? (
                              <span className="text-[9px] font-black text-muted-foreground shrink-0">父</span>
                            ) : person.groupType === "staff" ? (
                              <span className="text-[9px] font-black text-muted-foreground shrink-0">指導</span>
                            ) : (
                              <span className="text-[9px] font-black text-muted-foreground shrink-0">保護</span>
                            )}
                            <span className="text-xs font-black text-foreground truncate" title={person.name}>
                              {person.name}
                            </span>
                            {person.groupType === "player" &&
                              normalizePlayerConditionStatus(person.conditionStatus) === "on_leave" && (
                                <span className="text-[8px] font-black px-1 py-0.2 rounded bg-slate-500/15 text-slate-600 dark:text-slate-300 border border-slate-500/30 shrink-0">
                                  休部
                                </span>
                              )}
                          </div>

                          {/* クイック選択チップ (1班, 2班, 3班, 4班) */}
                          <div className="flex items-center gap-1 shrink-0">
                            {["1班", "2班", "3班", "4班"].map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => {
                                  setTempSubLabels(prev => ({
                                    ...prev,
                                    [person.id]: prev[person.id] === preset ? "" : preset,
                                  }));
                                }}
                                className={`px-1.5 py-0.5 rounded text-[9.5px] transition-all active:scale-95 border cursor-pointer ${
                                  currentVal === preset
                                    ? "bg-primary/12 text-primary border-primary/35 font-black shadow-2xs"
                                    : "bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted font-bold"
                                }`}
                              >
                                {preset}
                              </button>
                            ))}
                          </div>

                          {/* 自由入力欄 ＆ クリア */}
                          <div className="relative flex-1 min-w-[60px] max-w-[90px]">
                            <input
                              type="text"
                              value={currentVal}
                              maxLength={8}
                              onChange={(e) => {
                                const val = e.target.value;
                                setTempSubLabels(prev => ({
                                  ...prev,
                                  [person.id]: val,
                                }));
                              }}
                              placeholder="自由入力"
                              className="w-full px-2 py-0.5 text-[10.5px] font-bold rounded-lg bg-muted/35 border border-border focus:outline-none focus:ring-1 focus:ring-primary text-foreground text-center"
                            />
                            {currentVal && (
                              <button
                                type="button"
                                onClick={() => {
                                  setTempSubLabels(prev => {
                                    const next = { ...prev };
                                    delete next[person.id];
                                    return next;
                                  });
                                }}
                                className="absolute -right-1 -top-1 w-3.5 h-3.5 rounded-full bg-muted-foreground/30 text-white flex items-center justify-center hover:bg-muted-foreground/60 transition-colors cursor-pointer"
                                title="クリア"
                              >
                                <X className="w-2 h-2" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* フッター操作ボタン */}
              <div className="px-4 py-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center justify-between gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsConfirmClearSubLabelsOpen(true)}
                  className="px-2.5 py-2 rounded-xl bg-card border border-border text-[10.5px] font-bold text-muted-foreground hover:text-foreground hover:bg-muted active:scale-95 transition-all cursor-pointer"
                >
                  グループ一括クリア
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsSubLabelsModalOpen(false)}
                    className="px-3.5 py-2 rounded-xl bg-card border border-border text-xs font-bold text-foreground hover:bg-muted active:scale-95 transition-all cursor-pointer"
                  >
                    キャンセル
                  </button>
                  <button
                    type="button"
                    disabled={isSavingSubLabels}
                    onClick={handleSaveSubLabels}
                    className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-black hover:bg-primary/90 active:scale-95 transition-all flex items-center gap-1 shadow-xs cursor-pointer disabled:opacity-50"
                  >
                    {isSavingSubLabels ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                    <span>設定を保存</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
            👥 メンバー出欠カテゴリ一括設定モーダル (A-3 Solid規格)
            ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
        {isCategoryModalOpen && (
          <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 animate-in fade-in duration-150">
            <div
              className="absolute inset-0"
              onClick={() => !isSavingCategories && setIsCategoryModalOpen(false)}
            />
            <div
              className="relative w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col max-h-[88dvh] sm:max-h-[88vh]"
              onClick={(e) => e.stopPropagation()}
            >
              {/* ヘッダー */}
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 px-4 py-3 flex items-start justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-7 h-7 rounded-xl bg-teal-500/20 text-teal-300 border border-teal-400/30 flex items-center justify-center font-black shrink-0">
                    <Users className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-black text-white">
                      メンバー出欠カテゴリ設定
                    </h3>
                    <p className="text-[10px] text-slate-300 font-bold">
                      母・父・スタッフの振り分けや「表示しない」をメンバー別に設定
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => !isSavingCategories && setIsCategoryModalOpen(false)}
                  className="p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 active:scale-90 shrink-0 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {(() => {
                const counts = { mother: 0, father: 0, staff: 0, none: 0 };
                let dirtyCount = 0;
                const filteredItems = adultCategorySettings.filter((item) => {
                  const selected = tempCategoryMap[item.id] ?? item.attendanceGroup;
                  const effective =
                    selected === "auto" ? item.autoResolvedGroup : selected;
                  counts[effective] += 1;
                  if (selected !== item.attendanceGroup) {
                    dirtyCount += 1;
                  }
                  if (
                    categoryModalFilter !== "all" &&
                    effective !== categoryModalFilter
                  ) {
                    return false;
                  }
                  const q = categoryModalSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    item.name.toLowerCase().includes(q) ||
                    item.roleLabel.toLowerCase().includes(q) ||
                    item.subText.toLowerCase().includes(q)
                  );
                });

                const filterTabs: Array<{
                  key: "all" | "mother" | "father" | "staff" | "none";
                  label: string;
                  count: number;
                }> = [
                  {
                    key: "all",
                    label: "全員",
                    count: adultCategorySettings.length,
                  },
                  { key: "mother", label: "母", count: counts.mother },
                  { key: "father", label: "父", count: counts.father },
                  { key: "staff", label: "スタッフ", count: counts.staff },
                  { key: "none", label: "非表示", count: counts.none },
                ];

                const categoryButtons: Array<{
                  key: AttendanceGroupOverride;
                  label: string;
                  activeClass: string;
                }> = [
                  {
                    key: "auto",
                    label: "自動",
                    activeClass: "bg-[#0f172a] text-white border-[#0f172a]",
                  },
                  {
                    key: "mother",
                    label: "母",
                    activeClass: "bg-rose-600 text-white border-rose-600",
                  },
                  {
                    key: "father",
                    label: "父",
                    activeClass: "bg-sky-600 text-white border-sky-600",
                  },
                  {
                    key: "staff",
                    label: "ｽﾀｯﾌ",
                    activeClass: "bg-teal-600 text-white border-teal-600",
                  },
                  {
                    key: "none",
                    label: "非表示",
                    activeClass: "bg-slate-700 text-white border-slate-700",
                  },
                ];

                return (
                  <>
                    <div className="flex-1 min-h-0 p-4 space-y-3 overflow-y-auto no-scrollbar">
                      {/* 現在の集計・フィルタータブ */}
                      <div className="flex items-center gap-1 bg-muted p-1 rounded-xl border border-border overflow-x-auto no-scrollbar">
                        {filterTabs.map((tab) => (
                          <button
                            key={tab.key}
                            type="button"
                            onClick={() => setCategoryModalFilter(tab.key)}
                            className={`flex-1 min-w-[54px] py-1 px-1.5 text-center rounded-lg text-[10px] transition-all cursor-pointer whitespace-nowrap ${
                              categoryModalFilter === tab.key
                                ? "bg-card text-foreground shadow-xs border border-border font-black"
                                : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                            }`}
                          >
                            {tab.label} ({tab.count})
                          </button>
                        ))}
                      </div>

                      {/* 検索入力 */}
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={categoryModalSearch}
                          onChange={(e) => setCategoryModalSearch(e.target.value)}
                          placeholder="氏名・役職・お子様名で絞り込み..."
                          className="w-full h-9 pl-8 pr-8 rounded-xl border border-border bg-muted/35 text-xs font-bold text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                        />
                        {categoryModalSearch && (
                          <button
                            type="button"
                            onClick={() => setCategoryModalSearch("")}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {/* メンバー別カテゴリ設定リスト */}
                      <div className="space-y-1.5">
                        {filteredItems.length === 0 ? (
                          <div className="py-8 text-center text-xs font-bold text-muted-foreground">
                            該当するメンバーがいません
                          </div>
                        ) : (
                          filteredItems.map((item) => {
                            const selected =
                              tempCategoryMap[item.id] ?? item.attendanceGroup;
                            const isDirty = selected !== item.attendanceGroup;
                            return (
                              <div
                                key={item.id}
                                className={`p-2.5 rounded-xl border bg-card transition-all space-y-2 ${
                                  isDirty
                                    ? "border-teal-500/50"
                                    : "border-border"
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-xs font-black text-foreground truncate">
                                        {item.name}
                                      </span>
                                      {isDirty && (
                                        <span className="px-1.5 py-0.2 rounded bg-teal-500/12 text-teal-700 dark:text-teal-300 border border-teal-500/30 text-[9px] font-black shrink-0">
                                          変更あり
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[10px] font-bold text-muted-foreground truncate mt-0.5">
                                      {item.roleLabel} ・ 自動判定:{" "}
                                      {formatAttendanceGroupLabel(
                                        item.autoResolvedGroup
                                      )}
                                    </p>
                                  </div>
                                </div>

                                <div className="grid grid-cols-5 gap-1">
                                  {categoryButtons.map((btn) => {
                                    const isActive = selected === btn.key;
                                    return (
                                      <button
                                        key={btn.key}
                                        type="button"
                                        onClick={() =>
                                          setTempCategoryMap((prev) => ({
                                            ...prev,
                                            [item.id]: btn.key,
                                          }))
                                        }
                                        className={`py-1.5 px-1 rounded-lg border text-[10px] font-black transition-all active:scale-95 cursor-pointer text-center ${
                                          isActive
                                            ? btn.activeClass
                                            : "bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted font-bold"
                                        }`}
                                      >
                                        {btn.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>

                    {/* フッター */}
                    <div className="px-4 py-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center justify-between gap-2 shrink-0">
                      <span className="text-[10.5px] font-black text-muted-foreground tabular-nums">
                        {dirtyCount > 0 ? `${dirtyCount}件の変更` : "変更なし"}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isSavingCategories}
                          onClick={() => setIsCategoryModalOpen(false)}
                          className="px-3.5 py-2 rounded-xl bg-card border border-border text-xs font-bold text-foreground hover:bg-muted active:scale-95 transition-all cursor-pointer"
                        >
                          キャンセル
                        </button>
                        <button
                          type="button"
                          disabled={isSavingCategories}
                          onClick={handleSaveCategories}
                          className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-black hover:bg-primary/90 active:scale-95 transition-all flex items-center gap-1 shadow-xs cursor-pointer disabled:opacity-50"
                        >
                          {isSavingCategories ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Check className="w-3.5 h-3.5" />
                          )}
                          <span>保存する</span>
                        </button>
                      </div>
                    </div>
                  </>
                );
              })()}
            </div>
          </div>
        )}

        {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
            ⚠️ グループ班・サブラベル一括クリア確認モーダル (A-3 Solid規格)
            ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
        {isConfirmClearSubLabelsOpen && (
          <div className="fixed inset-0 z-[10020] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 animate-in fade-in duration-150">
            <div
              className="absolute inset-0"
              onClick={() => setIsConfirmClearSubLabelsOpen(false)}
            />
            <div
              className="relative w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col max-h-[88dvh]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-rose-500 px-4 py-3 flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-7 h-7 rounded-xl bg-rose-500/20 text-rose-300 border border-rose-400/30 flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-4 h-4" />
                  </span>
                  <h3 className="text-sm font-black text-white truncate">
                    ラベルの一括クリア確認
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsConfirmClearSubLabelsOpen(false)}
                  className="p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 shrink-0 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 space-y-2 overflow-y-auto flex-1 min-h-0">
                <p className="text-xs font-bold text-foreground leading-relaxed">
                  現在選択中のグループ（
                  {subLabelsModalGroup === "player"
                    ? "選手"
                    : subLabelsModalGroup === "mother"
                    ? "母"
                    : subLabelsModalGroup === "father"
                    ? "父"
                    : "スタッフ"}
                  ）の班・サブラベルをすべてクリアしますか？
                </p>
                <p className="text-[11px] font-medium text-muted-foreground">
                  クリア後に「設定を保存」を押すと確定されます。
                </p>
              </div>
              <div className="px-4 py-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsConfirmClearSubLabelsOpen(false)}
                  className="px-3.5 py-2 rounded-xl bg-card border border-border text-xs font-bold text-foreground hover:bg-muted active:scale-95 transition-all cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const targetGroup =
                      subLabelsModalGroup === "player"
                        ? groups.players
                        : subLabelsModalGroup === "mother"
                        ? groups.mothers
                        : subLabelsModalGroup === "father"
                        ? groups.fathers
                        : groups.staff;
                    setTempSubLabels((prev) => {
                      const next = { ...prev };
                      targetGroup.forEach((p) => delete next[p.id]);
                      return next;
                    });
                    setIsConfirmClearSubLabelsOpen(false);
                  }}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black active:scale-95 transition-all cursor-pointer"
                >
                  一括クリアする
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
            🏷️ 単一メンバーのクイック表示ラベル設定ポップアップ
            ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
        {editingSingleSubLabel && (
          <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 animate-in fade-in duration-150">
            <div
              className="absolute inset-0"
              onClick={() => !isSavingSingleSubLabel && setEditingSingleSubLabel(null)}
            />
            <div
              className="relative w-full sm:max-w-xs rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col max-h-[88dvh] sm:max-h-[88vh]"
              onClick={(e) => e.stopPropagation()}
            >
              {/* ヘッダー */}
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 px-4 py-3 flex items-start justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-6 h-6 rounded-lg bg-teal-500/20 text-teal-300 border border-teal-400/30 flex items-center justify-center font-black shrink-0">
                    <Tag className="w-3.5 h-3.5" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-xs font-black text-white truncate">
                      {editingSingleSubLabel.person.name}
                    </h3>
                    <p className="text-[9.5px] text-slate-300 font-bold">名前の下に表示する班・役割</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingSingleSubLabel(null)}
                  className="p-1 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 shrink-0 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 no-scrollbar">
                {/* クイック選択候補 */}
                <div className="space-y-1">
                  <span className="text-[9.5px] font-bold text-muted-foreground">候補をワンタップ選択:</span>
                  <div className="flex flex-wrap gap-1">
                    {["1班", "2班", "3班", "4班", "配車", "審判", "主将", "副将"].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setEditingSingleSubLabel(prev => prev ? { ...prev, label: preset } : null)}
                        className={`px-2 py-0.5 rounded text-[10px] transition-all active:scale-95 border cursor-pointer ${
                          editingSingleSubLabel.label === preset
                            ? "bg-primary/12 text-primary border-primary/35 font-black shadow-2xs"
                            : "bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted font-bold"
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setEditingSingleSubLabel(prev => prev ? { ...prev, label: "" } : null)}
                      className="px-2 py-0.5 rounded text-[10px] font-bold bg-card hover:bg-muted text-muted-foreground border border-border cursor-pointer"
                    >
                      クリア
                    </button>
                  </div>
                </div>

                {/* 自由入力フォーム */}
                <div className="space-y-1 pt-1">
                  <span className="text-[9.5px] font-bold text-muted-foreground">直接入力（最大8文字）:</span>
                  <input
                    type="text"
                    maxLength={8}
                    value={editingSingleSubLabel.label}
                    onChange={(e) => setEditingSingleSubLabel(prev => prev ? { ...prev, label: e.target.value } : null)}
                    placeholder="例: 1班, 審判, 配車..."
                    autoFocus
                    className="w-full px-2.5 py-1 text-xs font-black rounded-lg bg-muted/35 border border-border focus:outline-none focus:ring-1 focus:ring-primary text-foreground"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        handleSaveSingleSubLabel(editingSingleSubLabel.label);
                      }
                    }}
                  />
                </div>
              </div>

              {/* フッター */}
              <div className="px-4 py-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setEditingSingleSubLabel(null)}
                  className="px-3.5 py-2 rounded-xl bg-card border border-border text-xs font-bold text-foreground hover:bg-muted transition-all cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  disabled={isSavingSingleSubLabel}
                  onClick={() => handleSaveSingleSubLabel(editingSingleSubLabel.label)}
                  className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-black hover:bg-primary/90 active:scale-95 transition-all flex items-center gap-1 shadow-xs cursor-pointer disabled:opacity-50"
                >
                  {isSavingSingleSubLabel ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  <span>保存</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
            📖 記号の凡例・確認項目の意味ボトムシート (A-3 Solid規格)
            ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
        {isLegendMeaningOpen && (
          <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 animate-in fade-in duration-150">
            <div
              className="absolute inset-0"
              onClick={() => setIsLegendMeaningOpen(false)}
            />
            <div
              className="relative w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col max-h-[88dvh] sm:max-h-[88vh]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 px-4 py-3 flex items-start justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-7 h-7 rounded-xl bg-teal-500/20 text-teal-300 border border-teal-400/30 flex items-center justify-center shrink-0">
                    <HelpCircle className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-black text-white truncate">
                      凡例・確認項目の意味（
                      {selectedGroupTab === "player"
                        ? "選手"
                        : selectedGroupTab === "mother"
                        ? "母"
                        : selectedGroupTab === "father"
                        ? "父"
                        : selectedGroupTab === "staff"
                        ? "スタッフ"
                        : selectedGroupTab === "all"
                        ? "全員"
                        : "一覧"}
                      ）
                    </h3>
                    <p className="text-[10px] text-slate-300 font-bold">
                      各記号の名称と選ぶ基準を確認できます
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsLegendMeaningOpen(false)}
                  className="p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 active:scale-90 shrink-0 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 no-scrollbar">
                {/* 記号バッジ早見バー */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  {activeLegendItems.map((item) => (
                    <div
                      key={`sheet-pill-${item.id}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-muted/50 border border-border text-[11px] font-black text-foreground"
                    >
                      <span
                        className={`w-4 h-4 rounded-full ${
                          STATUS_BG_CLASS_BY_ID[item.id] || item.bgClass
                        } text-white flex items-center justify-center text-[9.5px] font-black shrink-0`}
                      >
                        {item.mark}
                      </span>
                      <span>{item.label}</span>
                    </div>
                  ))}
                  {(selectedGroupTab === "player" || selectedGroupTab === "all") &&
                    groups.players.some(
                      (p) => normalizePlayerConditionStatus(p.conditionStatus) === "on_leave"
                    ) && (
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-[11px] font-black text-slate-600 dark:text-slate-300">
                        <span className="w-4 h-4 rounded-full bg-slate-500 text-white flex items-center justify-center text-[9px] font-black shrink-0">
                          休
                        </span>
                        <span>休部中</span>
                      </div>
                    )}
                </div>

                {/* 意味合い・判断基準リスト */}
                {activeLegendMeaningRows.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-center py-4 font-bold">
                    有効な確認項目がありません
                  </p>
                ) : (
                  <div className="space-y-2">
                    {activeLegendMeaningRows.map((row) => (
                      <div
                        key={`legend-sheet-${row.id}`}
                        className="flex items-start gap-2.5 p-2.5 rounded-xl bg-muted/35 border border-border text-xs leading-snug"
                      >
                        <span
                          className={`w-6 h-6 rounded-lg ${row.bgClass} text-white flex items-center justify-center text-[11px] font-black shrink-0 mt-0.5`}
                        >
                          {row.mark}
                        </span>
                        <div className="min-w-0 flex-1 space-y-1">
                          {row.entries.map((entry, idx) => (
                            <div key={`${row.id}-sheet-e-${idx}`} className="min-w-0">
                              {entry.groupTag && (
                                <span className="inline-block px-1.5 py-0.2 mr-1.5 rounded bg-card border border-border text-[9.5px] font-black text-muted-foreground">
                                  {entry.groupTag}
                                </span>
                              )}
                              <span className="font-black text-foreground">{entry.label}</span>
                              {entry.description ? (
                                <span className="text-muted-foreground font-bold">
                                  {" ： "}
                                  {entry.description}
                                </span>
                              ) : (
                                <span className="text-muted-foreground/60 font-medium">
                                  {" ： （意味合い未設定）"}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="px-4 py-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center justify-between gap-2 shrink-0">
                {effectiveCanEditSchedule ? (
                  <button
                    type="button"
                    onClick={() => {
                      setIsLegendMeaningOpen(false);
                      handleOpenStatusConfigModal();
                    }}
                    className="px-3.5 py-2.5 rounded-xl bg-primary/10 hover:bg-primary/15 text-primary border border-primary/25 text-xs font-black active:scale-95 transition-all flex items-center gap-1.5 cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                    <span>項目設定を編集</span>
                  </button>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  onClick={() => setIsLegendMeaningOpen(false)}
                  className="px-5 py-2.5 rounded-xl bg-card hover:bg-muted text-foreground border border-border text-xs font-black active:scale-95 transition-all cursor-pointer"
                >
                  閉じる
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
            ⚙️ 出欠一覧表の表示設定・代理入力・共有ボトムシート (A-3 Solid規格)
            ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
        {isToolsSheetOpen && (
          <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 animate-in fade-in duration-150">
            <div
              className="absolute inset-0"
              onClick={() => setIsToolsSheetOpen(false)}
            />
            <div
              className="relative w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col max-h-[88dvh] sm:max-h-[88vh]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 px-4 py-3 flex items-start justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-7 h-7 rounded-xl bg-teal-500/20 text-teal-300 border border-teal-400/30 flex items-center justify-center shrink-0">
                    <ClipboardCheck className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-black text-white truncate">
                      出欠一覧表の操作・設定
                    </h3>
                    <p className="text-[10px] text-slate-300 font-bold tabular-nums">
                      現在 {filteredEvents.length}日程 × {currentMembers.length}名 を表示中
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsToolsSheetOpen(false)}
                  className="p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 active:scale-90 shrink-0 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 no-scrollbar">
                {/* 管理者・指導者・予定担当者向け：代理入力モード切替 */}
                {effectiveCanMutate &&
                  (myInfo.isITAdmin ||
                    myInfo.isManager ||
                    effectiveCanEditSchedule) && (
                    <div className="rounded-xl border border-border bg-muted/35 p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-black text-foreground flex items-center gap-1.5">
                            {isManagerOverrideMode ? (
                              <Unlock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                            ) : (
                              <Lock className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                            )}
                            <span>管理者・指導者 代理入力モード</span>
                          </p>
                          <p className="text-[10px] text-muted-foreground font-bold mt-0.5 leading-snug">
                            {isManagerOverrideMode
                              ? "現在ON：チーム全メンバーの出欠セルを代理で変更できます"
                              : "現在OFF：ご本人・ご家族のセルのみ編集可能です（誤操作防止）"}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setIsManagerOverrideMode((prev) => !prev)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-black border transition-all active:scale-95 shrink-0 cursor-pointer ${
                            isManagerOverrideMode
                              ? "bg-amber-500 text-white border-amber-600 shadow-xs"
                              : "bg-card text-foreground border-border hover:bg-muted"
                          }`}
                        >
                          {isManagerOverrideMode ? "代理入力ON" : "ONにする"}
                        </button>
                      </div>
                    </div>
                  )}

                {/* 表示・項目カスタマイズ（予定編集権限者） */}
                {effectiveCanEditSchedule && (
                  <div className="space-y-1.5">
                    <p className="text-[10.5px] font-black text-muted-foreground px-0.5">
                      表の項目・並び順設定
                    </p>
                    <div className="grid grid-cols-1 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setIsToolsSheetOpen(false);
                          handleOpenStatusConfigModal();
                        }}
                        className="flex items-center justify-between gap-3 p-3 rounded-xl border border-border bg-card hover:bg-muted active:scale-[0.99] transition-all text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-8 h-8 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                            <SlidersHorizontal className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-black text-foreground">確認項目の設定</p>
                            <p className="text-[10px] font-bold text-muted-foreground truncate">
                              グループ別の記号（◎○▲△×）の名称・意味・使用有無
                            </p>
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setIsToolsSheetOpen(false);
                          handleOpenOrderModal();
                        }}
                        className="flex items-center justify-between gap-3 p-3 rounded-xl border border-border bg-card hover:bg-muted active:scale-[0.99] transition-all text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-8 h-8 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                            <ArrowUpDown className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-black text-foreground">メンバー並び順設定</p>
                            <p className="text-[10px] font-bold text-muted-foreground truncate">
                              グループ内でのメンバー列の表示順を並び替え
                            </p>
                          </div>
                        </div>
                      </button>

                      {myInfo.isManager && (
                        <button
                          type="button"
                          onClick={() => {
                            setIsToolsSheetOpen(false);
                            handleOpenSubLabelsModal();
                          }}
                          className="flex items-center justify-between gap-3 p-3 rounded-xl border border-border bg-card hover:bg-muted active:scale-[0.99] transition-all text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-8 h-8 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                              <Tag className="w-4 h-4" />
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs font-black text-foreground">班・サブラベル設定</p>
                              <p className="text-[10px] font-bold text-muted-foreground truncate">
                                氏名の下に表示する当番班（1班・2班等）を一括設定
                              </p>
                            </div>
                          </div>
                        </button>
                      )}

                      {(myInfo.isManager ||
                        myInfo.isITAdmin ||
                        effectiveCanEditSchedule) &&
                        (adultCategorySettings.length > 0 || isDemo) && (
                          <button
                            type="button"
                            onClick={() => {
                              setIsToolsSheetOpen(false);
                              handleOpenCategoryModal();
                            }}
                            className="flex items-center justify-between gap-3 p-3 rounded-xl border border-border bg-card hover:bg-muted active:scale-[0.99] transition-all text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="w-8 h-8 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                                <Users className="w-4 h-4" />
                              </span>
                              <div className="min-w-0">
                                <p className="text-xs font-black text-foreground">
                                  メンバー出欠カテゴリ設定
                                </p>
                                <p className="text-[10px] font-bold text-muted-foreground truncate">
                                  母・父・スタッフの振り分けや「表示しない」を一括設定
                                </p>
                              </div>
                            </div>
                          </button>
                        )}
                    </div>
                  </div>
                )}

                {/* 共有・データ更新・予定ページ遷移（全員利用可能） */}
                <div className="space-y-1.5">
                  <p className="text-[10.5px] font-black text-muted-foreground px-0.5">
                    共有・画面移動
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={handleShareBoardPage}
                      className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-[#06C755] hover:bg-[#05b34c] text-white text-xs font-black active:scale-95 transition-all cursor-pointer"
                    >
                      <Share2 className="w-4 h-4 shrink-0" />
                      <span>LINEで共有</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsToolsSheetOpen(false);
                        void loadMatrixData(true);
                      }}
                      className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border border-border bg-card hover:bg-muted text-foreground text-xs font-black active:scale-95 transition-all cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-primary shrink-0" />
                      <span>最新に更新</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setIsToolsSheetOpen(false);
                      router.push("/liff/schedule");
                    }}
                    className="w-full flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border border-border bg-muted/50 hover:bg-muted text-foreground text-xs font-black active:scale-95 transition-all cursor-pointer"
                  >
                    <CalendarIcon className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                    <span>活動予定（カレンダー・カード一覧）へ移動</span>
                  </button>
                </div>
              </div>

              <div className="px-4 py-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center justify-end shrink-0">
                <button
                  type="button"
                  onClick={() => setIsToolsSheetOpen(false)}
                  className="w-full py-2.5 rounded-xl bg-card hover:bg-muted text-foreground border border-border text-xs font-black active:scale-95 transition-all cursor-pointer"
                >
                  閉じる
                </button>
              </div>
            </div>
          </div>
        )}
            </>,
            document.body
          )}

      {/* 📋 出欠集計テキスト作成・共有（コピー・他グループ挿入・自由編集・リセット・LINE転送）モーダル */}
      {activeSharingEvent && (
        <AttendanceSummaryShareModal
          event={activeSharingEvent}
          onClose={() => setSharingSummaryEvent(null)}
          initialGroupTab={selectedGroupTab}
          teamPrefixSource={currentTeam}
          teamId={currentTeam?.id || null}
          liff={liff}
          groups={{
            players: groups.players,
            mothers: groups.mothers,
            fathers: groups.fathers,
            staff: groups.staff,
          }}
          evMatrix={matrix[activeSharingEvent.id] || {}}
          groupStatusConfig={groupStatusConfig}
          memberSortOrder={memberSortOrder}
          memberSubLabels={memberSubLabels}
          sortMembersByCustomOrder={sortMembersByCustomOrder}
          resolvePersonConditionOnDate={resolvePersonConditionOnDate}
        />
      )}

      {/* 📲 出欠一覧表ページ共有モーダル */}
      {isPageShareModalOpen && (
        <LineTextShareModal
          isOpen={isPageShareModalOpen}
          onClose={() => setIsPageShareModalOpen(false)}
          title="出欠一覧表の共有テキスト作成"
          subtitle={`${
            currentTeam?.orgName || currentTeam?.name || "チーム"
          } 出欠・当番状況`}
          accent="teal"
          contextKey={`board-page:${currentTeam?.id || "demo"}`}
          initialText={`⚾ 【出欠一覧表】${
            currentTeam?.orgName || currentTeam?.name || "チーム"
          } 出欠・当番状況\n\n月別の活動予定と出欠一覧・当番集計はこちらから確認できます`}
          shareUrl={buildShareableLiffPageUrl({
            pathname,
            teamId: currentTeam?.id || null,
          })}
          shareUrlChipLabel="出欠表URL"
          shareUrlPrefix="📲 出欠一覧表を開く:"
          defaultIncludeUrl={true}
          liff={liff}
          copySuccessMessage="出欠一覧表の共有文をコピーしました！"
          lineSuccessMessage="LINEへ共有文を送信しました！"
        />
      )}
    </div>
  );
}

export default function AttendanceMatrixBoardPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-col flex-1 min-h-0 h-full w-full overflow-hidden bg-background">
          <LiffHeader />
          <div className="flex-1 flex flex-col items-center justify-center bg-card text-muted-foreground space-y-2">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
            <span className="text-xs font-bold">出欠一覧表を読み込み中...</span>
          </div>
        </div>
      }
    >
      <AttendanceMatrixBoardContent />
    </Suspense>
  );
}
