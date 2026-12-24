// filepath: src/app/liff/players/page.tsx
"use client";

import React, { Suspense, useState, useEffect, useCallback, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  IdCard,
  Search,
  List,
  X,
  Crown,
  ChevronLeft,
  ChevronRight,
  Trophy,
  Sparkles,
  Users,
  Flame,
  Activity,
  TrendingUp,
  Loader2,
  Camera,
  Lock,
  Check,
  ShieldAlert,
  SlidersHorizontal,
  Edit3,
  UserCheck,
  Music,
  Heart,
  Wrench,
  Gauge,
  GraduationCap,
  Volume2,
  ImagePlus,
  Calendar,
  Plus,
  Trash2,
  ZoomIn,
  UserPlus,
  Archive,
  RotateCcw,
  ChevronDown,
} from "lucide-react";
import { toast } from "sonner";
import { LiffHeader } from "@/components/liff/LiffHeader";
import { LiffPageHeader } from "@/components/liff/LiffPageHeader";
import {
  canManagePlayersCurrentTeam,
  useLiff,
} from "@/components/liff/LiffProvider";
import {
  fetchLiffJsonSWR,
  peekLiffApiCache,
  invalidateLiffApiCache,
} from "@/lib/liff/api-cache";
import {
  PLAYER_ACTION_PHOTO_MELT_STYLE,
  TEAM_COVER_PHOTO_MELT_STYLE,
} from "@/lib/liff/team-cover-melt";
import { EmptyState } from "@/components/layout/EmptyState";
import { LiffDataLoadErrorCard } from "@/components/liff/LiffDataLoadErrorCard";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import type { SavedPlayerProfilePayload } from "@/components/liff/PlayerProfileEditModal";
import type { PlayerPhotoKind } from "@/components/liff/PlayerPhotoCaptureModal";
import type { CreatedRosterPlayerSummary } from "@/components/liff/PlayerRosterManageModal";
import {
  PLAYER_CONDITION_META,
  PLAYER_CONDITION_STATUS_ORDER,
  comparePlayersByConditionAndUniform,
  findUpcomingPlayerConditionPeriod,
  formatConditionPeriodRange,
  getTodayJstDateKey,
  isNonActiveConditionStatus,
  loadDemoPlayerConditionOverrides,
  normalizeIsoDateKey,
  normalizePlayerConditionStatus,
  resolveEffectivePlayerConditionOnDate,
  saveDemoPlayerConditionOverride,
  shiftIsoDateKeyByDays,
  shiftIsoDateKeyByMonths,
  sortPlayerConditionPeriods,
  type PlayerConditionPeriod,
  type PlayerConditionStatus,
} from "@/lib/liff/player-condition";
import {
  EMPTY_PLAYER_PROFILE_DETAILS,
  PLAY_STYLE_TAG_MAP,
  loadDemoPlayerProfileOverrides,
  parseDateInputToUnixSeconds,
  parsePlayerProfileDetails,
  resolveDefaultPlayerActionBg,
  saveDemoPlayerProfileOverride,
  type PlayerProfileDetails,
} from "@/lib/liff/player-profile-schema";

const PlayerPhotoCaptureModal = dynamic(
  () =>
    import("@/components/liff/PlayerPhotoCaptureModal").then(
      (m) => m.PlayerPhotoCaptureModal
    ),
  { ssr: false }
);

const PlayerProfileEditModal = dynamic(
  () =>
    import("@/components/liff/PlayerProfileEditModal").then(
      (m) => m.PlayerProfileEditModal
    ),
  { ssr: false }
);

const TeamCoverPhotoModal = dynamic(
  () =>
    import("@/components/liff/TeamCoverPhotoModal").then(
      (m) => m.TeamCoverPhotoModal
    ),
  { ssr: false }
);

const PlayerRosterManageModal = dynamic(
  () =>
    import("@/components/liff/PlayerRosterManageModal").then(
      (m) => m.PlayerRosterManageModal
    ),
  { ssr: false }
);

type RosterCategory = "投手" | "捕手" | "内野手" | "外野手" | "DH" | "未設定";
type FilterCategory = "すべて" | RosterCategory | "ケア・休部";

interface PlayerBattingStat {
  pa: number;
  ab: number;
  hits: number;
  hr: number;
  walks: number;
  avg: string;
}

interface PlayerPitchingStat {
  battersFaced: number;
  outs: number;
  inningsText: string;
  strikeouts: number;
  hitsAllowed: number;
  walks: number;
}

interface DirectoryPositionCount {
  position: string;
  games: number;
  sharePercent: number;
}

interface DirectoryPlayer {
  id: string;
  name: string;
  nameKana: string | null;
  uniformNumber: string;
  nickname?: string | null;
  primaryPosition: string | null;
  subPositions: string[];
  registeredPrimaryPosition?: string | null;
  registeredSubPositions?: string[];
  positionCounts?: DirectoryPositionCount[];
  totalPositionGames?: number;
  positionSource?: "match_data" | "profile";
  throws: string | null;
  bats: string | null;
  height: number | null;
  weight: number | null;
  editableWeight?: number | null;
  profileImageUrl: string | null;
  notes: string | null;
  profileDetails?: PlayerProfileDetails;
  isSelf?: boolean;
  isLinkedChild?: boolean;
  canEditProfile?: boolean;
  hasLinkedUser?: boolean;
  conditionStatus?: PlayerConditionStatus;
  conditionNote?: string | null;
  conditionPeriods?: PlayerConditionPeriod[];
  activeConditionPeriod?: PlayerConditionPeriod | null;
  upcomingConditionPeriod?: PlayerConditionPeriod | null;
  isCaptain: boolean;
  isActive?: boolean;
  hasMatchRecords?: boolean;
  joinedAt: number | null;
  batting: PlayerBattingStat | null;
  pitching: PlayerPitchingStat | null;
}

interface DirectoryTeamInfo {
  id: string;
  name: string;
  orgName: string;
  teamName: string;
  managerName: string | null;
  logoImageUrl: string | null;
  coverImageUrl?: string | null;
  year: number;
  captainId: string | null;
}

interface PlayersDirectoryResponse {
  success: boolean;
  isDemo?: boolean;
  canManagePlayers?: boolean;
  mySelfPlayerId?: string | null;
  myLinkedChildIds?: string[];
  canClaimSelfPlayer?: boolean;
  error?: string;
  team?: DirectoryTeamInfo;
  players?: DirectoryPlayer[];
  archivedPlayers?: DirectoryPlayer[];
}

const CONDITION_NOTE_PRESETS: Record<Exclude<PlayerConditionStatus, "active">, string[]> = {
  restricted: [
    "投球NG（打撃・守備は可）",
    "打撃・走塁のみ可",
    "球数・イニング制限あり",
    "送球制限（一塁・DH可）",
  ],
  rehab: [
    "別メニュー調整中（ベンチ帯同可）",
    "長期療養・リハビリ専念中",
    "復帰時期調整中",
  ],
  on_leave: [
    "家庭の事情により一時休部",
    "受験・学業優先のため一時休部",
    "復帰時期未定",
  ],
};

interface PositionMeta {
  category: RosterCategory;
  shortLabel: string;
  fullLabel: string;
  code: string;
}

const POSITION_MAP: Record<string, PositionMeta> = {
  P: { category: "投手", shortLabel: "投手", fullLabel: "投手", code: "P" },
  "1": { category: "投手", shortLabel: "投手", fullLabel: "投手", code: "P" },
  投手: { category: "投手", shortLabel: "投手", fullLabel: "投手", code: "P" },
  ピッチャー: { category: "投手", shortLabel: "投手", fullLabel: "投手", code: "P" },

  C: { category: "捕手", shortLabel: "捕手", fullLabel: "捕手", code: "C" },
  "2": { category: "捕手", shortLabel: "捕手", fullLabel: "捕手", code: "C" },
  捕手: { category: "捕手", shortLabel: "捕手", fullLabel: "捕手", code: "C" },
  キャッチャー: { category: "捕手", shortLabel: "捕手", fullLabel: "捕手", code: "C" },

  "1B": { category: "内野手", shortLabel: "一塁手", fullLabel: "一塁手", code: "1B" },
  "3": { category: "内野手", shortLabel: "一塁手", fullLabel: "一塁手", code: "1B" },
  一塁: { category: "内野手", shortLabel: "一塁手", fullLabel: "一塁手", code: "1B" },
  一塁手: { category: "内野手", shortLabel: "一塁手", fullLabel: "一塁手", code: "1B" },

  "2B": { category: "内野手", shortLabel: "二塁手", fullLabel: "二塁手", code: "2B" },
  "4": { category: "内野手", shortLabel: "二塁手", fullLabel: "二塁手", code: "2B" },
  二塁: { category: "内野手", shortLabel: "二塁手", fullLabel: "二塁手", code: "2B" },
  二塁手: { category: "内野手", shortLabel: "二塁手", fullLabel: "二塁手", code: "2B" },

  "3B": { category: "内野手", shortLabel: "三塁手", fullLabel: "三塁手", code: "3B" },
  "5": { category: "内野手", shortLabel: "三塁手", fullLabel: "三塁手", code: "3B" },
  三塁: { category: "内野手", shortLabel: "三塁手", fullLabel: "三塁手", code: "3B" },
  三塁手: { category: "内野手", shortLabel: "三塁手", fullLabel: "三塁手", code: "3B" },

  SS: { category: "内野手", shortLabel: "遊撃手", fullLabel: "遊撃手", code: "SS" },
  "6": { category: "内野手", shortLabel: "遊撃手", fullLabel: "遊撃手", code: "SS" },
  遊撃: { category: "内野手", shortLabel: "遊撃手", fullLabel: "遊撃手", code: "SS" },
  遊撃手: { category: "内野手", shortLabel: "遊撃手", fullLabel: "遊撃手", code: "SS" },
  内野: { category: "内野手", shortLabel: "内野手", fullLabel: "内野手", code: "IF" },
  内野手: { category: "内野手", shortLabel: "内野手", fullLabel: "内野手", code: "IF" },

  LF: { category: "外野手", shortLabel: "左翼手", fullLabel: "左翼手", code: "LF" },
  "7": { category: "外野手", shortLabel: "左翼手", fullLabel: "左翼手", code: "LF" },
  左翼: { category: "外野手", shortLabel: "左翼手", fullLabel: "左翼手", code: "LF" },
  左翼手: { category: "外野手", shortLabel: "左翼手", fullLabel: "左翼手", code: "LF" },

  CF: { category: "外野手", shortLabel: "中堅手", fullLabel: "中堅手", code: "CF" },
  "8": { category: "外野手", shortLabel: "中堅手", fullLabel: "中堅手", code: "CF" },
  中堅: { category: "外野手", shortLabel: "中堅手", fullLabel: "中堅手", code: "CF" },
  中堅手: { category: "外野手", shortLabel: "中堅手", fullLabel: "中堅手", code: "CF" },

  RF: { category: "外野手", shortLabel: "右翼手", fullLabel: "右翼手", code: "RF" },
  "9": { category: "外野手", shortLabel: "右翼手", fullLabel: "右翼手", code: "RF" },
  右翼: { category: "外野手", shortLabel: "右翼手", fullLabel: "右翼手", code: "RF" },
  右翼手: { category: "外野手", shortLabel: "右翼手", fullLabel: "右翼手", code: "RF" },
  外野: { category: "外野手", shortLabel: "外野手", fullLabel: "外野手", code: "OF" },
  外野手: { category: "外野手", shortLabel: "外野手", fullLabel: "外野手", code: "OF" },

  DH: { category: "DH", shortLabel: "指名打者", fullLabel: "指名打者", code: "DH" },
  指名打者: { category: "DH", shortLabel: "指名打者", fullLabel: "指名打者", code: "DH" },
};

function resolvePositionMeta(rawPos: string | null | undefined): PositionMeta {
  if (!rawPos) {
    return { category: "未設定", shortLabel: "選手", fullLabel: "ポジション未設定", code: "未設定" };
  }
  const clean = rawPos.trim();
  const exact = POSITION_MAP[clean] || POSITION_MAP[clean.toUpperCase()];
  if (exact) return exact;

  if (clean.includes("投")) return POSITION_MAP.P;
  if (clean.includes("捕")) return POSITION_MAP.C;
  if (clean.includes("一") || clean.includes("二") || clean.includes("三") || clean.includes("遊") || clean.includes("内")) {
    return { category: "内野手", shortLabel: clean, fullLabel: clean, code: "IF" };
  }
  if (clean.includes("左") || clean.includes("中") || clean.includes("右") || clean.includes("外")) {
    return { category: "外野手", shortLabel: clean, fullLabel: clean, code: "OF" };
  }

  return { category: "未設定", shortLabel: clean, fullLabel: clean, code: clean };
}

interface CategoryStyleDef {
  capBorder: string;
  capPill: string;
  stageBg: string;
  stagePill: string;
  pillSolid: string;
  pillSoft: string;
  barSolid: string;
  dot: string;
  codeText: string;
  ring: string;
}

const CATEGORY_STYLES: Record<RosterCategory, CategoryStyleDef> = {
  投手: {
    capBorder: "border-rose-500",
    capPill: "bg-slate-800 text-rose-300 border border-rose-500/50",
    stageBg: "bg-rose-500/[0.06] dark:bg-rose-500/[0.10] border-b border-border",
    stagePill:
      "bg-white text-rose-800 border border-rose-400 dark:bg-slate-900 dark:text-rose-300 dark:border-rose-500/50",
    pillSolid: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30",
    pillSoft: "bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25",
    barSolid: "bg-rose-500",
    dot: "bg-rose-500",
    codeText: "text-rose-600/85 dark:text-rose-300/85",
    ring: "ring-rose-500/25",
  },
  捕手: {
    capBorder: "border-sky-500",
    capPill: "bg-slate-800 text-sky-300 border border-sky-500/50",
    stageBg: "bg-sky-500/[0.06] dark:bg-sky-500/[0.10] border-b border-border",
    stagePill:
      "bg-white text-sky-800 border border-sky-400 dark:bg-slate-900 dark:text-sky-300 dark:border-sky-500/50",
    pillSolid: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30",
    pillSoft: "bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/25",
    barSolid: "bg-sky-500",
    dot: "bg-sky-500",
    codeText: "text-sky-600/85 dark:text-sky-300/85",
    ring: "ring-sky-500/25",
  },
  内野手: {
    capBorder: "border-amber-500",
    capPill: "bg-slate-800 text-amber-300 border border-amber-500/50",
    stageBg: "bg-amber-500/[0.06] dark:bg-amber-500/[0.10] border-b border-border",
    stagePill:
      "bg-white text-amber-800 border border-amber-400 dark:bg-slate-900 dark:text-amber-300 dark:border-amber-500/50",
    pillSolid: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30",
    pillSoft: "bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25",
    barSolid: "bg-amber-500",
    dot: "bg-amber-500",
    codeText: "text-amber-700/85 dark:text-amber-300/85",
    ring: "ring-amber-500/25",
  },
  外野手: {
    capBorder: "border-emerald-500",
    capPill: "bg-slate-800 text-emerald-300 border border-emerald-500/50",
    stageBg: "bg-emerald-500/[0.06] dark:bg-emerald-500/[0.10] border-b border-border",
    stagePill:
      "bg-white text-emerald-800 border border-emerald-400 dark:bg-slate-900 dark:text-emerald-300 dark:border-emerald-500/50",
    pillSolid: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30",
    pillSoft: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
    barSolid: "bg-emerald-500",
    dot: "bg-emerald-500",
    codeText: "text-emerald-700/85 dark:text-emerald-300/85",
    ring: "ring-emerald-500/25",
  },
  DH: {
    capBorder: "border-purple-500",
    capPill: "bg-slate-800 text-purple-300 border border-purple-500/50",
    stageBg: "bg-purple-500/[0.06] dark:bg-purple-500/[0.10] border-b border-border",
    stagePill:
      "bg-white text-purple-800 border border-purple-400 dark:bg-slate-900 dark:text-purple-300 dark:border-purple-500/50",
    pillSolid: "bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-500/30",
    pillSoft: "bg-purple-500/12 text-purple-700 dark:text-purple-300 border-purple-500/25",
    barSolid: "bg-purple-500",
    dot: "bg-purple-500",
    codeText: "text-purple-700/85 dark:text-purple-300/85",
    ring: "ring-purple-500/25",
  },
  未設定: {
    capBorder: "border-slate-500",
    capPill: "bg-slate-800 text-slate-300 border border-slate-600",
    stageBg: "bg-muted/50 border-b border-border",
    stagePill:
      "bg-white text-slate-700 border border-slate-300 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-600",
    pillSolid: "bg-muted text-muted-foreground border border-border",
    pillSoft: "bg-muted/50 text-muted-foreground border-border",
    barSolid: "bg-muted-foreground/40",
    dot: "bg-muted-foreground",
    codeText: "text-muted-foreground",
    ring: "ring-border",
  },
};

function formatThrowsBats(throws: string | null, bats: string | null): string | null {
  const t = throws === "R" ? "右投" : throws === "L" ? "左投" : throws || "";
  const b =
    bats === "R"
      ? "右打"
      : bats === "L"
      ? "左打"
      : bats === "B"
      ? "両打"
      : bats || "";
  const joined = `${t}${b}`.trim();
  return joined || null;
}

function cleanUniformNumber(raw: string | null | undefined): string {
  if (!raw) return "--";
  const c = raw.trim().replace(/^[#＃]+/, "");
  if (!c || c === "-" || c === "--" || c === "ー" || c === "なし" || c === "未設定") {
    return "--";
  }
  return c;
}

function hydrateDirectoryPlayer(p: DirectoryPlayer): DirectoryPlayer {
  const details = p.profileDetails
    ? parsePlayerProfileDetails(p.profileDetails)
    : { ...EMPTY_PLAYER_PROFILE_DETAILS, playStyleTags: [] };
  const todayKey = getTodayJstDateKey();
  const periods = Array.isArray(p.conditionPeriods)
    ? sortPlayerConditionPeriods(p.conditionPeriods)
    : [];
  const effToday = resolveEffectivePlayerConditionOnDate({
    conditionPeriods: periods,
    fallbackStatus: p.conditionStatus,
    fallbackNote: p.conditionNote,
    dateKey: todayKey,
    todayKey,
  });
  const upcoming = findUpcomingPlayerConditionPeriod(periods, todayKey);
  return {
    ...p,
    profileDetails: details,
    conditionStatus: effToday.status,
    conditionNote:
      effToday.status !== "active" ? effToday.note ?? p.conditionNote ?? null : p.conditionNote ?? null,
    conditionPeriods: periods,
    activeConditionPeriod: p.activeConditionPeriod !== undefined ? p.activeConditionPeriod : effToday.period,
    upcomingConditionPeriod:
      p.upcomingConditionPeriod !== undefined ? p.upcomingConditionPeriod : upcoming,
  };
}

function LiffPlayersDirectoryContent() {
  const {
    currentTeam,
    profile,
    isDemo: providerDemo,
    isLoggedIn,
    login,
    refreshTeams,
    updateCurrentTeamCover,
  } = useLiff();
  const searchParams = useSearchParams();

  const initialCachedPlayers = useMemo(() => {
    if (typeof window === "undefined") return null;
    const tid =
      currentTeam?.id ||
      localStorage.getItem("iscore_selectedTeamId") ||
      "demo-team";
    const uid =
      profile?.userId ||
      localStorage.getItem("iscore_user_id") ||
      localStorage.getItem("iscore_userId") ||
      "";
    const uName = profile?.displayName || localStorage.getItem("iscore_user_name") || "";
    const query = new URLSearchParams({ teamId: tid });
    if (uid && uid !== "cached-user") query.set("userId", uid);
    if (uName) query.set("userName", uName);
    return (
      peekLiffApiCache<PlayersDirectoryResponse>(`/api/liff/players?${query.toString()}`) ||
      peekLiffApiCache<PlayersDirectoryResponse>(`/api/liff/players?teamId=${encodeURIComponent(tid)}`)
    );
  }, [currentTeam?.id, profile?.userId, profile?.displayName]);

  const [isLoading, setIsLoading] = useState<boolean>(() => !initialCachedPlayers?.success);
  const [loadError, setLoadError] = useState<boolean>(false);
  const [isDemoMode, setIsDemoMode] = useState<boolean>(() => Boolean(initialCachedPlayers?.isDemo));
  const [canManagePlayers, setCanManagePlayers] = useState<boolean>(() =>
    initialCachedPlayers
      ? Boolean(initialCachedPlayers.canManagePlayers || initialCachedPlayers.isDemo)
      : canManagePlayersCurrentTeam(currentTeam, providerDemo)
  );
  const [canClaimSelfPlayer, setCanClaimSelfPlayer] = useState<boolean>(() =>
    Boolean(initialCachedPlayers?.canClaimSelfPlayer)
  );
  const [teamInfo, setTeamInfo] = useState<DirectoryTeamInfo | null>(
    () => initialCachedPlayers?.team ?? null
  );
  const [players, setPlayers] = useState<DirectoryPlayer[]>(() =>
    (initialCachedPlayers?.players || []).map(hydrateDirectoryPlayer)
  );
  const [archivedPlayers, setArchivedPlayers] = useState<DirectoryPlayer[]>(() =>
    (initialCachedPlayers?.archivedPlayers || []).map(hydrateDirectoryPlayer)
  );

  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [selectedCategory, setSelectedCategory] = useState<FilterCategory>("すべて");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [isPortraitZoomOpen, setIsPortraitZoomOpen] = useState<boolean>(false);
  const [photoModalTarget, setPhotoModalTarget] = useState<{
    playerId: string;
    kind: PlayerPhotoKind;
  } | null>(null);
  const [editingPlayerId, setEditingPlayerId] = useState<string | null>(null);
  const [isTeamCoverModalOpen, setIsTeamCoverModalOpen] = useState<boolean>(false);
  const [isAddPlayerModalOpen, setIsAddPlayerModalOpen] = useState<boolean>(false);
  const [isArchivedSectionOpen, setIsArchivedSectionOpen] = useState<boolean>(false);
  const [confirmRosterAction, setConfirmRosterAction] = useState<
    "archive" | "delete" | null
  >(null);
  const [isMutatingRoster, setIsMutatingRoster] = useState<boolean>(false);

  // 本人紐付けボトムシート & 確認ステート
  const [isSelfClaimModalOpen, setIsSelfClaimModalOpen] = useState<boolean>(false);
  const [selfClaimSearch, setSelfClaimSearch] = useState<string>("");
  const [confirmingClaimPlayerId, setConfirmingClaimPlayerId] = useState<string | null>(null);
  const [isClaimingSelf, setIsClaimingSelf] = useState<boolean>(false);

  // 指導者・管理者向け：在籍・コンディション＆期間編集ステート
  const [isConditionEditorOpen, setIsConditionEditorOpen] = useState<boolean>(false);
  const [editingPeriodId, setEditingPeriodId] = useState<string | null>(null);
  const [draftConditionStatus, setDraftConditionStatus] =
    useState<PlayerConditionStatus>("active");
  const [draftConditionNote, setDraftConditionNote] = useState<string>("");
  const [draftStartDate, setDraftStartDate] = useState<string>(() => getTodayJstDateKey());
  const [draftIsEndUndecided, setDraftIsEndUndecided] = useState<boolean>(true);
  const [draftEndDate, setDraftEndDate] = useState<string>("");
  const [draftReturnDate, setDraftReturnDate] = useState<string>(() => getTodayJstDateKey());
  const [isSavingCondition, setIsSavingCondition] = useState<boolean>(false);

  const handledDeepLinkRef = useRef<string>("");
  const handledAddDeepLinkRef = useRef<string>("");
  const hasPlayersDataRef = useRef<boolean>(Boolean(initialCachedPlayers?.success));
  const prevTeamIdRef = useRef<string | undefined>(currentTeam?.id);

  const activeTeamId =
    teamInfo?.id ||
    currentTeam?.id ||
    (typeof window !== "undefined" ? localStorage.getItem("iscore_selectedTeamId") : "") ||
    "demo-team";

  const effectiveUserId =
    profile?.userId ||
    (typeof window !== "undefined"
      ? localStorage.getItem("iscore_user_id") || localStorage.getItem("iscore_userId") || ""
      : "");
  const effectiveUserName =
    profile?.displayName ||
    (typeof window !== "undefined" ? localStorage.getItem("iscore_user_name") || "" : "");

  const openPhotoModal = useCallback(
    (playerId: string, kind: PlayerPhotoKind = "portrait") => {
      setPhotoModalTarget({ playerId, kind });
    },
    []
  );

  const applyPlayersDirectoryPayload = useCallback((data: PlayersDirectoryResponse) => {
    if (!data.success) return;
    setLoadError(false);
    const demoFlag = Boolean(data.isDemo);
    setIsDemoMode(demoFlag);
    setCanManagePlayers(Boolean(data.canManagePlayers || demoFlag));
    setCanClaimSelfPlayer(Boolean(data.canClaimSelfPlayer));
    setTeamInfo(data.team || null);

    let nextPlayers = (data.players || [])
      .map(hydrateDirectoryPlayer)
      .sort(comparePlayersByConditionAndUniform);

    if (demoFlag) {
      const condOverrides = loadDemoPlayerConditionOverrides();
      const profOverrides = loadDemoPlayerProfileOverrides();
      nextPlayers = nextPlayers
        .map((p) => {
          const cOv = condOverrides[p.id];
          const pOv = profOverrides[p.id];
          const mergedDetails = pOv?.profileDetails
            ? parsePlayerProfileDetails(pOv.profileDetails)
            : p.profileDetails;
          const isProfilePosMode = p.positionSource !== "match_data";

          return {
            ...p,
            ...(pOv?.name ? { name: pOv.name } : {}),
            ...(pOv?.nameKana !== undefined ? { nameKana: pOv.nameKana } : {}),
            ...(pOv?.uniformNumber !== undefined ? { uniformNumber: pOv.uniformNumber } : {}),
            ...(pOv?.nickname !== undefined ? { nickname: pOv.nickname } : {}),
            ...(pOv?.registeredPrimaryPosition !== undefined
              ? {
                  registeredPrimaryPosition: pOv.registeredPrimaryPosition,
                  ...(isProfilePosMode
                    ? { primaryPosition: pOv.registeredPrimaryPosition }
                    : {}),
                }
              : {}),
            ...(pOv?.registeredSubPositions !== undefined
              ? {
                  registeredSubPositions: pOv.registeredSubPositions,
                  ...(isProfilePosMode
                    ? { subPositions: pOv.registeredSubPositions }
                    : {}),
                }
              : {}),
            ...(pOv?.throws !== undefined ? { throws: pOv.throws } : {}),
            ...(pOv?.bats !== undefined ? { bats: pOv.bats } : {}),
            ...(pOv?.height !== undefined ? { height: pOv.height } : {}),
            ...(pOv?.weight !== undefined ? { weight: pOv.weight } : {}),
            ...(pOv?.editableWeight !== undefined
              ? { editableWeight: pOv.editableWeight }
              : {}),
            ...(pOv?.notes !== undefined ? { notes: pOv.notes } : {}),
            ...(pOv?.isCaptain !== undefined ? { isCaptain: pOv.isCaptain } : {}),
            ...(pOv?.joinedAt !== undefined ? { joinedAt: pOv.joinedAt } : {}),
            ...(pOv?.profileImageUrl !== undefined
              ? { profileImageUrl: pOv.profileImageUrl }
              : {}),
            profileDetails: mergedDetails,
            conditionStatus: cOv ? cOv.conditionStatus : p.conditionStatus,
            conditionNote: cOv ? cOv.conditionNote : p.conditionNote,
            conditionPeriods: cOv ? cOv.conditionPeriods : p.conditionPeriods,
          };
        })
        .map(hydrateDirectoryPlayer)
        .sort(comparePlayersByConditionAndUniform);
    }

    setPlayers(nextPlayers);
    setArchivedPlayers(
      (data.archivedPlayers || [])
        .map(hydrateDirectoryPlayer)
        .sort(comparePlayersByConditionAndUniform)
    );
    hasPlayersDataRef.current = true;
  }, []);

  // 背景コンテキスト（選択チーム）変更時にオーバーレイ＆権限初期状態を自動リセット ＆ 旧チームデータを即時隔離
  useEffect(() => {
    setLoadError(false);
    setCanManagePlayers(canManagePlayersCurrentTeam(currentTeam, providerDemo));
    setSelectedPlayerId(null);
    setIsPortraitZoomOpen(false);
    setPhotoModalTarget(null);
    setEditingPlayerId(null);
    setIsTeamCoverModalOpen(false);
    setIsAddPlayerModalOpen(false);
    setConfirmRosterAction(null);
    setIsConditionEditorOpen(false);
    setIsSelfClaimModalOpen(false);
    setConfirmingClaimPlayerId(null);

    if (prevTeamIdRef.current === currentTeam?.id) return;
    prevTeamIdRef.current = currentTeam?.id;

    if (typeof window === "undefined") return;
    const nextTid =
      currentTeam?.id ||
      localStorage.getItem("iscore_selectedTeamId") ||
      "demo-team";
    const uid =
      profile?.userId ||
      localStorage.getItem("iscore_user_id") ||
      localStorage.getItem("iscore_userId") ||
      "";
    const uName = profile?.displayName || localStorage.getItem("iscore_user_name") || "";
    const query = new URLSearchParams({ teamId: nextTid });
    if (uid && uid !== "cached-user") query.set("userId", uid);
    if (uName) query.set("userName", uName);
    const nextCached =
      peekLiffApiCache<PlayersDirectoryResponse>(`/api/liff/players?${query.toString()}`) ||
      peekLiffApiCache<PlayersDirectoryResponse>(`/api/liff/players?teamId=${encodeURIComponent(nextTid)}`);

    if (nextCached?.success) {
      applyPlayersDirectoryPayload(nextCached);
      setIsLoading(false);
    } else {
      hasPlayersDataRef.current = false;
      setPlayers([]);
      setArchivedPlayers([]);
      setTeamInfo(null);
      setCanClaimSelfPlayer(false);
      setIsLoading(true);
    }
  }, [
    applyPlayersDirectoryPayload,
    currentTeam?.id,
    currentTeam?.role,
    currentTeam?.canManagePlayers,
    profile?.displayName,
    profile?.userId,
    providerDemo,
  ]);

  // 詳細モーダルで別選手に切り替えた際、コンディション編集フォームを対象選手の値に同期
  useEffect(() => {
    setIsPortraitZoomOpen(false);
    setConfirmRosterAction(null);
    if (!selectedPlayerId) {
      setIsConditionEditorOpen(false);
      setEditingPeriodId(null);
      setConfirmingClaimPlayerId(null);
      return;
    }
    const target = players.find((p) => p.id === selectedPlayerId);
    if (target) {
      const todayKey = getTodayJstDateKey();
      const activePeriod = target.activeConditionPeriod || null;
      setEditingPeriodId(null);
      setDraftConditionStatus(normalizePlayerConditionStatus(target.conditionStatus));
      setDraftConditionNote(
        activePeriod?.privateNote ?? target.conditionNote ?? ""
      );
      setDraftStartDate(activePeriod?.startDate || todayKey);
      setDraftIsEndUndecided(!activePeriod?.endDate);
      setDraftEndDate(activePeriod?.endDate || shiftIsoDateKeyByMonths(todayKey, 1));
      setDraftReturnDate(todayKey);
      setIsConditionEditorOpen(false);
      setConfirmingClaimPlayerId(null);
    }
  }, [selectedPlayerId, players]);

  // URL クエリ（?add=1）からの選手登録モーダル自動展開（0名の新規チームにも対応）
  useEffect(() => {
    if (isLoading || !canManagePlayers) return;
    if (searchParams.get("add") !== "1") return;
    const addSig = `${activeTeamId}:add`;
    if (handledAddDeepLinkRef.current === addSig) return;
    handledAddDeepLinkRef.current = addSig;
    setIsAddPlayerModalOpen(true);
  }, [activeTeamId, canManagePlayers, isLoading, searchParams]);

  // URL クエリ（?playerId=xxx&edit=1 等）からの直接編集・詳細展開
  useEffect(() => {
    if (players.length === 0) return;
    const qpPlayerId = searchParams.get("playerId");
    const qpEdit = searchParams.get("edit");
    const sig = `${activeTeamId}:${qpPlayerId || ""}:${qpEdit || ""}`;
    if (!qpPlayerId && !qpEdit) return;
    if (handledDeepLinkRef.current === sig) return;

    if (qpEdit === "self") {
      const selfTarget = players.find((p) => p.isSelf);
      if (selfTarget) {
        handledDeepLinkRef.current = sig;
        setEditingPlayerId(selfTarget.id);
      }
      return;
    }

    if (qpPlayerId) {
      const found = players.find((p) => p.id === qpPlayerId);
      if (found) {
        handledDeepLinkRef.current = sig;
        setSelectedPlayerId(found.id);
        if (qpEdit === "1" && (found.canEditProfile || canManagePlayers)) {
          setEditingPlayerId(found.id);
        }
      }
    }
  }, [activeTeamId, canManagePlayers, players, searchParams]);

  const handlePhotoUpdated = useCallback(
    (
      playerId: string,
      newImageUrl: string | null,
      kind: PlayerPhotoKind = "portrait"
    ) => {
      const isDemoFlag = Boolean(
        isDemoMode || providerDemo || activeTeamId === "demo-team"
      );

      setPlayers((prev) =>
        prev.map((p) => {
          if (p.id !== playerId) return p;

          if (kind === "action") {
            const nextDetails: PlayerProfileDetails = {
              ...(p.profileDetails || EMPTY_PLAYER_PROFILE_DETAILS),
              actionImageUrl: newImageUrl,
            };
            if (isDemoFlag) {
              saveDemoPlayerProfileOverride(playerId, {
                profileImageUrl: p.profileImageUrl,
                profileDetails: nextDetails,
              });
            }
            return {
              ...p,
              profileDetails: nextDetails,
            };
          }

          if (isDemoFlag) {
            saveDemoPlayerProfileOverride(playerId, {
              profileImageUrl: newImageUrl,
              profileDetails: p.profileDetails,
            });
          }
          return {
            ...p,
            profileImageUrl: newImageUrl,
          };
        })
      );
    },
    [activeTeamId, isDemoMode, providerDemo]
  );

  const handleProfileSaved = useCallback(
    (payload: SavedPlayerProfilePayload) => {
      setPlayers((prev) => {
        const nextList = prev.map((p) => {
          const updatedIsCaptain =
            payload.captainId !== undefined
              ? payload.captainId === p.id
              : p.id === payload.playerId && payload.updated.isCaptain !== undefined
              ? payload.updated.isCaptain
              : p.isCaptain;

          if (p.id !== payload.playerId) {
            return {
              ...p,
              isCaptain: updatedIsCaptain,
            };
          }

          const isProfilePosMode = p.positionSource !== "match_data";
          return {
            ...p,
            name: payload.updated.name || p.name,
            nameKana: payload.updated.nameKana,
            uniformNumber:
              payload.updated.uniformNumber !== undefined
                ? payload.updated.uniformNumber
                : p.uniformNumber,
            nickname: payload.updated.nickname,
            registeredPrimaryPosition: payload.updated.registeredPrimaryPosition,
            registeredSubPositions: payload.updated.registeredSubPositions,
            primaryPosition: isProfilePosMode
              ? payload.updated.registeredPrimaryPosition
              : p.primaryPosition,
            subPositions: isProfilePosMode
              ? payload.updated.registeredSubPositions
              : p.subPositions,
            throws: payload.updated.throws,
            bats: payload.updated.bats,
            height: payload.updated.height,
            weight: payload.updated.weight,
            editableWeight: payload.updated.editableWeight,
            notes: payload.updated.notes,
            profileDetails: payload.updated.profileDetails,
            isCaptain: updatedIsCaptain,
            joinedAt:
              payload.updated.joinedAt !== undefined
                ? payload.updated.joinedAt
                : p.joinedAt,
          };
        });
        return nextList.sort(comparePlayersByConditionAndUniform);
      });

      if (payload.captainId !== undefined) {
        setTeamInfo((prev) =>
          prev ? { ...prev, captainId: payload.captainId ?? null } : prev
        );
      }
    },
    []
  );

  const loadPlayers = useCallback(
    async (bypassCache = false) => {
      try {
        const tid =
          currentTeam?.id ||
          (typeof window !== "undefined" ? localStorage.getItem("iscore_selectedTeamId") : "") ||
          "demo-team";
        const uid =
          profile?.userId ||
          (typeof window !== "undefined"
            ? localStorage.getItem("iscore_user_id") || localStorage.getItem("iscore_userId") || ""
            : "");
        const uName =
          profile?.displayName ||
          (typeof window !== "undefined" ? localStorage.getItem("iscore_user_name") || "" : "");

        const query = new URLSearchParams({ teamId: tid });
        if (uid && uid !== "cached-user") query.set("userId", uid);
        if (uName) query.set("userName", uName);
        const url = `/api/liff/players?${query.toString()}`;

        const syncCached = bypassCache ? null : peekLiffApiCache<PlayersDirectoryResponse>(url);
        if (syncCached?.success) {
          applyPlayersDirectoryPayload(syncCached);
          setIsLoading(false);
        } else if (!hasPlayersDataRef.current) {
          setIsLoading(true);
        }

        const data = await fetchLiffJsonSWR<PlayersDirectoryResponse>(url, {
          forceRefresh: bypassCache,
          onRevalidate: (fresh) => {
            if (fresh.success) {
              applyPlayersDirectoryPayload(fresh);
            }
          },
        });
        if (!data.success) {
          if (!hasPlayersDataRef.current) {
            setLoadError(true);
          } else if (bypassCache) {
            toast.error("選手名鑑の再取得に失敗しました");
          }
          return;
        }

        applyPlayersDirectoryPayload(data);
      } catch (err) {
        console.error("Failed to fetch players directory:", err);
        if (!hasPlayersDataRef.current) {
          setLoadError(true);
        } else if (bypassCache) {
          toast.error("選手名鑑の再取得に失敗しました");
        }
      } finally {
        setIsLoading(false);
      }
    },
    [applyPlayersDirectoryPayload, currentTeam?.id, profile?.displayName, profile?.userId]
  );

  useEffect(() => {
    void loadPlayers();
  }, [loadPlayers]);

  const handleRosterPlayersCreated = useCallback(
    (createdItems: CreatedRosterPlayerSummary[]) => {
      const isDemoFlag = Boolean(
        isDemoMode || providerDemo || activeTeamId === "demo-team"
      );

      const optimisticEntries: DirectoryPlayer[] = createdItems.map((item) => {
        const { unixSeconds } = parseDateInputToUnixSeconds(item.joinedAt);
        return hydrateDirectoryPlayer({
          id: item.id,
          name: item.name,
          nameKana: item.nameKana,
          uniformNumber: item.uniformNumber,
          nickname: item.nickname,
          primaryPosition: item.primaryPosition,
          subPositions: [],
          registeredPrimaryPosition: item.primaryPosition,
          registeredSubPositions: [],
          positionCounts: [],
          totalPositionGames: 0,
          positionSource: "profile",
          throws: item.throws,
          bats: item.bats,
          height: null,
          weight: null,
          editableWeight: null,
          profileImageUrl: null,
          notes: null,
          profileDetails: parsePlayerProfileDetails({
            gradeOrAge: item.gradeOrAge,
          }),
          isSelf: false,
          isLinkedChild: false,
          canEditProfile: true,
          hasLinkedUser: false,
          conditionStatus: "active",
          conditionNote: null,
          conditionPeriods: [],
          activeConditionPeriod: null,
          upcomingConditionPeriod: null,
          isCaptain: false,
          isActive: true,
          hasMatchRecords: false,
          joinedAt: unixSeconds,
          batting: null,
          pitching: null,
        });
      });

      setPlayers((prev) =>
        [...prev, ...optimisticEntries].sort(comparePlayersByConditionAndUniform)
      );

      if (!isDemoFlag) {
        void loadPlayers(true);
        void refreshTeams();
      }
    },
    [activeTeamId, isDemoMode, loadPlayers, providerDemo, refreshTeams]
  );

  const handleToggleArchivePlayer = useCallback(
    async (targetPlayer: DirectoryPlayer, nextIsActive: boolean) => {
      setIsMutatingRoster(true);
      try {
        const res = await fetch(
          `/api/liff/players/${encodeURIComponent(targetPlayer.id)}/archive`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              teamId: activeTeamId,
              isActive: nextIsActive,
              userId: effectiveUserId || null,
              userName: effectiveUserName || null,
            }),
          }
        );

        const json = (await res.json()) as {
          success?: boolean;
          error?: string;
        };

        if (!res.ok || !json.success) {
          toast.error(json.error || "在籍ステータスの変更に失敗しました");
          return;
        }

        invalidateLiffApiCache("/api/liff/");
        setConfirmRosterAction(null);

        if (nextIsActive) {
          const restored = hydrateDirectoryPlayer({
            ...targetPlayer,
            isActive: true,
          });
          setArchivedPlayers((prev) => prev.filter((p) => p.id !== targetPlayer.id));
          setPlayers((prev) =>
            [...prev.filter((p) => p.id !== targetPlayer.id), restored].sort(
              comparePlayersByConditionAndUniform
            )
          );
          toast.success(`「${targetPlayer.name}」を現役名簿に戻しました`);
        } else {
          const archivedItem = hydrateDirectoryPlayer({
            ...targetPlayer,
            isActive: false,
            isCaptain: false,
          });
          setPlayers((prev) => prev.filter((p) => p.id !== targetPlayer.id));
          setArchivedPlayers((prev) =>
            [...prev.filter((p) => p.id !== targetPlayer.id), archivedItem].sort(
              comparePlayersByConditionAndUniform
            )
          );
          if (selectedPlayerId === targetPlayer.id) {
            setSelectedPlayerId(null);
          }
          toast.success(
            `「${targetPlayer.name}」を在籍外（卒団・退団）へ移動しました（過去の試合記録・成績は保持されます）`
          );
        }
      } catch (err) {
        console.error("Failed to toggle archive status:", err);
        toast.error("通信エラーにより変更できませんでした");
      } finally {
        setIsMutatingRoster(false);
      }
    },
    [activeTeamId, effectiveUserId, effectiveUserName, selectedPlayerId]
  );

  const handlePermanentDeletePlayer = useCallback(
    async (targetPlayer: DirectoryPlayer) => {
      setIsMutatingRoster(true);
      try {
        const res = await fetch(
          `/api/liff/players/${encodeURIComponent(targetPlayer.id)}?teamId=${encodeURIComponent(activeTeamId)}`,
          {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              teamId: activeTeamId,
              userId: effectiveUserId || null,
              userName: effectiveUserName || null,
            }),
          }
        );

        const json = (await res.json()) as {
          success?: boolean;
          code?: string;
          error?: string;
        };

        if (!res.ok || !json.success) {
          if (res.status === 409 || json.code === "HAS_MATCH_RECORDS") {
            setPlayers((prev) =>
              prev.map((p) =>
                p.id === targetPlayer.id ? { ...p, hasMatchRecords: true } : p
              )
            );
            setArchivedPlayers((prev) =>
              prev.map((p) =>
                p.id === targetPlayer.id ? { ...p, hasMatchRecords: true } : p
              )
            );
          }
          setConfirmRosterAction(null);
          toast.error(
            json.error ||
              "過去の試合記録が存在するため完全削除できません。「在籍外（卒団・退団）」へ移動してください。"
          );
          return;
        }

        invalidateLiffApiCache("/api/liff/");
        setConfirmRosterAction(null);
        setPlayers((prev) => prev.filter((p) => p.id !== targetPlayer.id));
        setArchivedPlayers((prev) => prev.filter((p) => p.id !== targetPlayer.id));
        if (selectedPlayerId === targetPlayer.id) {
          setSelectedPlayerId(null);
        }
        toast.success(`「${targetPlayer.name}」の選手データを完全に削除しました`);
      } catch (err) {
        console.error("Failed to delete player:", err);
        toast.error("通信エラーにより削除できませんでした");
      } finally {
        setIsMutatingRoster(false);
      }
    },
    [activeTeamId, effectiveUserId, effectiveUserName, selectedPlayerId]
  );

  // 選手本人紐付け実行
  const handleClaimSelfPlayer = useCallback(
    async (targetPlayer: DirectoryPlayer) => {
      if (!effectiveUserId && !isDemoMode && !providerDemo) {
        toast.info("選手データを紐付けるにはLINEログインが必要です");
        login();
        return;
      }

      setIsClaimingSelf(true);
      try {
        const res = await fetch("/api/liff/profile/self-player", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId: activeTeamId,
            playerId: targetPlayer.id,
            userId: effectiveUserId || undefined,
            userName: effectiveUserName || undefined,
          }),
        });

        const json = (await res.json()) as {
          success?: boolean;
          error?: string;
        };

        if (!res.ok || !json.success) {
          toast.error(json.error || "選手データの紐付けに失敗しました");
          return;
        }

        invalidateLiffApiCache("/api/liff/");

        setPlayers((prev) =>
          prev.map((p) => {
            if (p.id === targetPlayer.id) {
              return {
                ...p,
                isSelf: true,
                canEditProfile: true,
                hasLinkedUser: true,
                editableWeight: p.editableWeight ?? p.weight,
              };
            }
            return p.isSelf ? { ...p, isSelf: false } : p;
          })
        );
        setCanClaimSelfPlayer(false);
        setIsSelfClaimModalOpen(false);
        setConfirmingClaimPlayerId(null);

        toast.success(
          `「#${cleanUniformNumber(targetPlayer.uniformNumber)} ${targetPlayer.name}」をご自身の選手カードとして紐付けました！`
        );
        // 紐付け直後にそのままプロフィール入力モーダルを開く（デッドエンド防止）
        setEditingPlayerId(targetPlayer.id);
      } catch (err) {
        console.error("Failed to claim self player:", err);
        toast.error("通信エラーにより紐付けできませんでした");
      } finally {
        setIsClaimingSelf(false);
      }
    },
    [
      activeTeamId,
      effectiveUserId,
      effectiveUserName,
      isDemoMode,
      login,
      providerDemo,
    ]
  );

  const handleSaveCondition = useCallback(async () => {
    if (!selectedPlayerId) return;
    const currentTarget = players.find((p) => p.id === selectedPlayerId);
    const todayKey = getTodayJstDateKey();
    const isHistoryEditMode = Boolean(editingPeriodId);

    if (isHistoryEditMode && draftConditionStatus === "active") {
      toast.error("期間履歴には一部制限・リハビリ・休部のいずれかを選択してください");
      return;
    }

    const normStart = normalizeIsoDateKey(draftStartDate) || todayKey;
    const normEnd = draftIsEndUndecided ? null : normalizeIsoDateKey(draftEndDate);

    if (draftConditionStatus !== "active") {
      if (!normalizeIsoDateKey(draftStartDate)) {
        toast.error("開始日（いつから）を選択してください");
        return;
      }
      if (!draftIsEndUndecided && !normEnd) {
        toast.error("終了日を選択するか、「未定」を選択してください");
        return;
      }
      if (normEnd && normEnd < normStart) {
        toast.error("終了日は開始日以降の日付を指定してください");
        return;
      }
    }

    setIsSavingCondition(true);
    try {
      const trimmedNote =
        draftConditionStatus === "active" && !draftConditionNote.trim()
          ? null
          : draftConditionNote.trim()
          ? draftConditionNote.trim().slice(0, 160)
          : null;

      const actionType = isHistoryEditMode ? "save_period" : "save_status";
      const targetPeriodId =
        editingPeriodId === "__new_history__"
          ? null
          : editingPeriodId || currentTarget?.activeConditionPeriod?.id || null;
      const normReturn = normalizeIsoDateKey(draftReturnDate) || todayKey;

      const res = await fetch(
        `/api/liff/players/${encodeURIComponent(selectedPlayerId)}/condition`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId: activeTeamId,
            userId: effectiveUserId || null,
            userName: effectiveUserName || null,
            action: actionType,
            conditionStatus: draftConditionStatus,
            conditionNote: trimmedNote,
            periodId: targetPeriodId,
            startDate: normStart,
            endDate: normEnd,
            returnDate: normReturn,
          }),
        }
      );

      const json = (await res.json()) as {
        success?: boolean;
        isDemo?: boolean;
        conditionStatus?: PlayerConditionStatus;
        conditionNote?: string | null;
        conditionPeriods?: PlayerConditionPeriod[];
        activeConditionPeriod?: PlayerConditionPeriod | null;
        upcomingConditionPeriod?: PlayerConditionPeriod | null;
        error?: string;
      };

      if (!res.ok || !json.success) {
        toast.error(json.error || "在籍・コンディション設定の保存に失敗しました");
        return;
      }

      if (isDemoMode || providerDemo || activeTeamId === "demo-team" || json.isDemo) {
        const existingPeriods = [...(currentTarget?.conditionPeriods || [])];
        let nextDemoPeriods: PlayerConditionPeriod[] = existingPeriods;

        if (actionType === "save_period" && isNonActiveConditionStatus(draftConditionStatus)) {
          if (targetPeriodId && existingPeriods.some((ep) => ep.id === targetPeriodId)) {
            nextDemoPeriods = existingPeriods.map((ep) =>
              ep.id === targetPeriodId
                ? {
                    ...ep,
                    status: draftConditionStatus,
                    startDate: normStart,
                    endDate: normEnd,
                    privateNote: trimmedNote,
                    updatedAt: Date.now(),
                  }
                : ep
            );
          } else {
            nextDemoPeriods = [
              ...existingPeriods,
              {
                id: `demo-cond-${Date.now()}`,
                playerId: selectedPlayerId,
                status: draftConditionStatus,
                startDate: normStart,
                endDate: normEnd,
                privateNote: trimmedNote,
                updatedAt: Date.now(),
              },
            ];
          }
        } else if (draftConditionStatus === "active") {
          const closeEnd = shiftIsoDateKeyByDays(normReturn, -1);
          nextDemoPeriods = existingPeriods.flatMap((ep) => {
            const isOngoing =
              ep.startDate <= todayKey && (!ep.endDate || todayKey <= ep.endDate);
            if (!isOngoing) return [ep];
            if (ep.startDate === todayKey && normReturn <= todayKey) return [];
            return [
              {
                ...ep,
                endDate: closeEnd < ep.startDate ? ep.startDate : closeEnd,
                updatedAt: Date.now(),
              },
            ];
          });
        } else if (isNonActiveConditionStatus(draftConditionStatus)) {
          const ongoing = existingPeriods.find(
            (ep) => ep.startDate <= todayKey && (!ep.endDate || todayKey <= ep.endDate)
          );
          if (targetPeriodId && existingPeriods.some((ep) => ep.id === targetPeriodId)) {
            nextDemoPeriods = existingPeriods.map((ep) =>
              ep.id === targetPeriodId
                ? {
                    ...ep,
                    status: draftConditionStatus,
                    startDate: normStart,
                    endDate: normEnd,
                    privateNote: trimmedNote,
                    updatedAt: Date.now(),
                  }
                : ep
            );
          } else if (ongoing) {
            if (ongoing.status === draftConditionStatus || ongoing.startDate >= normStart) {
              nextDemoPeriods = existingPeriods.map((ep) =>
                ep.id === ongoing.id
                  ? {
                      ...ep,
                      status: draftConditionStatus,
                      startDate: normStart,
                      endDate: normEnd,
                      privateNote: trimmedNote,
                      updatedAt: Date.now(),
                    }
                  : ep
              );
            } else {
              const prevClose = shiftIsoDateKeyByDays(normStart, -1);
              nextDemoPeriods = [
                ...existingPeriods.map((ep) =>
                  ep.id === ongoing.id
                    ? {
                        ...ep,
                        endDate: prevClose < ep.startDate ? ep.startDate : prevClose,
                        updatedAt: Date.now(),
                      }
                    : ep
                ),
                {
                  id: `demo-cond-${Date.now()}`,
                  playerId: selectedPlayerId,
                  status: draftConditionStatus,
                  startDate: normStart,
                  endDate: normEnd,
                  privateNote: trimmedNote,
                  updatedAt: Date.now(),
                },
              ];
            }
          } else {
            nextDemoPeriods = [
              ...existingPeriods,
              {
                id: `demo-cond-${Date.now()}`,
                playerId: selectedPlayerId,
                status: draftConditionStatus,
                startDate: normStart,
                endDate: normEnd,
                privateNote: trimmedNote,
                updatedAt: Date.now(),
              },
            ];
          }
        }

        const savedDemo = saveDemoPlayerConditionOverride(
          selectedPlayerId,
          draftConditionStatus,
          trimmedNote,
          nextDemoPeriods
        );

        setPlayers((prev) =>
          prev
            .map((p) =>
              p.id === selectedPlayerId
                ? hydrateDirectoryPlayer({
                    ...p,
                    conditionStatus: savedDemo?.conditionStatus ?? draftConditionStatus,
                    conditionNote: savedDemo?.conditionNote ?? trimmedNote,
                    conditionPeriods: savedDemo?.conditionPeriods ?? nextDemoPeriods,
                    activeConditionPeriod: undefined,
                    upcomingConditionPeriod: undefined,
                  })
                : p
            )
            .sort(comparePlayersByConditionAndUniform)
        );

        invalidateLiffApiCache("/api/liff/");
        setEditingPeriodId(null);
        setIsConditionEditorOpen(false);
        toast.success("在籍・コンディション期間を保存しました");
        return;
      }

      const savedStatus = normalizePlayerConditionStatus(
        json.conditionStatus ?? draftConditionStatus
      );
      const savedNote = json.conditionNote !== undefined ? json.conditionNote : trimmedNote;
      const savedPeriods = json.conditionPeriods || [];

      setPlayers((prev) =>
        prev
          .map((p) =>
            p.id === selectedPlayerId
              ? hydrateDirectoryPlayer({
                  ...p,
                  conditionStatus: savedStatus,
                  conditionNote: savedNote,
                  conditionPeriods: savedPeriods,
                  activeConditionPeriod: json.activeConditionPeriod,
                  upcomingConditionPeriod: json.upcomingConditionPeriod,
                })
              : p
          )
          .sort(comparePlayersByConditionAndUniform)
      );

      invalidateLiffApiCache("/api/liff/");
      setEditingPeriodId(null);
      setIsConditionEditorOpen(false);
      toast.success(
        actionType === "save_period"
          ? "期間履歴を保存しました"
          : `在籍・コンディションを「${PLAYER_CONDITION_META[savedStatus].label}」に更新しました`
      );
    } catch (err) {
      console.error("Failed to save condition:", err);
      toast.error("通信エラーにより保存できませんでした");
    } finally {
      setIsSavingCondition(false);
    }
  }, [
    activeTeamId,
    draftConditionNote,
    draftConditionStatus,
    draftEndDate,
    draftIsEndUndecided,
    draftReturnDate,
    draftStartDate,
    editingPeriodId,
    effectiveUserId,
    effectiveUserName,
    isDemoMode,
    players,
    providerDemo,
    selectedPlayerId,
  ]);

  const handleDeleteConditionPeriod = useCallback(
    async (periodId: string) => {
      if (!selectedPlayerId || !periodId) return;
      setIsSavingCondition(true);
      try {
        const currentTarget = players.find((p) => p.id === selectedPlayerId);
        if (isDemoMode || providerDemo || activeTeamId === "demo-team") {
          const remaining = (currentTarget?.conditionPeriods || []).filter(
            (ep) => ep.id !== periodId
          );
          const savedDemo = saveDemoPlayerConditionOverride(
            selectedPlayerId,
            "active",
            null,
            remaining
          );
          setPlayers((prev) =>
            prev
              .map((p) =>
                p.id === selectedPlayerId
                  ? hydrateDirectoryPlayer({
                      ...p,
                      conditionStatus: savedDemo?.conditionStatus ?? "active",
                      conditionNote: savedDemo?.conditionNote ?? null,
                      conditionPeriods: savedDemo?.conditionPeriods ?? remaining,
                      activeConditionPeriod: undefined,
                      upcomingConditionPeriod: undefined,
                    })
                  : p
              )
              .sort(comparePlayersByConditionAndUniform)
          );
          if (editingPeriodId === periodId) setEditingPeriodId(null);
          invalidateLiffApiCache("/api/liff/");
          toast.success("期間履歴を削除しました");
          return;
        }

        const res = await fetch(
          `/api/liff/players/${encodeURIComponent(selectedPlayerId)}/condition`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              teamId: activeTeamId,
              userId: effectiveUserId || null,
              userName: effectiveUserName || null,
              action: "delete_period",
              periodId,
            }),
          }
        );
        const json = (await res.json()) as {
          success?: boolean;
          conditionStatus?: PlayerConditionStatus;
          conditionNote?: string | null;
          conditionPeriods?: PlayerConditionPeriod[];
          activeConditionPeriod?: PlayerConditionPeriod | null;
          upcomingConditionPeriod?: PlayerConditionPeriod | null;
          error?: string;
        };
        if (!res.ok || !json.success) {
          toast.error(json.error || "期間履歴の削除に失敗しました");
          return;
        }

        setPlayers((prev) =>
          prev
            .map((p) =>
              p.id === selectedPlayerId
                ? hydrateDirectoryPlayer({
                    ...p,
                    conditionStatus: normalizePlayerConditionStatus(json.conditionStatus),
                    conditionNote: json.conditionNote ?? null,
                    conditionPeriods: json.conditionPeriods || [],
                    activeConditionPeriod: json.activeConditionPeriod,
                    upcomingConditionPeriod: json.upcomingConditionPeriod,
                  })
                : p
            )
            .sort(comparePlayersByConditionAndUniform)
        );
        if (editingPeriodId === periodId) setEditingPeriodId(null);
        invalidateLiffApiCache("/api/liff/");
        toast.success("期間履歴を削除しました");
      } catch (err) {
        console.error("Failed to delete condition period:", err);
        toast.error("通信エラーにより削除できませんでした");
      } finally {
        setIsSavingCondition(false);
      }
    },
    [
      activeTeamId,
      editingPeriodId,
      effectiveUserId,
      effectiveUserName,
      isDemoMode,
      players,
      providerDemo,
      selectedPlayerId,
    ]
  );

  // 自分または紐付けお子様の選手リスト
  const myPersonalPlayers = useMemo(
    () => players.filter((p) => p.isSelf || p.isLinkedChild),
    [players]
  );

  // 写真設定が可能な選手一覧（指導者・管理者はチーム全員 / 一般選手・保護者は自分・お子様のみ）
  const editablePhotoPlayers = useMemo(
    () =>
      canManagePlayers
        ? players
        : players.filter((p) => p.canEditProfile || p.isSelf || p.isLinkedChild),
    [canManagePlayers, players]
  );

  // 稼働メンバー数 / 休部数 / ケア・制限数
  const rosterStatusCounts = useMemo(() => {
    let activeCount = 0;
    let restrictedCount = 0;
    let rehabCount = 0;
    let onLeaveCount = 0;
    for (const p of players) {
      const st = normalizePlayerConditionStatus(p.conditionStatus);
      if (st === "on_leave") {
        onLeaveCount += 1;
      } else {
        activeCount += 1;
        if (st === "restricted") restrictedCount += 1;
        else if (st === "rehab") rehabCount += 1;
      }
    }
    return {
      activeCount,
      restrictedCount,
      rehabCount,
      onLeaveCount,
      careOrLeaveCount: restrictedCount + rehabCount + onLeaveCount,
    };
  }, [players]);

  // カテゴリ別カウント（現在活動中の選手をベースに集計）
  const categoryCounts = useMemo(() => {
    const counts: Record<RosterCategory, number> = {
      投手: 0,
      捕手: 0,
      内野手: 0,
      外野手: 0,
      DH: 0,
      未設定: 0,
    };
    for (const p of players) {
      if (normalizePlayerConditionStatus(p.conditionStatus) === "on_leave") continue;
      const meta = resolvePositionMeta(p.primaryPosition);
      counts[meta.category] += 1;
    }
    return counts;
  }, [players]);

  // 表示するフィルタチップ一覧
  const filterTabs = useMemo(() => {
    const base: FilterCategory[] = ["すべて", "投手", "捕手", "内野手", "外野手"];
    if (categoryCounts.DH > 0) base.push("DH");
    if (categoryCounts.未設定 > 0) base.push("未設定");
    if (rosterStatusCounts.careOrLeaveCount > 0) base.push("ケア・休部");
    return base;
  }, [categoryCounts, rosterStatusCounts.careOrLeaveCount]);

  // 絞り込み済み選手リスト
  const filteredPlayers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return players.filter((p) => {
      const meta = resolvePositionMeta(p.primaryPosition);
      const condStatus = normalizePlayerConditionStatus(p.conditionStatus);
      const condMeta = PLAYER_CONDITION_META[condStatus];

      if (selectedCategory === "ケア・休部") {
        if (condStatus === "active") return false;
      } else if (selectedCategory !== "すべて") {
        if (condStatus === "on_leave") return false;
        if (meta.category !== selectedCategory) return false;
      }

      if (!q) return true;
      const num = cleanUniformNumber(p.uniformNumber).toLowerCase();
      const subText = p.subPositions
        .map((sp) => resolvePositionMeta(sp).shortLabel.toLowerCase())
        .join(" ");
      const details = p.profileDetails;
      const tagsText = (details?.playStyleTags || [])
        .map((tid) => PLAY_STYLE_TAG_MAP[tid]?.label || "")
        .join(" ")
        .toLowerCase();

      return (
        p.name.toLowerCase().includes(q) ||
        (p.nameKana || "").toLowerCase().includes(q) ||
        (p.nickname || "").toLowerCase().includes(q) ||
        num.includes(q) ||
        meta.shortLabel.toLowerCase().includes(q) ||
        subText.includes(q) ||
        condMeta.label.toLowerCase().includes(q) ||
        tagsText.includes(q) ||
        (details?.gradeOrAge || "").toLowerCase().includes(q) ||
        (details?.favoriteTeam || "").toLowerCase().includes(q) ||
        (details?.admiredPlayer || "").toLowerCase().includes(q)
      );
    });
  }, [players, selectedCategory, searchQuery]);

  const selfClaimCandidates = useMemo(() => {
    const q = selfClaimSearch.trim().toLowerCase();
    if (!q) return players;
    return players.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.nameKana || "").toLowerCase().includes(q) ||
        cleanUniformNumber(p.uniformNumber).toLowerCase().includes(q)
    );
  }, [players, selfClaimSearch]);

  const hasMatchAggregatedPositions = useMemo(
    () => players.some((p) => p.positionSource === "match_data"),
    [players]
  );

  // 詳細モーダル対象の選手 & 前後インデックス
  const selectedIndex = useMemo(() => {
    if (!selectedPlayerId) return -1;
    return filteredPlayers.findIndex((p) => p.id === selectedPlayerId);
  }, [filteredPlayers, selectedPlayerId]);

  const selectedPlayer = selectedIndex >= 0 ? filteredPlayers[selectedIndex] : null;
  const prevPlayer = selectedIndex > 0 ? filteredPlayers[selectedIndex - 1] : null;
  const nextPlayer =
    selectedIndex >= 0 && selectedIndex < filteredPlayers.length - 1
      ? filteredPlayers[selectedIndex + 1]
      : null;

  const editingPlayer = useMemo(
    () => (editingPlayerId ? players.find((p) => p.id === editingPlayerId) || null : null),
    [editingPlayerId, players]
  );

  const teamHeadline = teamInfo?.orgName || currentTeam?.orgName || currentTeam?.name || "チーム";
  const teamSubname = teamInfo?.teamName || currentTeam?.teamName || "";
  const effectiveTeamLogoUrl = currentTeam?.logoImageUrl || teamInfo?.logoImageUrl || null;
  const effectiveTeamCoverUrl =
    currentTeam?.coverImageUrl || teamInfo?.coverImageUrl || null;
  const teamInitials = teamHeadline.replace(/\s+/g, "").slice(0, 2).toUpperCase() || "TM";
  const seasonYear = teamInfo?.year || 2026;

  return (
    <div className="flex flex-col flex-1">
      <LiffHeader
        shareData={{
          title: `【選手名鑑】${teamHeadline} (${players.length}名)`,
          text: `${seasonYear}年度 オフィシャル選手名鑑・背番号一覧をチェック！`,
        }}
      />

      <div className="p-4 space-y-4 max-w-lg mx-auto w-full">
        <LiffPageHeader
          title="選手名鑑"
          subtitle="背番号・守備位置・選手プロフィール"
          icon={
            <span className="w-8 h-8 rounded-xl bg-primary/12 text-primary flex items-center justify-center font-black">
              <IdCard className="w-4.5 h-4.5" />
            </span>
          }
          showBack
          rightElement={
            canManagePlayers || players.length > 0 ? (
              <div className="flex items-center gap-1.5">
                {canManagePlayers && (
                  <button
                    type="button"
                    onClick={() => setIsAddPlayerModalOpen(true)}
                    className="px-2.5 py-1.5 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 text-[11px] font-black flex items-center gap-1 active:scale-95 transition-all shadow-2xs cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>選手追加</span>
                  </button>
                )}
                {players.length > 0 && editablePhotoPlayers.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const editableIds = new Set(
                        editablePhotoPlayers.map((p) => p.id)
                      );
                      const filteredEditable = filteredPlayers.filter((p) =>
                        editableIds.has(p.id)
                      );
                      const firstUnshot =
                        filteredEditable.find((p) => !p.profileImageUrl) ||
                        editablePhotoPlayers.find((p) => !p.profileImageUrl) ||
                        filteredEditable[0] ||
                        editablePhotoPlayers[0];
                      if (firstUnshot) {
                        openPhotoModal(firstUnshot.id, "portrait");
                      }
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-[#0f172a] text-white hover:bg-slate-800 border border-slate-700 text-[11px] font-black flex items-center gap-1 active:scale-95 transition-all shadow-2xs cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5 text-teal-400" />
                    <span className="hidden min-[380px]:inline">写真撮影</span>
                  </button>
                )}
                {players.length > 0 && !canManagePlayers && (
                  <Link
                    href={`/liff/players/growth?id=${encodeURIComponent(
                      (teamInfo?.captainId && players.some((p) => p.id === teamInfo.captainId)
                        ? teamInfo.captainId
                        : players[0].id)
                    )}`}
                    className="px-2.5 py-1.5 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 text-[11px] font-black flex items-center gap-1 active:scale-95 transition-all shadow-2xs"
                  >
                    <TrendingUp className="w-3.5 h-3.5" />
                    <span>個人成長</span>
                  </Link>
                )}
              </div>
            ) : undefined
          }
          shareData={{
            title: `【選手名鑑】${teamHeadline} (${players.length}名)`,
            text: `${seasonYear}年度 オフィシャル選手名鑑・背番号一覧をチェック！`,
          }}
        />

        {/* ━━━ 🏟️ 選手名鑑 チーム情報ヘッダー（試合カード・カレンダーと統一：A-3 上帯ダークキャップ × 上部背景フォト染み込み） ━━━ */}
        <section className="relative overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-xs">
          {/* A-3 上帯ダークキャップ */}
          <div className="px-3.5 py-2 bg-[#0f172a] text-slate-50 border-b-[3px] border-primary flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
              <span className="px-2 py-0.5 rounded bg-primary text-primary-foreground text-[10px] font-black tracking-wider shadow-2xs">
                {seasonYear}年度
              </span>
              {(isDemoMode || providerDemo) && (
                <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200 border border-slate-700 text-[10px] font-black shadow-2xs">
                  DEMO
                </span>
              )}
            </div>

            {canManagePlayers && (
              <button
                type="button"
                onClick={() => setIsTeamCoverModalOpen(true)}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 text-[10.5px] font-black flex items-center gap-1 shadow-2xs active:scale-95 transition-all cursor-pointer shrink-0"
              >
                <ImagePlus className="w-3 h-3 text-teal-400 shrink-0" />
                <span>{effectiveTeamCoverUrl ? "背景変更" : "背景写真"}</span>
              </button>
            )}
          </div>

          {/* 純白ボディ：上部背景フォト染み込み ＋ 丸枠チームロゴ ＋ チーム情報 */}
          <div className="relative bg-card overflow-hidden">
            {effectiveTeamCoverUrl ? (
              <div
                aria-hidden="true"
                className="absolute inset-x-0 top-0 w-full aspect-[12/5] pointer-events-none select-none overflow-hidden"
              >
                <img
                  src={effectiveTeamCoverUrl}
                  alt=""
                  decoding="async"
                  style={TEAM_COVER_PHOTO_MELT_STYLE}
                  className="w-full h-full object-cover object-center"
                />
              </div>
            ) : (
              <svg
                aria-hidden="true"
                viewBox="0 0 160 160"
                className="pointer-events-none absolute -right-6 -top-6 w-36 h-36 text-slate-200/70 dark:text-slate-800/70"
                fill="none"
              >
                <rect
                  x="80"
                  y="14"
                  width="92"
                  height="92"
                  rx="10"
                  transform="rotate(45 80 14)"
                  stroke="currentColor"
                  strokeWidth="8"
                />
                <circle cx="80" cy="80" r="16" stroke="currentColor" strokeWidth="6" />
              </svg>
            )}

            <div
              className={`relative z-10 px-3.5 pb-3.5 space-y-3 ${
                effectiveTeamCoverUrl ? "pt-[28%]" : "pt-3.5"
              }`}
            >
              {/* 左に円形チームロゴ、右に在籍人数サマリー */}
              <div className="flex items-end justify-between gap-2.5">
                <div className="w-16 h-16 rounded-full border-[3px] border-card bg-card shadow-sm ring-2 ring-primary/20 overflow-hidden flex items-center justify-center shrink-0">
                  {effectiveTeamLogoUrl ? (
                    <img
                      src={effectiveTeamLogoUrl}
                      alt={teamHeadline}
                      width={64}
                      height={64}
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <span className="w-full h-full bg-primary/10 text-primary flex items-center justify-center font-black text-base select-none">
                      {teamInitials}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 flex-wrap justify-end pb-0.5">
                  {hasMatchAggregatedPositions && (
                    <span className="px-2 py-1 rounded-xl bg-emerald-50 dark:bg-emerald-950 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-[10px] font-black">
                      実戦守備集計
                    </span>
                  )}
                <div className="px-2.5 py-1 rounded-xl bg-muted border border-border flex items-baseline gap-1 shadow-2xs">
                  <span className="text-[10px] font-black text-muted-foreground tracking-wider">
                    在籍選手
                  </span>
                  <span className="text-base font-black italic tracking-tight tabular-nums text-foreground leading-none">
                    {rosterStatusCounts.activeCount}
                  </span>
                  <span className="text-[10px] font-bold text-muted-foreground">名</span>
                  {rosterStatusCounts.onLeaveCount > 0 && (
                    <span className="text-[9.5px] font-black text-muted-foreground tabular-nums ml-0.5">
                      (+休部{rosterStatusCounts.onLeaveCount})
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* チーム名称・構成・監督・コンディション集計 */}
            <div className="space-y-1">
              <h2 className="text-lg sm:text-xl font-black tracking-tight text-foreground leading-snug">
                {teamHeadline}
              </h2>

              {(Boolean(teamSubname && teamSubname !== teamHeadline) ||
                Boolean(teamInfo?.managerName) ||
                rosterStatusCounts.restrictedCount > 0 ||
                rosterStatusCounts.rehabCount > 0) && (
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-muted-foreground flex-wrap">
                  {teamSubname && teamSubname !== teamHeadline && (
                    <span className="text-muted-foreground font-black">{teamSubname}</span>
                  )}
                  {teamInfo?.managerName && (
                    <span className="px-2 py-0.5 rounded-md bg-muted border border-border text-foreground text-[10.5px] font-black">
                      監督: {teamInfo.managerName}
                    </span>
                  )}
                  {(rosterStatusCounts.restrictedCount > 0 ||
                    rosterStatusCounts.rehabCount > 0) && (
                    <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[10.5px] font-black">
                      🩹 ケア・制限{" "}
                      {rosterStatusCounts.restrictedCount + rosterStatusCounts.rehabCount}名
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* ポジション別サマリーバー（タップで即絞り込み連動） */}
            <div className="grid grid-cols-4 gap-1.5 pt-2.5 border-t border-border">
              {(["投手", "捕手", "内野手", "外野手"] as const).map((cat) => {
                const active = selectedCategory === cat;
                const st = CATEGORY_STYLES[cat];
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(active ? "すべて" : cat)}
                    className={`py-2 px-2 rounded-2xl border text-left transition-all active:scale-95 cursor-pointer ${
                      active
                        ? "bg-primary/12 text-primary border-primary/40 shadow-2xs"
                        : "bg-muted hover:bg-muted/80 border-border text-foreground"
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${st.dot}`} />
                      <span
                        className={`text-[10px] font-black truncate ${
                          active ? "text-primary" : "text-muted-foreground"
                        }`}
                      >
                        {cat}
                      </span>
                    </div>
                    <p className="text-sm font-black tabular-nums mt-0.5 pl-3.5">
                      {categoryCounts[cat]}
                      <span
                        className={`text-[10px] font-bold ml-0.5 ${
                          active ? "text-primary/80" : "text-muted-foreground"
                        }`}
                      >
                        名
                      </span>
                    </p>
                  </button>
                );
              })}
              </div>
            </div>
          </div>
        </section>

        {/* ━━━ ✏️ 本人・お子様の選手名鑑ダイレクト入力バー（デッドエンドゼロ導線） ━━━ */}
        {players.length > 0 && myPersonalPlayers.length > 0 ? (
          <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
            <div className="h-[3px] w-full bg-primary" />
            <div className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-primary/12 text-primary flex items-center justify-center shrink-0">
                  <Edit3 className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-black text-foreground truncate">
                    マイ選手カード（目標・特徴・愛用ギア）
                  </p>
                  <p className="text-[10.5px] font-bold text-muted-foreground truncate">
                    自分の選手プロフィールをいつでも直接アップデートできます
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                {myPersonalPlayers.map((mp) => (
                  <div
                    key={`quick-edit-group-${mp.id}`}
                    className="flex items-center gap-1.5"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        openPhotoModal(
                          mp.id,
                          !mp.profileImageUrl ? "portrait" : "action"
                        )
                      }
                      className="px-2.5 py-2 rounded-xl bg-[#0f172a] hover:bg-slate-800 text-white border border-slate-700 text-xs font-black flex items-center gap-1 shadow-2xs active:scale-95 transition-all cursor-pointer"
                      title="正面写真・背景プレー写真を設定"
                    >
                      <Camera className="w-3.5 h-3.5 text-teal-400" />
                      <span>写真</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingPlayerId(mp.id)}
                      className="px-3 py-2 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black flex items-center gap-1.5 shadow-2xs active:scale-95 transition-all cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>
                        #{cleanUniformNumber(mp.uniformNumber)} {mp.name} を編集
                      </span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </section>
        ) : players.length > 0 && (canClaimSelfPlayer || (!isLoggedIn && !isDemoMode)) ? (
          <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
            <div className="h-[3px] w-full bg-teal-500" />
            <div className="p-3 flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-teal-500/12 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
                  <UserCheck className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-black text-foreground">
                    自分の選手カードを紐付けて名鑑を入力しよう！
                  </p>
                  <p className="text-[10.5px] font-bold text-muted-foreground">
                    目標・得意プレー・愛用ギアなどを自分で編集できます
                  </p>
                </div>
              </div>

              {isLoggedIn ? (
                <button
                  type="button"
                  onClick={() => setIsSelfClaimModalOpen(true)}
                  className="px-3 py-2 rounded-xl bg-[#0f172a] hover:bg-slate-800 text-white text-xs font-black shrink-0 active:scale-95 transition-all cursor-pointer"
                >
                  選手を選ぶ
                </button>
              ) : (
                <button
                  type="button"
                  onClick={login}
                  className="px-3 py-2 rounded-xl bg-[#06C755] hover:bg-[#05b34c] text-white text-xs font-black shrink-0 active:scale-95 transition-all cursor-pointer"
                >
                  LINE連携
                </button>
              )}
            </div>
          </section>
        ) : null}

        {/* ━━━ 🔍 検索・表示切替・ポジションフィルタ ━━━ */}
        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            {/* 検索ボックス */}
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="背番号・名前・コール名・得意タグで検索..."
                className="w-full pl-9 pr-8 py-2.5 rounded-2xl bg-card border border-border text-xs font-bold text-foreground shadow-xs focus:outline-hidden focus:ring-2 focus:ring-primary/40"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-muted-foreground hover:text-foreground"
                  aria-label="検索クリア"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* 表示モード切替（カード / リスト） */}
            <div className="flex items-center gap-0.5 bg-muted p-1 rounded-2xl border border-border shrink-0">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                className={`p-2 rounded-xl transition-all active:scale-95 flex items-center gap-1 text-xs cursor-pointer ${
                  viewMode === "grid"
                    ? "bg-card text-foreground shadow-sm border border-border font-black"
                    : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                }`}
                title="カード表示"
              >
                <IdCard className={`w-4 h-4 ${viewMode === "grid" ? "text-primary" : ""}`} />
                <span className="hidden min-[390px]:inline text-[11px]">カード</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className={`p-2 rounded-xl transition-all active:scale-95 flex items-center gap-1 text-xs cursor-pointer ${
                  viewMode === "list"
                    ? "bg-card text-foreground shadow-sm border border-border font-black"
                    : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                }`}
                title="リスト表示"
              >
                <List className={`w-4 h-4 ${viewMode === "list" ? "text-primary" : ""}`} />
                <span className="hidden min-[390px]:inline text-[11px]">リスト</span>
              </button>
            </div>
          </div>

          {/* ポジションカテゴリピル */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
            {filterTabs.map((tab) => {
              const isSelected = selectedCategory === tab;
              const count =
                tab === "すべて"
                  ? players.length
                  : tab === "ケア・休部"
                  ? rosterStatusCounts.careOrLeaveCount
                  : categoryCounts[tab];

              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setSelectedCategory(tab)}
                  className={`px-3 py-1.5 rounded-full text-xs whitespace-nowrap transition-all active:scale-95 flex items-center gap-1.5 shrink-0 cursor-pointer ${
                    isSelected
                      ? "bg-primary/12 text-primary border border-primary/35 font-black shadow-2xs"
                      : "bg-card text-muted-foreground border border-border hover:text-foreground hover:bg-muted/50 font-bold"
                  }`}
                >
                  {tab === "ケア・休部" ? (
                    <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-amber-500" />
                  ) : tab !== "すべて" ? (
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${CATEGORY_STYLES[tab].dot}`} />
                  ) : null}
                  <span>{tab}</span>
                  <span
                    className={`text-[10px] tabular-nums px-1.5 py-0.2 rounded-full ${
                      isSelected ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* ━━━ ⚾ 選手一覧エリア ━━━ */}
        {isLoading && !loadError ? (
          <div className="rounded-2xl border border-border bg-card p-12 flex flex-col items-center justify-center gap-2.5 shadow-xs">
            <Loader2 className="w-7 h-7 animate-spin text-primary" />
            <p className="text-xs font-bold text-muted-foreground">選手名鑑を読み込み中...</p>
          </div>
        ) : players.length === 0 && loadError ? (
          <LiffDataLoadErrorCard
            title="選手名鑑データを読み込めませんでした"
            onRetry={() => void loadPlayers(true)}
            isRetrying={isLoading}
          />
        ) : filteredPlayers.length === 0 ? (
          <EmptyState
            icon={Users}
            title={players.length === 0 ? "登録選手がいません" : "該当する選手がいません"}
            description={
              players.length === 0
                ? canManagePlayers
                  ? "1名ずつの詳細登録または名簿テキストからの一括登録で選手を追加できます"
                  : "選手が登録されるとここに一覧表示されます"
                : "別の絞り込み条件やキーワードをお試しください"
            }
            action={
              players.length === 0 && canManagePlayers ? (
                <button
                  type="button"
                  onClick={() => setIsAddPlayerModalOpen(true)}
                  className="px-4 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black inline-flex items-center gap-1.5 shadow-xs active:scale-95 transition-all cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>選手を登録する（1名／一括）</span>
                </button>
              ) : undefined
            }
          />
        ) : viewMode === "grid" ? (
          /* 🎴 案A：パノラマ・トレーディングカード 1列表示 */
          <div className="space-y-3.5">
            {filteredPlayers.map((player) => {
              const posMeta = resolvePositionMeta(player.primaryPosition);
              const style = CATEGORY_STYLES[posMeta.category];
              const condStatus = normalizePlayerConditionStatus(player.conditionStatus);
              const condMeta = PLAYER_CONDITION_META[condStatus];
              const isOnLeave = condStatus === "on_leave";
              const numStr = cleanUniformNumber(player.uniformNumber);
              const tbLabel = formatThrowsBats(player.throws, player.bats);
              const initial = player.name.replace(/\s+/g, "").slice(0, 1) || "選";
              const mainGames = player.positionCounts?.[0]?.games ?? 0;
              const subLabelsShort = player.subPositions
                .map((sp) => resolvePositionMeta(sp).shortLabel)
                .filter(Boolean);
              const pDetails = player.profileDetails;
              const hasCustomActionBg = Boolean(pDetails?.actionImageUrl);
              const effectiveActionBgUrl =
                pDetails?.actionImageUrl ||
                resolveDefaultPlayerActionBg(player.primaryPosition);
              const styleTagList = (pDetails?.playStyleTags || [])
                .map((tid) => PLAY_STYLE_TAG_MAP[tid])
                .filter(Boolean);

              const bodySpecText = player.height
                ? `${player.height}cm${player.weight ? `/${player.weight}kg` : ""}`
                : null;
              const metaRightParts: string[] = [];
              if (tbLabel) metaRightParts.push(tbLabel);
              if (bodySpecText) {
                metaRightParts.push(bodySpecText);
              } else if (mainGames > 0) {
                metaRightParts.push(`出場${player.totalPositionGames || mainGames}試`);
              }
              const metaRightText =
                metaRightParts.length > 0 ? metaRightParts.join(" · ") : "投打未設定";

              const physicalItems: Array<{ label: string; value: string; highlight?: boolean }> = [];
              if (pDetails?.maxVelocityKmh) {
                physicalItems.push({
                  label: "球速",
                  value: `${pDetails.maxVelocityKmh}km/h`,
                  highlight: true,
                });
              }
              if (pDetails?.dash50mSec) {
                physicalItems.push({
                  label: "50m走",
                  value: `${pDetails.dash50mSec}秒`,
                });
              }
              if (pDetails?.longTossM) {
                physicalItems.push({
                  label: "遠投",
                  value: `${pDetails.longTossM}m`,
                });
              }

              return (
                <button
                  key={player.id}
                  type="button"
                  onClick={() => setSelectedPlayerId(player.id)}
                  className={`group relative w-full rounded-2xl border bg-card shadow-xs overflow-hidden text-left flex flex-col transition-all active:scale-[0.99] focus:outline-hidden cursor-pointer ${
                    isOnLeave
                      ? "border-slate-300 dark:border-slate-700 opacity-85 hover:opacity-100"
                      : player.isSelf || player.isLinkedChild
                      ? "border-primary/50 hover:border-primary"
                      : "border-border hover:border-primary/50"
                  }`}
                >
                  {/* A-3 上帯ダークキャップ（背番号・主将・本人/お子様・学年 ｜ ケア状態・守備位置バッジ） */}
                  <div
                    className={`w-full px-3 py-1.5 bg-[#0f172a] text-slate-50 border-b-[3px] flex items-center justify-between gap-2 ${
                      condStatus === "on_leave"
                        ? "border-slate-400"
                        : condStatus === "rehab"
                        ? "border-rose-500"
                        : condStatus === "restricted"
                        ? "border-amber-500"
                        : style.capBorder
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                      <span
                        className={`px-2 py-0.5 rounded text-xs font-black tracking-tight tabular-nums leading-none shrink-0 ${
                          isOnLeave
                            ? "bg-slate-600 text-white"
                            : "bg-primary text-primary-foreground"
                        }`}
                      >
                        #{numStr}
                      </span>
                      {player.isCaptain && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-black flex items-center gap-0.5 leading-none shrink-0">
                          <Crown className="w-2.5 h-2.5 fill-current" />
                          <span>主将</span>
                        </span>
                      )}
                      {player.isSelf ? (
                        <span className="px-1.5 py-0.5 rounded bg-white text-slate-950 text-[10px] font-black leading-none shrink-0">
                          本人
                        </span>
                      ) : player.isLinkedChild ? (
                        <span className="px-1.5 py-0.5 rounded bg-teal-400 text-slate-950 text-[10px] font-black leading-none shrink-0">
                          お子様
                        </span>
                      ) : null}
                      {pDetails?.gradeOrAge && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 border border-slate-700 text-[10px] font-black leading-none shrink-0">
                          {pDetails.gradeOrAge}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {condStatus !== "active" && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-black leading-none whitespace-nowrap ${condMeta.solidBadgeClass}`}
                        >
                          {condMeta.compactBadgeText}
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded text-[10.5px] font-black tabular-nums leading-none whitespace-nowrap ${style.capPill}`}
                      >
                        {posMeta.shortLabel}
                        {mainGames > 0 ? `(${mainGames})` : ""}
                      </span>
                    </div>
                  </div>

                  {/* 純白ボディ：横長パノラマ背景フォト染み込み ＋ 丸枠正面写真 ＋ 選手情報 ＋ 3列成績プレート */}
                  <div className="relative bg-card w-full overflow-hidden">
                    <div
                      aria-hidden="true"
                      style={PLAYER_ACTION_PHOTO_MELT_STYLE}
                      className="absolute inset-x-0 top-0 h-[116px] sm:h-[132px] pointer-events-none select-none overflow-hidden"
                    >
                      <img
                        src={effectiveActionBgUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className={`w-full h-full object-cover object-center group-hover:scale-105 transition-transform duration-300 ${
                          isOnLeave ? "grayscale-[45%] opacity-80" : ""
                        }`}
                      />
                      {!hasCustomActionBg && numStr !== "--" && (
                        <span className="absolute right-3 top-1 text-[68px] sm:text-[76px] font-black italic tracking-tighter leading-none text-white/[0.28] tabular-nums group-hover:scale-105 transition-transform duration-300">
                          {numStr}
                        </span>
                      )}
                    </div>

                    <div className="relative z-10 px-3.5 pb-3.5 pt-[60px] sm:pt-[72px] space-y-2.5">
                      {/* 丸写真 ＋ 氏名・コール・ポジションコード・投打/体格 */}
                      <div className="flex items-end gap-3">
                        <Avatar
                          className={`h-[74px] w-[74px] sm:h-20 sm:w-20 border-[3.5px] border-card bg-card shadow-sm ring-2 shrink-0 ${
                            isOnLeave ? "ring-slate-400/40 grayscale-[35%]" : style.ring
                          }`}
                        >
                          {player.profileImageUrl && (
                            <AvatarImage
                              src={player.profileImageUrl}
                              alt={player.name}
                              className="object-cover"
                            />
                          )}
                          <AvatarFallback
                            className={`font-black text-2xl ${
                              isOnLeave
                                ? "bg-slate-500 text-white"
                                : "bg-primary text-primary-foreground"
                            }`}
                          >
                            {initial}
                          </AvatarFallback>
                        </Avatar>

                        <div className="flex-1 min-w-0 pb-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[11px] font-bold text-muted-foreground tracking-wider truncate min-h-[16px]">
                              {player.nickname
                                ? `コール: ${player.nickname}`
                                : player.nameKana || ""}
                            </p>
                            <span
                              className={`text-[11px] font-black tracking-widest uppercase shrink-0 ${style.codeText}`}
                            >
                              {posMeta.code}
                            </span>
                          </div>

                          <div className="flex items-baseline justify-between gap-2 mt-0.5 flex-wrap">
                            <h3 className="text-base sm:text-lg font-black text-foreground tracking-tight leading-snug truncate">
                              {player.name}
                            </h3>
                            <span className="text-[11px] font-bold text-muted-foreground tabular-nums shrink-0">
                              {metaRightText}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* コンディション期間・指導者メモ帯（該当者のみ） */}
                      {condStatus !== "active" &&
                      (player.activeConditionPeriod || (canManagePlayers && player.conditionNote)) ? (
                        <div
                          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-[11px] font-bold ${
                            condStatus === "rehab"
                              ? "bg-rose-500/10 border-rose-500/35 text-rose-800 dark:text-rose-200"
                              : condStatus === "restricted"
                              ? "bg-amber-500/12 border-amber-500/35 text-amber-900 dark:text-amber-200"
                              : "bg-muted border-border text-foreground"
                          }`}
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            {canManagePlayers && player.conditionNote ? (
                              <>
                                <Lock className="w-3 h-3 shrink-0 opacity-80" />
                                <span className="truncate">{player.conditionNote}</span>
                              </>
                            ) : (
                              <span className="truncate">{condMeta.badgeText}</span>
                            )}
                          </div>
                          {player.activeConditionPeriod && (
                            <span className="tabular-nums font-black shrink-0">
                              {formatConditionPeriodRange(
                                player.activeConditionPeriod.startDate,
                                player.activeConditionPeriod.endDate,
                                { compact: true }
                              )}
                            </span>
                          )}
                        </div>
                      ) : condStatus === "active" && player.upcomingConditionPeriod ? (
                        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-amber-500/12 border border-amber-500/35 text-amber-900 dark:text-amber-200 text-[11px] font-black tabular-nums">
                          <span className="truncate">
                            予定 {PLAYER_CONDITION_META[player.upcomingConditionPeriod.status].mark}{" "}
                            {PLAYER_CONDITION_META[player.upcomingConditionPeriod.status].badgeText}
                          </span>
                          <span className="shrink-0">
                            {formatConditionPeriodRange(
                              player.upcomingConditionPeriod.startDate,
                              player.upcomingConditionPeriod.endDate,
                              { compact: true }
                            )}
                          </span>
                        </div>
                      ) : null}

                      {/* 通常在籍時でも指導者・管理者限定メモがある場合の1行プレビュー */}
                      {condStatus === "active" && canManagePlayers && player.conditionNote && (
                        <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-muted border border-border text-[11px] font-bold text-foreground truncate">
                          <Lock className="w-3 h-3 text-muted-foreground shrink-0" />
                          <span className="truncate">{player.conditionNote}</span>
                        </div>
                      )}

                      {/* 得意プレータグ（最大3つ全表示）＋ サブ守備位置 */}
                      {(styleTagList.length > 0 || subLabelsShort.length > 0) && (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {styleTagList.map((tg) => (
                            <span
                              key={`${player.id}-tag-${tg.id}`}
                              className="px-2 py-0.5 rounded-md bg-primary/10 text-primary border border-primary/25 text-[11px] font-black leading-tight"
                            >
                              {tg.emoji} {tg.shortLabel}
                            </span>
                          ))}
                          {subLabelsShort.length > 0 && (
                            <span className="px-2 py-0.5 rounded-md bg-muted border border-border text-[11px] font-bold text-muted-foreground leading-tight">
                              サブ: {subLabelsShort.join("・")}
                            </span>
                          )}
                        </div>
                      )}

                      {/* 今季の目標（1列表示ならではのハイライト帯） */}
                      {pDetails?.seasonGoal && (
                        <div className="px-2.5 py-1.5 rounded-xl bg-muted/70 border border-border flex items-center gap-1.5 text-xs font-bold text-foreground">
                          <Flame className="w-3.5 h-3.5 text-primary shrink-0" />
                          <span className="truncate">{pDetails.seasonGoal}</span>
                        </div>
                      )}

                      {/* 3列ソリッド成績プレート（投手 / 野手 / フィジカル計測 / 詳細導線） */}
                      {posMeta.category === "投手" && player.pitching ? (
                        <div className="grid grid-cols-3 gap-1.5">
                          <div className="rounded-xl bg-muted border border-border py-2 px-2 text-center">
                            <span className="text-[10.5px] font-bold text-muted-foreground block">
                              投球回
                            </span>
                            <span className="text-sm font-black text-foreground tabular-nums leading-tight mt-0.5 block">
                              {player.pitching.inningsText}
                              <span className="text-[10.5px] font-bold ml-0.5">回</span>
                            </span>
                          </div>
                          <div className="rounded-xl bg-muted border border-border py-2 px-2 text-center">
                            <span className="text-[10.5px] font-bold text-muted-foreground block">
                              奪三振
                            </span>
                            <span className="text-sm font-black text-primary tabular-nums leading-tight mt-0.5 block">
                              {player.pitching.strikeouts}
                            </span>
                          </div>
                          <div className="rounded-xl bg-muted border border-border py-2 px-2 text-center">
                            <span className="text-[10.5px] font-bold text-muted-foreground block">
                              {pDetails?.maxVelocityKmh ? "最速" : "被安打"}
                            </span>
                            <span className="text-sm font-black text-foreground tabular-nums leading-tight mt-0.5 block">
                              {pDetails?.maxVelocityKmh ? (
                                <>
                                  {pDetails.maxVelocityKmh}
                                  <span className="text-[10px] font-bold ml-0.5">km/h</span>
                                </>
                              ) : (
                                player.pitching.hitsAllowed
                              )}
                            </span>
                          </div>
                        </div>
                      ) : player.batting ? (
                        <div className="grid grid-cols-3 gap-1.5">
                          <div className="rounded-xl bg-muted border border-border py-2 px-2 text-center">
                            <span className="text-[10.5px] font-bold text-muted-foreground block">
                              打率
                            </span>
                            <span className="text-sm font-black text-primary tabular-nums leading-tight mt-0.5 block">
                              {player.batting.avg}
                            </span>
                          </div>
                          <div className="rounded-xl bg-muted border border-border py-2 px-2 text-center">
                            <span className="text-[10.5px] font-bold text-muted-foreground block">
                              安打
                            </span>
                            <span className="text-sm font-black text-foreground tabular-nums leading-tight mt-0.5 block">
                              {player.batting.hits}
                            </span>
                          </div>
                          <div className="rounded-xl bg-muted border border-border py-2 px-2 text-center">
                            <span className="text-[10.5px] font-bold text-muted-foreground block">
                              {player.batting.hr > 0
                                ? "本塁打"
                                : player.batting.walks > 0
                                ? "四死球"
                                : "打席"}
                            </span>
                            <span className="text-sm font-black text-foreground tabular-nums leading-tight mt-0.5 block">
                              {player.batting.hr > 0
                                ? player.batting.hr
                                : player.batting.walks > 0
                                ? player.batting.walks
                                : player.batting.pa}
                            </span>
                          </div>
                        </div>
                      ) : physicalItems.length > 0 ? (
                        <div
                          className={`grid gap-1.5 ${
                            physicalItems.length === 1
                              ? "grid-cols-1"
                              : physicalItems.length === 2
                              ? "grid-cols-2"
                              : "grid-cols-3"
                          }`}
                        >
                          {physicalItems.map((item) => (
                            <div
                              key={`${player.id}-phys-${item.label}`}
                              className="rounded-xl bg-muted border border-border py-2 px-2 text-center"
                            >
                              <span className="text-[10.5px] font-bold text-muted-foreground block">
                                {item.label}
                              </span>
                              <span
                                className={`text-sm font-black tabular-nums leading-tight mt-0.5 block ${
                                  item.highlight ? "text-primary" : "text-foreground"
                                }`}
                              >
                                {item.value}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="px-3 py-2 rounded-xl bg-muted/60 border border-border flex items-center justify-between text-xs text-muted-foreground font-bold">
                          <span>詳細・プロフィール・成長記録</span>
                          <ChevronRight className="w-3.5 h-3.5 text-primary shrink-0" />
                        </div>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          /* 📋 リスト表示（1列コンパクト名鑑） */
          <div className="space-y-2">
            {filteredPlayers.map((player) => {
              const posMeta = resolvePositionMeta(player.primaryPosition);
              const style = CATEGORY_STYLES[posMeta.category];
              const condStatus = normalizePlayerConditionStatus(player.conditionStatus);
              const condMeta = PLAYER_CONDITION_META[condStatus];
              const isOnLeave = condStatus === "on_leave";
              const numStr = cleanUniformNumber(player.uniformNumber);
              const tbLabel = formatThrowsBats(player.throws, player.bats);
              const initial = player.name.replace(/\s+/g, "").slice(0, 1) || "選";
              const mainGames = player.positionCounts?.[0]?.games ?? 0;
              const subLabelsShort = player.subPositions
                .map((sp) => resolvePositionMeta(sp).shortLabel)
                .filter(Boolean);
              const pDetails = player.profileDetails;
              const styleTagList = (pDetails?.playStyleTags || [])
                .map((tid) => PLAY_STYLE_TAG_MAP[tid])
                .filter(Boolean);

              return (
                <button
                  key={player.id}
                  type="button"
                  onClick={() => setSelectedPlayerId(player.id)}
                  className={`w-full rounded-2xl border shadow-xs overflow-hidden flex items-stretch text-left transition-all active:scale-[0.99] ${
                    isOnLeave
                      ? "border-slate-300 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/40 opacity-85 hover:opacity-100"
                      : player.isSelf || player.isLinkedChild
                      ? "border-primary/50 bg-card hover:border-primary"
                      : "border-border bg-card hover:border-primary/40"
                  }`}
                >
                  <div
                    className={`w-1.5 shrink-0 ${
                      condStatus !== "active" ? condMeta.topAccentBarClass : style.barSolid
                    }`}
                  />

                  <div className="flex-1 p-3 flex items-center justify-between gap-2.5 sm:gap-3 min-w-0">
                    <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                      <div className="w-10 sm:w-11 text-center shrink-0">
                        <span className="text-lg font-black italic tracking-tighter tabular-nums text-foreground leading-none block">
                          #{numStr}
                        </span>
                        <span className="text-[9px] font-black text-muted-foreground uppercase tracking-wider">
                          {posMeta.code}
                        </span>
                      </div>

                      <Avatar
                        className={`h-14 w-14 sm:h-16 sm:w-16 border-2 border-card bg-card shadow-2xs ring-2 shrink-0 ${
                          isOnLeave ? "ring-slate-400/40 grayscale-[35%]" : style.ring
                        }`}
                      >
                        {player.profileImageUrl && (
                          <AvatarImage
                            src={player.profileImageUrl}
                            alt={player.name}
                            className="object-cover"
                          />
                        )}
                        <AvatarFallback
                          className={`font-black text-base ${
                            isOnLeave
                              ? "bg-slate-500/15 text-slate-600 dark:text-slate-300"
                              : "bg-primary/10 text-primary"
                          }`}
                        >
                          {initial}
                        </AvatarFallback>
                      </Avatar>

                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-sm font-black text-foreground truncate">
                            {player.name}
                          </span>
                          {player.nickname && (
                            <span className="px-1.5 py-0.2 rounded-md bg-muted border border-border text-[9.5px] font-black text-muted-foreground">
                              {player.nickname}
                            </span>
                          )}
                          {player.isCaptain && (
                            <span className="px-1.5 py-0.2 rounded-md bg-primary/10 text-primary border border-primary/25 text-[9.5px] font-black flex items-center gap-0.5">
                              <Crown className="w-2.5 h-2.5 fill-current" />
                              <span>主将</span>
                            </span>
                          )}
                          {player.isSelf ? (
                            <span className="px-1.5 py-0.2 rounded-md bg-primary text-primary-foreground text-[9.5px] font-black">
                              本人
                            </span>
                          ) : player.isLinkedChild ? (
                            <span className="px-1.5 py-0.2 rounded-md bg-teal-600 text-white text-[9.5px] font-black">
                              お子様
                            </span>
                          ) : null}
                          {condStatus !== "active" && (
                            <span
                              className={`px-2 py-0.2 rounded-md text-[10px] font-black ${condMeta.solidBadgeClass}`}
                            >
                              {condMeta.badgeText}
                            </span>
                          )}
                          {condStatus !== "active" && player.activeConditionPeriod && (
                            <span className="px-1.5 py-0.2 rounded-md bg-muted border border-border text-[9.5px] font-black text-foreground tabular-nums">
                              {formatConditionPeriodRange(
                                player.activeConditionPeriod.startDate,
                                player.activeConditionPeriod.endDate,
                                { compact: true }
                              )}
                            </span>
                          )}
                          {condStatus === "active" && player.upcomingConditionPeriod && (
                            <span className="px-1.5 py-0.2 rounded-md bg-muted border border-border text-[9.5px] font-black text-muted-foreground tabular-nums">
                              予定:{PLAYER_CONDITION_META[player.upcomingConditionPeriod.status].mark}
                              {formatConditionPeriodRange(
                                player.upcomingConditionPeriod.startDate,
                                player.upcomingConditionPeriod.endDate,
                                { compact: true }
                              )}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                          <span
                            className={`px-2 py-0.2 rounded-full border text-[10px] font-black tabular-nums ${style.pillSoft}`}
                          >
                            {posMeta.shortLabel}
                            {mainGames > 0 ? `(${mainGames})` : ""}
                          </span>
                          {styleTagList.slice(0, 2).map((tg) => (
                            <span
                              key={`list-${player.id}-${tg.id}`}
                              className="px-1.5 py-0.2 rounded-md bg-primary/10 text-primary border border-primary/25 text-[10px] font-black"
                            >
                              {tg.emoji}
                              {tg.shortLabel}
                            </span>
                          ))}
                          {styleTagList.length === 0 && subLabelsShort.length > 0 && (
                            <span className="px-1.5 py-0.2 rounded-md bg-muted/50 border border-border text-[10px] font-bold text-foreground truncate max-w-[140px]">
                              サブ:{subLabelsShort.join("・")}
                            </span>
                          )}
                          {tbLabel && (
                            <span className="text-[11px] font-bold text-muted-foreground">
                              {tbLabel}
                            </span>
                          )}
                          {pDetails?.gradeOrAge && (
                            <span className="text-[10.5px] font-black text-muted-foreground">
                              {pDetails.gradeOrAge}
                            </span>
                          )}
                        </div>
                        {canManagePlayers && player.conditionNote && (
                          <div className="flex items-center gap-1 mt-1 text-[10px] font-bold text-muted-foreground truncate">
                            <Lock className="w-2.5 h-2.5 shrink-0" />
                            <span className="truncate">{player.conditionNote}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {posMeta.category === "投手" && player.pitching ? (
                        <div className="text-right">
                          <span className="text-[9.5px] font-bold text-muted-foreground block">
                            奪三振
                          </span>
                          <span className="text-xs font-black text-primary tabular-nums">
                            {player.pitching.strikeouts}
                          </span>
                        </div>
                      ) : player.batting ? (
                        <div className="text-right">
                          <span className="text-[9.5px] font-bold text-muted-foreground block">
                            打率
                          </span>
                          <span className="text-xs font-black text-primary tabular-nums">
                            {player.batting.avg}
                          </span>
                        </div>
                      ) : null}
                      <ChevronRight className="w-4 h-4 text-muted-foreground" />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* ━━━ 📦 在籍外（卒団・退団）メンバー保管枠（指導者・管理者のみ表示） ━━━ */}
        {canManagePlayers && archivedPlayers.length > 0 && (
          <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
            <button
              type="button"
              onClick={() => setIsArchivedSectionOpen((prev) => !prev)}
              className="w-full px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] border-slate-500 flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-7 h-7 rounded-xl bg-slate-800 border border-slate-700 text-slate-300 flex items-center justify-center shrink-0">
                  <Archive className="w-3.5 h-3.5" />
                </span>
                <div className="min-w-0">
                  <span className="text-xs font-black text-white block truncate">
                    在籍外（卒団・退団）メンバー
                  </span>
                  <span className="text-[10px] font-bold text-slate-300 block truncate">
                    過去の試合記録・個人通算成績を保持したまま保管中
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-200 text-[10.5px] font-black tabular-nums">
                  {archivedPlayers.length}名
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-slate-300 transition-transform duration-200 ${
                    isArchivedSectionOpen ? "rotate-180" : ""
                  }`}
                />
              </div>
            </button>

            {isArchivedSectionOpen && (
              <div className="divide-y divide-border bg-card">
                {archivedPlayers.map((ap) => {
                  const num = cleanUniformNumber(ap.uniformNumber);
                  const pMeta = resolvePositionMeta(ap.primaryPosition);
                  return (
                    <div
                      key={`archived-${ap.id}`}
                      className="p-3 flex items-center justify-between gap-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="min-w-[38px] px-1.5 py-0.5 rounded-lg bg-muted border border-border text-xs font-black tabular-nums text-center text-muted-foreground shrink-0">
                          #{num}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs sm:text-sm font-black text-foreground truncate">
                              {ap.name}
                            </span>
                            <span className="px-1.5 py-0.2 rounded bg-muted text-muted-foreground text-[9.5px] font-black">
                              {pMeta.shortLabel}
                            </span>
                            {ap.hasMatchRecords && (
                              <span className="px-1.5 py-0.2 rounded bg-teal-500/12 text-teal-700 dark:text-teal-300 text-[9.5px] font-black">
                                戦績保護中
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isMutatingRoster}
                          onClick={() => void handleToggleArchivePlayer(ap, true)}
                          className="px-2.5 py-1.5 rounded-xl bg-primary/12 hover:bg-primary/20 text-primary border border-primary/30 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>現役に戻す</span>
                        </button>

                        {!ap.hasMatchRecords && (
                          <button
                            type="button"
                            disabled={isMutatingRoster}
                            onClick={() => void handlePermanentDeletePlayer(ap)}
                            className="p-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/25 cursor-pointer disabled:opacity-50"
                            title="試合記録がない誤登録データを完全削除"
                            aria-label="完全削除"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        <div className="h-8 w-full shrink-0 pointer-events-none select-none" aria-hidden="true" />
      </div>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          🌟 選手詳細スポットライトカード（モーダルシート）
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {selectedPlayer && (() => {
        const posMeta = resolvePositionMeta(selectedPlayer.primaryPosition);
        const catStyle = CATEGORY_STYLES[posMeta.category];
        const condStatus = normalizePlayerConditionStatus(selectedPlayer.conditionStatus);
        const isOnLeave = condStatus === "on_leave";
        const condMeta = PLAYER_CONDITION_META[condStatus];
        const numStr = cleanUniformNumber(selectedPlayer.uniformNumber);
        const tbLabel = formatThrowsBats(selectedPlayer.throws, selectedPlayer.bats) || "未設定";
        const initial = selectedPlayer.name.replace(/\s+/g, "").slice(0, 1) || "選";
        const posCounts = selectedPlayer.positionCounts || [];
        const subLabels = selectedPlayer.subPositions
          .map((sp) => resolvePositionMeta(sp).shortLabel)
          .filter(Boolean);

        const details = selectedPlayer.profileDetails
          ? parsePlayerProfileDetails(selectedPlayer.profileDetails)
          : EMPTY_PLAYER_PROFILE_DETAILS;
        const styleTagItems = details.playStyleTags
          .map((tid) => PLAY_STYLE_TAG_MAP[tid])
          .filter(Boolean);

        const regPrimaryMeta = selectedPlayer.registeredPrimaryPosition
          ? resolvePositionMeta(selectedPlayer.registeredPrimaryPosition)
          : null;
        const regSubLabels = (selectedPlayer.registeredSubPositions || [])
          .map((sp) => resolvePositionMeta(sp).shortLabel)
          .filter(Boolean);
        const hasRegisteredDesiredPositions =
          Boolean(regPrimaryMeta && selectedPlayer.registeredPrimaryPosition) ||
          regSubLabels.length > 0;

        const hasPhysicalBest =
          Boolean(details.maxVelocityKmh) ||
          Boolean(details.dash50mSec) ||
          Boolean(details.longTossM);

        const personalRows: Array<{ label: string; value: string; icon: "edu" | "heart" | "team" | "glove" | "bat" | "music" }> = [];
        if (details.baseballHistory) {
          personalRows.push({ label: "球歴・野球歴", value: details.baseballHistory, icon: "edu" });
        }
        if (details.admiredPlayer) {
          personalRows.push({ label: "憧れの選手", value: details.admiredPlayer, icon: "heart" });
        }
        if (details.favoriteTeam) {
          personalRows.push({ label: "好きな球団", value: details.favoriteTeam, icon: "team" });
        }
        if (details.gloveGear) {
          personalRows.push({ label: "愛用グラブ", value: details.gloveGear, icon: "glove" });
        }
        if (details.batGear) {
          personalRows.push({ label: "愛用バット", value: details.batGear, icon: "bat" });
        }
        if (details.walkUpSong) {
          personalRows.push({ label: "登場曲・テーマ曲", value: details.walkUpSong, icon: "music" });
        }

        const canEditThisPlayer = Boolean(selectedPlayer.canEditProfile || canManagePlayers);
        const canClaimThisPlayer =
          !canEditThisPlayer &&
          canClaimSelfPlayer &&
          !selectedPlayer.hasLinkedUser;

        const bodySpecText = selectedPlayer.height
          ? `${selectedPlayer.height}cm${selectedPlayer.weight ? ` / ${selectedPlayer.weight}kg` : ""}`
          : selectedPlayer.weight
          ? `${selectedPlayer.weight}kg`
          : "--";

        const hasCustomModalActionBg = Boolean(details.actionImageUrl);
        const effectiveModalActionBgUrl =
          details.actionImageUrl ||
          resolveDefaultPlayerActionBg(selectedPlayer.primaryPosition);

        if (typeof document === "undefined") return null;

        return createPortal(
          <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 animate-in fade-in duration-150">
            <div
              className="absolute inset-0"
              onClick={() => setSelectedPlayerId(null)}
            />

            <div className="relative z-10 w-full max-w-md rounded-2xl border border-border bg-card shadow-xl overflow-hidden max-h-[88dvh] flex flex-col animate-in zoom-in-95 duration-200">
              {/* 選手詳細モーダル 固定ヘッダー（A-3 上帯ダークキャップ × 上部背景フォト染み込み） */}
              <div className="shrink-0 bg-card border-b border-border">
                {/* A-3 上帯ダークキャップ（前後選手切替ピル ＋ 閉じるボタン） */}
                <div
                  className={`px-3.5 py-2 bg-[#0f172a] text-slate-50 border-b-[3px] flex items-center justify-between gap-2 ${
                    condStatus === "on_leave"
                      ? "border-slate-400"
                      : condStatus === "rehab"
                      ? "border-rose-500"
                      : condStatus === "restricted"
                      ? "border-amber-500"
                      : catStyle.capBorder
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="inline-flex items-center rounded-full bg-slate-800 border border-slate-700 p-0.5 shadow-2xs">
                      <button
                        type="button"
                        disabled={!prevPlayer}
                        onClick={() => prevPlayer && setSelectedPlayerId(prevPlayer.id)}
                        className="w-7 h-7 rounded-full flex items-center justify-center text-slate-100 disabled:opacity-30 hover:bg-slate-700 active:scale-90 transition-all cursor-pointer"
                        aria-label="前の選手"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="px-2 text-[11px] font-black tabular-nums text-white">
                        {selectedIndex + 1}/{filteredPlayers.length}
                      </span>
                      <button
                        type="button"
                        disabled={!nextPlayer}
                        onClick={() => nextPlayer && setSelectedPlayerId(nextPlayer.id)}
                        className="w-7 h-7 rounded-full flex items-center justify-center text-slate-100 disabled:opacity-30 hover:bg-slate-700 active:scale-90 transition-all cursor-pointer"
                        aria-label="次の選手"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                    <span className="text-[10.5px] font-black text-slate-300 truncate">
                      選手名鑑カード
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSelectedPlayerId(null)}
                    className="w-8 h-8 rounded-full bg-slate-800 border border-slate-700 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center active:scale-90 transition-all shadow-2xs cursor-pointer shrink-0"
                    aria-label="閉じる"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* 純白ボディ：上部背景フォト染み込み ＋ 丸枠正面写真 ＋ 操作ボタン ＋ 選手名・属性 */}
                <div className="relative bg-card overflow-hidden">
                  <div
                    aria-hidden="true"
                    style={PLAYER_ACTION_PHOTO_MELT_STYLE}
                    className="absolute inset-x-0 top-0 h-40 sm:h-48 pointer-events-none select-none overflow-hidden"
                  >
                    <img
                      src={effectiveModalActionBgUrl}
                      alt=""
                      decoding="async"
                      className={`w-full h-full object-cover object-center ${
                        isOnLeave ? "grayscale-[45%] opacity-75" : ""
                      }`}
                    />
                    {!hasCustomModalActionBg && numStr !== "--" && (
                      <span className="absolute right-3 top-2.5 text-[88px] font-black tracking-tighter leading-none text-white/[0.26] tabular-nums">
                        {numStr}
                      </span>
                    )}
                  </div>

                  <div className="relative z-10 px-4 pb-3 pt-[76px] sm:pt-[96px] space-y-2">
                    <div className="flex items-end justify-between gap-2">
                      {canEditThisPlayer ? (
                        <div className="relative group/avatar shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              if (selectedPlayer.profileImageUrl) {
                                setIsPortraitZoomOpen(true);
                              } else {
                                openPhotoModal(selectedPlayer.id, "portrait");
                              }
                            }}
                            className="block rounded-full cursor-pointer active:scale-95 transition-transform focus:outline-hidden"
                            title={
                              selectedPlayer.profileImageUrl
                                ? "タップして正面写真を拡大表示"
                                : "正面写真を撮影・変更"
                            }
                          >
                            <Avatar
                              className={`h-24 w-24 sm:h-28 sm:w-28 border-4 border-card bg-card shadow-sm ring-2 ${
                                isOnLeave ? "ring-slate-400/40 grayscale-[35%]" : catStyle.ring
                              }`}
                            >
                              {selectedPlayer.profileImageUrl && (
                                <AvatarImage
                                  src={selectedPlayer.profileImageUrl}
                                  alt={selectedPlayer.name}
                                  className="object-cover"
                                />
                              )}
                              <AvatarFallback
                                className={`font-black text-3xl ${
                                  isOnLeave
                                    ? "bg-slate-500 text-white"
                                    : "bg-primary text-primary-foreground"
                                }`}
                              >
                                {initial}
                              </AvatarFallback>
                            </Avatar>
                          </button>
                          <button
                            type="button"
                            onClick={() => openPhotoModal(selectedPlayer.id, "portrait")}
                            className="absolute -bottom-0.5 -right-0.5 w-8 h-8 rounded-full bg-primary text-primary-foreground border-2 border-card flex items-center justify-center shadow-xs hover:scale-110 active:scale-95 transition-transform cursor-pointer"
                            title="正面写真を撮影・変更"
                            aria-label="正面写真を撮影・変更"
                          >
                            <Camera className="w-4 h-4" />
                          </button>
                        </div>
                      ) : selectedPlayer.profileImageUrl ? (
                        <button
                          type="button"
                          onClick={() => setIsPortraitZoomOpen(true)}
                          className="relative group/avatar shrink-0 cursor-pointer active:scale-95 transition-transform focus:outline-hidden"
                          title="タップして正面写真を拡大表示"
                        >
                          <Avatar
                            className={`h-24 w-24 sm:h-28 sm:w-28 border-4 border-card bg-card shadow-sm ring-2 ${
                              isOnLeave ? "ring-slate-400/40 grayscale-[35%]" : catStyle.ring
                            }`}
                          >
                            <AvatarImage
                              src={selectedPlayer.profileImageUrl}
                              alt={selectedPlayer.name}
                              className="object-cover"
                            />
                            <AvatarFallback
                              className={`font-black text-3xl ${
                                isOnLeave
                                  ? "bg-slate-500 text-white"
                                  : "bg-primary text-primary-foreground"
                              }`}
                            >
                              {initial}
                            </AvatarFallback>
                          </Avatar>
                          <span className="absolute -bottom-0.5 -right-0.5 w-7 h-7 rounded-full bg-[#0f172a] text-white border-2 border-card flex items-center justify-center shadow-xs group-hover/avatar:scale-110 transition-transform">
                            <ZoomIn className="w-3.5 h-3.5" />
                          </span>
                        </button>
                      ) : (
                        <div className="relative shrink-0">
                          <Avatar
                            className={`h-24 w-24 sm:h-28 sm:w-28 border-4 border-card bg-card shadow-sm ring-2 ${
                              isOnLeave ? "ring-slate-400/40 grayscale-[35%]" : catStyle.ring
                            }`}
                          >
                            <AvatarFallback
                              className={`font-black text-3xl ${
                                isOnLeave
                                  ? "bg-slate-500 text-white"
                                  : "bg-primary text-primary-foreground"
                              }`}
                            >
                              {initial}
                            </AvatarFallback>
                          </Avatar>
                        </div>
                      )}

                      {canEditThisPlayer ? (
                        <div className="flex items-center gap-1 flex-wrap justify-end pb-0.5">
                          <button
                            type="button"
                            onClick={() => openPhotoModal(selectedPlayer.id, "portrait")}
                            className="px-2 py-1 rounded-xl bg-card hover:bg-muted border border-border text-[10.5px] font-black text-foreground flex items-center gap-1 shrink-0 shadow-2xs active:scale-95 transition-all cursor-pointer"
                          >
                            <Camera className="w-3 h-3 text-teal-600 dark:text-teal-400" />
                            <span>正面</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openPhotoModal(selectedPlayer.id, "action")}
                            className="px-2 py-1 rounded-xl bg-card hover:bg-muted border border-border text-[10.5px] font-black text-foreground flex items-center gap-1 shrink-0 shadow-2xs active:scale-95 transition-all cursor-pointer"
                          >
                            <Sparkles className="w-3 h-3 text-amber-500" />
                            <span>{details.actionImageUrl ? "背景変更" : "背景写真"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingPlayerId(selectedPlayer.id)}
                            className="px-2.5 py-1 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-[10.5px] font-black flex items-center gap-1 shrink-0 active:scale-95 transition-all shadow-2xs cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" />
                            <span>名鑑編集</span>
                          </button>
                        </div>
                      ) : (
                        <span
                          className={`text-[10.5px] font-black tracking-wider uppercase pb-1 ${catStyle.codeText}`}
                        >
                          {posMeta.fullLabel}
                        </span>
                      )}
                    </div>

                    {/* 純白カード上の整理された属性バッジ＆氏名 */}
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded bg-primary text-primary-foreground text-xs font-black tabular-nums shadow-2xs">
                          #{numStr}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-black ${catStyle.pillSolid}`}
                        >
                          {posMeta.shortLabel}
                        </span>
                        {details.gradeOrAge && (
                          <span className="px-2 py-0.5 rounded-md bg-muted border border-border text-foreground text-[10.5px] font-black">
                            {details.gradeOrAge}
                          </span>
                        )}
                        {selectedPlayer.isCaptain && (
                          <span className="px-2 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-black flex items-center gap-1 shadow-2xs">
                            <Crown className="w-3 h-3 fill-current" />
                            <span>主将</span>
                          </span>
                        )}
                        {condStatus !== "active" && (
                          <span
                            className={`px-2 py-0.5 rounded text-[10.5px] font-black shadow-2xs ${condMeta.solidBadgeClass}`}
                          >
                            {condMeta.badgeText}
                          </span>
                        )}
                      </div>

                      <div className="min-w-0">
                        <h3 className="text-xl font-black tracking-tight text-foreground leading-snug truncate">
                          {selectedPlayer.name}
                        </h3>
                        {(selectedPlayer.nameKana || selectedPlayer.nickname) && (
                          <div className="flex items-center gap-2 flex-wrap mt-0.5">
                            {selectedPlayer.nameKana && (
                              <p className="text-[10.5px] font-bold text-muted-foreground tracking-wider">
                                {selectedPlayer.nameKana}
                              </p>
                            )}
                            {selectedPlayer.nickname && (
                              <span className="px-2 py-0.5 rounded-md bg-amber-500/12 border border-amber-500/30 text-[10.5px] font-black text-amber-700 dark:text-amber-300 flex items-center gap-1">
                                <Volume2 className="w-3 h-3" />
                                <span>コール: {selectedPlayer.nickname}</span>
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* スクロール可能な詳細ボディ */}
              <div className="p-4 pb-[max(env(safe-area-inset-bottom),20px)] space-y-3.5 overflow-y-auto flex-1">
                {/* ✏️ 本人・保護者・管理者向けダイレクトプロフィール編集バー */}
                {canEditThisPlayer ? (
                  <button
                    type="button"
                    onClick={() => setEditingPlayerId(selectedPlayer.id)}
                    className="w-full py-2.5 px-3.5 rounded-2xl bg-[#0f172a] hover:bg-slate-800 text-white border border-slate-800 shadow-2xs active:scale-[0.99] transition-all flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-7 h-7 rounded-xl bg-primary text-primary-foreground flex items-center justify-center shrink-0">
                        <Edit3 className="w-3.5 h-3.5" />
                      </span>
                      <div className="text-left min-w-0">
                        <span className="text-xs font-black block leading-tight">
                          {selectedPlayer.isSelf
                            ? "自分の選手プロフィールを入力・編集"
                            : selectedPlayer.isLinkedChild
                            ? "お子様の選手プロフィールを入力・編集"
                            : "この選手の名鑑プロフィールを編集"}
                        </span>
                        <span className="text-[10px] font-bold text-slate-300 block leading-tight mt-0.5 truncate">
                          目標・得意プレータグ・希望守備・愛用ギア・登場曲など
                        </span>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-[10.5px] font-black text-teal-300 shrink-0">
                      編集する
                    </span>
                  </button>
                ) : canClaimThisPlayer ? (
                  <div className="p-3 rounded-2xl bg-muted/45 border border-border space-y-2">
                    {confirmingClaimPlayerId === selectedPlayer.id ? (
                      <div className="space-y-2">
                        <p className="text-xs font-black text-foreground">
                          「#{numStr} {selectedPlayer.name}」をご自身の選手カードとして紐付けますか？
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isClaimingSelf}
                            onClick={() => setConfirmingClaimPlayerId(null)}
                            className="flex-1 py-2 rounded-xl bg-card border border-border text-xs font-black text-foreground cursor-pointer"
                          >
                            キャンセル
                          </button>
                          <button
                            type="button"
                            disabled={isClaimingSelf}
                            onClick={() => handleClaimSelfPlayer(selectedPlayer)}
                            className="flex-1 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-black flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60"
                          >
                            {isClaimingSelf ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Check className="w-3.5 h-3.5" />
                            )}
                            <span>紐付けて入力へ</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmingClaimPlayerId(selectedPlayer.id)}
                        className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <UserCheck className="w-4 h-4 text-primary shrink-0" />
                          <span className="text-xs font-black text-foreground">
                            ご本人の場合は紐付けて名鑑プロフィールを入力できます
                          </span>
                        </div>
                        <span className="px-2.5 py-1 rounded-xl bg-card border border-border text-[10.5px] font-black text-primary shrink-0">
                          本人紐付け
                        </span>
                      </button>
                    )}
                  </div>
                ) : null}

                {/* 🔥 今季の目標・意気込みバナー */}
                {details.seasonGoal && (
                  <div className="p-3.5 rounded-2xl bg-card border-2 border-primary/35 shadow-2xs space-y-1">
                    <div className="flex items-center gap-1.5 text-[10.5px] font-black text-primary tracking-wider">
                      <Flame className="w-3.5 h-3.5 fill-current" />
                      <span>今季の目標</span>
                    </div>
                    <p className="text-sm font-black text-foreground leading-snug">
                      「{details.seasonGoal}」
                    </p>
                  </div>
                )}

                {/* ⚡ プレースタイル・得意プレータグ */}
                {styleTagItems.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {styleTagItems.map((tag) => (
                      <span
                        key={`modal-tag-${tag.id}`}
                        className="px-2.5 py-1 rounded-xl bg-primary/12 text-primary border border-primary/30 text-xs font-black flex items-center gap-1 shadow-2xs"
                      >
                        <span>{tag.emoji}</span>
                        <span>{tag.label}</span>
                      </span>
                    ))}
                  </div>
                )}

                {/* 🩹 公開ステータス案内バナー（期間表示対応） */}
                {condStatus !== "active" && (
                  <div className={`p-3 rounded-2xl space-y-2 ${condMeta.bannerClass}`}>
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10.5px] font-black ${condMeta.solidBadgeClass}`}
                        >
                          {condMeta.badgeText}
                        </span>
                        {selectedPlayer.activeConditionPeriod && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-card border border-border text-[10.5px] font-black text-foreground tabular-nums">
                            <Calendar className="w-3 h-3 text-primary shrink-0" />
                            <span>
                              期間:{" "}
                              {formatConditionPeriodRange(
                                selectedPlayer.activeConditionPeriod.startDate,
                                selectedPlayer.activeConditionPeriod.endDate
                              )}
                            </span>
                          </span>
                        )}
                      </div>
                      {condStatus === "on_leave" && (
                        <span className="text-[10px] font-black text-muted-foreground">
                          期間中のみ本人・父母「休」／過去試合保護
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-bold leading-relaxed">
                      {condMeta.publicSummary}
                    </p>
                    {canManagePlayers && selectedPlayer.conditionNote && (
                      <div className="p-2.5 rounded-xl bg-card border border-border space-y-1">
                        <div className="flex items-center gap-1 text-[10px] font-black text-muted-foreground">
                          <Lock className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                          <span>指導者・管理者限定メモ（一般保護者には非表示）</span>
                        </div>
                        <p className="text-xs font-black text-foreground leading-relaxed">
                          {selectedPlayer.conditionNote}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* 📅 今後の予定期間がある場合の案内 */}
                {condStatus === "active" && selectedPlayer.upcomingConditionPeriod && (
                  <div className="p-3 rounded-2xl bg-muted/45 border border-border flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 text-xs font-black text-foreground">
                      <Calendar className="w-3.5 h-3.5 text-primary shrink-0" />
                      <span>
                        今後の登録期間:{" "}
                        {formatConditionPeriodRange(
                          selectedPlayer.upcomingConditionPeriod.startDate,
                          selectedPlayer.upcomingConditionPeriod.endDate
                        )}
                      </span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                        PLAYER_CONDITION_META[selectedPlayer.upcomingConditionPeriod.status]
                          .solidBadgeClass
                      }`}
                    >
                      {
                        PLAYER_CONDITION_META[selectedPlayer.upcomingConditionPeriod.status]
                          .badgeText
                      }
                    </span>
                  </div>
                )}

                {/* 通常時でも指導者限定メモが残っている場合の表示 */}
                {condStatus === "active" &&
                  canManagePlayers &&
                  selectedPlayer.conditionNote && (
                    <div className="p-3 rounded-2xl bg-muted/40 border border-border space-y-1">
                      <div className="flex items-center gap-1 text-[10px] font-black text-muted-foreground">
                        <Lock className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>指導者・管理者限定メモ（一般保護者には非表示）</span>
                      </div>
                      <p className="text-xs font-black text-foreground leading-relaxed">
                        {selectedPlayer.conditionNote}
                      </p>
                    </div>
                  )}

                {/* 🔒 指導者・管理者専用：在籍・コンディション＆期間設定パネル */}
                {canManagePlayers && (
                  <div className="rounded-2xl border border-border bg-card shadow-2xs overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setIsConditionEditorOpen((prev) => !prev)}
                      className="w-full px-3.5 py-2.5 bg-muted/45 hover:bg-muted/70 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-6 h-6 rounded-lg bg-[#0f172a] text-amber-300 flex items-center justify-center shrink-0">
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-black text-foreground">
                              在籍・休部／故障期間の設定
                            </span>
                            <span className="px-1.5 py-0.2 rounded bg-[#0f172a] text-slate-100 text-[9px] font-black">
                              指導者限定
                            </span>
                          </div>
                          <p className="text-[10px] font-bold text-muted-foreground truncate">
                            現在: {condMeta.label}
                            {selectedPlayer.activeConditionPeriod
                              ? `（${formatConditionPeriodRange(
                                  selectedPlayer.activeConditionPeriod.startDate,
                                  selectedPlayer.activeConditionPeriod.endDate,
                                  { compact: true }
                                )}）`
                              : "（期間指定・過去履歴管理）"}
                          </p>
                        </div>
                      </div>
                      <span className="px-2.5 py-1 rounded-xl bg-card border border-border text-[10.5px] font-black text-foreground shrink-0">
                        {isConditionEditorOpen ? "閉じる" : "変更"}
                      </span>
                    </button>

                    {isConditionEditorOpen && (
                      <div className="p-3.5 border-t border-border space-y-3.5 bg-card">
                        {editingPeriodId && (
                          <div className="px-3 py-2 rounded-xl bg-[#0f172a] text-slate-50 flex items-center justify-between gap-2">
                            <span className="text-[11px] font-black">
                              {editingPeriodId === "__new_history__"
                                ? "📅 過去・予定の休部／故障期間を追加中"
                                : "✏️ 登録済みの期間履歴を編集中"}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const todayKey = getTodayJstDateKey();
                                const activeP = selectedPlayer.activeConditionPeriod;
                                setEditingPeriodId(null);
                                setDraftConditionStatus(condStatus);
                                setDraftConditionNote(
                                  activeP?.privateNote ?? selectedPlayer.conditionNote ?? ""
                                );
                                setDraftStartDate(activeP?.startDate || todayKey);
                                setDraftIsEndUndecided(!activeP?.endDate);
                                setDraftEndDate(
                                  activeP?.endDate || shiftIsoDateKeyByMonths(todayKey, 1)
                                );
                              }}
                              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-black text-slate-100 cursor-pointer"
                            >
                              現在設定へ戻る
                            </button>
                          </div>
                        )}

                        <div className="grid grid-cols-2 gap-2">
                          {PLAYER_CONDITION_STATUS_ORDER.filter(
                            (stKey) => !editingPeriodId || stKey !== "active"
                          ).map((stKey) => {
                            const meta = PLAYER_CONDITION_META[stKey];
                            const isSelected = draftConditionStatus === stKey;
                            return (
                              <button
                                key={stKey}
                                type="button"
                                onClick={() => setDraftConditionStatus(stKey)}
                                className={`p-2.5 rounded-xl border text-left transition-all active:scale-[0.98] cursor-pointer ${
                                  isSelected
                                    ? "border-primary bg-primary/10 shadow-2xs"
                                    : "border-border bg-muted/30 hover:bg-muted/60"
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-black ${meta.solidBadgeClass}`}
                                  >
                                    {meta.badgeText}
                                  </span>
                                  {isSelected && (
                                    <Check className="w-3.5 h-3.5 text-primary shrink-0" />
                                  )}
                                </div>
                                <p className="text-[10px] font-bold text-muted-foreground mt-1.5 leading-snug">
                                  {meta.staffHint}
                                </p>
                              </button>
                            );
                          })}
                        </div>

                        {/* 📅 期間設定トレイ（休部・リハビリ・一部制限の選択時） */}
                        {draftConditionStatus !== "active" && (
                          <div className="p-3 rounded-2xl bg-[#eef2f6] dark:bg-slate-900 border border-border space-y-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-black text-foreground flex items-center gap-1.5">
                                <Calendar className="w-3.5 h-3.5 text-primary shrink-0" />
                                <span>対象期間（いつから〜いつまで）</span>
                              </span>
                              <span className="text-[9.5px] font-black text-muted-foreground">
                                期間外の過去試合は保護されます
                              </span>
                            </div>

                            {/* いつから（開始日） */}
                            <div className="space-y-1.5 p-2.5 rounded-xl bg-card border border-border">
                              <div className="flex items-center justify-between gap-2">
                                <label className="text-[11px] font-black text-foreground">
                                  いつから（開始日）
                                </label>
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => setDraftStartDate(getTodayJstDateKey())}
                                    className="px-2 py-0.5 rounded-md bg-muted hover:bg-muted/80 border border-border text-[9.5px] font-black text-foreground cursor-pointer"
                                  >
                                    今日
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const tk = getTodayJstDateKey();
                                      setDraftStartDate(`${tk.slice(0, 7)}-01`);
                                    }}
                                    className="px-2 py-0.5 rounded-md bg-muted hover:bg-muted/80 border border-border text-[9.5px] font-black text-foreground cursor-pointer"
                                  >
                                    今月1日
                                  </button>
                                </div>
                              </div>
                              <input
                                type="date"
                                value={draftStartDate}
                                onChange={(e) => setDraftStartDate(e.target.value)}
                                className="w-full h-10 px-3 rounded-xl bg-muted/35 border border-border text-xs font-black text-foreground tabular-nums focus:outline-hidden focus:ring-2 focus:ring-primary/40"
                              />
                            </div>

                            {/* いつまで（未定 or 日付指定） */}
                            <div className="space-y-2 p-2.5 rounded-xl bg-card border border-border">
                              <div className="flex items-center justify-between gap-2">
                                <label className="text-[11px] font-black text-foreground">
                                  いつまで（終了・復帰予定日）
                                </label>
                              </div>

                              <div className="grid grid-cols-2 gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setDraftIsEndUndecided(true)}
                                  className={`h-9 px-2.5 rounded-xl border text-xs font-black flex items-center justify-center gap-1 transition-all cursor-pointer ${
                                    draftIsEndUndecided
                                      ? "bg-[#0f172a] text-white border-[#0f172a] shadow-2xs"
                                      : "bg-muted/35 text-foreground border-border hover:bg-muted/70"
                                  }`}
                                >
                                  {draftIsEndUndecided && <Check className="w-3.5 h-3.5 shrink-0" />}
                                  <span>未定（復帰日未定）</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDraftIsEndUndecided(false);
                                    if (!draftEndDate || draftEndDate < draftStartDate) {
                                      setDraftEndDate(
                                        shiftIsoDateKeyByMonths(
                                          draftStartDate || getTodayJstDateKey(),
                                          1
                                        )
                                      );
                                    }
                                  }}
                                  className={`h-9 px-2.5 rounded-xl border text-xs font-black flex items-center justify-center gap-1 transition-all cursor-pointer ${
                                    !draftIsEndUndecided
                                      ? "bg-primary text-primary-foreground border-primary shadow-2xs"
                                      : "bg-muted/35 text-foreground border-border hover:bg-muted/70"
                                  }`}
                                >
                                  {!draftIsEndUndecided && (
                                    <Check className="w-3.5 h-3.5 shrink-0" />
                                  )}
                                  <span>日付を指定</span>
                                </button>
                              </div>

                              {draftIsEndUndecided ? (
                                <p className="text-[10.5px] font-bold text-muted-foreground bg-muted/40 border border-border rounded-lg px-2.5 py-1.5 leading-snug">
                                  終了日は「未定」として登録されます（復帰時に「出場可」へ戻すと前日までの履歴として自動保存されます）。
                                </p>
                              ) : (
                                <div className="space-y-1.5 pt-0.5">
                                  <input
                                    type="date"
                                    min={draftStartDate || undefined}
                                    value={draftEndDate}
                                    onChange={(e) => setDraftEndDate(e.target.value)}
                                    className="w-full h-10 px-3 rounded-xl bg-muted/35 border border-border text-xs font-black text-foreground tabular-nums focus:outline-hidden focus:ring-2 focus:ring-primary/40"
                                  />
                                  <div className="flex items-center gap-1 flex-wrap">
                                    {[
                                      {
                                        label: "+2週間",
                                        calc: () =>
                                          shiftIsoDateKeyByDays(
                                            draftStartDate || getTodayJstDateKey(),
                                            13
                                          ),
                                      },
                                      {
                                        label: "+1ヶ月",
                                        calc: () =>
                                          shiftIsoDateKeyByMonths(
                                            draftStartDate || getTodayJstDateKey(),
                                            1
                                          ),
                                      },
                                      {
                                        label: "+3ヶ月",
                                        calc: () =>
                                          shiftIsoDateKeyByMonths(
                                            draftStartDate || getTodayJstDateKey(),
                                            3
                                          ),
                                      },
                                      {
                                        label: "今月末",
                                        calc: () => {
                                          const base =
                                            normalizeIsoDateKey(draftStartDate) ||
                                            getTodayJstDateKey();
                                          const [yy, mm] = base
                                            .split("-")
                                            .map((v) => Number.parseInt(v, 10));
                                          const lastDay = new Date(
                                            Date.UTC(yy, mm, 0)
                                          ).getUTCDate();
                                          return `${String(yy).padStart(4, "0")}-${String(
                                            mm
                                          ).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
                                        },
                                      },
                                    ].map((chip) => (
                                      <button
                                        key={chip.label}
                                        type="button"
                                        onClick={() => setDraftEndDate(chip.calc())}
                                        className="px-2 py-0.5 rounded-md bg-muted hover:bg-muted/80 border border-border text-[9.5px] font-black text-foreground active:scale-95 transition-all cursor-pointer"
                                      >
                                        {chip.label}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>

                            <p className="text-[10px] font-bold text-muted-foreground leading-relaxed px-0.5">
                              {draftConditionStatus === "on_leave"
                                ? "💡 休部期間中は、本人および紐づく父母（お父さん・お母さん）の出欠も自動で「休」になり、開始日より前の過去試合の控え・出場記録には一切影響しません。"
                                : "💡 設定した故障・制限期間は個人成長レポートのタイムラインや月別推移・復帰戦バッジにも自動反映されます。"}
                            </p>
                          </div>
                        )}

                        {/* 🎉 現在休部・故障中から「通常（出場可）」へ復帰させる場合の案内 */}
                        {!editingPeriodId &&
                          draftConditionStatus === "active" &&
                          condStatus !== "active" &&
                          selectedPlayer.activeConditionPeriod && (
                            <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/35 space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-black text-emerald-800 dark:text-emerald-300">
                                  🎉 通常（出場可）への復帰日
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setDraftReturnDate(getTodayJstDateKey())}
                                  className="px-2 py-0.5 rounded-md bg-card border border-border text-[9.5px] font-black text-foreground cursor-pointer"
                                >
                                  今日にセット
                                </button>
                              </div>
                              <input
                                type="date"
                                value={draftReturnDate}
                                onChange={(e) => setDraftReturnDate(e.target.value)}
                                className="w-full h-9 px-3 rounded-xl bg-card border border-border text-xs font-black text-foreground tabular-nums"
                              />
                              <p className="text-[10px] font-bold text-muted-foreground leading-snug">
                                復帰日の前日（
                                {formatConditionPeriodRange(
                                  selectedPlayer.activeConditionPeriod.startDate,
                                  shiftIsoDateKeyByDays(
                                    normalizeIsoDateKey(draftReturnDate) || getTodayJstDateKey(),
                                    -1
                                  )
                                )}
                                ）までの期間履歴を残したまま通常出場に戻します。
                              </p>
                            </div>
                          )}

                        <div className="space-y-1.5">
                          <label className="text-[11px] font-black text-foreground flex items-center gap-1">
                            <Lock className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                            <span>補足メモ（指導者・管理者のみ閲覧可）</span>
                          </label>
                          <input
                            type="text"
                            maxLength={160}
                            value={draftConditionNote}
                            onChange={(e) => setDraftConditionNote(e.target.value)}
                            placeholder={PLAYER_CONDITION_META[draftConditionStatus].notePlaceholder}
                            className="w-full px-3 py-2 rounded-xl bg-muted/35 border border-border text-xs font-bold text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-2 focus:ring-primary/40"
                          />
                          {draftConditionStatus !== "active" && (
                            <div className="flex items-center gap-1 flex-wrap pt-0.5">
                              {CONDITION_NOTE_PRESETS[draftConditionStatus].map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => setDraftConditionNote(preset)}
                                  className="px-2 py-0.5 rounded-lg bg-muted hover:bg-muted/80 border border-border text-[10px] font-bold text-foreground active:scale-95 transition-all cursor-pointer"
                                >
                                  ＋{preset}
                                </button>
                              ))}
                            </div>
                          )}
                          <p className="text-[10px] font-bold text-muted-foreground flex items-center gap-1">
                            <ShieldAlert className="w-3 h-3 text-muted-foreground shrink-0" />
                            <span>
                              プライバシー保護のため、補足メモは一般保護者・選手には表示されません
                            </span>
                          </p>
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-1">
                          <button
                            type="button"
                            disabled={isSavingCondition}
                            onClick={() => {
                              const todayKey = getTodayJstDateKey();
                              const activeP = selectedPlayer.activeConditionPeriod;
                              setEditingPeriodId(null);
                              setDraftConditionStatus(condStatus);
                              setDraftConditionNote(
                                activeP?.privateNote ?? selectedPlayer.conditionNote ?? ""
                              );
                              setDraftStartDate(activeP?.startDate || todayKey);
                              setDraftIsEndUndecided(!activeP?.endDate);
                              setDraftEndDate(
                                activeP?.endDate || shiftIsoDateKeyByMonths(todayKey, 1)
                              );
                              setIsConditionEditorOpen(false);
                            }}
                            className="px-3 py-2 rounded-xl bg-muted hover:bg-muted/80 border border-border text-xs font-black text-foreground cursor-pointer"
                          >
                            キャンセル
                          </button>
                          <button
                            type="button"
                            disabled={isSavingCondition}
                            onClick={handleSaveCondition}
                            className="px-4 py-2 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black flex items-center gap-1.5 shadow-2xs active:scale-95 transition-all cursor-pointer disabled:opacity-60"
                          >
                            {isSavingCondition ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Check className="w-3.5 h-3.5" />
                            )}
                            <span>{editingPeriodId ? "期間履歴を保存" : "設定を保存"}</span>
                          </button>
                        </div>

                        {/* 📜 登録済みの休部・故障期間履歴（過去期間の追加・編集・削除） */}
                        <div className="pt-2.5 border-t border-border space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-black text-foreground">
                              登録済みの休部・故障期間履歴（
                              {(selectedPlayer.conditionPeriods || []).length}件）
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const todayKey = getTodayJstDateKey();
                                setEditingPeriodId("__new_history__");
                                setDraftConditionStatus("rehab");
                                setDraftStartDate(shiftIsoDateKeyByMonths(todayKey, -1));
                                setDraftIsEndUndecided(false);
                                setDraftEndDate(todayKey);
                                setDraftConditionNote("");
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-muted hover:bg-muted/80 border border-border text-[10px] font-black text-foreground active:scale-95 transition-all cursor-pointer"
                            >
                              <Plus className="w-3 h-3 text-primary" />
                              <span>過去・予定の期間を追加</span>
                            </button>
                          </div>

                          {(selectedPlayer.conditionPeriods || []).length === 0 ? (
                            <p className="text-[10.5px] font-bold text-muted-foreground">
                              まだ期間履歴はありません。過去の故障期間を登録すると個人成長レポートにも反映されます。
                            </p>
                          ) : (
                            <div className="space-y-1.5">
                              {[...(selectedPlayer.conditionPeriods || [])]
                                .reverse()
                                .map((period) => {
                                  const pMeta = PLAYER_CONDITION_META[period.status];
                                  const isEditingThis = editingPeriodId === period.id;
                                  return (
                                    <div
                                      key={period.id}
                                      className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 ${
                                        isEditingThis
                                          ? "border-primary bg-primary/5"
                                          : "border-border bg-muted/25"
                                      }`}
                                    >
                                      <div className="min-w-0 space-y-0.5">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <span
                                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-black ${pMeta.solidBadgeClass}`}
                                          >
                                            {pMeta.compactBadgeText}
                                          </span>
                                          <span className="text-[11px] font-black text-foreground tabular-nums">
                                            {formatConditionPeriodRange(
                                              period.startDate,
                                              period.endDate
                                            )}
                                          </span>
                                        </div>
                                        {period.privateNote && (
                                          <p className="text-[10px] font-bold text-muted-foreground truncate">
                                            🔒 {period.privateNote}
                                          </p>
                                        )}
                                      </div>

                                      <div className="flex items-center gap-1 shrink-0">
                                        <button
                                          type="button"
                                          disabled={isSavingCondition}
                                          onClick={() => {
                                            setEditingPeriodId(period.id);
                                            setDraftConditionStatus(period.status);
                                            setDraftStartDate(period.startDate);
                                            setDraftIsEndUndecided(!period.endDate);
                                            setDraftEndDate(
                                              period.endDate ||
                                                shiftIsoDateKeyByMonths(period.startDate, 1)
                                            );
                                            setDraftConditionNote(period.privateNote || "");
                                          }}
                                          className="px-2 py-1 rounded-lg bg-card hover:bg-muted border border-border text-[10px] font-black text-foreground cursor-pointer"
                                        >
                                          編集
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isSavingCondition}
                                          onClick={() => handleDeleteConditionPeriod(period.id)}
                                          title="この期間履歴を削除"
                                          className="w-7 h-7 rounded-lg bg-card hover:bg-rose-500/10 border border-border text-muted-foreground hover:text-rose-600 flex items-center justify-center cursor-pointer"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* 基本スペック 4グリッド */}
                <div className="grid grid-cols-4 gap-2 text-center">
                  <div className="p-2.5 rounded-2xl bg-muted/50 border border-border">
                    <span className="text-[9.5px] font-bold text-muted-foreground block">背番号</span>
                    <span className="text-sm font-black text-foreground tabular-nums mt-0.5 block">
                      #{numStr}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-2xl bg-muted/50 border border-border">
                    <span className="text-[9.5px] font-bold text-muted-foreground block">メイン守備</span>
                    <span className="text-xs font-black text-foreground mt-0.5 block truncate">
                      {posMeta.shortLabel}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-2xl bg-muted/50 border border-border">
                    <span className="text-[9.5px] font-bold text-muted-foreground block">投打</span>
                    <span className="text-xs font-black text-foreground mt-0.5 block">
                      {tbLabel}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-2xl bg-muted/50 border border-border">
                    <span className="text-[9.5px] font-bold text-muted-foreground block">体格</span>
                    <span className="text-[10.5px] font-black text-foreground tabular-nums mt-0.5 block truncate">
                      {bodySpecText}
                    </span>
                  </div>
                </div>

                {/* 📏 フィジカル・自己ベスト記録（1つ以上入力がある場合のみ表示） */}
                {hasPhysicalBest && (
                  <div className="rounded-2xl bg-muted/35 border border-border p-3 space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-black text-foreground">
                      <Gauge className="w-3.5 h-3.5 text-primary" />
                      <span>自己ベスト測定記録</span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-center">
                      {details.maxVelocityKmh ? (
                        <div className="p-2 rounded-xl bg-card border border-border">
                          <span className="text-[9.5px] font-bold text-muted-foreground block">
                            MAX球速
                          </span>
                          <span className="text-sm font-black text-foreground tabular-nums">
                            {details.maxVelocityKmh}
                            <span className="text-[10px] font-bold text-muted-foreground ml-0.5">
                              km/h
                            </span>
                          </span>
                        </div>
                      ) : null}
                      {details.dash50mSec ? (
                        <div className="p-2 rounded-xl bg-card border border-border">
                          <span className="text-[9.5px] font-bold text-muted-foreground block">
                            50m走
                          </span>
                          <span className="text-sm font-black text-foreground tabular-nums">
                            {details.dash50mSec}
                            <span className="text-[10px] font-bold text-muted-foreground ml-0.5">
                              秒
                            </span>
                          </span>
                        </div>
                      ) : null}
                      {details.longTossM ? (
                        <div className="p-2 rounded-xl bg-card border border-border">
                          <span className="text-[9.5px] font-bold text-muted-foreground block">
                            遠投
                          </span>
                          <span className="text-sm font-black text-foreground tabular-nums">
                            {details.longTossM}
                            <span className="text-[10px] font-bold text-muted-foreground ml-0.5">
                              m
                            </span>
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </div>
                )}

                {/* ⚾ パーソナル選手名鑑データ（入力済み項目のみスマート表示） */}
                {personalRows.length > 0 && (
                  <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-2xs">
                    <div className="px-3.5 py-2 bg-[#0f172a] text-slate-50 border-b-2 border-primary flex items-center gap-1.5">
                      <IdCard className="w-3.5 h-3.5 text-teal-400" />
                      <span className="text-[11px] font-black tracking-wide">
                        選手プロフィール
                      </span>
                    </div>
                    <div className="divide-y divide-border">
                      {personalRows.map((row) => (
                        <div
                          key={row.label}
                          className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs"
                        >
                          <span className="font-bold text-muted-foreground flex items-center gap-1.5 shrink-0">
                            {row.icon === "edu" && <GraduationCap className="w-3.5 h-3.5 text-primary" />}
                            {row.icon === "heart" && <Heart className="w-3.5 h-3.5 text-rose-500" />}
                            {row.icon === "team" && <Trophy className="w-3.5 h-3.5 text-amber-500" />}
                            {(row.icon === "glove" || row.icon === "bat") && (
                              <Wrench className="w-3.5 h-3.5 text-teal-600" />
                            )}
                            {row.icon === "music" && <Music className="w-3.5 h-3.5 text-primary" />}
                            <span>{row.label}</span>
                          </span>
                          <span className="font-black text-foreground text-right break-words">
                            {row.value}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 選手紹介メモ */}
                {selectedPlayer.notes && (
                  <div className="p-3.5 rounded-2xl bg-card border border-border border-l-4 border-l-primary shadow-2xs space-y-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-black text-primary">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>ひとこと紹介</span>
                    </div>
                    <p className="text-xs font-bold text-foreground leading-relaxed">
                      {selectedPlayer.notes}
                    </p>
                  </div>
                )}

                {/* 🧤 実戦守備位置（メイン＆サブ集計内訳）＋ 本人希望守備位置 */}
                {posCounts.length > 0 ? (
                  <div className="rounded-2xl bg-muted/35 border border-border p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-foreground">
                        実戦守備位置（メイン / サブ）
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/25 text-[10px] font-black tabular-nums">
                        試合データ集計 ({selectedPlayer.totalPositionGames || posCounts[0].games}試合)
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      {posCounts.map((pc, idx) => {
                        const isMain = idx === 0;
                        const pcMeta = resolvePositionMeta(pc.position);
                        const pcStyle = CATEGORY_STYLES[pcMeta.category];
                        return (
                          <div
                            key={pc.position}
                            className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-card border border-border text-xs"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`px-1.5 py-0.5 rounded-md text-[9.5px] font-black shrink-0 ${
                                  isMain
                                    ? pcStyle.pillSolid
                                    : "bg-muted text-muted-foreground border border-border"
                                }`}
                              >
                                {isMain ? "メイン" : "サブ"}
                              </span>
                              <span className="font-black text-foreground truncate">
                                {pcMeta.shortLabel}
                              </span>
                              <span className="text-[10px] font-bold text-muted-foreground uppercase">
                                ({pcMeta.code})
                              </span>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <div className="w-16 h-1.5 rounded-full bg-muted overflow-hidden hidden min-[360px]:block">
                                <div
                                  className={`h-full rounded-full ${pcStyle.barSolid}`}
                                  style={{ width: `${Math.max(12, Math.min(100, pc.sharePercent))}%` }}
                                />
                              </div>
                              <span className="font-black text-foreground tabular-nums text-xs">
                                {pc.games}
                                <span className="text-[10px] font-bold text-muted-foreground ml-0.5">
                                  試合
                                </span>
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {hasRegisteredDesiredPositions && (
                      <div className="pt-2 border-t border-border flex items-center gap-1.5 flex-wrap text-[11px]">
                        <span className="font-black text-muted-foreground shrink-0">
                          本人希望・守備可:
                        </span>
                        {regPrimaryMeta && selectedPlayer.registeredPrimaryPosition && (
                          <span className="px-2 py-0.5 rounded-md bg-primary/10 text-primary border border-primary/25 font-black">
                            メイン希望: {regPrimaryMeta.shortLabel}
                          </span>
                        )}
                        {regSubLabels.map((lbl, idx) => (
                          <span
                            key={`reg-sub-${lbl}-${idx}`}
                            className="px-2 py-0.5 rounded-md bg-card border border-border font-bold text-foreground"
                          >
                            {lbl}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ) : subLabels.length > 0 ? (
                  <div className="flex items-center gap-2 px-3 py-2 rounded-2xl bg-muted/35 border border-border text-xs">
                    <span className="font-bold text-muted-foreground shrink-0">サブ・希望守備位置:</span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {subLabels.map((lbl, idx) => (
                        <span
                          key={`${lbl}-${idx}`}
                          className="px-2 py-0.5 rounded-lg bg-card border border-border text-[11px] font-black text-foreground"
                        >
                          {lbl}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* 📈 個人の成長・成績推移ページへのメインCTAボタン */}
                <Link
                  href={`/liff/players/growth?id=${encodeURIComponent(selectedPlayer.id)}`}
                  onClick={() => setSelectedPlayerId(null)}
                  className="w-full py-3 px-4 rounded-2xl bg-primary hover:bg-primary/90 text-primary-foreground shadow-xs active:scale-[0.99] transition-all flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-7 h-7 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                      <TrendingUp className="w-4 h-4" />
                    </span>
                    <div className="text-left min-w-0">
                      <span className="text-xs sm:text-sm font-black block leading-tight">
                        個人の成長・成績推移を見る
                      </span>
                      <span className="text-[10px] font-bold opacity-90 block leading-tight mt-0.5">
                        試合ごとの打撃・投手グラフ / 守備経験マップ
                      </span>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 shrink-0" />
                </Link>

                {/* 今シーズン打撃成績 */}
                {selectedPlayer.batting && (
                  <div className="rounded-2xl bg-muted/35 border border-border p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-foreground flex items-center gap-1.5">
                        <Flame className="w-3.5 h-3.5 text-primary" />
                        <span>今シーズン打撃成績</span>
                      </span>
                      <span className="text-[10px] font-bold text-muted-foreground tabular-nums">
                        {selectedPlayer.batting.pa}打席
                      </span>
                    </div>

                    <div className="grid grid-cols-4 gap-2 text-center">
                      <div className="p-2 rounded-xl bg-card border border-border">
                        <span className="text-[9.5px] font-bold text-muted-foreground block">打率</span>
                        <span className="text-sm font-black text-primary tabular-nums">
                          {selectedPlayer.batting.avg}
                        </span>
                      </div>
                      <div className="p-2 rounded-xl bg-card border border-border">
                        <span className="text-[9.5px] font-bold text-muted-foreground block">安打</span>
                        <span className="text-sm font-black text-foreground tabular-nums">
                          {selectedPlayer.batting.hits}
                        </span>
                      </div>
                      <div className="p-2 rounded-xl bg-card border border-border">
                        <span className="text-[9.5px] font-bold text-muted-foreground block">本塁打</span>
                        <span className="text-sm font-black text-foreground tabular-nums">
                          {selectedPlayer.batting.hr}
                        </span>
                      </div>
                      <div className="p-2 rounded-xl bg-card border border-border">
                        <span className="text-[9.5px] font-bold text-muted-foreground block">四死球</span>
                        <span className="text-sm font-black text-foreground tabular-nums">
                          {selectedPlayer.batting.walks}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* 今シーズン投手成績 */}
                {selectedPlayer.pitching && (
                  <div className="rounded-2xl bg-muted/35 border border-border p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-foreground flex items-center gap-1.5">
                        <Activity className="w-3.5 h-3.5 text-primary" />
                        <span>今シーズン投手成績</span>
                      </span>
                      <span className="text-[10px] font-bold text-muted-foreground tabular-nums">
                        対戦 {selectedPlayer.pitching.battersFaced}打者
                      </span>
                    </div>

                    <div className="grid grid-cols-4 gap-2 text-center">
                      <div className="p-2 rounded-xl bg-card border border-border">
                        <span className="text-[9.5px] font-bold text-muted-foreground block">投球回</span>
                        <span className="text-sm font-black text-primary tabular-nums">
                          {selectedPlayer.pitching.inningsText}
                        </span>
                      </div>
                      <div className="p-2 rounded-xl bg-card border border-border">
                        <span className="text-[9.5px] font-bold text-muted-foreground block">奪三振</span>
                        <span className="text-sm font-black text-foreground tabular-nums">
                          {selectedPlayer.pitching.strikeouts}
                        </span>
                      </div>
                      <div className="p-2 rounded-xl bg-card border border-border">
                        <span className="text-[9.5px] font-bold text-muted-foreground block">被安打</span>
                        <span className="text-sm font-black text-foreground tabular-nums">
                          {selectedPlayer.pitching.hitsAllowed}
                        </span>
                      </div>
                      <div className="p-2 rounded-xl bg-card border border-border">
                        <span className="text-[9.5px] font-bold text-muted-foreground block">四死球</span>
                        <span className="text-sm font-black text-foreground tabular-nums">
                          {selectedPlayer.pitching.walks}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* チーム成績ページ導線 */}
                <Link
                  href="/liff/stats"
                  onClick={() => setSelectedPlayerId(null)}
                  className="w-full py-2.5 px-4 rounded-2xl bg-card hover:bg-muted border border-border text-xs font-black text-foreground transition-all flex items-center justify-center gap-2 shadow-2xs"
                >
                  <Trophy className="w-3.5 h-3.5 text-primary" />
                  <span>チーム成績・ランキングを見る</span>
                </Link>

                {/* 指導者・管理者限定：卒団・退団アーカイブ ＆ 誤登録削除 */}
                {canManagePlayers && (
                  <div className="rounded-2xl border border-border bg-muted/35 overflow-hidden">
                    <div className="px-3.5 py-2.5 bg-[#0f172a] text-slate-50 border-b-[2px] border-slate-500 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-black flex items-center gap-1.5">
                        <Archive className="w-3.5 h-3.5 text-slate-300" />
                        <span>在籍ステータス管理（卒団・退団／削除）</span>
                      </span>
                      <span className="px-2 py-0.2 rounded bg-slate-800 text-slate-300 text-[9.5px] font-black">
                        指導者専用
                      </span>
                    </div>

                    <div className="p-3 space-y-2.5 bg-card">
                      {confirmRosterAction === "archive" ? (
                        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2.5">
                          <p className="text-xs font-black text-foreground">
                            「{selectedPlayer.name}」を在籍外（卒団・退団）へ移動しますか？
                          </p>
                          <p className="text-[11px] font-bold text-muted-foreground leading-relaxed">
                            現役名簿や今後の出欠確認からは外れますが、これまでの全試合スコア・通算成績データは100%安全に保持されます（いつでも現役に戻せます）。
                          </p>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={isMutatingRoster}
                              onClick={() => setConfirmRosterAction(null)}
                              className="flex-1 py-2 rounded-xl bg-muted border border-border text-xs font-black text-foreground cursor-pointer"
                            >
                              キャンセル
                            </button>
                            <button
                              type="button"
                              disabled={isMutatingRoster}
                              onClick={() =>
                                void handleToggleArchivePlayer(selectedPlayer, false)
                              }
                              className="flex-1 py-2 rounded-xl bg-[#0f172a] hover:bg-slate-800 text-white text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              {isMutatingRoster ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Archive className="w-3.5 h-3.5" />
                              )}
                              <span>在籍外へ移動</span>
                            </button>
                          </div>
                        </div>
                      ) : confirmRosterAction === "delete" ? (
                        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 space-y-2.5">
                          <p className="text-xs font-black text-rose-600 dark:text-rose-400">
                            「{selectedPlayer.name}」を完全に削除しますか？
                          </p>
                          <p className="text-[11px] font-bold text-muted-foreground leading-relaxed">
                            誤って登録した選手データをデータベースから削除します。この操作は取り消せません。
                          </p>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={isMutatingRoster}
                              onClick={() => setConfirmRosterAction(null)}
                              className="flex-1 py-2 rounded-xl bg-muted border border-border text-xs font-black text-foreground cursor-pointer"
                            >
                              キャンセル
                            </button>
                            <button
                              type="button"
                              disabled={isMutatingRoster}
                              onClick={() =>
                                void handlePermanentDeletePlayer(selectedPlayer)
                              }
                              className="flex-1 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              {isMutatingRoster ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                              <span>完全削除する</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col sm:flex-row gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmRosterAction("archive")}
                            className="flex-1 py-2.5 px-3 rounded-xl bg-muted hover:bg-muted/80 border border-border text-xs font-black text-foreground inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Archive className="w-3.5 h-3.5 text-muted-foreground" />
                            <span>在籍外（卒団・退団）へ移動</span>
                          </button>

                          {selectedPlayer.hasMatchRecords ? (
                            <div className="flex-1 py-2 px-3 rounded-xl bg-muted/50 border border-dashed border-border text-[10.5px] font-bold text-muted-foreground flex items-center justify-center gap-1.5">
                              <Lock className="w-3 h-3 shrink-0" />
                              <span>試合記録あり（完全削除不可）</span>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRosterAction("delete")}
                              className="py-2.5 px-3 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-xs font-black text-rose-600 dark:text-rose-400 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>誤登録を削除</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        );
      })()}

      {/* ━━━ 🙋 自分の選手カード紐付けモーダル（A-3 ソリッド規格） ━━━ */}
      {isSelfClaimModalOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-slate-950/65 p-0 sm:p-4 animate-in fade-in duration-150">
            <div
              className="absolute inset-0"
              onClick={() => !isClaimingSelf && setIsSelfClaimModalOpen(false)}
            />
            <div className="relative z-10 w-full max-w-md rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden max-h-[88dvh] flex flex-col animate-in slide-in-from-bottom-4 sm:zoom-in-95 duration-200">
              <div className="px-4 py-3.5 bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-7 h-7 rounded-xl bg-slate-800 border border-slate-700 text-teal-400 flex items-center justify-center shrink-0">
                    <UserCheck className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-black text-white truncate">
                      ご自身の選手カードを紐付け
                    </h3>
                    <p className="text-[10.5px] font-bold text-slate-300 truncate">
                      紐付けるとすぐに選手名鑑プロフィールを入力できます
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsSelfClaimModalOpen(false)}
                  className="w-8 h-8 rounded-full bg-slate-800 border border-slate-700 text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-3 overflow-y-auto flex-1">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={selfClaimSearch}
                    onChange={(e) => setSelfClaimSearch(e.target.value)}
                    placeholder="背番号・名前で検索..."
                    className="w-full pl-8 pr-3 py-2 rounded-xl bg-muted/45 border border-border text-xs font-bold text-foreground focus:outline-hidden focus:ring-2 focus:ring-primary/40"
                  />
                </div>

                <div className="space-y-1.5 max-h-[46dvh] overflow-y-auto pr-0.5">
                  {selfClaimCandidates.map((cand) => {
                    const num = cleanUniformNumber(cand.uniformNumber);
                    const pMeta = resolvePositionMeta(cand.primaryPosition);
                    const alreadyOther = Boolean(cand.hasLinkedUser && !cand.isSelf);
                    const isConfirming = confirmingClaimPlayerId === cand.id;

                    return (
                      <div
                        key={`claim-${cand.id}`}
                        className={`rounded-xl border p-2.5 transition-all ${
                          alreadyOther
                            ? "bg-muted/35 border-border opacity-60"
                            : isConfirming
                            ? "bg-primary/8 border-primary"
                            : "bg-card border-border hover:border-primary/40"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="min-w-[38px] px-1.5 py-0.5 rounded-lg bg-[#0f172a] text-white text-xs font-black tabular-nums text-center shrink-0">
                              #{num}
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs sm:text-sm font-black text-foreground truncate">
                                {cand.name}
                              </p>
                              <p className="text-[10px] font-bold text-muted-foreground">
                                {pMeta.shortLabel}
                              </p>
                            </div>
                          </div>

                          {alreadyOther ? (
                            <span className="px-2 py-1 rounded-lg bg-muted text-muted-foreground text-[10px] font-black shrink-0">
                              連携済
                            </span>
                          ) : isConfirming ? (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={isClaimingSelf}
                                onClick={() => setConfirmingClaimPlayerId(null)}
                                className="px-2.5 py-1 rounded-lg bg-muted border border-border text-[11px] font-bold text-foreground cursor-pointer"
                              >
                                戻る
                              </button>
                              <button
                                type="button"
                                disabled={isClaimingSelf}
                                onClick={() => handleClaimSelfPlayer(cand)}
                                className="px-3 py-1 rounded-lg bg-primary text-primary-foreground text-[11px] font-black flex items-center gap-1 cursor-pointer disabled:opacity-60"
                              >
                                {isClaimingSelf ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Check className="w-3 h-3" />
                                )}
                                <span>確定</span>
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmingClaimPlayerId(cand.id)}
                              className="px-3 py-1.5 rounded-xl bg-primary/12 hover:bg-primary/20 text-primary border border-primary/30 text-xs font-black shrink-0 cursor-pointer"
                            >
                              自分を選択
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* 学童・中学保護者向けの親切な案内 */}
                <div className="p-3 rounded-xl bg-muted/45 border border-border flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-muted-foreground leading-snug">
                    保護者の方がお子様（兄弟含む）を紐付ける場合はプロフィール設定から行えます
                  </span>
                  <Link
                    href="/liff/profile"
                    onClick={() => setIsSelfClaimModalOpen(false)}
                    className="px-2.5 py-1.5 rounded-xl bg-card border border-border text-[11px] font-black text-foreground shrink-0 hover:bg-muted"
                  >
                    親子紐付けへ
                  </Link>
                </div>
              </div>

              <div className="px-4 pt-2.5 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3 bg-card border-t border-border shrink-0">
                <button
                  type="button"
                  onClick={() => setIsSelfClaimModalOpen(false)}
                  className="w-full py-2.5 rounded-xl bg-muted hover:bg-muted/80 border border-border text-xs font-black text-foreground cursor-pointer"
                >
                  閉じる
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* ━━━ 🔍 正面写真 拡大プレビューモーダル（A-3 ソリッド規格） ━━━ */}
      {isPortraitZoomOpen &&
        selectedPlayer?.profileImageUrl &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed inset-0 z-[10100] flex items-center justify-center bg-slate-950/75 p-4 animate-in fade-in duration-150">
            <div
              className="absolute inset-0"
              onClick={() => setIsPortraitZoomOpen(false)}
            />
            <div className="relative z-10 w-full max-w-sm rounded-2xl border border-border bg-card shadow-xl overflow-hidden animate-in zoom-in-95 duration-200">
              <div className="px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] border-primary flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="px-2 py-0.5 rounded bg-primary text-primary-foreground text-xs font-black tabular-nums shrink-0">
                    #{cleanUniformNumber(selectedPlayer.uniformNumber)}
                  </span>
                  <span className="text-sm font-black text-white truncate">
                    {selectedPlayer.name}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsPortraitZoomOpen(false)}
                  className="w-8 h-8 rounded-full bg-slate-800 border border-slate-700 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center shrink-0 active:scale-90 transition-all cursor-pointer"
                  aria-label="閉じる"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3 bg-card">
                <div className="w-full aspect-square rounded-xl overflow-hidden border border-border bg-muted">
                  <img
                    src={selectedPlayer.profileImageUrl}
                    alt={selectedPlayer.name}
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>

              <div className="px-3 pb-3 flex items-center gap-2 bg-card">
                {Boolean(selectedPlayer.canEditProfile || canManagePlayers) && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = selectedPlayer.id;
                      setIsPortraitZoomOpen(false);
                      openPhotoModal(targetId, "portrait");
                    }}
                    className="flex-1 py-2.5 px-3 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black inline-flex items-center justify-center gap-1.5 shadow-2xs active:scale-95 transition-all cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>正面写真を変更</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsPortraitZoomOpen(false)}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-muted hover:bg-muted/80 border border-border text-xs font-black text-foreground active:scale-95 transition-all cursor-pointer"
                >
                  閉じる
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* ━━━ ✏️ 選手名鑑プロフィール編集モーダル ━━━ */}
      {editingPlayer && (
        <PlayerProfileEditModal
          isOpen={Boolean(editingPlayer)}
          teamId={activeTeamId}
          isDemo={Boolean(isDemoMode || providerDemo || activeTeamId === "demo-team")}
          canManagePlayers={canManagePlayers}
          userId={effectiveUserId || null}
          userName={effectiveUserName || null}
          player={editingPlayer}
          onClose={() => setEditingPlayerId(null)}
          onOpenPhotoCapture={(pid, kind) =>
            openPhotoModal(pid, kind || "portrait")
          }
          onSaved={handleProfileSaved}
        />
      )}

      {/* ━━━ 📷 選手名鑑 写真撮影・トリミング保存モーダル（正面写真 / 背景プレー写真） ━━━ */}
      {photoModalTarget && (
        <PlayerPhotoCaptureModal
          isOpen={Boolean(photoModalTarget)}
          teamId={activeTeamId}
          initialPlayerId={photoModalTarget.playerId}
          initialPhotoKind={photoModalTarget.kind}
          userId={effectiveUserId || null}
          userName={effectiveUserName || null}
          rosterPlayers={(editablePhotoPlayers.some(
            (p) => p.id === photoModalTarget.playerId
          )
            ? editablePhotoPlayers
            : players.filter((p) => p.id === photoModalTarget.playerId)
          ).map((p) => ({
            id: p.id,
            name: p.name,
            uniformNumber: p.uniformNumber,
            primaryPosition: p.primaryPosition,
            profileImageUrl: p.profileImageUrl,
            actionImageUrl: p.profileDetails?.actionImageUrl || null,
          }))}
          onClose={() => setPhotoModalTarget(null)}
          onPhotoUpdated={handlePhotoUpdated}
        />
      )}

      {/* ━━━ 🏟️ チームヘッダー背景画像（カバー写真）設定モーダル ━━━ */}
      {isTeamCoverModalOpen && (
        <TeamCoverPhotoModal
          isOpen={isTeamCoverModalOpen}
          teamId={activeTeamId}
          teamName={teamHeadline}
          logoImageUrl={effectiveTeamLogoUrl}
          currentCoverUrl={effectiveTeamCoverUrl}
          userId={effectiveUserId || null}
          userName={effectiveUserName || null}
          onClose={() => setIsTeamCoverModalOpen(false)}
          onCoverUpdated={(nextCoverUrl) => {
            setTeamInfo((prev) =>
              prev ? { ...prev, coverImageUrl: nextCoverUrl } : prev
            );
            updateCurrentTeamCover(nextCoverUrl || undefined);
            if (!(isDemoMode || providerDemo || activeTeamId === "demo-team")) {
              void refreshTeams();
            }
          }}
        />
      )}
      {/* ━━━ ➕ 在籍選手の新規追加・一括登録モーダル ━━━ */}
      {isAddPlayerModalOpen && (
        <PlayerRosterManageModal
          isOpen={isAddPlayerModalOpen}
          teamId={activeTeamId}
          userId={effectiveUserId || null}
          userName={effectiveUserName || null}
          onClose={() => setIsAddPlayerModalOpen(false)}
          onCreated={(createdItems) => {
            handleRosterPlayersCreated(createdItems);
          }}
        />
      )}
    </div>
  );
}

export default function LiffPlayersDirectoryPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-col flex-1">
          <LiffHeader />
          <div className="p-4 max-w-lg mx-auto w-full">
            <div className="rounded-2xl border border-border bg-card p-12 flex flex-col items-center justify-center gap-2.5 shadow-xs">
              <Loader2 className="w-7 h-7 animate-spin text-primary" />
              <p className="text-xs font-bold text-muted-foreground">選手名鑑を読み込み中...</p>
            </div>
          </div>
        </div>
      }
    >
      <LiffPlayersDirectoryContent />
    </Suspense>
  );
}
