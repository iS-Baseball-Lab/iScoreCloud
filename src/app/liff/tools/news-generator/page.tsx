// filepath: src/app/liff/tools/news-generator/page.tsx
"use client";

import React, {
  Suspense,
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
} from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  RotateCcw,
  RefreshCw,
  Cloud,
  Calendar,
  Download,
  Trash2,
  Share2,
  FileText,
  Zap,
  ListOrdered,
  Settings2,
  Plus,
  PenLine,
  Users,
  Megaphone,
  Loader2,
  ArrowRight,
  Eye,
  Lock,
  UserCheck,
  ArrowLeftRight,
  WifiOff,
  BookOpen,
  ExternalLink,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  LiffSelect,
  type LiffSelectBadgeTone,
  type LiffSelectOption,
} from "@/components/liff/LiffSelect";
import dynamic from "next/dynamic";
import { invalidateLiffApiCache } from "@/lib/liff/api-cache";
import { sharePlainTextViaLine } from "@/lib/liff/liff-client";
import { canGoBackInLiff, navigateToLiffRoot } from "@/lib/liff/navigation";
import {
  useLiff,
  useLiffPermissions,
  usePracticeMatchLabel,
  useScoreTeamDisplayName,
} from "@/components/liff/LiffProvider";
import { UnifiedLineupBenchEditor } from "@/components/liff/UnifiedLineupBenchEditor";

const LineTextShareModal = dynamic(
  () =>
    import("@/components/liff/LineTextShareModal").then(
      (m) => m.LineTextShareModal
    ),
  { ssr: false }
);
import { isGenericMatchTournamentName } from "@/lib/liff/scorebook-symbol-rules";
import {
  DEMO_LINEUP_PLAYERS,
  getHydratedDemoMatchCards,
  loadDemoMatchLineups,
  resolveLineupPlayerConditionForMatch,
  saveDemoMatchLineups,
  type LineupPlayer,
  type LineupTemplateItem,
  type MatchRosterFilterContext,
  type MyLineupSlot,
  type OpponentBenchPlayer,
  type OpponentLineupSlot,
  type PlayerMatchAttendanceMap,
} from "@/lib/liff/demo-lineup";
import { loadDemoPlayerConditionOverrides } from "@/lib/liff/player-condition";
import { parseMatchDayOpsJson } from "@/lib/liff/match-day-ops";
import { buildDemoScorebookSavedBundle } from "@/lib/liff/scorebook-renderer-model";
import {
  applyLineupEditorStateToDoc,
  resolveLiveReportGameRules,
  computeLiveReportPitchCounts,
  countOfficialLiveReportPitches,
  computeScoreboardSummary,
  createDefaultEmptyLineup,
  createInitialLiveReportDocument,
  DEFAULT_LIVE_REPORT_REACTION_PRESETS,
  extractLineupEditorStateFromDoc,
  formatJapaneseMatchDateLabel,
  formatLiveReportText,
  hasMeaningfulDocLineupData,
  hydrateLiveReportFromLegacyLogsAndScores,
  hydrateLiveReportFromScorebookSnapshot,
  isMyTeamBattingHalf,
  mergeSavedMatchLineupIntoDoc,
  resolveDisplayedLiveReportText,
  sanitizeLiveReportDocument,
  sanitizeLiveReportReactionPresets,
  serializeDocLineupForMatchStorage,
  splitLoadedMyLineupSlots,
  type LegacyPlayLogRow,
} from "@/lib/liff/live-report-v2";
import {
  evaluatePitchAlert,
  resolvePitchLimitSpec,
  type PitchAlertEvaluation,
} from "@/lib/liff/pitch-workload";
import type {
  LiveReportMatchOption,
  LiveReportOutputMode,
  LiveReportPitchType,
  LiveReportReactionPresets,
  LiveReportRosterPlayer,
  LiveReportV2Document,
} from "@/types/live-report-v2";
import type {
  ScorebookSheetStructure,
  ScorebookV2AtBat,
} from "@/types/scorebook-v2";
import {
  DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
  loadCachedTeamSymbolRules,
  parseScorebookSymbolRulesJson,
  saveCachedTeamSymbolRules,
  type ScorebookSymbolRules,
} from "@/lib/liff/scorebook-symbol-rules";
import {
  MatchAndHeaderSetupCard,
  type MatchSetupTournamentRules,
} from "./_components/MatchAndHeaderSetupCard";
import { LiveAtBatPadCard } from "./_components/LiveAtBatPadCard";
import { InningLogTimelineCard } from "./_components/InningLogTimelineCard";

type ReportSourceMode = "match" | "free";
type MatchAccessMode = "edit" | "view";
type WorkspaceTab = "pad" | "lineup" | "preview" | "timeline" | "setup";

// 上部スコアボード折りたたみ状態の保存キー（チームデータを含まない端末ローカルの表示設定）
const SCOREBOARD_COLLAPSED_STORAGE_KEY = "iscore:news-generator:scoreboard-collapsed";

interface CallerReporterInfo {
  memberName: string | null;
  displayName: string | null;
  canManageOrScore: boolean;
  canMutate?: boolean;
}

interface PersonalFreeReportEntry {
  id: string;
  createdAt: number;
  updatedAt: number;
  doc: LiveReportV2Document;
}

interface MatchOptionWithDraft extends LiveReportMatchOption {
  hasCloudDraft?: boolean;
}

interface MatchBundlePayload {
  matchId: string;
  matchDate?: string | null;
  matchStatus?: string | null;
  matchCreatedAt?: number | null;
  opponentBatterCount?: number;
  tournamentRules?: {
    tournamentId?: string | null;
    tournamentName?: string | null;
    category?: string | null;
    timeLimit?: string | null;
    coldGameRule?: string | null;
    tiebreakerRule?: string | null;
    pitchLimitRule?: string | null;
    bracketUrl?: string | null;
  } | null;
  lineup: Array<{
    order: number;
    position: string;
    playerId: string | null;
    playerName: string;
    uniformNumber?: string;
  }>;
  dhStarterPitcher?: MyLineupSlot | null;
  opponentLineup?: OpponentLineupSlot[];
  opponentBench?: OpponentBenchPlayer[];
  myAttendance?: PlayerMatchAttendanceMap;
  scheduleAbsents?: string[];
  scorebookSnapshot: {
    topStructure: ScorebookSheetStructure | null;
    bottomStructure: ScorebookSheetStructure | null;
    topAtBats: ScorebookV2AtBat[];
    bottomAtBats: ScorebookV2AtBat[];
  } | null;
  playLogs: LegacyPlayLogRow[];
  cloudDraft: {
    draftId: string;
    report: LiveReportV2Document;
    editorOwnerKey?: string | null;
    updatedByName: string | null;
    updatedAt: number;
  } | null;
}

interface PersonalFreeCloudDraftItem {
  draftId: string;
  freeId: string;
  report: LiveReportV2Document;
  updatedByName: string | null;
  updatedAt: number;
}

interface NewsRosterPlayer extends LiveReportRosterPlayer {
  todayPitches?: number;
  twoDaysAgoPitches?: number;
}

interface ContextApiResponse {
  success: boolean;
  isDemo?: boolean;
  error?: string;
  team?: {
    id?: string;
    orgName?: string | null;
    teamName?: string | null;
    orgCategory?: string | null;
    teamPitchCountLimit?: number | null;
    scoreTeamNameMode?: string;
    practiceMatchLabel?: string;
    scorebookSymbolRules?: string | null;
  };
  callerReporter?: CallerReporterInfo;
  matches?: MatchOptionWithDraft[];
  players?: NewsRosterPlayer[];
  templates?: LineupTemplateItem[];
  matchBundle?: MatchBundlePayload | null;
  freeCloudDraft?: MatchBundlePayload["cloudDraft"];
  personalFreeDrafts?: PersonalFreeCloudDraftItem[];
}

interface MatchBundleApiResponse {
  success: boolean;
  error?: string;
  matchBundle?: MatchBundlePayload | null;
  players?: NewsRosterPlayer[];
}

interface DraftApiResponse {
  success: boolean;
  error?: string;
  unchanged?: boolean;
  merged?: boolean;
  conflict?: boolean;
  forbiddenViewerOnly?: boolean;
  syncedMatchScore?: boolean;
  syncedMatchLineup?: boolean;
  editorOwnerKey?: string | null;
  report?: LiveReportV2Document | null;
  cloudDraft?: MatchBundlePayload["cloudDraft"];
  updatedAt?: number;
  updatedByName?: string | null;
}

interface EditorLockApiResponse {
  success: boolean;
  error?: string;
  conflict?: boolean;
  forbiddenViewerOnly?: boolean;
  editorOwnerKey?: string | null;
  updatedByName?: string | null;
  updatedAt?: number;
  cloudDraft?: MatchBundlePayload["cloudDraft"];
}

function resolveInitialMatchAccessMode(params: {
  matchOpt: MatchOptionWithDraft | null;
  draftEditorOwnerKey: string | null | undefined;
  myOwnerKey: string;
  canManageOrScore: boolean;
  canMutate?: boolean;
  isDemoTeam?: boolean;
}): MatchAccessMode {
  const {
    matchOpt,
    draftEditorOwnerKey,
    myOwnerKey,
    canManageOrScore,
    canMutate,
    isDemoTeam,
  } = params;
  if (!isDemoTeam && canMutate === false) {
    return "view";
  }
  if (draftEditorOwnerKey && draftEditorOwnerKey !== myOwnerKey) {
    return "view";
  }
  if (draftEditorOwnerKey && draftEditorOwnerKey === myOwnerKey) {
    return "edit";
  }
  if (isDemoTeam) {
    return "edit";
  }
  if (matchOpt && matchOpt.lineLiveAssignees.length > 0) {
    return matchOpt.isMyLineLiveAssigned ? "edit" : "view";
  }
  return canManageOrScore ? "edit" : "view";
}

function getDraftIdForMode(
  teamId: string,
  mode: ReportSourceMode,
  selectedMatchId: string,
  ownerKey: string,
  selectedFreeId: string
): string {
  if (mode === "free") {
    const safeOwner = ownerKey.replace(/[^a-zA-Z0-9_-]/g, "") || "local";
    const safeFreeId = selectedFreeId.replace(/[^a-zA-Z0-9_-]/g, "") || "f_default";
    return `free:${teamId}:u:${safeOwner}:${safeFreeId}`;
  }
  return `match:${selectedMatchId}`;
}

function getLocalDraftStorageKey(teamId: string, draftId: string): string {
  return `iscore_liff_news_v2_doc_${teamId}_${draftId}`;
}

interface LocalUnsentDraftMarker {
  updatedAt: number;
  ownerKey: string;
}

function getLocalUnsentMarkerKey(teamId: string, draftId: string): string {
  return `iscore_liff_news_v2_unsent_${teamId}_${draftId}`;
}

function writeLocalUnsentMarker(
  teamId: string,
  draftId: string,
  ownerKey: string,
  updatedAt: number
): void {
  if (typeof window === "undefined") return;
  try {
    const payload: LocalUnsentDraftMarker = { updatedAt, ownerKey };
    localStorage.setItem(
      getLocalUnsentMarkerKey(teamId, draftId),
      JSON.stringify(payload)
    );
  } catch {
    // ignore quota error
  }
}

function readLocalUnsentMarker(
  teamId: string,
  draftId: string
): LocalUnsentDraftMarker | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(getLocalUnsentMarkerKey(teamId, draftId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.updatedAt === "number" &&
      typeof parsed.ownerKey === "string"
    ) {
      return { updatedAt: parsed.updatedAt, ownerKey: parsed.ownerKey };
    }
  } catch {
    // ignore parse error
  }
  return null;
}

function clearLocalUnsentMarker(teamId: string, draftId: string): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(getLocalUnsentMarkerKey(teamId, draftId));
  } catch {
    // ignore
  }
}

function getLocalModeStorageKey(teamId: string): string {
  return `iscore_liff_news_v2_mode_${teamId}`;
}

function getLocalActiveSelectionKey(teamId: string): string {
  return `iscore_liff_news_v2_sel_${teamId}`;
}

function getLocalFreeActiveIdKey(teamId: string, ownerKey: string): string {
  return `iscore_liff_news_v2_free_sel_${teamId}_${ownerKey}`;
}

function getLocalPersonalFreeListKey(teamId: string, ownerKey: string): string {
  return `iscore_liff_news_v2_free_list_${teamId}_${ownerKey}`;
}

function getLocalReporterStorageKey(teamId: string): string {
  return `iscore_liff_news_v2_rep_${teamId}`;
}

function getLocalReactionPresetsStorageKey(teamId: string): string {
  return `iscore_liff_news_v2_reaction_presets_v1_${teamId}`;
}

function loadLocalReactionPresets(teamId: string): LiveReportReactionPresets {
  if (typeof window === "undefined") {
    return {
      attack: [...DEFAULT_LIVE_REPORT_REACTION_PRESETS.attack],
      defense: [...DEFAULT_LIVE_REPORT_REACTION_PRESETS.defense],
    };
  }
  try {
    const raw = localStorage.getItem(getLocalReactionPresetsStorageKey(teamId));
    if (!raw) {
      return {
        attack: [...DEFAULT_LIVE_REPORT_REACTION_PRESETS.attack],
        defense: [...DEFAULT_LIVE_REPORT_REACTION_PRESETS.defense],
      };
    }
    const parsed = JSON.parse(raw) as unknown;
    return sanitizeLiveReportReactionPresets(parsed);
  } catch {
    return {
      attack: [...DEFAULT_LIVE_REPORT_REACTION_PRESETS.attack],
      defense: [...DEFAULT_LIVE_REPORT_REACTION_PRESETS.defense],
    };
  }
}

function saveLocalReactionPresets(
  teamId: string,
  presets: LiveReportReactionPresets
): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(
      getLocalReactionPresetsStorageKey(teamId),
      JSON.stringify(presets)
    );
  } catch {
    // ignore storage quota errors
  }
}

function resolvePersonalOwnerKey(userId?: string | null): string {
  const cleanedUser = (userId || "").trim().replace(/[^a-zA-Z0-9_-]/g, "");
  if (cleanedUser && cleanedUser !== "demo-user") {
    return cleanedUser;
  }
  if (typeof window !== "undefined") {
    const storageKey = "iscore_liff_news_personal_owner_key";
    let existing = localStorage.getItem(storageKey) || "";
    existing = existing.replace(/[^a-zA-Z0-9_-]/g, "");
    if (!existing) {
      existing = `dev_${Date.now().toString(36)}_${Math.random()
        .toString(36)
        .slice(2, 8)}`;
      localStorage.setItem(storageKey, existing);
    }
    return existing;
  }
  return "local_owner";
}

function buildFreeEntryDisplayLabel(
  entry: PersonalFreeReportEntry,
  idx: number
): { label: string; sublabel: string; badge: string } {
  const d = entry.doc;
  const datePart = d.dateText.trim() || "日付未設定";
  const oppPart = d.opponentName.trim()
    ? `対 ${d.opponentName.trim()}`
    : `フリー速報 #${idx + 1}`;
  const summary = computeScoreboardSummary(d);
  const totalPlays = d.halfInnings.reduce(
    (sum, h) => sum + h.entries.length,
    0
  );
  const subParts = [
    d.tournamentText.trim(),
    d.venueName.trim() ? `@${d.venueName.trim()}` : "",
    totalPlays > 0 ? `${totalPlays}打席記録` : "未入力",
  ].filter(Boolean);

  return {
    label: `${datePart} ${oppPart}`,
    sublabel: subParts.join(" ・ "),
    badge:
      totalPlays > 0
        ? `${summary.firstTotal}-${summary.secondTotal}`
        : "個別登録",
  };
}

function loadPersonalFreeEntriesFromLocal(
  teamId: string,
  ownerKey: string,
  fallbackTeamName: string,
  fallbackReporter: string
): PersonalFreeReportEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(
      getLocalPersonalFreeListKey(teamId, ownerKey)
    );
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        const valid: PersonalFreeReportEntry[] = [];
        for (const item of parsed) {
          if (!item || typeof item !== "object") continue;
          const obj = item as Record<string, unknown>;
          const id = typeof obj.id === "string" ? obj.id.trim() : "";
          const doc = sanitizeLiveReportDocument(obj.doc, fallbackTeamName);
          if (id && doc) {
            valid.push({
              id,
              createdAt:
                typeof obj.createdAt === "number" ? obj.createdAt : Date.now(),
              updatedAt:
                typeof obj.updatedAt === "number" ? obj.updatedAt : Date.now(),
              doc,
            });
          }
        }
        if (valid.length > 0) {
          return valid.sort((a, b) => b.updatedAt - a.updatedAt);
        }
      }
    }
  } catch {
    // ignore parse error
  }

  const initialId = `f_${Date.now().toString(36)}_1`;
  const initialDoc = createInitialLiveReportDocument({
    myTeamName: fallbackTeamName,
    reporterNames: fallbackReporter,
  });
  return [
    {
      id: initialId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      doc: initialDoc,
    },
  ];
}

function savePersonalFreeEntriesToLocal(
  teamId: string,
  ownerKey: string,
  entries: ReadonlyArray<PersonalFreeReportEntry>
): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(
      getLocalPersonalFreeListKey(teamId, ownerKey),
      JSON.stringify(entries)
    );
  } catch {
    // ignore quota error
  }
}

function formatSyncTimeLabel(ts: number | null): string {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function pickRecommendedMatchId(
  list: ReadonlyArray<MatchOptionWithDraft>
): string {
  if (list.length === 0) return "";
  const liveMatch = list.find((m) => m.status === "live");
  if (liveMatch) return liveMatch.id;

  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
    2,
    "0"
  )}-${String(now.getDate()).padStart(2, "0")}`;

  const scheduledList = list.filter((m) => m.status === "scheduled");
  if (scheduledList.length > 0) {
    const upcoming = scheduledList
      .filter((m) => m.date >= todayStr)
      .sort((a, b) => a.date.localeCompare(b.date));
    if (upcoming.length > 0) return upcoming[0].id;
    return scheduledList[0].id;
  }

  return list[0].id;
}

function buildDemoEnrichedRoster(
  referenceDate: string | null
): LiveReportRosterPlayer[] {
  const demoCondOverrides = loadDemoPlayerConditionOverrides();
  return DEMO_LINEUP_PLAYERS.filter((p) => {
    const ov = demoCondOverrides[p.id];
    const eff = resolveLineupPlayerConditionForMatch(
      {
        conditionStatus: ov ? ov.conditionStatus : p.conditionStatus,
        conditionNote: ov ? ov.conditionNote : p.conditionNote,
        conditionPeriods: ov ? ov.conditionPeriods : p.conditionPeriods,
      },
      referenceDate
    );
    return eff.status !== "on_leave";
  }).map((p) => {
    const ov = demoCondOverrides[p.id];
    const periods = ov ? ov.conditionPeriods : p.conditionPeriods;
    const eff = resolveLineupPlayerConditionForMatch(
      {
        conditionStatus: ov ? ov.conditionStatus : p.conditionStatus,
        conditionNote: ov ? ov.conditionNote : p.conditionNote,
        conditionPeriods: periods,
      },
      referenceDate
    );
    return {
      id: p.id,
      name: p.name,
      uniformNumber: p.uniformNumber || "",
      mainPosition: null,
      isActive: p.isActive ?? 1,
      conditionStatus: eff.status,
      conditionNote: eff.note,
      conditionPeriods: periods || [],
      activeConditionPeriod: eff.period,
      joinedAt: p.joinedAt ?? null,
      createdAt: p.createdAt ?? null,
      yesterdayPitches: p.yesterdayPitches ?? 0,
      last7DaysPitches: p.last7DaysPitches ?? 0,
      lastPitchedDate: p.lastPitchedDate ?? null,
      lastPitchedPitches: p.lastPitchedPitches ?? null,
    };
  });
}

function LiffNewsGeneratorContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryMatchId =
    searchParams.get("matchId") || searchParams.get("id") || "";

  const {
    currentTeam,
    isDemo,
    profile,
    liff,
    isInClient,
    openCurrentPageInExternalBrowser,
  } = useLiff();
  const [isOpeningExternalBrowser, setIsOpeningExternalBrowser] = useState(false);
  const { canMutate, canEditScore, isDemoMode } = useLiffPermissions();
  const { scoreTeamName } = useScoreTeamDisplayName("自チーム");
  const practiceMatchLabel = usePracticeMatchLabel();

  const [mounted, setMounted] = useState(false);

  // 起動時モード選択ダイアログ（個別試合カードから ?matchId=... 指定で開いた場合のみスキップ）
  const [showEntryModeModal, setShowEntryModeModal] = useState<boolean>(
    () => !queryMatchId
  );
  const [entryMatchId, setEntryMatchId] = useState<string>("");
  const [entryFreeId, setEntryFreeId] = useState<string>("");
  const [isApplyingEntryChoice, setIsApplyingEntryChoice] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (queryMatchId) {
      setShowEntryModeModal(false);
    }
  }, [queryMatchId]);

  const resolvedTeamId = useMemo(() => {
    if (isDemo || currentTeam?.id === "demo-team") return "demo-team";
    if (currentTeam?.id) return currentTeam.id;
    if (typeof window !== "undefined") {
      const stored = localStorage.getItem("iscore_selectedTeamId") || "";
      if (stored) return stored;
    }
    return "demo-team";
  }, [currentTeam?.id, isDemo]);

  const personalOwnerKey = useMemo(
    () => resolvePersonalOwnerKey(profile?.userId || null),
    [profile?.userId]
  );

  const [reportMode, setReportMode] = useState<ReportSourceMode>("match");
  const [matchAccessMode, setMatchAccessMode] =
    useState<MatchAccessMode>("edit");
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("pad");
  // 上部スコアボードの折りたたみ（1行サマリー表示）。端末ごとに localStorage で記憶
  const [isScoreboardCollapsed, setIsScoreboardCollapsed] = useState(false);
  useEffect(() => {
    try {
      setIsScoreboardCollapsed(
        localStorage.getItem(SCOREBOARD_COLLAPSED_STORAGE_KEY) === "1"
      );
    } catch {
      // localStorage 不可環境では既定（展開）のまま
    }
  }, []);
  const toggleScoreboardCollapsed = () => {
    setIsScoreboardCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SCOREBOARD_COLLAPSED_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // 保存失敗は無視（表示切替のみ反映）
      }
      return next;
    });
  };

  // 攻守別「一言」プリセット（チームごとに端末の localStorage へ保存・設定タブで編集可）
  const [reactionPresets, setReactionPresets] =
    useState<LiveReportReactionPresets>(() => ({
      attack: [...DEFAULT_LIVE_REPORT_REACTION_PRESETS.attack],
      defense: [...DEFAULT_LIVE_REPORT_REACTION_PRESETS.defense],
    }));
  const [setupFocusSection, setSetupFocusSection] = useState<
    "reactions-attack" | "reactions-defense" | null
  >(null);

  useEffect(() => {
    setReactionPresets(loadLocalReactionPresets(resolvedTeamId));
  }, [resolvedTeamId]);

  // 自チームのスコア記号設定（清書プレビュー描画に使用・チーム切替時に完全分離）
  const [teamSymbolRules, setTeamSymbolRules] = useState<ScorebookSymbolRules>(
    DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES
  );

  useEffect(() => {
    const cached = loadCachedTeamSymbolRules(resolvedTeamId);
    setTeamSymbolRules(cached ?? DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES);
  }, [resolvedTeamId]);

  const handleChangeReactionPresets = useCallback(
    (
      updater: (prev: LiveReportReactionPresets) => LiveReportReactionPresets
    ) => {
      setReactionPresets((prev) => {
        const next = sanitizeLiveReportReactionPresets(updater(prev));
        saveLocalReactionPresets(resolvedTeamId, next);
        return next;
      });
    },
    [resolvedTeamId]
  );

  const [callerReporter, setCallerReporter] = useState<CallerReporterInfo>({
    memberName: null,
    displayName: null,
    canManageOrScore: false,
  });
  const effectiveCanMutate =
    resolvedTeamId === "demo-team" ||
    isDemo ||
    isDemoMode ||
    (callerReporter.canMutate ?? canMutate);
  const effectiveCanMutateRef = useRef<boolean>(effectiveCanMutate);
  useEffect(() => {
    effectiveCanMutateRef.current = effectiveCanMutate;
  }, [effectiveCanMutate]);
  const [cloudEditorOwnerKey, setCloudEditorOwnerKey] = useState<string | null>(
    null
  );
  const [cloudEditorName, setCloudEditorName] = useState<string | null>(null);
  const [viewerHalfOverride, setViewerHalfOverride] = useState<{
    inning: number;
    isBottom: boolean;
  } | null>(null);
  const [showTakeoverConfirmModal, setShowTakeoverConfirmModal] =
    useState(false);
  const [takeoverTargetMatchId, setTakeoverTargetMatchId] = useState<
    string | null
  >(null);
  const [isClaimingLock, setIsClaimingLock] = useState(false);

  const [matches, setMatches] = useState<MatchOptionWithDraft[]>([]);
  const [rosterPlayers, setRosterPlayers] = useState<NewsRosterPlayer[]>(
    []
  );
  const [lineupTemplates, setLineupTemplates] = useState<LineupTemplateItem[]>(
    []
  );
  const [selectedMatchKey, setSelectedMatchKey] = useState<string>("");
  const [activeBundle, setActiveBundle] = useState<MatchBundlePayload | null>(
    null
  );

  // フリー作成（個人ごとの個別登録リスト・他メンバーとは共有しない）
  const [freeEntries, setFreeEntries] = useState<PersonalFreeReportEntry[]>([]);
  const [selectedFreeId, setSelectedFreeId] = useState<string>("");

  const [doc, setDoc] = useState<LiveReportV2Document>(() =>
    createInitialLiveReportDocument({ myTeamName: "自チーム" })
  );
  const [pendingPitches, setPendingPitches] = useState<LiveReportPitchType[]>(
    []
  );
  const [contextOrgCategory, setContextOrgCategory] = useState<string | null>(
    null
  );
  const [contextTeamPitchLimit, setContextTeamPitchLimit] = useState<
    number | null
  >(null);

  const [outputMode, setOutputMode] = useState<LiveReportOutputMode>("full");
  const [copied, setCopied] = useState(false);

  const [isLoadingContext, setIsLoadingContext] = useState(true);
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [lastSyncedBy, setLastSyncedBy] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine !== false
  );
  const [retryAttempt, setRetryAttempt] = useState<number>(0);
  const [showResetConfirm, setShowResetConfirm] = useState(false);

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryAttemptRef = useRef<number>(0);
  const isHydratingRef = useRef<boolean>(true);
  const docRef = useRef<LiveReportV2Document>(doc);
  const reportModeRef = useRef<ReportSourceMode>(reportMode);
  const matchAccessModeRef = useRef<MatchAccessMode>(matchAccessMode);
  const callerReporterRef = useRef<CallerReporterInfo>(callerReporter);
  const selectedFreeIdRef = useRef<string>(selectedFreeId);
  const baseDocRef = useRef<LiveReportV2Document | null>(null);
  const baseUpdatedAtRef = useRef<number | null>(null);
  const hasPendingLocalSaveRef = useRef<boolean>(false);
  const isPushingRef = useRef<boolean>(false);
  const queuedPushRef = useRef<boolean>(false);
  const isPollingRef = useRef<boolean>(false);
  const lastSyncActivityAtRef = useRef<number>(Date.now());
  const pushDraftRef = useRef<
    ((options?: {
      silent?: boolean;
      takeoverEditor?: boolean;
      preferKeepalive?: boolean;
    }) => Promise<void>) | null
  >(null);
  const flushOnUnmountRef = useRef<(preferKeepalive?: boolean) => void>(
    () => {}
  );

  const selectedMatch = useMemo(
    () =>
      reportMode === "match"
        ? matches.find((m) => m.id === selectedMatchKey) || null
        : null,
    [reportMode, matches, selectedMatchKey]
  );

  const isReadOnlyViewer =
    reportMode === "match" &&
    Boolean(selectedMatchKey) &&
    matchAccessMode === "view";

  const activeDraftId = useMemo(
    () =>
      getDraftIdForMode(
        resolvedTeamId,
        reportMode,
        selectedMatchKey,
        personalOwnerKey,
        selectedFreeId
      ),
    [
      resolvedTeamId,
      reportMode,
      selectedMatchKey,
      personalOwnerKey,
      selectedFreeId,
    ]
  );

  const activeDraftIdRef = useRef<string>(activeDraftId);
  useEffect(() => {
    activeDraftIdRef.current = activeDraftId;
  }, [activeDraftId]);
  useEffect(() => {
    docRef.current = doc;
  }, [doc]);
  useEffect(() => {
    reportModeRef.current = reportMode;
  }, [reportMode]);
  useEffect(() => {
    matchAccessModeRef.current = matchAccessMode;
  }, [matchAccessMode]);
  useEffect(() => {
    callerReporterRef.current = callerReporter;
  }, [callerReporter]);
  useEffect(() => {
    selectedFreeIdRef.current = selectedFreeId;
  }, [selectedFreeId]);

  const syncMatchLockMetaInList = useCallback(
    (
      matchId: string,
      meta: {
        editorOwnerKey: string | null;
        editorName: string | null;
        editorUpdatedAt?: number | null;
        hasCloudDraft?: boolean;
      }
    ) => {
      if (!matchId) return;
      setMatches((prev) =>
        prev.map((m) =>
          m.id === matchId
            ? {
                ...m,
                editorOwnerKey: meta.editorOwnerKey,
                editorName: meta.editorName,
                editorUpdatedAt:
                  meta.editorUpdatedAt !== undefined
                    ? meta.editorUpdatedAt
                    : m.editorUpdatedAt,
                hasCloudDraft:
                  meta.hasCloudDraft !== undefined
                    ? meta.hasCloudDraft
                    : m.hasCloudDraft,
              }
            : m
        )
      );
    },
    []
  );

  const resolveMyReporterDisplayName = useCallback((): string | null => {
    return (
      callerReporterRef.current.memberName?.trim() ||
      callerReporterRef.current.displayName?.trim() ||
      profile?.displayName?.trim() ||
      docRef.current.reporterNames.trim() ||
      null
    );
  }, [profile?.displayName]);

  // 入力担当ロックの明示取得・引き継ぎ
  const claimMatchEditorLock = useCallback(
    async (
      targetMatchId: string,
      takeover: boolean,
      silent = false
    ): Promise<boolean> => {
      if (!targetMatchId) return false;
      if (resolvedTeamId === "demo-team") {
        const myName = resolveMyReporterDisplayName() || "体験担当";
        matchAccessModeRef.current = "edit";
        setMatchAccessMode("edit");
        setViewerHalfOverride(null);
        setCloudEditorOwnerKey(personalOwnerKey);
        setCloudEditorName(myName);
        syncMatchLockMetaInList(targetMatchId, {
          editorOwnerKey: personalOwnerKey,
          editorName: myName,
          editorUpdatedAt: Date.now(),
        });
        return true;
      }
      if (!effectiveCanMutateRef.current) {
        matchAccessModeRef.current = "view";
        setMatchAccessMode("view");
        setViewerHalfOverride(null);
        if (!silent) {
          toast.info("閲覧専用メンバーのため、閲覧モードで表示しています");
        }
        return false;
      }

      setIsClaimingLock(true);
      try {
        const res = await fetch("/api/liff/news-generator/editor-lock", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId: resolvedTeamId,
            matchId: targetMatchId,
            ownerKey: personalOwnerKey,
            editorName: resolveMyReporterDisplayName(),
            action: "claim",
            takeover,
          }),
        });
        const json = (await res.json()) as EditorLockApiResponse;

        if (!res.ok || !json.success) {
          const remoteOwner = json.editorOwnerKey ?? null;
          const remoteName = json.updatedByName ?? null;
          setCloudEditorOwnerKey(remoteOwner);
          setCloudEditorName(remoteName);
          syncMatchLockMetaInList(targetMatchId, {
            editorOwnerKey: remoteOwner,
            editorName: remoteName,
            editorUpdatedAt: json.updatedAt ?? undefined,
          });
          matchAccessModeRef.current = "view";
          setMatchAccessMode("view");
          setViewerHalfOverride(null);
          if (!silent) {
            toast.info(
              json.error || "担当外または他メンバー入力中のため閲覧モードで開きました"
            );
          }
          return false;
        }

        const effectiveOwner = json.editorOwnerKey ?? personalOwnerKey;
        const effectiveName =
          json.updatedByName ?? resolveMyReporterDisplayName();
        matchAccessModeRef.current = "edit";
        setMatchAccessMode("edit");
        setViewerHalfOverride(null);
        setCloudEditorOwnerKey(effectiveOwner);
        setCloudEditorName(effectiveName);
        syncMatchLockMetaInList(targetMatchId, {
          editorOwnerKey: effectiveOwner,
          editorName: effectiveName,
          editorUpdatedAt: json.updatedAt ?? Date.now(),
          hasCloudDraft: json.cloudDraft ? true : undefined,
        });

        const expectedDraftId = getDraftIdForMode(
          resolvedTeamId,
          "match",
          targetMatchId,
          personalOwnerKey,
          selectedFreeIdRef.current
        );
        if (
          json.cloudDraft &&
          activeDraftIdRef.current === expectedDraftId &&
          (takeover || !hasPendingLocalSaveRef.current)
        ) {
          baseDocRef.current = json.cloudDraft.report;
          baseUpdatedAtRef.current = json.cloudDraft.updatedAt;
          docRef.current = json.cloudDraft.report;
          setDoc(json.cloudDraft.report);
          setLastSyncedAt(json.cloudDraft.updatedAt);
          setLastSyncedBy(json.cloudDraft.updatedByName);
          clearLocalUnsentMarker(resolvedTeamId, expectedDraftId);
          if (typeof window !== "undefined") {
            localStorage.setItem(
              getLocalDraftStorageKey(resolvedTeamId, expectedDraftId),
              JSON.stringify(json.cloudDraft.report)
            );
          }
        }
        return true;
      } catch (err) {
        console.error(err);
        if (!silent) {
          toast.error("入力担当の取得に失敗しました");
        }
        return false;
      } finally {
        setIsClaimingLock(false);
      }
    },
    [
      resolvedTeamId,
      personalOwnerKey,
      resolveMyReporterDisplayName,
      syncMatchLockMetaInList,
    ]
  );

  // 指定試合＋バンドルから初期 LiveReportV2Document を組み立てる
  const buildDocumentFromMatchAndBundle = useCallback(
    (
      matchOpt: MatchOptionWithDraft | null,
      bundle: MatchBundlePayload | null,
      fallbackReporter: string
    ): LiveReportV2Document => {
      if (!matchOpt) {
        return createInitialLiveReportDocument({
          myTeamName: scoreTeamName,
          reporterNames: fallbackReporter,
        });
      }

      const effectiveReporters =
        matchOpt.lineLiveAssignees.length > 0
          ? matchOpt.lineLiveAssignees.join("、")
          : fallbackReporter;

      const tournamentLabel =
        matchOpt.tournamentName &&
        !isGenericMatchTournamentName(
          matchOpt.tournamentName,
          practiceMatchLabel
        )
          ? matchOpt.tournamentName
          : matchOpt.matchType === "official"
          ? "公式戦"
          : matchOpt.matchType === "exchange"
          ? "交流戦"
          : practiceMatchLabel;

      let nextDoc = createInitialLiveReportDocument({
        matchId: matchOpt.id,
        myTeamName: scoreTeamName,
        opponentName: matchOpt.opponent,
        date: matchOpt.date,
        tournamentName: tournamentLabel,
        venueName: matchOpt.venueShortName || matchOpt.venueName || "",
        battingOrder: matchOpt.battingOrder,
        regulationInnings: matchOpt.innings || 7,
        opponentBatterCount:
          bundle?.opponentBatterCount || matchOpt.opponentBatterCount || 9,
        reporterNames: effectiveReporters,
      });

      // スタメン・DH先発投手・相手オーダー・控え出欠を反映
      if (bundle) {
        nextDoc = mergeSavedMatchLineupIntoDoc(
          nextDoc,
          {
            myLineup: bundle.lineup.map((item, idx) => ({
              order: item.order || idx + 1,
              position: item.position || "",
              playerId: item.playerId || "",
              name: item.playerName || "",
              uniformNumber: item.uniformNumber || "",
            })),
            dhStarterPitcher: bundle.dhStarterPitcher ?? null,
            opponentLineup: bundle.opponentLineup,
            opponentBench: bundle.opponentBench,
            myAttendance: bundle.myAttendance,
          },
          { overwriteFilled: true }
        );
      }

      // 終了済み試合等でスコアブック取込データがある場合は自動展開
      if (bundle?.scorebookSnapshot) {
        nextDoc = hydrateLiveReportFromScorebookSnapshot({
          baseDoc: nextDoc,
          topStructure: bundle.scorebookSnapshot.topStructure,
          bottomStructure: bundle.scorebookSnapshot.bottomStructure,
          topAtBats: bundle.scorebookSnapshot.topAtBats,
          bottomAtBats: bundle.scorebookSnapshot.bottomAtBats,
          matchStatus: matchOpt.status,
        });
      } else if (
        (bundle && bundle.playLogs.length > 0) ||
        matchOpt.myInningScores.length > 0 ||
        matchOpt.opponentInningScores.length > 0
      ) {
        nextDoc = hydrateLiveReportFromLegacyLogsAndScores({
          baseDoc: nextDoc,
          playLogs: bundle?.playLogs || [],
          myInningScores: matchOpt.myInningScores,
          opponentInningScores: matchOpt.opponentInningScores,
          matchStatus: matchOpt.status,
        });
      }

      return nextDoc;
    },
    [scoreTeamName, practiceMatchLabel]
  );

  // デモチーム用バンドル構築
  const buildDemoBundle = useCallback(
    (
      matchId: string,
      matchOpt: MatchOptionWithDraft | null
    ): MatchBundlePayload => {
      const demoLineupData = loadDemoMatchLineups(matchId);
      const splitMy = splitLoadedMyLineupSlots(demoLineupData.myLineup);
      const lineup = splitMy.battingSlots.map((s, idx) => ({
        order: s.order || idx + 1,
        position: s.position || "",
        playerId: s.playerId || null,
        playerName: s.name || "",
        uniformNumber: s.uniformNumber || "",
      }));

      let scorebookSnapshot: MatchBundlePayload["scorebookSnapshot"] = null;
      if (matchOpt && matchOpt.status === "finished") {
        const isMyFirst = matchOpt.battingOrder === "first";
        const demoSaved = buildDemoScorebookSavedBundle({
          matchId,
          isMyTeamFirst: isMyFirst,
          myTeamName: scoreTeamName,
          opponentName: matchOpt.opponent,
        });
        scorebookSnapshot = {
          topStructure: demoSaved.topStructure,
          bottomStructure: demoSaved.bottomStructure,
          topAtBats: demoSaved.topAtBats,
          bottomAtBats: demoSaved.bottomAtBats,
        };
      }

      const tournamentRules =
        matchOpt &&
        (matchOpt.tournamentId ||
          matchOpt.tournamentName ||
          matchOpt.tournamentTimeLimit ||
          matchOpt.tournamentColdGameRule ||
          matchOpt.tournamentTiebreakerRule ||
          matchOpt.tournamentPitchLimitRule ||
          matchOpt.tournamentBracketUrl)
          ? {
              tournamentId: matchOpt.tournamentId ?? null,
              tournamentName: matchOpt.tournamentName ?? null,
              category: matchOpt.tournamentCategory ?? "gakudou",
              timeLimit: matchOpt.tournamentTimeLimit ?? null,
              coldGameRule: matchOpt.tournamentColdGameRule ?? null,
              tiebreakerRule: matchOpt.tournamentTiebreakerRule ?? null,
              pitchLimitRule: matchOpt.tournamentPitchLimitRule ?? null,
              bracketUrl: matchOpt.tournamentBracketUrl ?? null,
            }
          : null;

      return {
        matchId,
        matchDate: matchOpt?.date ?? null,
        matchStatus: matchOpt?.status ?? null,
        matchCreatedAt: null,
        opponentBatterCount: Math.max(
          9,
          demoLineupData.opponentLineup?.length || 9
        ),
        tournamentRules,
        lineup,
        dhStarterPitcher: splitMy.dhPitcher,
        opponentLineup: demoLineupData.opponentLineup || [],
        opponentBench: demoLineupData.opponentBench || [],
        myAttendance: demoLineupData.myAttendance || {},
        scheduleAbsents: [],
        scorebookSnapshot,
        playLogs: [],
        cloudDraft: null,
      };
    },
    [scoreTeamName]
  );

  // 1. チーム切替・初回マウント時のコンテキスト読み込み
  useEffect(() => {
    let cancelled = false;
    isHydratingRef.current = true;
    setIsLoadingContext(true);
    setShowResetConfirm(false);
    setShowTakeoverConfirmModal(false);
    setViewerHalfOverride(null);
    setLastSyncedAt(null);
    setLastSyncedBy(null);
    setCloudEditorOwnerKey(null);
    setCloudEditorName(null);

    const savedReporter =
      typeof window !== "undefined"
        ? localStorage.getItem(getLocalReporterStorageKey(resolvedTeamId)) || ""
        : "";

    async function loadContext() {
      // まず個人用のフリー作成リストをローカルから復元
      let mergedFreeList = loadPersonalFreeEntriesFromLocal(
        resolvedTeamId,
        personalOwnerKey,
        scoreTeamName,
        savedReporter
      );
      const savedFreeId =
        typeof window !== "undefined"
          ? localStorage.getItem(
              getLocalFreeActiveIdKey(resolvedTeamId, personalOwnerKey)
            ) || ""
          : "";

      // A. デモチームモード
      if (resolvedTeamId === "demo-team") {
        const demoCards = getHydratedDemoMatchCards();
        const demoMatches: MatchOptionWithDraft[] = demoCards.map((m) => {
          const ops = parseMatchDayOpsJson(m.matchDayOps);
          const lineRole = (ops.staffRoles || []).find(
            (r) => r.roleKey === "line_live" || r.roleLabel.includes("速報")
          );
          const assignees = (lineRole?.assignees || []).map((a) =>
            a.replace(/\s*(さん|様|パパ|ママ|父|母)\s*$/g, "").trim()
          );
          return {
            id: m.id,
            date: m.date,
            opponent: m.opponent,
            matchType: m.matchType || "official",
            status: m.status,
            battingOrder: m.battingOrder === "second" ? "second" : "first",
            innings: m.innings || 7,
            myScore: m.myScore,
            opponentScore: m.opponentScore,
            myInningScores: m.myInningScores || [],
            opponentInningScores: m.opponentInningScores || [],
            tournamentId: m.tournamentId || null,
            tournamentName: m.tournamentName || null,
            tournamentCategory:
              m.matchType === "official" || m.tournamentId ? "gakudou" : null,
            tournamentTimeLimit: m.tournamentTimeLimit || null,
            tournamentColdGameRule: m.tournamentColdGameRule || null,
            tournamentTiebreakerRule: m.tournamentTiebreakerRule || null,
            tournamentPitchLimitRule: m.tournamentPitchLimitRule || null,
            tournamentBracketUrl: m.tournamentBracketUrl || null,
            venueName: m.venueName || null,
            venueShortName: m.venueShortName || null,
            hasScorebook: Boolean(m.hasScorebook || m.status === "finished"),
            hasLineup: Boolean(m.hasLineup || m.status === "finished"),
            lineLiveAssignees: assignees,
            isMyLineLiveAssigned: true,
            editorOwnerKey: null,
            editorName: null,
            editorUpdatedAt: null,
            hasCloudDraft: false,
          };
        });

        let demoTemplates: LineupTemplateItem[] = [];
        if (typeof window !== "undefined") {
          try {
            const rawTpl = localStorage.getItem("iscore_demo_lineup_templates");
            if (rawTpl) {
              const parsed = JSON.parse(rawTpl) as unknown;
              if (Array.isArray(parsed)) {
                demoTemplates = parsed as LineupTemplateItem[];
              }
            }
          } catch {
            // ignore
          }
        }

        const savedModeRaw =
          typeof window !== "undefined"
            ? localStorage.getItem(getLocalModeStorageKey("demo-team")) || ""
            : "";
        const savedSel =
          typeof window !== "undefined"
            ? localStorage.getItem(getLocalActiveSelectionKey("demo-team")) || ""
            : "";

        const initialMode: ReportSourceMode = queryMatchId
          ? "match"
          : savedModeRaw === "free" || demoMatches.length === 0
          ? "free"
          : "match";

        const recommendedDemoMatchId = pickRecommendedMatchId(demoMatches);
        const liveDemoMatch = demoMatches.find((m) => m.status === "live");
        const initialMatchKey =
          (queryMatchId && demoMatches.some((m) => m.id === queryMatchId)
            ? queryMatchId
            : "") ||
          liveDemoMatch?.id ||
          (savedSel && demoMatches.some((m) => m.id === savedSel)
            ? savedSel
            : recommendedDemoMatchId);

        const initialFreeEntry =
          mergedFreeList.find((f) => f.id === savedFreeId) || mergedFreeList[0];

        const targetMatch =
          initialMode === "match"
            ? demoMatches.find((m) => m.id === initialMatchKey) || null
            : null;
        const demoRoster = buildDemoEnrichedRoster(targetMatch?.date || null);
        const bundle =
          initialMode === "match" && initialMatchKey
            ? buildDemoBundle(initialMatchKey, targetMatch)
            : null;
        const draftId = getDraftIdForMode(
          "demo-team",
          initialMode,
          initialMatchKey,
          personalOwnerKey,
          initialFreeEntry.id
        );

        const localRaw =
          typeof window !== "undefined"
            ? localStorage.getItem(getLocalDraftStorageKey("demo-team", draftId))
            : null;
        const localParsed = localRaw
          ? sanitizeLiveReportDocument(
              (() => {
                try {
                  return JSON.parse(localRaw) as unknown;
                } catch {
                  return null;
                }
              })(),
              scoreTeamName
            )
          : null;

        if (!cancelled) {
          const demoCaller: CallerReporterInfo = {
            memberName: null,
            displayName: profile?.displayName || null,
            canManageOrScore: true,
          };
          callerReporterRef.current = demoCaller;
          setCallerReporter(demoCaller);
          setContextOrgCategory("gakudou");
          setContextTeamPitchLimit(70);
          matchAccessModeRef.current = "edit";
          setMatchAccessMode("edit");

          const syncedLocalDemoDoc =
            initialMode === "match" && localParsed && initialMatchKey
              ? mergeSavedMatchLineupIntoDoc(
                  localParsed,
                  loadDemoMatchLineups(initialMatchKey),
                  { overwriteFilled: true }
                )
              : localParsed;

          const initialDemoDoc =
            initialMode === "free"
              ? initialFreeEntry.doc
              : syncedLocalDemoDoc ||
                buildDocumentFromMatchAndBundle(
                  targetMatch,
                  bundle,
                  savedReporter
                );
          baseDocRef.current = null;
          baseUpdatedAtRef.current = null;
          hasPendingLocalSaveRef.current = false;
          queuedPushRef.current = false;
          activeDraftIdRef.current = draftId;
          reportModeRef.current = initialMode;
          selectedFreeIdRef.current = initialFreeEntry.id;
          docRef.current = initialDemoDoc;
          setMatches(demoMatches);
          setRosterPlayers(demoRoster);
          setLineupTemplates(demoTemplates);
          setFreeEntries(mergedFreeList);
          setSelectedFreeId(initialFreeEntry.id);
          setEntryFreeId(initialFreeEntry.id);
          setReportMode(initialMode);
          setSelectedMatchKey(initialMatchKey);
          setEntryMatchId(initialMatchKey);
          setActiveBundle(bundle);
          setDoc(initialDemoDoc);
          setIsLoadingContext(false);
          isHydratingRef.current = false;
        }
        return;
      }

      // B. 実チームDBモード
      try {
        baseDocRef.current = null;
        baseUpdatedAtRef.current = null;
        hasPendingLocalSaveRef.current = false;
        queuedPushRef.current = false;

        const savedModeRaw =
          typeof window !== "undefined"
            ? localStorage.getItem(getLocalModeStorageKey(resolvedTeamId)) || ""
            : "";
        const savedSel =
          typeof window !== "undefined"
            ? localStorage.getItem(getLocalActiveSelectionKey(resolvedTeamId)) ||
              ""
            : "";
        const candidateMatchId =
          queryMatchId ||
          (savedSel && savedSel !== "__free__" ? savedSel : "");

        const url = `/api/liff/news-generator/context?teamId=${encodeURIComponent(
          resolvedTeamId
        )}&ownerKey=${encodeURIComponent(personalOwnerKey)}${
          candidateMatchId
            ? `&matchId=${encodeURIComponent(candidateMatchId)}`
            : ""
        }`;

        const res = await fetch(url, { cache: "no-store" });
        const json = (await res.json()) as ContextApiResponse;
        if (cancelled) return;

        if (!res.ok || !json.success) {
          throw new Error(json.error || "初期データの取得に失敗しました");
        }

        const fetchedCaller: CallerReporterInfo = json.callerReporter || {
          memberName: null,
          displayName: profile?.displayName || null,
          canManageOrScore: false,
        };
        callerReporterRef.current = fetchedCaller;
        setCallerReporter(fetchedCaller);
        setContextOrgCategory(json.team?.orgCategory ?? null);
        setContextTeamPitchLimit(
          typeof json.team?.teamPitchCountLimit === "number"
            ? json.team.teamPitchCountLimit
            : null
        );
        const parsedSymbolRules = parseScorebookSymbolRulesJson(
          json.team?.scorebookSymbolRules
        );
        if (parsedSymbolRules) {
          setTeamSymbolRules(parsedSymbolRules);
          saveCachedTeamSymbolRules(parsedSymbolRules, resolvedTeamId);
        } else {
          setTeamSymbolRules(DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES);
          saveCachedTeamSymbolRules(null, resolvedTeamId);
        }

        const fetchedMatches = json.matches || [];
        let fetchedPlayers = json.players || [];
        const serverTemplates = Array.isArray(json.templates)
          ? json.templates
          : [];
        let personalTemplates: LineupTemplateItem[] = [];
        if (typeof window !== "undefined" && fetchedCaller.canMutate === false) {
          try {
            const rawPersonal = localStorage.getItem(
              `iscore_personal_lineup_templates_${resolvedTeamId}`
            );
            if (rawPersonal) {
              const parsed = JSON.parse(rawPersonal) as unknown;
              if (Array.isArray(parsed)) {
                personalTemplates = parsed as LineupTemplateItem[];
              }
            }
          } catch {
            // ignore
          }
        }
        setMatches(fetchedMatches);
        setLineupTemplates([...personalTemplates, ...serverTemplates]);

        // サーバーに保存されている本人専用の個別フリー作成データがあればマージ
        if (
          Array.isArray(json.personalFreeDrafts) &&
          json.personalFreeDrafts.length > 0
        ) {
          const byId = new Map<string, PersonalFreeReportEntry>();
          for (const loc of mergedFreeList) {
            byId.set(loc.id, loc);
          }
          for (const rem of json.personalFreeDrafts) {
            const existing = byId.get(rem.freeId);
            if (!existing || rem.updatedAt >= existing.updatedAt) {
              byId.set(rem.freeId, {
                id: rem.freeId,
                createdAt: existing?.createdAt ?? rem.updatedAt,
                updatedAt: rem.updatedAt,
                doc: rem.report,
              });
            }
          }
          mergedFreeList = Array.from(byId.values()).sort(
            (a, b) => b.updatedAt - a.updatedAt
          );
          savePersonalFreeEntriesToLocal(
            resolvedTeamId,
            personalOwnerKey,
            mergedFreeList
          );
        }

        setFreeEntries(mergedFreeList);
        const initialFreeEntry =
          mergedFreeList.find((f) => f.id === savedFreeId) || mergedFreeList[0];
        setSelectedFreeId(initialFreeEntry.id);
        setEntryFreeId(initialFreeEntry.id);
        selectedFreeIdRef.current = initialFreeEntry.id;

        const recommendedMatchId = pickRecommendedMatchId(fetchedMatches);
        const liveFetchedMatch = fetchedMatches.find((m) => m.status === "live");
        const resolvedMatchKey =
          (queryMatchId && fetchedMatches.some((m) => m.id === queryMatchId)
            ? queryMatchId
            : "") ||
          liveFetchedMatch?.id ||
          (savedSel && fetchedMatches.some((m) => m.id === savedSel)
            ? savedSel
            : recommendedMatchId);

        const initialMode: ReportSourceMode = queryMatchId
          ? "match"
          : savedModeRaw === "free" || fetchedMatches.length === 0
          ? "free"
          : "match";

        setReportMode(initialMode);
        reportModeRef.current = initialMode;
        setSelectedMatchKey(resolvedMatchKey);
        setEntryMatchId(resolvedMatchKey);

        let bundle: MatchBundlePayload | null = null;
        if (initialMode === "match" && resolvedMatchKey) {
          if (json.matchBundle && json.matchBundle.matchId === resolvedMatchKey) {
            bundle = json.matchBundle;
          } else {
            const bRes = await fetch(
              `/api/liff/news-generator/match-bundle?teamId=${encodeURIComponent(
                resolvedTeamId
              )}&matchId=${encodeURIComponent(resolvedMatchKey)}`,
              { cache: "no-store" }
            );
            const bJson = (await bRes.json()) as MatchBundleApiResponse;
            if (cancelled) return;
            bundle = bJson.matchBundle || null;
            if (Array.isArray(bJson.players)) {
              fetchedPlayers = bJson.players;
            }
          }
        }
        setRosterPlayers(fetchedPlayers);
        setActiveBundle(bundle);

        const draftId = getDraftIdForMode(
          resolvedTeamId,
          initialMode,
          resolvedMatchKey,
          personalOwnerKey,
          initialFreeEntry.id
        );
        activeDraftIdRef.current = draftId;

        if (initialMode === "free") {
          matchAccessModeRef.current = "edit";
          setMatchAccessMode("edit");
          baseDocRef.current = initialFreeEntry.doc;
          baseUpdatedAtRef.current = initialFreeEntry.updatedAt;
          docRef.current = initialFreeEntry.doc;
          setDoc(initialFreeEntry.doc);
          setLastSyncedAt(initialFreeEntry.updatedAt);
          setLastSyncedBy(null);
        } else {
          const cloudDraft = bundle?.cloudDraft || null;
          const targetMatch =
            fetchedMatches.find((m) => m.id === resolvedMatchKey) || null;
          const draftOwnerKey =
            cloudDraft?.editorOwnerKey ?? targetMatch?.editorOwnerKey ?? null;
          const draftEditorName =
            cloudDraft?.updatedByName ?? targetMatch?.editorName ?? null;

          const initialAccess = resolveInitialMatchAccessMode({
            matchOpt: targetMatch,
            draftEditorOwnerKey: draftOwnerKey,
            myOwnerKey: personalOwnerKey,
            canManageOrScore: fetchedCaller.canManageOrScore,
            canMutate: fetchedCaller.canMutate ?? effectiveCanMutateRef.current,
            isDemoTeam: false,
          });
          matchAccessModeRef.current = initialAccess;
          setMatchAccessMode(initialAccess);
          setCloudEditorOwnerKey(draftOwnerKey);
          setCloudEditorName(draftEditorName);

          const localRaw =
            typeof window !== "undefined"
              ? localStorage.getItem(
                  getLocalDraftStorageKey(resolvedTeamId, draftId)
                )
              : null;
          const localParsed = localRaw
            ? sanitizeLiveReportDocument(
                (() => {
                  try {
                    return JSON.parse(localRaw) as unknown;
                  } catch {
                    return null;
                  }
                })(),
                scoreTeamName
              )
            : null;

          const unsentMarker = readLocalUnsentMarker(resolvedTeamId, draftId);
          const preferLocalUnsent =
            initialAccess === "edit" &&
            Boolean(localParsed) &&
            Boolean(unsentMarker) &&
            unsentMarker!.ownerKey === personalOwnerKey &&
            (!draftOwnerKey || draftOwnerKey === personalOwnerKey) &&
            unsentMarker!.updatedAt > (cloudDraft?.updatedAt ?? 0);

          if (preferLocalUnsent && localParsed) {
            baseDocRef.current = cloudDraft?.report ?? null;
            baseUpdatedAtRef.current = cloudDraft?.updatedAt ?? null;
            docRef.current = localParsed;
            setDoc(localParsed);
            setLastSyncedAt(cloudDraft?.updatedAt ?? null);
            setLastSyncedBy(cloudDraft?.updatedByName ?? null);
            hasPendingLocalSaveRef.current = true;
            setTimeout(() => {
              if (!cancelled && activeDraftIdRef.current === draftId) {
                void pushDraftRef.current?.({ silent: true });
              }
            }, 150);
          } else if (cloudDraft) {
            baseDocRef.current = cloudDraft.report;
            baseUpdatedAtRef.current = cloudDraft.updatedAt;
            docRef.current = cloudDraft.report;
            setDoc(cloudDraft.report);
            setLastSyncedAt(cloudDraft.updatedAt);
            setLastSyncedBy(cloudDraft.updatedByName);
            clearLocalUnsentMarker(resolvedTeamId, draftId);
            if (initialAccess === "edit" && typeof window !== "undefined") {
              localStorage.setItem(
                getLocalDraftStorageKey(resolvedTeamId, draftId),
                JSON.stringify(cloudDraft.report)
              );
            }
          } else if (initialAccess === "edit" && localParsed) {
            baseDocRef.current = null;
            baseUpdatedAtRef.current = null;
            docRef.current = localParsed;
            setDoc(localParsed);
          } else {
            const built = buildDocumentFromMatchAndBundle(
              targetMatch,
              bundle,
              savedReporter
            );
            baseDocRef.current = null;
            baseUpdatedAtRef.current = null;
            docRef.current = built;
            setDoc(built);
          }

          // ?matchId=... で直接試合を開いた場合、担当モードならロック取得、閲覧モードなら通知
          if (queryMatchId && resolvedMatchKey === queryMatchId) {
            if (initialAccess === "edit" && !draftOwnerKey) {
              void claimMatchEditorLock(resolvedMatchKey, false, true);
            } else if (initialAccess === "view") {
              toast.info(
                fetchedCaller.canMutate === false
                  ? "閲覧専用メンバーのため、閲覧モードで表示しています"
                  : draftEditorName
                  ? `${draftEditorName}さんが入力担当のため、閲覧モードで表示しています`
                  : "担当以外のメンバーのため、閲覧モードで表示しています"
              );
            }
          }
        }
      } catch (err) {
        if (!cancelled) {
          console.error(err);
          toast.error("速報データの読み込みに失敗しました");
        }
      } finally {
        if (!cancelled) {
          setIsLoadingContext(false);
          isHydratingRef.current = false;
        }
      }
    }

    loadContext();
    return () => {
      cancelled = true;
    };
  }, [
    resolvedTeamId,
    personalOwnerKey,
    queryMatchId,
    scoreTeamName,
    profile?.displayName,
    buildDemoBundle,
    buildDocumentFromMatchAndBundle,
    claimMatchEditorLock,
  ]);

  // 2A. モード切替ハンドラ（⚾ 試合連動 ⇔ ✏️ フリー作成）
  const handleSwitchMode = async (nextMode: ReportSourceMode) => {
    if (nextMode === reportMode) return;
    flushPendingSaveNow(false);

    isHydratingRef.current = true;
    hasPendingLocalSaveRef.current = false;
    queuedPushRef.current = false;
    baseDocRef.current = null;
    baseUpdatedAtRef.current = null;

    setReportMode(nextMode);
    reportModeRef.current = nextMode;
    setShowResetConfirm(false);
    setShowTakeoverConfirmModal(false);
    setViewerHalfOverride(null);

    if (typeof window !== "undefined") {
      localStorage.setItem(getLocalModeStorageKey(resolvedTeamId), nextMode);
    }

    if (nextMode === "free") {
      matchAccessModeRef.current = "edit";
      setMatchAccessMode("edit");
      setActiveBundle(null);
      const currentFree =
        freeEntries.find((f) => f.id === selectedFreeId) || freeEntries[0];
      if (currentFree) {
        const draftId = getDraftIdForMode(
          resolvedTeamId,
          "free",
          selectedMatchKey,
          personalOwnerKey,
          currentFree.id
        );
        activeDraftIdRef.current = draftId;
        selectedFreeIdRef.current = currentFree.id;
        setSelectedFreeId(currentFree.id);
        baseDocRef.current = currentFree.doc;
        baseUpdatedAtRef.current = currentFree.updatedAt;
        docRef.current = currentFree.doc;
        setDoc(currentFree.doc);
        setLastSyncedAt(currentFree.updatedAt);
        setLastSyncedBy(null);
      }
      isHydratingRef.current = false;
      return;
    }

    // 試合連動モードへ切替
    const targetMatchKey = selectedMatchKey || matches[0]?.id || "";
    if (!targetMatchKey) {
      isHydratingRef.current = false;
      return;
    }
    setSelectedMatchKey(targetMatchKey);
    await loadMatchSelection(targetMatchKey);
  };

  // 2B. 試合セレクタ手動切替ハンドラ（試合連動モード専用）
  const loadMatchSelection = async (
    nextKey: string,
    options?: {
      desiredMode?: MatchAccessMode;
      takeover?: boolean;
    }
  ) => {
    const savedReporter =
      typeof window !== "undefined"
        ? localStorage.getItem(getLocalReporterStorageKey(resolvedTeamId)) ||
          docRef.current.reporterNames
        : docRef.current.reporterNames;

    const targetMatch = matches.find((m) => m.id === nextKey) || null;
    const draftId = getDraftIdForMode(
      resolvedTeamId,
      "match",
      nextKey,
      personalOwnerKey,
      selectedFreeIdRef.current
    );
    activeDraftIdRef.current = draftId;
    setViewerHalfOverride(null);

    const localRaw =
      typeof window !== "undefined"
        ? localStorage.getItem(getLocalDraftStorageKey(resolvedTeamId, draftId))
        : null;
    const localParsed = localRaw
      ? sanitizeLiveReportDocument(
          (() => {
            try {
              return JSON.parse(localRaw) as unknown;
            } catch {
              return null;
            }
          })(),
          scoreTeamName
        )
      : null;

    if (resolvedTeamId === "demo-team") {
      const nextDemoAccess: MatchAccessMode = options?.desiredMode ?? "edit";
      matchAccessModeRef.current = nextDemoAccess;
      setMatchAccessMode(nextDemoAccess);
      setRosterPlayers(buildDemoEnrichedRoster(targetMatch?.date || null));
      const bundle = buildDemoBundle(nextKey, targetMatch);
      const syncedDemoLocal =
        nextDemoAccess === "edit" && localParsed
          ? mergeSavedMatchLineupIntoDoc(
              localParsed,
              loadDemoMatchLineups(nextKey),
              { overwriteFilled: true }
            )
          : null;
      const nextDemoDoc =
        syncedDemoLocal ||
        buildDocumentFromMatchAndBundle(targetMatch, bundle, savedReporter);
      setActiveBundle(bundle);
      docRef.current = nextDemoDoc;
      setDoc(nextDemoDoc);
      isHydratingRef.current = false;
      return;
    }

    try {
      setIsSyncingCloud(true);
      const bRes = await fetch(
        `/api/liff/news-generator/match-bundle?teamId=${encodeURIComponent(
          resolvedTeamId
        )}&matchId=${encodeURIComponent(nextKey)}`,
        { cache: "no-store" }
      );
      const bJson = (await bRes.json()) as MatchBundleApiResponse;
      if (activeDraftIdRef.current !== draftId) return;

      const bundle = bJson.matchBundle || null;
      if (Array.isArray(bJson.players)) {
        setRosterPlayers(bJson.players);
      }
      setActiveBundle(bundle);

      const draftOwnerKey =
        bundle?.cloudDraft?.editorOwnerKey ??
        targetMatch?.editorOwnerKey ??
        null;
      const draftEditorName =
        bundle?.cloudDraft?.updatedByName ?? targetMatch?.editorName ?? null;

      let resolvedAccess: MatchAccessMode;
      if (options?.desiredMode === "view" || !effectiveCanMutateRef.current) {
        resolvedAccess = "view";
        setCloudEditorOwnerKey(draftOwnerKey);
        setCloudEditorName(draftEditorName);
      } else if (options?.desiredMode === "edit") {
        const claimed = await claimMatchEditorLock(
          nextKey,
          Boolean(options.takeover),
          false
        );
        resolvedAccess = claimed ? "edit" : "view";
      } else {
        resolvedAccess = resolveInitialMatchAccessMode({
          matchOpt: targetMatch,
          draftEditorOwnerKey: draftOwnerKey,
          myOwnerKey: personalOwnerKey,
          canManageOrScore: callerReporterRef.current.canManageOrScore,
          canMutate:
            callerReporterRef.current.canMutate ?? effectiveCanMutateRef.current,
          isDemoTeam: false,
        });
        setCloudEditorOwnerKey(draftOwnerKey);
        setCloudEditorName(draftEditorName);
        if (resolvedAccess === "edit" && !draftOwnerKey) {
          const claimed = await claimMatchEditorLock(nextKey, false, true);
          resolvedAccess = claimed ? "edit" : "view";
        }
      }

      matchAccessModeRef.current = resolvedAccess;
      setMatchAccessMode(resolvedAccess);

      const unsentMarker = readLocalUnsentMarker(resolvedTeamId, draftId);
      const preferLocalUnsent =
        !options?.takeover &&
        resolvedAccess === "edit" &&
        Boolean(localParsed) &&
        Boolean(unsentMarker) &&
        unsentMarker!.ownerKey === personalOwnerKey &&
        (!draftOwnerKey || draftOwnerKey === personalOwnerKey) &&
        unsentMarker!.updatedAt > (bundle?.cloudDraft?.updatedAt ?? 0);

      if (preferLocalUnsent && localParsed) {
        baseDocRef.current = bundle?.cloudDraft?.report ?? null;
        baseUpdatedAtRef.current = bundle?.cloudDraft?.updatedAt ?? null;
        docRef.current = localParsed;
        setDoc(localParsed);
        setLastSyncedAt(bundle?.cloudDraft?.updatedAt ?? null);
        setLastSyncedBy(bundle?.cloudDraft?.updatedByName ?? null);
        hasPendingLocalSaveRef.current = true;
        setTimeout(() => {
          if (activeDraftIdRef.current === draftId) {
            void pushDraftRef.current?.({ silent: true });
          }
        }, 150);
      } else if (bundle?.cloudDraft) {
        baseDocRef.current = bundle.cloudDraft.report;
        baseUpdatedAtRef.current = bundle.cloudDraft.updatedAt;
        docRef.current = bundle.cloudDraft.report;
        setDoc(bundle.cloudDraft.report);
        setLastSyncedAt(bundle.cloudDraft.updatedAt);
        setLastSyncedBy(bundle.cloudDraft.updatedByName);
        clearLocalUnsentMarker(resolvedTeamId, draftId);
        if (resolvedAccess === "edit" && typeof window !== "undefined") {
          localStorage.setItem(
            getLocalDraftStorageKey(resolvedTeamId, draftId),
            JSON.stringify(bundle.cloudDraft.report)
          );
        }
      } else if (resolvedAccess === "edit" && localParsed) {
        docRef.current = localParsed;
        setDoc(localParsed);
        setLastSyncedAt(null);
        setLastSyncedBy(null);
      } else {
        const built = buildDocumentFromMatchAndBundle(
          targetMatch,
          bundle,
          savedReporter
        );
        docRef.current = built;
        setDoc(built);
        setLastSyncedAt(null);
        setLastSyncedBy(null);
      }
    } catch (err) {
      console.error(err);
    } finally {
      if (activeDraftIdRef.current === draftId) {
        setIsSyncingCloud(false);
        isHydratingRef.current = false;
      }
    }
  };

  const handleSelectMatchKey = async (nextKey: string) => {
    if (!nextKey || (reportMode === "match" && nextKey === selectedMatchKey)) {
      return;
    }
    flushPendingSaveNow(false);

    isHydratingRef.current = true;
    hasPendingLocalSaveRef.current = false;
    queuedPushRef.current = false;
    baseDocRef.current = null;
    baseUpdatedAtRef.current = null;

    setSelectedMatchKey(nextKey);
    setShowResetConfirm(false);
    setShowTakeoverConfirmModal(false);
    setViewerHalfOverride(null);

    if (typeof window !== "undefined") {
      localStorage.setItem(getLocalActiveSelectionKey(resolvedTeamId), nextKey);
    }

    await loadMatchSelection(nextKey);
  };

  // 2C. フリー作成（個別登録）の切替・新規登録・削除ハンドラ
  const handleSelectFreeEntry = (nextFreeId: string) => {
    if (!nextFreeId || nextFreeId === selectedFreeId) return;
    const found = freeEntries.find((f) => f.id === nextFreeId);
    if (!found) return;

    flushPendingSaveNow(false);

    isHydratingRef.current = true;
    hasPendingLocalSaveRef.current = false;
    queuedPushRef.current = false;

    const draftId = getDraftIdForMode(
      resolvedTeamId,
      "free",
      selectedMatchKey,
      personalOwnerKey,
      found.id
    );
    activeDraftIdRef.current = draftId;
    selectedFreeIdRef.current = found.id;
    setSelectedFreeId(found.id);
    setShowResetConfirm(false);

    if (typeof window !== "undefined") {
      localStorage.setItem(
        getLocalFreeActiveIdKey(resolvedTeamId, personalOwnerKey),
        found.id
      );
    }

    baseDocRef.current = found.doc;
    baseUpdatedAtRef.current = found.updatedAt;
    docRef.current = found.doc;
    setDoc(found.doc);
    setLastSyncedAt(found.updatedAt);
    setLastSyncedBy(null);
    isHydratingRef.current = false;
  };

  const handleCreateNewFreeEntry = () => {
    flushPendingSaveNow(false);

    const savedReporter =
      typeof window !== "undefined"
        ? localStorage.getItem(getLocalReporterStorageKey(resolvedTeamId)) ||
          docRef.current.reporterNames
        : docRef.current.reporterNames;

    const newId = `f_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 6)}`;
    const newDoc = createInitialLiveReportDocument({
      myTeamName: scoreTeamName,
      reporterNames: savedReporter,
    });
    const now = Date.now();
    const newEntry: PersonalFreeReportEntry = {
      id: newId,
      createdAt: now,
      updatedAt: now,
      doc: newDoc,
    };

    const nextList = [newEntry, ...freeEntries];
    setFreeEntries(nextList);
    savePersonalFreeEntriesToLocal(resolvedTeamId, personalOwnerKey, nextList);

    const draftId = getDraftIdForMode(
      resolvedTeamId,
      "free",
      selectedMatchKey,
      personalOwnerKey,
      newId
    );
    activeDraftIdRef.current = draftId;
    selectedFreeIdRef.current = newId;
    setSelectedFreeId(newId);
    setShowResetConfirm(false);

    if (typeof window !== "undefined") {
      localStorage.setItem(
        getLocalFreeActiveIdKey(resolvedTeamId, personalOwnerKey),
        newId
      );
    }

    baseDocRef.current = newDoc;
    baseUpdatedAtRef.current = now;
    docRef.current = newDoc;
    setDoc(newDoc);
    setLastSyncedAt(now);
    setLastSyncedBy(null);
    setActiveTab("setup");
    toast.success(
      "新しいフリー速報（個人用）を作成しました！対戦相手やスタメンを設定できます"
    );
  };

  const handleDeleteCurrentFreeEntry = async () => {
    const targetId = selectedFreeIdRef.current;
    const targetDraftId = activeDraftIdRef.current;

    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    if (resolvedTeamId !== "demo-team" && effectiveCanMutateRef.current) {
      await fetch(
        `/api/liff/news-generator/draft?teamId=${encodeURIComponent(
          resolvedTeamId
        )}&draftId=${encodeURIComponent(
          targetDraftId
        )}&ownerKey=${encodeURIComponent(personalOwnerKey)}`,
        { method: "DELETE" }
      ).catch(() => null);
    }

    clearLocalUnsentMarker(resolvedTeamId, targetDraftId);
    if (typeof window !== "undefined") {
      localStorage.removeItem(
        getLocalDraftStorageKey(resolvedTeamId, targetDraftId)
      );
    }

    const remaining = freeEntries.filter((f) => f.id !== targetId);
    let nextList = remaining;
    if (nextList.length === 0) {
      const savedReporter =
        typeof window !== "undefined"
          ? localStorage.getItem(getLocalReporterStorageKey(resolvedTeamId)) ||
            docRef.current.reporterNames
          : docRef.current.reporterNames;
      const freshId = `f_${Date.now().toString(36)}_1`;
      const freshDoc = createInitialLiveReportDocument({
        myTeamName: scoreTeamName,
        reporterNames: savedReporter,
      });
      nextList = [
        {
          id: freshId,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          doc: freshDoc,
        },
      ];
    }

    setFreeEntries(nextList);
    savePersonalFreeEntriesToLocal(resolvedTeamId, personalOwnerKey, nextList);

    const nextActive = nextList[0];
    const nextDraftId = getDraftIdForMode(
      resolvedTeamId,
      "free",
      selectedMatchKey,
      personalOwnerKey,
      nextActive.id
    );
    activeDraftIdRef.current = nextDraftId;
    selectedFreeIdRef.current = nextActive.id;
    setSelectedFreeId(nextActive.id);
    if (typeof window !== "undefined") {
      localStorage.setItem(
        getLocalFreeActiveIdKey(resolvedTeamId, personalOwnerKey),
        nextActive.id
      );
    }

    docRef.current = nextActive.doc;
    setDoc(nextActive.doc);
    setShowResetConfirm(false);
    toast.success(
      remaining.length > 0
        ? "選択中のフリー速報を削除しました"
        : "フリー速報を初期状態にリセットしました"
    );
  };

  // 3. 端末自動保存 ＆ クラウド排他保存（試合連動時は単一担当者排他保存・閲覧モードは完全遮断）
  const pushDraftToCloud = useCallback(
    async (options?: {
      silent?: boolean;
      takeoverEditor?: boolean;
      preferKeepalive?: boolean;
    }) => {
      const silent = options?.silent ?? true;
      const isFreeMode = reportModeRef.current === "free";
      const preferKeepalive = options?.preferKeepalive ?? false;

      // 閲覧モード（担当外）では一切クラウドへ書き込まない
      if (!isFreeMode && matchAccessModeRef.current === "view") {
        hasPendingLocalSaveRef.current = false;
        queuedPushRef.current = false;
        return;
      }

      if (resolvedTeamId === "demo-team" || !effectiveCanMutateRef.current) {
        hasPendingLocalSaveRef.current = false;
        queuedPushRef.current = false;
        if (isFreeMode || resolvedTeamId === "demo-team") {
          setLastSyncedAt(Date.now());
        }
        return;
      }

      if (isPushingRef.current) {
        queuedPushRef.current = true;
        return;
      }

      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }

      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setIsOnline(false);
        hasPendingLocalSaveRef.current = true;
        if (!silent) {
          toast.info(
            "オフラインのため端末内に保持しました（電波復帰後に自動送信します）"
          );
        }
        return;
      }

      const requestDraftId = activeDraftIdRef.current;
      const requestMatchId =
        !isFreeMode && selectedMatchKey ? selectedMatchKey : null;
      const snapshotSent = docRef.current;

      isPushingRef.current = true;
      try {
        setIsSyncingCloud(true);
        const updaterName =
          resolveMyReporterDisplayName() ||
          snapshotSent.reporterNames.trim() ||
          null;

        const payloadStr = JSON.stringify({
          teamId: resolvedTeamId,
          draftId: requestDraftId,
          matchId: requestMatchId,
          ownerKey: personalOwnerKey,
          takeoverEditor: options?.takeoverEditor ?? false,
          report: snapshotSent,
          updatedByName: updaterName,
        });

        // ブラウザの keepalive 64KiB 制限を超える場合は通常 fetch にフォールバック
        const useKeepalive = preferKeepalive && payloadStr.length < 56000;

        const res = await fetch("/api/liff/news-generator/draft", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          keepalive: useKeepalive,
          body: payloadStr,
        });
        const json = (await res.json()) as DraftApiResponse;
        if (activeDraftIdRef.current !== requestDraftId) {
          if (res.ok && json.success) {
            clearLocalUnsentMarker(resolvedTeamId, requestDraftId);
          } else if (res.status === 409 || res.status === 403) {
            clearLocalUnsentMarker(resolvedTeamId, requestDraftId);
          }
          return;
        }

        // 他メンバーが入力担当保持中(409) または 担当外(403) の場合は上書きせず閲覧モードへ安全降格
        if (res.status === 409 || res.status === 403) {
          clearLocalUnsentMarker(resolvedTeamId, requestDraftId);
          hasPendingLocalSaveRef.current = false;
          queuedPushRef.current = false;
          retryAttemptRef.current = 0;
          setRetryAttempt(0);
          matchAccessModeRef.current = "view";
          setMatchAccessMode("view");
          setViewerHalfOverride(null);
          const remoteOwner = json.editorOwnerKey ?? null;
          const remoteName = json.updatedByName ?? null;
          setCloudEditorOwnerKey(remoteOwner);
          setCloudEditorName(remoteName);
          if (requestMatchId) {
            syncMatchLockMetaInList(requestMatchId, {
              editorOwnerKey: remoteOwner,
              editorName: remoteName,
              editorUpdatedAt: json.updatedAt ?? undefined,
              hasCloudDraft: json.report ? true : undefined,
            });
          }
          if (json.report) {
            const remoteDoc = sanitizeLiveReportDocument(
              json.report,
              scoreTeamName
            );
            if (remoteDoc) {
              baseDocRef.current = remoteDoc;
              baseUpdatedAtRef.current = json.updatedAt ?? Date.now();
              docRef.current = remoteDoc;
              setDoc(remoteDoc);
              setLastSyncedAt(json.updatedAt ?? Date.now());
              setLastSyncedBy(remoteName);
            }
          }
          toast.info(
            json.error ||
              `${
                remoteName || "担当者"
              }さんが入力担当のため、閲覧モードへ切り替えました`
          );
          return;
        }

        if (res.ok && json.success) {
          setIsOnline(true);
          retryAttemptRef.current = 0;
          setRetryAttempt(0);

          const serverDoc =
            (json.report
              ? sanitizeLiveReportDocument(json.report, scoreTeamName)
              : null) || snapshotSent;
          const nextUpdatedAt = json.updatedAt || Date.now();
          const effectiveEditorName = isFreeMode
            ? null
            : json.updatedByName ?? updaterName;

          baseDocRef.current = serverDoc;
          baseUpdatedAtRef.current = nextUpdatedAt;
          setLastSyncedAt(nextUpdatedAt);
          setLastSyncedBy(effectiveEditorName);

          if (json.syncedMatchScore || json.syncedMatchLineup) {
            invalidateLiffApiCache("/api/liff/hub");
            invalidateLiffApiCache("/api/liff/matches");
            invalidateLiffApiCache("/api/matches");
          }

          if (!isFreeMode) {
            const effectiveOwner = json.editorOwnerKey ?? personalOwnerKey;
            setCloudEditorOwnerKey(effectiveOwner);
            setCloudEditorName(effectiveEditorName);
            if (requestMatchId) {
              syncMatchLockMetaInList(requestMatchId, {
                editorOwnerKey: effectiveOwner,
                editorName: effectiveEditorName,
                editorUpdatedAt: nextUpdatedAt,
                hasCloudDraft: true,
              });
              if (hasMeaningfulDocLineupData(serverDoc)) {
                setMatches((prev) =>
                  prev.map((m) =>
                    m.id === requestMatchId ? { ...m, hasLineup: true } : m
                  )
                );
              }
            }
          }

          if (docRef.current === snapshotSent) {
            clearLocalUnsentMarker(resolvedTeamId, requestDraftId);
            hasPendingLocalSaveRef.current = false;
          } else {
            hasPendingLocalSaveRef.current = true;
            queuedPushRef.current = true;
          }

          if (!silent) {
            toast.success(
              isFreeMode
                ? "個人用のフリー速報を保存しました"
                : "クラウドに速報データを保存しました"
            );
          }
        }
      } catch (err) {
        console.error(err);
        hasPendingLocalSaveRef.current = true;
        const currentlyOffline =
          typeof navigator !== "undefined" && navigator.onLine === false;
        if (currentlyOffline) {
          setIsOnline(false);
        }
        if (
          (reportModeRef.current === "free" ||
            matchAccessModeRef.current === "edit") &&
          resolvedTeamId !== "demo-team" &&
          effectiveCanMutateRef.current
        ) {
          const nextAttempt = retryAttemptRef.current + 1;
          retryAttemptRef.current = nextAttempt;
          setRetryAttempt(nextAttempt);
          if (!currentlyOffline) {
            if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
            const delayMs = Math.min(
              12_000,
              3000 * Math.pow(2, Math.min(2, nextAttempt - 1))
            );
            retryTimerRef.current = setTimeout(() => {
              retryTimerRef.current = null;
              if (
                hasPendingLocalSaveRef.current &&
                !isHydratingRef.current &&
                (reportModeRef.current === "free" ||
                  matchAccessModeRef.current === "edit")
              ) {
                void pushDraftToCloud({ silent: true });
              }
            }, delayMs);
          }
        }
        if (!silent) {
          toast.error(
            "通信エラーのため端末内に保持しました（電波復帰後に自動再送します）"
          );
        }
      } finally {
        isPushingRef.current = false;
        setIsSyncingCloud(false);
        if (
          queuedPushRef.current &&
          activeDraftIdRef.current === requestDraftId &&
          (reportModeRef.current === "free" ||
            matchAccessModeRef.current === "edit")
        ) {
          queuedPushRef.current = false;
          if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
          saveTimerRef.current = setTimeout(() => {
            saveTimerRef.current = null;
            void pushDraftToCloud({ silent: true });
          }, 250);
        }
      }
    },
    [
      resolvedTeamId,
      selectedMatchKey,
      personalOwnerKey,
      resolveMyReporterDisplayName,
      scoreTeamName,
      syncMatchLockMetaInList,
    ]
  );
  pushDraftRef.current = pushDraftToCloud;

  const flushPendingSaveNow = useCallback(
    (preferKeepalive = false) => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (
        reportModeRef.current === "match" &&
        matchAccessModeRef.current === "view"
      ) {
        hasPendingLocalSaveRef.current = false;
        return;
      }
      if (hasPendingLocalSaveRef.current && !isHydratingRef.current) {
        void pushDraftToCloud({
          silent: true,
          preferKeepalive,
        });
      }
    },
    [pushDraftToCloud]
  );
  flushOnUnmountRef.current = flushPendingSaveNow;

  // 担当入力モードから閲覧モードへ自主的に切り替え（ロック解放）
  const releaseMatchEditorLockAndSwitchToView = useCallback(async () => {
    if (reportModeRef.current !== "match" || !selectedMatchKey) return;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (hasPendingLocalSaveRef.current) {
      await pushDraftToCloud({ silent: true });
    }

    matchAccessModeRef.current = "view";
    setMatchAccessMode("view");
    setViewerHalfOverride(null);

    if (resolvedTeamId !== "demo-team") {
      await fetch("/api/liff/news-generator/editor-lock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId: resolvedTeamId,
          matchId: selectedMatchKey,
          ownerKey: personalOwnerKey,
          action: "release",
        }),
      }).catch(() => null);
    }

    setCloudEditorOwnerKey(null);
    syncMatchLockMetaInList(selectedMatchKey, {
      editorOwnerKey: null,
      editorName: cloudEditorName,
    });
    toast.info("閲覧モードに切り替えました（入力ロックを解除しました）");
  }, [
    selectedMatchKey,
    resolvedTeamId,
    personalOwnerKey,
    cloudEditorName,
    pushDraftToCloud,
    syncMatchLockMetaInList,
  ]);

  const handleUpdateDoc = useCallback(
    (
      updater: (prev: LiveReportV2Document) => LiveReportV2Document,
      options?: { preserveManualText?: boolean }
    ) => {
      // 閲覧モード中は一切ドキュメントを更新しない
      if (
        reportModeRef.current === "match" &&
        matchAccessModeRef.current === "view"
      ) {
        return;
      }

      let next = updater(docRef.current);
      if (!options?.preserveManualText && next.manualTextOverrides) {
        const { manualTextOverrides: _dropped, ...rest } = next;
        next = rest;
      }

      docRef.current = next;
      const now = Date.now();
      const targetDraftId = activeDraftIdRef.current || activeDraftId;

      if (typeof window !== "undefined") {
        localStorage.setItem(
          getLocalDraftStorageKey(resolvedTeamId, targetDraftId),
          JSON.stringify(next)
        );
        if (next.reporterNames.trim()) {
          localStorage.setItem(
            getLocalReporterStorageKey(resolvedTeamId),
            next.reporterNames.trim()
          );
        }
      }

      // 試合連動（デモチーム）時は試合スタメン設定ストレージとも双方向同期（※フリー作成モードでは一切紐付けない）
      if (
        reportModeRef.current === "match" &&
        resolvedTeamId === "demo-team" &&
        selectedMatchKey
      ) {
        saveDemoMatchLineups(
          selectedMatchKey,
          serializeDocLineupForMatchStorage(next)
        );
        if (hasMeaningfulDocLineupData(next)) {
          setMatches((prev) =>
            prev.map((m) =>
              m.id === selectedMatchKey ? { ...m, hasLineup: true } : m
            )
          );
        }
      }

      // フリー作成モード時は個人の個別登録リストのみ更新（試合データとは完全分離）
      if (reportModeRef.current === "free") {
        const activeFreeId = selectedFreeIdRef.current;
        setFreeEntries((prevList) => {
          const exists = prevList.some((f) => f.id === activeFreeId);
          const updatedList = exists
            ? prevList.map((f) =>
                f.id === activeFreeId
                  ? { ...f, updatedAt: now, doc: next }
                  : f
              )
            : [
                {
                  id: activeFreeId || `f_${now.toString(36)}`,
                  createdAt: now,
                  updatedAt: now,
                  doc: next,
                },
                ...prevList,
              ];
          savePersonalFreeEntriesToLocal(
            resolvedTeamId,
            personalOwnerKey,
            updatedList
          );
          return updatedList;
        });
      }

      if (!isHydratingRef.current) {
        lastSyncActivityAtRef.current = now;
        hasPendingLocalSaveRef.current = true;
        if (resolvedTeamId !== "demo-team" && effectiveCanMutateRef.current) {
          writeLocalUnsentMarker(
            resolvedTeamId,
            targetDraftId,
            personalOwnerKey,
            now
          );
        }
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => {
          saveTimerRef.current = null;
          void pushDraftToCloud({ silent: true });
        }, 650);
      }

      setDoc(next);
    },
    [
      resolvedTeamId,
      personalOwnerKey,
      activeDraftId,
      selectedMatchKey,
      pushDraftToCloud,
    ]
  );

  useEffect(() => {
    return () => {
      flushOnUnmountRef.current(true);
    };
  }, []);

  // 4. クラウドから最新状態を同期（閲覧モードのリアルタイム自動更新 ＆ 担当引き継ぎ検知）
  const pullLatestFromCloud = useCallback(
    async (silent: boolean) => {
      if (reportModeRef.current === "free") {
        return;
      }
      if (resolvedTeamId === "demo-team") {
        if (!silent) {
          toast.info("デモチームは現在の端末内で自動保持されています");
        }
        return;
      }

      if (
        isHydratingRef.current ||
        isPushingRef.current ||
        isPollingRef.current
      ) {
        return;
      }
      if (
        silent &&
        typeof navigator !== "undefined" &&
        navigator.onLine === false
      ) {
        return;
      }
      if (silent && saveTimerRef.current !== null) {
        return;
      }

      const requestDraftId = activeDraftIdRef.current;
      const requestMatchId = selectedMatchKey;
      const knownTs = silent ? baseUpdatedAtRef.current || 0 : 0;

      isPollingRef.current = true;
      if (!silent) {
        setIsSyncingCloud(true);
      }

      try {
        const res = await fetch(
          `/api/liff/news-generator/draft?teamId=${encodeURIComponent(
            resolvedTeamId
          )}&draftId=${encodeURIComponent(
            requestDraftId
          )}&ownerKey=${encodeURIComponent(personalOwnerKey)}${
            knownTs > 0 ? `&sinceUpdatedAt=${knownTs}` : ""
          }`,
          { cache: "no-store" }
        );
        const json = (await res.json()) as DraftApiResponse;

        if (
          activeDraftIdRef.current !== requestDraftId ||
          (reportModeRef.current as ReportSourceMode) === "free" ||
          isHydratingRef.current ||
          isPushingRef.current
        ) {
          return;
        }

        if (!res.ok || !json.success) {
          if (!silent) {
            throw new Error(json.error || "最新データの取得に失敗しました");
          }
          return;
        }

        if (json.unchanged) {
          const remoteOwner = json.editorOwnerKey ?? null;
          const remoteName = json.updatedByName ?? null;
          setCloudEditorOwnerKey(remoteOwner);
          setCloudEditorName(remoteName);
          if (requestMatchId) {
            syncMatchLockMetaInList(requestMatchId, {
              editorOwnerKey: remoteOwner,
              editorName: remoteName,
              editorUpdatedAt: json.updatedAt ?? undefined,
            });
          }
          // 自分が入力モード中に他メンバーが引き継いだ場合は即座に閲覧モードへ切替
          if (
            matchAccessModeRef.current === "edit" &&
            remoteOwner &&
            remoteOwner !== personalOwnerKey
          ) {
            hasPendingLocalSaveRef.current = false;
            queuedPushRef.current = false;
            matchAccessModeRef.current = "view";
            setMatchAccessMode("view");
            setViewerHalfOverride(null);
            toast.info(
              `${remoteName || "他の担当者"}さんが入力を引き継ぎました（閲覧モードへ切替）`
            );
          }
          return;
        }

        if (json.cloudDraft) {
          const remoteOwner = json.cloudDraft.editorOwnerKey ?? null;
          const remoteName = json.cloudDraft.updatedByName ?? null;
          const remoteDoc = json.cloudDraft.report;

          setCloudEditorOwnerKey(remoteOwner);
          setCloudEditorName(remoteName);
          if (requestMatchId) {
            syncMatchLockMetaInList(requestMatchId, {
              editorOwnerKey: remoteOwner,
              editorName: remoteName,
              editorUpdatedAt: json.cloudDraft.updatedAt,
              hasCloudDraft: true,
            });
          }

          // 他メンバーが引き継いでいた場合は閲覧モードへ降格して最新状態を反映
          if (
            matchAccessModeRef.current === "edit" &&
            remoteOwner &&
            remoteOwner !== personalOwnerKey
          ) {
            hasPendingLocalSaveRef.current = false;
            queuedPushRef.current = false;
            matchAccessModeRef.current = "view";
            setMatchAccessMode("view");
            setViewerHalfOverride(null);
            baseDocRef.current = remoteDoc;
            baseUpdatedAtRef.current = json.cloudDraft.updatedAt;
            docRef.current = remoteDoc;
            setDoc(remoteDoc);
            setLastSyncedAt(json.cloudDraft.updatedAt);
            setLastSyncedBy(remoteName);
            toast.info(
              `${remoteName || "他の担当者"}さんが入力を引き継ぎました（閲覧モードへ切替）`
            );
            return;
          }

          if (
            silent &&
            baseUpdatedAtRef.current !== null &&
            json.cloudDraft.updatedAt <= baseUpdatedAtRef.current
          ) {
            return;
          }

          // 自分が担当入力中で未送信の変更がある場合は自分の入力状態を絶対に崩さない
          if (
            matchAccessModeRef.current === "edit" &&
            hasPendingLocalSaveRef.current &&
            silent
          ) {
            return;
          }

          baseDocRef.current = remoteDoc;
          baseUpdatedAtRef.current = json.cloudDraft.updatedAt;
          docRef.current = remoteDoc;
          setDoc(remoteDoc);
          setLastSyncedAt(json.cloudDraft.updatedAt);
          setLastSyncedBy(remoteName);

          // 閲覧モードで過去回を見ていた場合でも、進行中の最新回と一致したら自動追従へ戻す
          if (matchAccessModeRef.current === "view") {
            setViewerHalfOverride((prev) =>
              prev &&
              prev.inning === remoteDoc.activeInning &&
              prev.isBottom === remoteDoc.activeIsBottom
                ? null
                : prev
            );
          } else if (typeof window !== "undefined") {
            localStorage.setItem(
              getLocalDraftStorageKey(resolvedTeamId, requestDraftId),
              JSON.stringify(remoteDoc)
            );
          }

          if (!silent) {
            toast.success("クラウドから最新の速報データを更新しました！");
          }
        } else {
          if (
            baseUpdatedAtRef.current !== null &&
            !hasPendingLocalSaveRef.current
          ) {
            baseDocRef.current = null;
            baseUpdatedAtRef.current = null;
            setLastSyncedAt(null);
            setLastSyncedBy(null);
            setCloudEditorOwnerKey(null);
            setCloudEditorName(null);
          }
          if (!silent) {
            toast.info("まだこの試合のライブ速報データは送信されていません");
          }
        }
      } catch (err) {
        if (!silent) {
          console.error(err);
          toast.error("クラウド同期に失敗しました");
        }
      } finally {
        isPollingRef.current = false;
        if (!silent) {
          setIsSyncingCloud(false);
        }
      }
    },
    [
      resolvedTeamId,
      selectedMatchKey,
      personalOwnerKey,
      syncMatchLockMetaInList,
    ]
  );

  const handlePullLatestCloudDraft = async () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (
      hasPendingLocalSaveRef.current &&
      !isHydratingRef.current &&
      (reportModeRef.current === "free" ||
        matchAccessModeRef.current === "edit")
    ) {
      await pushDraftToCloud({ silent: false });
    }
    await pullLatestFromCloud(false);
  };

  // 電波断絶・復帰検知 ＆ ページ離脱時 keepalive フラッシュ
  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleOnline = () => {
      setIsOnline(true);
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      if (
        hasPendingLocalSaveRef.current &&
        !isHydratingRef.current &&
        (reportModeRef.current === "free" ||
          matchAccessModeRef.current === "edit")
      ) {
        void pushDraftToCloud({ silent: true });
      } else if (reportModeRef.current === "match") {
        void pullLatestFromCloud(true);
      }
    };

    const handleOffline = () => {
      setIsOnline(false);
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };

    const handlePageHide = () => {
      flushPendingSaveNow(true);
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("pagehide", handlePageHide);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("pagehide", handlePageHide);
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, [pushDraftToCloud, pullLatestFromCloud, flushPendingSaveNow]);

  const canBridgeToScorebookImport = Boolean(
    reportMode === "match" &&
      selectedMatchKey &&
      resolvedTeamId !== "demo-team" &&
      !isDemo &&
      !isDemoMode &&
      (canEditScore || effectiveCanMutate)
  );

  const handleBridgeToScorebookImport = useCallback(async () => {
    if (!selectedMatchKey || !canBridgeToScorebookImport) return;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (
      hasPendingLocalSaveRef.current &&
      !isHydratingRef.current &&
      matchAccessModeRef.current === "edit"
    ) {
      await pushDraftToCloud({ silent: true });
    }
    router.push(
      `/liff/tools/scorebook-import?matchId=${encodeURIComponent(
        selectedMatchKey
      )}&mode=from-live`
    );
  }, [
    selectedMatchKey,
    canBridgeToScorebookImport,
    pushDraftToCloud,
    router,
  ]);

  // バックグラウンド自動同期（閲覧モードは4.5秒間隔でリアルタイム追従・担当入力中は引継検知の軽量チェック）
  useEffect(() => {
    if (
      showEntryModeModal ||
      resolvedTeamId === "demo-team" ||
      reportMode === "free" ||
      typeof window === "undefined"
    ) {
      return;
    }

    let timerId: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;
    let currentIntervalMs = matchAccessMode === "view" ? 4500 : 10_000;

    const clearPollTimer = () => {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    };

    const computeAdaptiveDelayMs = (): number | null => {
      const idleMs = Date.now() - lastSyncActivityAtRef.current;
      if (matchAccessModeRef.current === "view") {
        // 閲覧モードは画面を開いて見ている間、操作しなくても自動更新を維持する
        if (idleMs < 15 * 60_000) return 4500;
        if (idleMs < 45 * 60_000) return 12_000;
        return 25_000;
      }
      // 担当入力中は引継検知用の軽量ポーリングのみ
      if (idleMs < 5 * 60_000) return 10_000;
      if (idleMs < 15 * 60_000) return 25_000;
      return null;
    };

    const scheduleNextPoll = () => {
      clearPollTimer();
      if (disposed || document.visibilityState !== "visible") return;
      const nextMs = computeAdaptiveDelayMs();
      currentIntervalMs = nextMs ?? 0;
      if (nextMs === null) return;
      timerId = setTimeout(async () => {
        timerId = null;
        if (disposed || document.visibilityState !== "visible") return;
        await pullLatestFromCloud(true);
        scheduleNextPoll();
      }, nextMs);
    };

    lastSyncActivityAtRef.current = Date.now();
    scheduleNextPoll();

    const handleUserActivity = () => {
      const targetFastMs =
        matchAccessModeRef.current === "view" ? 4500 : 10_000;
      const wasSlowOrPaused =
        timerId === null || currentIntervalMs > targetFastMs;
      lastSyncActivityAtRef.current = Date.now();
      if (wasSlowOrPaused && document.visibilityState === "visible") {
        void pullLatestFromCloud(true);
        scheduleNextPoll();
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        clearPollTimer();
        flushPendingSaveNow(true);
      } else if (document.visibilityState === "visible") {
        lastSyncActivityAtRef.current = Date.now();
        if (
          hasPendingLocalSaveRef.current &&
          !isHydratingRef.current &&
          matchAccessModeRef.current === "edit"
        ) {
          void pushDraftToCloud({ silent: true }).then(() =>
            pullLatestFromCloud(true)
          );
        } else {
          void pullLatestFromCloud(true);
        }
        scheduleNextPoll();
      }
    };

    const handleWindowFocus = () => {
      lastSyncActivityAtRef.current = Date.now();
      if (
        hasPendingLocalSaveRef.current &&
        !isHydratingRef.current &&
        matchAccessModeRef.current === "edit"
      ) {
        void pushDraftToCloud({ silent: true }).then(() =>
          pullLatestFromCloud(true)
        );
      } else {
        void pullLatestFromCloud(true);
      }
      scheduleNextPoll();
    };

    window.addEventListener("pointerdown", handleUserActivity, {
      passive: true,
    });
    window.addEventListener("keydown", handleUserActivity, { passive: true });
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleWindowFocus);

    return () => {
      disposed = true;
      clearPollTimer();
      window.removeEventListener("pointerdown", handleUserActivity);
      window.removeEventListener("keydown", handleUserActivity);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleWindowFocus);
    };
  }, [
    showEntryModeModal,
    resolvedTeamId,
    reportMode,
    matchAccessMode,
    pullLatestFromCloud,
    pushDraftToCloud,
    flushPendingSaveNow,
  ]);

  // 5. 登録済みスタメン・記録済みスコアブックの再取込（担当入力モード限定）
  const handleReloadMatchLineup = () => {
    if (isReadOnlyViewer) return;
    if (!activeBundle) return;
    handleUpdateDoc((prev) =>
      mergeSavedMatchLineupIntoDoc(
        prev,
        {
          myLineup: activeBundle.lineup.map((item, idx) => ({
            order: item.order || idx + 1,
            position: item.position || "",
            playerId: item.playerId || "",
            name: item.playerName || "",
            uniformNumber: item.uniformNumber || "",
          })),
          dhStarterPitcher: activeBundle.dhStarterPitcher ?? null,
          opponentLineup: activeBundle.opponentLineup,
          opponentBench: activeBundle.opponentBench,
          myAttendance: activeBundle.myAttendance,
        },
        { overwriteFilled: true }
      )
    );
    toast.success("試合に登録されているスタメン・控え編成を再読込しました");
  };

  const handleImportFromSavedScorebook = () => {
    if (isReadOnlyViewer) return;
    if (!activeBundle) return;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    const base = docRef.current;
    const imported = activeBundle.scorebookSnapshot
      ? hydrateLiveReportFromScorebookSnapshot({
          baseDoc: base,
          topStructure: activeBundle.scorebookSnapshot.topStructure,
          bottomStructure: activeBundle.scorebookSnapshot.bottomStructure,
          topAtBats: activeBundle.scorebookSnapshot.topAtBats,
          bottomAtBats: activeBundle.scorebookSnapshot.bottomAtBats,
          matchStatus: selectedMatch?.status,
        })
      : hydrateLiveReportFromLegacyLogsAndScores({
          baseDoc: base,
          playLogs: activeBundle.playLogs,
          myInningScores: selectedMatch?.myInningScores || [],
          opponentInningScores: selectedMatch?.opponentInningScores || [],
          matchStatus: selectedMatch?.status,
        });

    const targetDraftId = activeDraftIdRef.current || activeDraftId;
    docRef.current = imported;
    hasPendingLocalSaveRef.current = true;
    if (typeof window !== "undefined") {
      localStorage.setItem(
        getLocalDraftStorageKey(resolvedTeamId, targetDraftId),
        JSON.stringify(imported)
      );
      if (resolvedTeamId !== "demo-team" && effectiveCanMutateRef.current) {
        writeLocalUnsentMarker(
          resolvedTeamId,
          targetDraftId,
          personalOwnerKey,
          Date.now()
        );
      }
    }
    setDoc(imported);

    void pushDraftToCloud({ silent: true });
    toast.success("記録済みスコアデータから全イニング経過を生成しました！");
  };

  // 6. この試合の速報データを初期化リセット（担当入力モード or フリー作成限定）
  const handleConfirmResetReport = async () => {
    if (reportMode === "free") {
      await handleDeleteCurrentFreeEntry();
      return;
    }
    if (
      isReadOnlyViewer ||
      (resolvedTeamId !== "demo-team" && !effectiveCanMutateRef.current)
    ) {
      setShowResetConfirm(false);
      return;
    }

    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    hasPendingLocalSaveRef.current = false;
    queuedPushRef.current = false;
    baseDocRef.current = null;
    baseUpdatedAtRef.current = null;

    if (resolvedTeamId !== "demo-team") {
      const delRes = await fetch(
        `/api/liff/news-generator/draft?teamId=${encodeURIComponent(
          resolvedTeamId
        )}&draftId=${encodeURIComponent(
          activeDraftId
        )}&ownerKey=${encodeURIComponent(personalOwnerKey)}`,
        { method: "DELETE" }
      ).catch(() => null);
      if (delRes && delRes.status === 409) {
        toast.error("他の担当者が入力中のため初期化できません");
        setShowResetConfirm(false);
        void pullLatestFromCloud(false);
        return;
      }
    }

    clearLocalUnsentMarker(resolvedTeamId, activeDraftId);
    if (typeof window !== "undefined") {
      localStorage.removeItem(
        getLocalDraftStorageKey(resolvedTeamId, activeDraftId)
      );
    }

    let freshDoc = selectedMatch
      ? createInitialLiveReportDocument({
          matchId: selectedMatch.id,
          myTeamName: scoreTeamName,
          opponentName: selectedMatch.opponent,
          date: selectedMatch.date,
          tournamentName:
            selectedMatch.tournamentName &&
            !isGenericMatchTournamentName(
              selectedMatch.tournamentName,
              practiceMatchLabel
            )
              ? selectedMatch.tournamentName
              : selectedMatch.matchType === "official"
              ? "公式戦"
              : selectedMatch.matchType === "exchange"
              ? "交流戦"
              : practiceMatchLabel,
          venueName:
            selectedMatch.venueShortName || selectedMatch.venueName || "",
          battingOrder: selectedMatch.battingOrder,
          regulationInnings: selectedMatch.innings || 7,
          opponentBatterCount:
            activeBundle?.opponentBatterCount ||
            selectedMatch.opponentBatterCount ||
            9,
          reporterNames:
            selectedMatch.lineLiveAssignees.length > 0
              ? selectedMatch.lineLiveAssignees.join("、")
              : docRef.current.reporterNames,
        })
      : createInitialLiveReportDocument({
          myTeamName: scoreTeamName,
          reporterNames: docRef.current.reporterNames,
        });

    if (activeBundle) {
      freshDoc = mergeSavedMatchLineupIntoDoc(
        freshDoc,
        {
          myLineup: activeBundle.lineup.map((item, idx) => ({
            order: item.order || idx + 1,
            position: item.position || "",
            playerId: item.playerId || "",
            name: item.playerName || "",
            uniformNumber: item.uniformNumber || "",
          })),
          dhStarterPitcher: activeBundle.dhStarterPitcher ?? null,
          opponentLineup: activeBundle.opponentLineup,
          opponentBench: activeBundle.opponentBench,
          myAttendance: activeBundle.myAttendance,
        },
        { overwriteFilled: true }
      );
    } else {
      freshDoc.lineup = createDefaultEmptyLineup(9);
    }

    docRef.current = freshDoc;
    setDoc(freshDoc);
    setPendingPitches([]);
    setLastSyncedAt(null);
    setLastSyncedBy(null);
    setShowResetConfirm(false);
    toast.success("速報データを初期状態にリセットしました");
  };

  // 7. 出力テキスト計算 ＆ コピー・LINE共有
  const autoGeneratedText = useMemo(
    () => formatLiveReportText(doc, outputMode),
    [doc, outputMode]
  );

  const hasManualTextOverride =
    typeof doc.manualTextOverrides?.[outputMode] === "string";

  const displayedText = useMemo(
    () => resolveDisplayedLiveReportText(doc, outputMode),
    [doc, outputMode]
  );

  const handleResetCurrentOutputManualText = useCallback(() => {
    handleUpdateDoc(
      (prev) => {
        const nextMap = { ...(prev.manualTextOverrides || {}) };
        delete nextMap[outputMode];
        const copy: LiveReportV2Document = { ...prev };
        if (Object.keys(nextMap).length > 0) {
          copy.manualTextOverrides = nextMap;
        } else {
          delete copy.manualTextOverrides;
        }
        return copy;
      },
      { preserveManualText: true }
    );
  }, [handleUpdateDoc, outputMode]);

  const [liveShareModalState, setLiveShareModalState] = useState<{
    isOpen: boolean;
    presetMode: LiveReportOutputMode;
  }>({
    isOpen: false,
    presetMode: "full",
  });

  useEffect(() => {
    setLiveShareModalState((prev) =>
      prev.isOpen ? { ...prev, isOpen: false } : prev
    );
  }, [resolvedTeamId, reportMode, selectedFreeId, selectedMatchKey]);

  const liveShareModalPresets = useMemo(() => {
    if (!liveShareModalState.isOpen) return [];
    const currentDoc = doc;
    return [
      {
        id: "full",
        label: "全文積み上げ",
        text: resolveDisplayedLiveReportText(currentDoc, "full"),
      },
      {
        id: "latest_inning",
        label: "直近イニング",
        text: resolveDisplayedLiveReportText(currentDoc, "latest_inning"),
      },
      {
        id: "lineup",
        label: "スタメン発表",
        text: resolveDisplayedLiveReportText(currentDoc, "lineup"),
      },
      {
        id: "game_set",
        label: "試合終了全文",
        text: resolveDisplayedLiveReportText(currentDoc, "game_set"),
      },
    ];
  }, [liveShareModalState.isOpen, doc]);

  const handleOpenLiveShareModal = useCallback(
    (preferredMode?: LiveReportOutputMode) => {
      flushPendingSaveNow(true);
      setLiveShareModalState({
        isOpen: true,
        presetMode: preferredMode || outputMode,
      });
    },
    [flushPendingSaveNow, outputMode]
  );

  const handleCopyText = async () => {
    flushPendingSaveNow(true);
    try {
      await navigator.clipboard.writeText(displayedText);
      setCopied(true);
      toast.success("速報テキストをコピーしました！");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("コピーに失敗しました");
    }
  };

  const handleShareLine = () => {
    handleOpenLiveShareModal(outputMode);
  };

  const handleDirectSendPreviewTabLine = async () => {
    if (isReadOnlyViewer) {
      handleOpenLiveShareModal(outputMode);
      return;
    }
    const clean = displayedText.trim();
    if (!clean) return;
    flushPendingSaveNow(true);
    const outcome = await sharePlainTextViaLine({ text: clean, liff });
    if (outcome === "shared") {
      toast.success("LINEへ速報テキストを送信しました！");
    }
  };

  const canImportSavedScore = Boolean(
    !isReadOnlyViewer &&
      reportMode === "match" &&
      activeBundle &&
      (activeBundle.scorebookSnapshot || activeBundle.playLogs.length > 0)
  );

  const effectiveEditorDisplayName = useMemo(() => {
    if (cloudEditorName && cloudEditorName.trim()) {
      return cloudEditorName.trim();
    }
    if (selectedMatch && selectedMatch.lineLiveAssignees.length > 0) {
      return selectedMatch.lineLiveAssignees.join("・");
    }
    if (doc.reporterNames.trim()) {
      return doc.reporterNames.trim();
    }
    return null;
  }, [cloudEditorName, selectedMatch, doc.reporterNames]);

  // 試合連動用オプション（フリーは完全に除外し、登録済み試合のみを表示）
  const matchSelectOptions = useMemo<LiffSelectOption[]>(() => {
    const bucketOrder: Record<string, number> = {
      live: 0,
      scheduled: 1,
      finished: 2,
    };
    const orderedMatches = [...matches].sort(
      (a, b) => (bucketOrder[a.status] ?? 3) - (bucketOrder[b.status] ?? 3)
    );

    return orderedMatches.map((m) => {
      const dateDisp = formatJapaneseMatchDateLabel(m.date);
      const venueDisp = m.venueShortName || m.venueName || "";
      const tournDisp =
        m.tournamentName && !isGenericMatchTournamentName(m.tournamentName)
          ? m.tournamentName
          : m.matchType === "practice"
          ? practiceMatchLabel
          : m.tournamentName || "";

      let badge = "中止";
      let badgeTone: LiffSelectBadgeTone = "slate";
      let group = "中止・その他";

      if (m.status === "live") {
        badge = m.hasCloudDraft ? "試合中・速報あり" : "試合中";
        badgeTone = "rose";
        group = "試合中";
      } else if (m.status === "scheduled") {
        badge = m.hasCloudDraft ? "予定・速報記録あり" : "予定";
        badgeTone = "teal";
        group = "予定の試合";
      } else if (m.status === "finished") {
        badge = `終了 ${m.myScore}-${m.opponentScore}${
          m.hasCloudDraft ? " ☁️" : ""
        }`;
        badgeTone = "primary";
        group = "終了した試合";
      }

      const assigneeHint =
        m.editorOwnerKey && m.editorName
          ? `✍️入力中:${m.editorName}`
          : m.lineLiveAssignees.length > 0
          ? `📢担当:${m.lineLiveAssignees.join("・")}`
          : "";

      const subParts = [
        tournDisp,
        venueDisp ? `@${venueDisp}` : "",
        assigneeHint,
        m.hasCloudDraft
          ? "☁️速報記録あり"
          : m.hasScorebook
          ? "📖スコア記録あり"
          : "",
      ].filter(Boolean);

      return {
        value: m.id,
        label: `${dateDisp} 対${m.opponent}`,
        sublabel: subParts.length > 0 ? subParts.join(" ・ ") : undefined,
        badge,
        badgeTone,
        group,
        keywords: `${m.opponent} ${m.date} ${dateDisp} ${venueDisp} ${tournDisp} ${m.lineLiveAssignees.join(
          " "
        )}`,
      };
    });
  }, [matches, practiceMatchLabel]);

  // フリー作成（個人ごとの個別登録）用セレクタオプション
  const freeSelectOptions = useMemo<LiffSelectOption[]>(() => {
    return freeEntries.map((entry, idx) => {
      const disp = buildFreeEntryDisplayLabel(entry, idx);
      return {
        value: entry.id,
        label: disp.label,
        sublabel: disp.sublabel,
        badge: disp.badge,
        badgeTone: "amber" as const,
        keywords: `${disp.label} ${disp.sublabel}`,
      };
    });
  }, [freeEntries]);

  const totalEntriesCount = useMemo(
    () => doc.halfInnings.reduce((sum, h) => sum + h.entries.length, 0),
    [doc.halfInnings]
  );

  const filledLineupCount = useMemo(
    () => doc.lineup.filter((s) => s.playerName.trim().length > 0).length,
    [doc.lineup]
  );

  const extractedLineupState = useMemo(
    () => extractLineupEditorStateFromDoc(doc),
    [doc]
  );

  const inGameSubsByOrder = useMemo(() => {
    const map = new Map<number, ReadonlyArray<string>>();
    for (const slot of doc.lineup) {
      const names = slot.substitutions
        .map((s) => s.newName.trim())
        .filter(Boolean);
      if (names.length > 0) {
        map.set(slot.order, names);
      }
    }
    return map;
  }, [doc.lineup]);

  const effectiveRosterPlayers = useMemo<LiveReportRosterPlayer[]>(() => {
    if (reportMode === "match") {
      return rosterPlayers;
    }
    const freeRefDate = doc.dateText?.trim() || null;
    if (resolvedTeamId === "demo-team") {
      return buildDemoEnrichedRoster(freeRefDate);
    }
    return rosterPlayers
      .map((p) => {
        const eff = resolveLineupPlayerConditionForMatch(
          {
            conditionStatus: p.conditionStatus,
            conditionNote: p.conditionNote,
            conditionPeriods: p.conditionPeriods,
          },
          freeRefDate
        );
        return {
          ...p,
          conditionStatus: eff.status,
          conditionNote: eff.note,
          activeConditionPeriod: eff.period,
        };
      })
      .filter((p) => p.conditionStatus !== "on_leave");
  }, [reportMode, rosterPlayers, doc.dateText, resolvedTeamId]);

  const lineupRosterPlayers = useMemo<LineupPlayer[]>(
    () =>
      effectiveRosterPlayers.map((p) => ({
        id: p.id,
        name: p.name,
        uniformNumber: p.uniformNumber || null,
        isActive: p.isActive ?? 1,
        conditionStatus: p.conditionStatus,
        conditionNote: p.conditionNote ?? null,
        conditionPeriods: p.conditionPeriods ?? [],
        activeConditionPeriod: p.activeConditionPeriod ?? null,
        joinedAt: p.joinedAt ?? null,
        createdAt: p.createdAt ?? null,
        yesterdayPitches: p.yesterdayPitches ?? 0,
        last7DaysPitches: p.last7DaysPitches ?? 0,
        lastPitchedDate: p.lastPitchedDate ?? null,
        lastPitchedPitches: p.lastPitchedPitches ?? null,
      })),
    [effectiveRosterPlayers]
  );

  const lineupMatchRosterCtx = useMemo<MatchRosterFilterContext>(() => {
    if (reportMode === "match") {
      return {
        matchDate:
          activeBundle?.matchDate ??
          selectedMatch?.date ??
          (doc.dateText?.trim() || null),
        matchStatus:
          activeBundle?.matchStatus ?? selectedMatch?.status ?? "scheduled",
        matchCreatedAt: activeBundle?.matchCreatedAt ?? null,
      };
    }
    return {
      matchDate: doc.dateText?.trim() || null,
      matchStatus: "scheduled",
      matchCreatedAt: null,
    };
  }, [
    reportMode,
    activeBundle?.matchDate,
    activeBundle?.matchStatus,
    activeBundle?.matchCreatedAt,
    selectedMatch?.date,
    selectedMatch?.status,
    doc.dateText,
  ]);

  const hasSavedMatchLineupInBundle = Boolean(
    reportMode === "match" &&
      activeBundle &&
      (activeBundle.lineup.some((s) =>
        Boolean(s.playerId || s.playerName.trim())
      ) ||
        Boolean(
          activeBundle.dhStarterPitcher &&
            (activeBundle.dhStarterPitcher.playerId ||
              activeBundle.dhStarterPitcher.name.trim())
        ) ||
        (activeBundle.opponentLineup || []).some((o) =>
          Boolean(o.name.trim() || o.position)
        ))
  );

  const activeContextKey =
    reportMode === "free"
      ? `${resolvedTeamId}:free:${selectedFreeId}`
      : `${resolvedTeamId}:match:${selectedMatchKey}`;

  const [externalPadEditRequest, setExternalPadEditRequest] = useState<{
    inning: number;
    isBottom: boolean;
    entryId: string;
    signal: number;
  } | null>(null);
  const skipPendingPitchResetRef = useRef(false);

  const handleEditEntryOnPad = useCallback(
    (inning: number, isBottom: boolean, entryId: string) => {
      if (isReadOnlyViewer) return;
      if (
        docRef.current.activeInning !== inning ||
        docRef.current.activeIsBottom !== isBottom
      ) {
        skipPendingPitchResetRef.current = true;
        handleUpdateDoc(
          (prev) => ({
            ...prev,
            activeInning: inning,
            activeIsBottom: isBottom,
          }),
          { preserveManualText: true }
        );
      }
      setExternalPadEditRequest({
        inning,
        isBottom,
        entryId,
        signal: Date.now(),
      });
      setActiveTab("pad");
    },
    [isReadOnlyViewer, handleUpdateDoc]
  );

  // SKILL.md 規約5: コンテキスト切替時にモーダル・オーバーレイ状態を安全にリセット
  useEffect(() => {
    setShowResetConfirm(false);
    setShowTakeoverConfirmModal(false);
    setViewerHalfOverride(null);
    setExternalPadEditRequest(null);
    skipPendingPitchResetRef.current = false;
  }, [activeContextKey, reportMode]);

  // イニング切替・試合切替・閲覧モード切替時は現在打席の未確定球数をリセット
  useEffect(() => {
    if (skipPendingPitchResetRef.current) {
      skipPendingPitchResetRef.current = false;
      return;
    }
    setPendingPitches([]);
  }, [
    activeContextKey,
    reportMode,
    doc.activeInning,
    doc.activeIsBottom,
    isReadOnlyViewer,
  ]);

  const scoreboardSummary = useMemo(() => computeScoreboardSummary(doc), [doc]);

  const pitchSummary = useMemo(
    () => computeLiveReportPitchCounts(doc),
    [doc]
  );

  const activeTournamentRules = useMemo<MatchSetupTournamentRules | null>(() => {
    if (reportMode !== "match") return null;
    const bRules = activeBundle?.tournamentRules;
    if (
      bRules &&
      (bRules.timeLimit ||
        bRules.coldGameRule ||
        bRules.tiebreakerRule ||
        bRules.pitchLimitRule ||
        bRules.bracketUrl)
    ) {
      return {
        tournamentName:
          bRules.tournamentName ?? selectedMatch?.tournamentName ?? null,
        timeLimit: bRules.timeLimit ?? null,
        coldGameRule: bRules.coldGameRule ?? null,
        tiebreakerRule: bRules.tiebreakerRule ?? null,
        pitchLimitRule: bRules.pitchLimitRule ?? null,
        bracketUrl: bRules.bracketUrl ?? null,
      };
    }
    if (
      selectedMatch &&
      (selectedMatch.tournamentTimeLimit ||
        selectedMatch.tournamentColdGameRule ||
        selectedMatch.tournamentTiebreakerRule ||
        selectedMatch.tournamentPitchLimitRule ||
        selectedMatch.tournamentBracketUrl)
    ) {
      return {
        tournamentName: selectedMatch.tournamentName ?? null,
        timeLimit: selectedMatch.tournamentTimeLimit ?? null,
        coldGameRule: selectedMatch.tournamentColdGameRule ?? null,
        tiebreakerRule: selectedMatch.tournamentTiebreakerRule ?? null,
        pitchLimitRule: selectedMatch.tournamentPitchLimitRule ?? null,
        bracketUrl: selectedMatch.tournamentBracketUrl ?? null,
      };
    }
    return null;
  }, [reportMode, activeBundle?.tournamentRules, selectedMatch]);

  const pitchSpec = useMemo(
    () =>
      resolvePitchLimitSpec({
        manualOverride: doc.pitchLimitOverride,
        tournamentPitchLimitRule:
          reportMode === "match"
            ? activeBundle?.tournamentRules?.pitchLimitRule ??
              selectedMatch?.tournamentPitchLimitRule ??
              null
            : null,
        tournamentCategory:
          reportMode === "match"
            ? activeBundle?.tournamentRules?.category ??
              selectedMatch?.tournamentCategory ??
              null
            : null,
        teamPitchCountLimit: contextTeamPitchLimit,
        orgCategory: contextOrgCategory,
      }),
    [
      doc.pitchLimitOverride,
      reportMode,
      activeBundle?.tournamentRules?.pitchLimitRule,
      activeBundle?.tournamentRules?.category,
      selectedMatch?.tournamentPitchLimitRule,
      selectedMatch?.tournamentCategory,
      contextTeamPitchLimit,
      contextOrgCategory,
    ]
  );

  const isMyTeamBatting = useMemo(
    () => isMyTeamBattingHalf(doc.battingOrder, doc.activeIsBottom),
    [doc.battingOrder, doc.activeIsBottom]
  );

  const todayPitchesByPlayerId = useMemo(() => {
    const map = new Map<string, number>();
    for (const rp of rosterPlayers) {
      if (rp.id && typeof rp.todayPitches === "number" && rp.todayPitches > 0) {
        map.set(rp.id, rp.todayPitches);
      }
    }
    return map;
  }, [rosterPlayers]);

  const activePitcherTodayPriorPitches = pitchSummary.activeMyPitcherId
    ? todayPitchesByPlayerId.get(pitchSummary.activeMyPitcherId) || 0
    : 0;

  const liveMyPitcherTotal =
    pitchSummary.activeMyPitcherPitches +
    (!isMyTeamBatting ? countOfficialLiveReportPitches(pendingPitches) : 0);

  const liveMyPitcherDailyTotal =
    activePitcherTodayPriorPitches + liveMyPitcherTotal;

  const pitchAlert = useMemo(() => {
    const base = evaluatePitchAlert(
      liveMyPitcherDailyTotal,
      pitchSpec,
      pitchSummary.activeMyPitcherName
    );
    if (activePitcherTodayPriorPitches > 0 && pitchSpec.limit) {
      return {
        ...base,
        badgeText: `${liveMyPitcherDailyTotal}/${pitchSpec.limit}球 (今試合${liveMyPitcherTotal}球+本日他${activePitcherTodayPriorPitches}球)`,
      };
    }
    return base;
  }, [
    liveMyPitcherDailyTotal,
    liveMyPitcherTotal,
    activePitcherTodayPriorPitches,
    pitchSpec,
    pitchSummary.activeMyPitcherName,
  ]);

  const viewerPitchAlerts = useMemo<PitchAlertEvaluation[]>(() => {
    const alerts: PitchAlertEvaluation[] = [];
    for (const mp of pitchSummary.myPitchers) {
      const priorToday = mp.playerId
        ? todayPitchesByPlayerId.get(mp.playerId) || 0
        : 0;
      const ev = evaluatePitchAlert(
        priorToday + mp.pitches,
        pitchSpec,
        mp.playerName
      );
      if (ev.level !== "none") {
        alerts.push(ev);
      }
    }
    return alerts;
  }, [pitchSummary.myPitchers, pitchSpec, todayPitchesByPlayerId]);

  const handleSelectHalfInning = useCallback(
    (inning: number, isBottom: boolean) => {
      const safeInn = Math.max(1, inning);
      if (isReadOnlyViewer) {
        setViewerHalfOverride((prev) => {
          if (safeInn === doc.activeInning && isBottom === doc.activeIsBottom) {
            return null;
          }
          if (prev && prev.inning === safeInn && prev.isBottom === isBottom) {
            return null;
          }
          return { inning: safeInn, isBottom };
        });
        return;
      }
      handleUpdateDoc((prev) => ({
        ...prev,
        activeInning: safeInn,
        activeIsBottom: isBottom,
      }));
    },
    [isReadOnlyViewer, doc.activeInning, doc.activeIsBottom, handleUpdateDoc]
  );

  const handleBackNavigation = () => {
    flushPendingSaveNow(true);
    if (canGoBackInLiff()) {
      router.back();
    } else {
      navigateToLiffRoot(router, pathname);
    }
  };

  const hasSavedFreeWork = useMemo(
    () =>
      freeEntries.length > 1 ||
      freeEntries.some(
        (entry) =>
          entry.doc.opponentName.trim().length > 0 ||
          entry.doc.halfInnings.some((h) => h.entries.length > 0) ||
          entry.doc.lineup.some((s) => s.playerName.trim().length > 0)
      ),
    [freeEntries]
  );

  const entrySelectedMatch = useMemo(
    () => matches.find((m) => m.id === entryMatchId) || null,
    [matches, entryMatchId]
  );

  const entryLockedByOther = Boolean(
    entrySelectedMatch?.editorOwnerKey &&
      entrySelectedMatch.editorOwnerKey !== personalOwnerKey
  );
  const entryLockedByMe = Boolean(
    entrySelectedMatch?.editorOwnerKey &&
      entrySelectedMatch.editorOwnerKey === personalOwnerKey
  );
  const entryHasAssignees =
    (entrySelectedMatch?.lineLiveAssignees.length ?? 0) > 0;
  const entryIsMyAssigned = Boolean(entrySelectedMatch?.isMyLineLiveAssigned);
  const entryShouldDefaultToViewer =
    !effectiveCanMutate ||
    entryLockedByOther ||
    (resolvedTeamId !== "demo-team" &&
      entryHasAssignees &&
      !entryIsMyAssigned &&
      !entryLockedByMe);

  const handleConfirmEntryMatch = async (
    desiredMode: MatchAccessMode,
    takeover = false
  ) => {
    const targetKey =
      entryMatchId || selectedMatchKey || pickRecommendedMatchId(matches);
    if (!targetKey) return;

    setIsApplyingEntryChoice(true);
    try {
      if (typeof window !== "undefined") {
        localStorage.setItem(getLocalModeStorageKey(resolvedTeamId), "match");
        localStorage.setItem(
          getLocalActiveSelectionKey(resolvedTeamId),
          targetKey
        );
      }

      const alreadyLoaded =
        reportMode === "match" &&
        targetKey === selectedMatchKey &&
        (resolvedTeamId === "demo-team" || activeBundle?.matchId === targetKey);

      setActiveTab("pad");
      setViewerHalfOverride(null);
      setShowEntryModeModal(false);

      if (alreadyLoaded) {
        if (desiredMode === "view") {
          matchAccessModeRef.current = "view";
          setMatchAccessMode("view");
          void pullLatestFromCloud(true);
        } else {
          await claimMatchEditorLock(targetKey, takeover, false);
        }
      } else {
        if (saveTimerRef.current) {
          clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        isHydratingRef.current = true;
        hasPendingLocalSaveRef.current = false;
        queuedPushRef.current = false;
        baseDocRef.current = null;
        baseUpdatedAtRef.current = null;
        setReportMode("match");
        reportModeRef.current = "match";
        setSelectedMatchKey(targetKey);
        setShowResetConfirm(false);
        await loadMatchSelection(targetKey, { desiredMode, takeover });
      }
    } finally {
      setIsApplyingEntryChoice(false);
    }
  };

  const handleOpenTakeoverModal = (targetMatchId: string) => {
    if (!targetMatchId || !effectiveCanMutate) return;
    setTakeoverTargetMatchId(targetMatchId);
    setShowTakeoverConfirmModal(true);
  };

  const handleExecuteTakeover = async () => {
    const targetId = takeoverTargetMatchId || selectedMatchKey || entryMatchId;
    if (!targetId) {
      setShowTakeoverConfirmModal(false);
      return;
    }

    if (showEntryModeModal) {
      setShowTakeoverConfirmModal(false);
      await handleConfirmEntryMatch("edit", true);
      return;
    }

    const ok = await claimMatchEditorLock(targetId, true, false);
    setShowTakeoverConfirmModal(false);
    if (ok) {
      toast.success("速報の入力担当を引き継ぎました！");
    }
  };

  const takeoverTargetMatch = useMemo(() => {
    const id = takeoverTargetMatchId || selectedMatchKey || entryMatchId;
    return matches.find((m) => m.id === id) || null;
  }, [matches, takeoverTargetMatchId, selectedMatchKey, entryMatchId]);

  const handleConfirmEntryFree = () => {
    flushPendingSaveNow(false);

    if (typeof window !== "undefined") {
      localStorage.setItem(getLocalModeStorageKey(resolvedTeamId), "free");
    }

    const targetId = entryFreeId || selectedFreeId || freeEntries[0]?.id || "";
    const found =
      freeEntries.find((f) => f.id === targetId) || freeEntries[0] || null;

    isHydratingRef.current = true;
    hasPendingLocalSaveRef.current = false;
    queuedPushRef.current = false;
    matchAccessModeRef.current = "edit";
    setMatchAccessMode("edit");
    setViewerHalfOverride(null);
    setReportMode("free");
    reportModeRef.current = "free";
    setActiveBundle(null);
    setShowResetConfirm(false);

    if (found) {
      const draftId = getDraftIdForMode(
        resolvedTeamId,
        "free",
        selectedMatchKey,
        personalOwnerKey,
        found.id
      );
      activeDraftIdRef.current = draftId;
      selectedFreeIdRef.current = found.id;
      setSelectedFreeId(found.id);
      if (typeof window !== "undefined") {
        localStorage.setItem(
          getLocalFreeActiveIdKey(resolvedTeamId, personalOwnerKey),
          found.id
        );
      }
      baseDocRef.current = found.doc;
      baseUpdatedAtRef.current = found.updatedAt;
      docRef.current = found.doc;
      setDoc(found.doc);
      setLastSyncedAt(found.updatedAt);
      setLastSyncedBy(null);

      const isBlankEntry =
        !found.doc.opponentName.trim() &&
        found.doc.halfInnings.every((h) => h.entries.length === 0);
      setActiveTab(isBlankEntry ? "setup" : "pad");
    } else {
      setActiveTab("setup");
    }

    isHydratingRef.current = false;
    setShowEntryModeModal(false);
  };

  const handleConfirmEntryCreateNewFree = () => {
    if (typeof window !== "undefined") {
      localStorage.setItem(getLocalModeStorageKey(resolvedTeamId), "free");
    }
    matchAccessModeRef.current = "edit";
    setMatchAccessMode("edit");
    setViewerHalfOverride(null);
    setReportMode("free");
    reportModeRef.current = "free";
    setActiveBundle(null);
    handleCreateNewFreeEntry();
    setShowEntryModeModal(false);
  };

  return (
    <>
      <div className="flex flex-col flex-1 min-h-0 overflow-hidden bg-background">
        {/* ════════════════════════════════════════════════════════════════
            FIXED TOP ZONE: 対象切替 ＋ 4タブ ＋ スコアボード
            （アプリタイトルヘッダー LiffHeader は非表示にして速報モニターの縦幅を最大化）
           ════════════════════════════════════════════════════════════════ */}
        <section className="shrink-0 bg-[#0f172a] text-slate-50 border-b-[2px] border-primary px-2.5 pt-[max(env(safe-area-inset-top),0.375rem)] pb-1.5 space-y-1.5">
          {/* 1段目: 戻るボタン ＋ [連動|フリー] ＋ 対象セレクタ ＋ 担当/閲覧・同期アクション */}
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={handleBackNavigation}
              className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 flex items-center justify-center shrink-0 cursor-pointer active:scale-95"
              aria-label="前の画面へ戻る"
              title="前の画面へ戻る"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            {/* モード切替（試合連動 vs フリー） */}
            <div className="inline-flex items-center bg-slate-900 p-0.5 rounded-lg border border-slate-700 shrink-0">
              <button
                type="button"
                onClick={() => void handleSwitchMode("match")}
                className={cn(
                  "inline-flex items-center gap-0.5 px-2 py-1 rounded-md text-[10.5px] font-black transition-all cursor-pointer",
                  reportMode === "match"
                    ? "bg-primary text-white shadow-2xs"
                    : "text-slate-300 hover:text-white"
                )}
              >
                <Calendar className="w-3 h-3 shrink-0" />
                <span>連動</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSwitchMode("free")}
                className={cn(
                  "inline-flex items-center gap-0.5 px-2 py-1 rounded-md text-[10.5px] font-black transition-all cursor-pointer",
                  reportMode === "free"
                    ? "bg-amber-400 text-slate-950 shadow-2xs"
                    : "text-slate-300 hover:text-white"
                )}
              >
                <PenLine className="w-3 h-3 shrink-0" />
                <span>フリー</span>
              </button>
            </div>

            {/* 対象試合 or 個人フリー速報セレクタ */}
            <div className="flex-1 min-w-0">
              {isLoadingContext ? (
                <div className="h-7 rounded-lg bg-slate-800 animate-pulse" />
              ) : reportMode === "match" ? (
                matchSelectOptions.length > 0 ? (
                  <LiffSelect
                    value={selectedMatchKey}
                    onChange={(val) => void handleSelectMatchKey(val)}
                    options={matchSelectOptions}
                    title="連動する試合を選択"
                    subtitle="担当者は排他入力・担当外メンバーは閲覧モードで参照します"
                    searchable={true}
                    searchPlaceholder="対戦相手・日付・会場名で検索..."
                    size="xs"
                    variant="dark"
                    className="w-full min-w-0"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleSwitchMode("free")}
                    className="w-full h-7 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10.5px] font-black text-amber-300 truncate cursor-pointer"
                  >
                    試合未登録 ➔ フリー作成へ
                  </button>
                )
              ) : (
                <LiffSelect
                  value={selectedFreeId}
                  onChange={(val) => handleSelectFreeEntry(val)}
                  options={freeSelectOptions}
                  title="個別登録したフリー速報を選択"
                  subtitle={`個人専用（非共有・現在${freeEntries.length}件）`}
                  searchable={false}
                  size="xs"
                  variant="dark"
                  accent="amber"
                  className="w-full min-w-0"
                />
              )}
            </div>

            {/* 右端クイック操作ボタン */}
            {reportMode === "match" ? (
              <div className="flex items-center gap-1 shrink-0">
                {selectedMatchKey &&
                  (isReadOnlyViewer ? (
                    effectiveCanMutate ? (
                      <button
                        type="button"
                        onClick={() => handleOpenTakeoverModal(selectedMatchKey)}
                        className="h-7 px-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white border border-sky-400/50 text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer active:scale-95"
                        title="閲覧モード中（タップで担当引き継ぎ）"
                      >
                        <Eye className="w-3 h-3 shrink-0" />
                        <span>閲覧</span>
                      </button>
                    ) : (
                      <span
                        className="h-7 px-2 rounded-lg bg-slate-800 text-sky-300 border border-slate-700 text-[10px] font-black inline-flex items-center gap-0.5"
                        title="閲覧専用モード"
                      >
                        <Eye className="w-3 h-3 shrink-0" />
                        <span>閲覧専用</span>
                      </span>
                    )
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        void releaseMatchEditorLockAndSwitchToView()
                      }
                      className="h-7 px-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-400/50 text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer active:scale-95"
                      title="あなたが入力担当中（タップで閲覧モードへ切替）"
                    >
                      <UserCheck className="w-3 h-3 shrink-0" />
                      <span>担当</span>
                    </button>
                  ))}

                {canImportSavedScore && (
                  <button
                    type="button"
                    onClick={handleImportFromSavedScorebook}
                    className="h-7 px-2 rounded-lg bg-primary/20 hover:bg-primary/30 text-sky-200 border border-primary/45 text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer active:scale-95"
                    title="記録済みスコアブックから全打席を自動生成"
                  >
                    <Download className="w-3 h-3 shrink-0" />
                    <span>取込</span>
                  </button>
                )}

                {canBridgeToScorebookImport && totalEntriesCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleBridgeToScorebookImport()}
                    className="h-7 px-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-400/45 text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer active:scale-95"
                    title="このLINE速報データからスコアブック下書きを自動生成（AI消費ゼロ）"
                  >
                    <BookOpen className="w-3 h-3 shrink-0" />
                    <span>清書</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handlePullLatestCloudDraft}
                  disabled={isSyncingCloud}
                  className={cn(
                    "h-7 px-2 rounded-lg text-[10px] font-black inline-flex items-center gap-1 cursor-pointer active:scale-95 border",
                    !isOnline || retryAttempt > 0
                      ? "bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border-amber-400/50"
                      : "bg-slate-800 hover:bg-slate-700 text-slate-100 border-slate-700"
                  )}
                  title={
                    !isOnline
                      ? "圏外・オフラインのため端末内に安全保持中（電波復帰後に自動再送）"
                      : retryAttempt > 0
                      ? "未送信データを自動再送待機中（タップで今すぐ再送）"
                      : resolvedTeamId === "demo-team"
                      ? "体験デモ端末保持"
                      : lastSyncedAt
                      ? `最終更新 ${formatSyncTimeLabel(lastSyncedAt)}${
                          lastSyncedBy ? ` (${lastSyncedBy})` : ""
                        } — タップで最新取得`
                      : "クラウドから最新データを手動取得"
                  }
                >
                  {isSyncingCloud ? (
                    <RefreshCw className="w-3 h-3 text-sky-400 animate-spin shrink-0" />
                  ) : !isOnline ? (
                    <WifiOff className="w-3 h-3 text-amber-300 shrink-0" />
                  ) : retryAttempt > 0 ? (
                    <RefreshCw className="w-3 h-3 text-amber-300 shrink-0" />
                  ) : (
                    <Cloud className="w-3 h-3 text-emerald-400 shrink-0" />
                  )}
                  <span>
                    {!isOnline
                      ? "オフライン保持"
                      : retryAttempt > 0
                      ? "再送待機"
                      : lastSyncedAt
                      ? formatSyncTimeLabel(lastSyncedAt)
                      : "同期"}
                  </span>
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={handleCreateNewFreeEntry}
                  className="h-7 px-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer active:scale-95"
                  title="新しいフリー速報を個別登録"
                >
                  <Plus className="w-3 h-3 shrink-0" />
                  <span>新規</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowResetConfirm(true)}
                  className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-rose-600 text-slate-300 hover:text-white border border-slate-700 flex items-center justify-center cursor-pointer active:scale-95"
                  title="選択中のフリー速報を削除・初期化"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {isInClient && (
              <button
                type="button"
                disabled={isOpeningExternalBrowser}
                onClick={async () => {
                  setIsOpeningExternalBrowser(true);
                  try {
                    await openCurrentPageInExternalBrowser();
                  } finally {
                    setIsOpeningExternalBrowser(false);
                  }
                }}
                className="w-7 h-7 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 flex items-center justify-center shrink-0 cursor-pointer active:scale-95 disabled:opacity-60"
                aria-label="ブラウザで開く（LINEと同時閲覧）"
                title="ブラウザで開く（LINEと同時閲覧）"
              >
                {isOpeningExternalBrowser ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ExternalLink className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>

          {/* 2段目: 5ワークスペース切替タブ（入力・スタメン・全文・経過・設定を同一画面で完結） */}
          <div className="grid grid-cols-5 gap-0.5 bg-slate-900 p-0.5 rounded-lg border border-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab("pad")}
              className={cn(
                "py-1 px-1 rounded-md text-[10.5px] font-black flex items-center justify-center gap-0.5 transition-all cursor-pointer",
                activeTab === "pad"
                  ? "bg-primary text-white shadow-2xs"
                  : "text-slate-300 hover:text-white"
              )}
            >
              {isReadOnlyViewer ? (
                <>
                  <Eye className="w-3 h-3 text-sky-300 shrink-0" />
                  <span className="truncate">閲覧</span>
                </>
              ) : (
                <>
                  <Zap className="w-3 h-3 text-amber-300 shrink-0" />
                  <span className="truncate">入力</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("lineup")}
              className={cn(
                "py-1 px-1 rounded-md text-[10.5px] font-black flex items-center justify-center gap-0.5 transition-all cursor-pointer",
                activeTab === "lineup"
                  ? "bg-primary text-white shadow-2xs"
                  : "text-slate-300 hover:text-white"
              )}
            >
              <Users className="w-3 h-3 text-teal-300 shrink-0" />
              <span className="truncate">スタメン({filledLineupCount})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("preview")}
              className={cn(
                "py-1 px-1 rounded-md text-[10.5px] font-black flex items-center justify-center gap-0.5 transition-all cursor-pointer",
                activeTab === "preview"
                  ? "bg-primary text-white shadow-2xs"
                  : "text-slate-300 hover:text-white"
              )}
            >
              <FileText className="w-3 h-3 text-sky-300 shrink-0" />
              <span className="truncate">全文</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("timeline")}
              className={cn(
                "py-1 px-1 rounded-md text-[10.5px] font-black flex items-center justify-center gap-0.5 transition-all cursor-pointer",
                activeTab === "timeline"
                  ? "bg-primary text-white shadow-2xs"
                  : "text-slate-300 hover:text-white"
              )}
            >
              <ListOrdered className="w-3 h-3 text-emerald-300 shrink-0" />
              <span className="truncate">経過({totalEntriesCount})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("setup")}
              className={cn(
                "py-1 px-1 rounded-md text-[10.5px] font-black flex items-center justify-center gap-0.5 transition-all cursor-pointer",
                activeTab === "setup"
                  ? "bg-primary text-white shadow-2xs"
                  : "text-slate-300 hover:text-white"
              )}
            >
              <Settings2 className="w-3 h-3 text-amber-300 shrink-0" />
              <span className="truncate">
                {isReadOnlyViewer ? "情報" : "設定"}
              </span>
            </button>
          </div>

          {/* 3段目: 上部固定インタラクティブ・スコアボード（入力・速報 / 経過タブで常時固定表示・1行サマリーへ折りたたみ可） */}
          {(activeTab === "pad" || activeTab === "timeline") &&
            (isScoreboardCollapsed ? (
            <button
              type="button"
              onClick={toggleScoreboardCollapsed}
              aria-expanded={false}
              title="タップでスコアボードを展開"
              className="w-full h-7 px-2 rounded-lg border border-slate-800 bg-slate-950 hover:bg-slate-900 flex items-center justify-between gap-2 cursor-pointer active:scale-[0.99]"
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <span className="px-1.5 py-0.5 rounded bg-primary text-white text-[10px] font-black shrink-0">
                  {doc.activeInning}回{doc.activeIsBottom ? "裏" : "表"}
                </span>
                <span className="text-[10.5px] font-black text-slate-100 truncate">
                  {doc.firstTeamShortName}
                </span>
                <span className="font-mono text-[12px] font-black text-amber-400 shrink-0">
                  {scoreboardSummary.firstTotal} - {scoreboardSummary.secondTotal}
                </span>
                <span className="text-[10.5px] font-black text-slate-100 truncate">
                  {doc.secondTeamShortName}
                </span>
              </span>
              <span className="inline-flex items-center gap-0.5 text-[9.5px] font-black text-slate-400 shrink-0">
                <span>スコア表</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </span>
            </button>
          ) : (
            <div className="rounded-lg border border-slate-800 bg-slate-950 overflow-x-auto">
              <table className="w-full text-center font-mono text-[10.5px] border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-[9px] text-slate-400">
                    <th className="p-0 text-left font-sans font-black min-w-[56px]">
                      <button
                        type="button"
                        onClick={toggleScoreboardCollapsed}
                        aria-expanded={true}
                        title="スコアボードを1行に折りたたむ"
                        className="w-full py-0.5 px-2 inline-flex items-center gap-0.5 text-slate-400 hover:text-white cursor-pointer"
                      >
                        <ChevronUp className="w-3 h-3 shrink-0" />
                        <span>TEAM</span>
                      </button>
                    </th>
                    {Array.from(
                      { length: scoreboardSummary.maxInning },
                      (_, idx) => idx + 1
                    ).map((inn) => (
                      <th
                        key={inn}
                        className={cn(
                          "py-0.5 px-1 font-black min-w-[22px]",
                          doc.activeInning === inn && "text-amber-400"
                        )}
                      >
                        {inn}
                      </th>
                    ))}
                    <th className="py-0.5 px-2 font-sans font-black text-amber-400 border-l border-slate-800">
                      計
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {/* 先攻（表） */}
                  <tr className="border-b border-slate-800/80">
                    <td className="py-0.5 px-2 text-left font-sans text-[10px] font-black truncate max-w-[70px]">
                      {doc.firstTeamShortName}
                    </td>
                    {scoreboardSummary.firstInningScores.map((sc, idx) => {
                      const inn = idx + 1;
                      const isActiveCell =
                        doc.activeInning === inn && !doc.activeIsBottom;
                      const isViewerOverrideCell = Boolean(
                        isReadOnlyViewer &&
                          viewerHalfOverride &&
                          viewerHalfOverride.inning === inn &&
                          !viewerHalfOverride.isBottom
                      );
                      return (
                        <td key={`t-${inn}`} className="p-0.5">
                          <button
                            type="button"
                            onClick={() => handleSelectHalfInning(inn, false)}
                            className={cn(
                              "w-full py-0.5 rounded font-black transition-all cursor-pointer leading-tight",
                              isViewerOverrideCell
                                ? "bg-sky-600 text-white ring-1 ring-amber-300"
                                : isActiveCell
                                ? "bg-primary text-white ring-1 ring-sky-300"
                                : "hover:bg-slate-800 text-slate-100"
                            )}
                          >
                            {sc !== null ? sc : "·"}
                          </button>
                        </td>
                      );
                    })}
                    <td className="py-0.5 px-2 font-black text-xs text-amber-400 border-l border-slate-800">
                      {scoreboardSummary.firstTotal}
                    </td>
                  </tr>

                  {/* 後攻（裏） */}
                  <tr>
                    <td className="py-0.5 px-2 text-left font-sans text-[10px] font-black truncate max-w-[70px]">
                      {doc.secondTeamShortName}
                    </td>
                    {scoreboardSummary.secondInningScores.map((sc, idx) => {
                      const inn = idx + 1;
                      const isActiveCell =
                        doc.activeInning === inn && doc.activeIsBottom;
                      const isViewerOverrideCell = Boolean(
                        isReadOnlyViewer &&
                          viewerHalfOverride &&
                          viewerHalfOverride.inning === inn &&
                          viewerHalfOverride.isBottom
                      );
                      return (
                        <td key={`b-${inn}`} className="p-0.5">
                          <button
                            type="button"
                            onClick={() => handleSelectHalfInning(inn, true)}
                            className={cn(
                              "w-full py-0.5 rounded font-black transition-all cursor-pointer leading-tight",
                              isViewerOverrideCell
                                ? "bg-sky-600 text-white ring-1 ring-amber-300"
                                : isActiveCell
                                ? "bg-primary text-white ring-1 ring-sky-300"
                                : "hover:bg-slate-800 text-slate-100"
                            )}
                          >
                            {sc !== null ? sc : "·"}
                          </button>
                        </td>
                      );
                    })}
                    <td className="py-0.5 px-2 font-black text-xs text-amber-400 border-l border-slate-800">
                      {scoreboardSummary.secondTotal}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          ))}
        </section>

        {isReadOnlyViewer &&
          activeTab !== "pad" &&
          viewerPitchAlerts.length > 0 && (
            <div className="shrink-0 px-2.5 pt-2 space-y-1 bg-background">
              {viewerPitchAlerts.map((alertItem, idx) => (
                <div
                  key={`page-viewer-pitch-alert-${idx}`}
                  className={cn(
                    "px-2.5 py-1.5 rounded-lg border flex items-start gap-1.5",
                    alertItem.level === "limit"
                      ? "bg-red-600 border-red-700 text-white"
                      : alertItem.level === "prepare"
                      ? "bg-orange-50 border-orange-400 text-orange-950"
                      : "bg-amber-50 border-amber-300 text-amber-900"
                  )}
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1 leading-tight">
                    <p className="text-[11px] font-black">
                      {alertItem.bannerTitle}
                    </p>
                    <p className="text-[10px] font-bold opacity-95 mt-0.5">
                      {alertItem.bannerDetail}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}

        {/* ════════════════════════════════════════════════════════════════
            TAB 1 (デフォルト): ゼロスクロール・中央ライブモニター ＋ 下部固定入力パッド / 閲覧ビュー
           ════════════════════════════════════════════════════════════════ */}
        <div
          className={cn(
            "flex-1 min-h-0 flex flex-col overflow-hidden",
            activeTab !== "pad" && "hidden"
          )}
        >
          <LiveAtBatPadCard
            doc={doc}
            onChangeDoc={handleUpdateDoc}
            rosterPlayers={effectiveRosterPlayers}
            activeContextKey={activeContextKey}
            pendingPitches={pendingPitches}
            onChangePendingPitches={setPendingPitches}
            pitchSummary={pitchSummary}
            pitchSpec={pitchSpec}
            pitchAlert={pitchAlert}
            viewerPitchAlerts={viewerPitchAlerts}
            outputMode={outputMode}
            onChangeOutputMode={(m) => {
              setOutputMode(m);
            }}
            onCopyText={() => void handleCopyText()}
            onShareLine={handleShareLine}
            copied={copied}
            onOpenFullPreview={() => setActiveTab("preview")}
            onOpenLineupEditor={() => setActiveTab("lineup")}
            onOpenScorebookImport={
              canBridgeToScorebookImport
                ? () => void handleBridgeToScorebookImport()
                : undefined
            }
            readOnly={isReadOnlyViewer}
            isActiveTab={activeTab === "pad"}
            editorDisplayName={effectiveEditorDisplayName}
            viewerHalfOverride={viewerHalfOverride}
            onChangeViewerHalfOverride={setViewerHalfOverride}
            onRequestTakeover={
              effectiveCanMutate
                ? () => handleOpenTakeoverModal(selectedMatchKey)
                : undefined
            }
            externalPadEditRequest={externalPadEditRequest}
            onConsumeExternalPadEditRequest={() =>
              setExternalPadEditRequest(null)
            }
            reactionPresets={reactionPresets}
            myTeamDisplayName={scoreTeamName}
            teamSymbolRules={teamSymbolRules}
            onOpenReactionPresetSetup={(side) => {
              setSetupFocusSection(
                side === "defense" ? "reactions-defense" : "reactions-attack"
              );
              setActiveTab("setup");
            }}
          />
        </div>

        {/* ════════════════════════════════════════════════════════════════
            TAB 1.5 (統合スタメン・控え編成): 試合スタメン設定と完全共通の入力制御UI
           ════════════════════════════════════════════════════════════════ */}
        {activeTab === "lineup" && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="flex-1 min-h-0 overflow-y-auto p-2.5 bg-[#eef2f6] dark:bg-slate-950">
              <UnifiedLineupBenchEditor
                teamId={resolvedTeamId}
                isDemoTeam={resolvedTeamId === "demo-team"}
                canEdit={!isReadOnlyViewer}
                canSaveTeamTemplate={effectiveCanMutate}
                linkageMode={reportMode}
                showLinkageBanner={true}
                opponentDisplayName={
                  doc.opponentName.trim() ||
                  selectedMatch?.opponent ||
                  "対戦相手"
                }
                dateLabel={
                  doc.dateText.trim() ||
                  formatJapaneseMatchDateLabel(selectedMatch?.date || "")
                }
                matchRosterCtx={lineupMatchRosterCtx}
                pitchLimitSpec={pitchSpec}
                teamPlayers={lineupRosterPlayers}
                myLineup={extractedLineupState.myLineup}
                dhStarterPitcher={extractedLineupState.dhStarterPitcher}
                opponentLineup={extractedLineupState.opponentLineup}
                opponentBench={extractedLineupState.opponentBench}
                attendance={extractedLineupState.myAttendance}
                scheduleAbsents={
                  reportMode === "match"
                    ? activeBundle?.scheduleAbsents || []
                    : []
                }
                templates={lineupTemplates}
                onChangeTemplates={setLineupTemplates}
                inGameSubstitutionsByOrder={inGameSubsByOrder}
                onReloadFromMatch={
                  reportMode === "match" && !isReadOnlyViewer
                    ? handleReloadMatchLineup
                    : undefined
                }
                hasSavedMatchLineup={hasSavedMatchLineupInBundle}
                onChangeState={(patch) =>
                  handleUpdateDoc((prev) =>
                    applyLineupEditorStateToDoc(prev, patch)
                  )
                }
                activeContextKey={activeContextKey}
                showCopyShareButton={true}
                allowDh={resolveLiveReportGameRules(doc).dh}
                allowEdh={resolveLiveReportGameRules(doc).edh}
              />
              <div
                className="h-4 w-full shrink-0 pointer-events-none select-none"
                aria-hidden="true"
              />
            </div>

            <div className="shrink-0 bg-card border-t-2 border-[#0f172a] shadow-[0_-4px_12px_rgba(15,23,42,0.08)] px-2.5 pt-2 pb-[max(env(safe-area-inset-bottom),10px)] flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab("pad")}
                className="flex-1 h-10 px-3 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black flex items-center justify-center gap-1.5 shadow-xs transition-all active:scale-95 cursor-pointer"
              >
                {isReadOnlyViewer ? (
                  <>
                    <Eye className="w-3.5 h-3.5 text-sky-200 shrink-0" />
                    <span>ライブ閲覧へ</span>
                  </>
                ) : (
                  <>
                    <Zap className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <span>入力パッドへ</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setOutputMode("lineup");
                  setActiveTab("preview");
                }}
                className="h-10 px-3 rounded-xl border border-border bg-muted hover:bg-accent text-xs font-black text-foreground inline-flex items-center justify-center gap-1 shrink-0 cursor-pointer active:scale-95"
              >
                <FileText className="w-3.5 h-3.5 text-primary shrink-0" />
                <span>発表文確認</span>
              </button>

              <button
                type="button"
                onClick={() => handleOpenLiveShareModal("lineup")}
                className="h-10 px-3.5 rounded-xl bg-[#06C755] hover:bg-[#05b34c] text-white text-xs font-black inline-flex items-center justify-center gap-1.5 shadow-xs transition-all active:scale-95 cursor-pointer shrink-0"
              >
                <Share2 className="w-4 h-4 shrink-0" />
                <span>LINE発表</span>
              </button>
            </div>
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════
            TAB 2: LINE速報イメージ全文確認・出力形式切替 ＋ 下部固定送信バー
           ════════════════════════════════════════════════════════════════ */}
        {activeTab === "preview" && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="flex-1 min-h-0 flex flex-col p-2.5 gap-2 overflow-hidden">
              <div className="shrink-0 flex items-center justify-between gap-2">
                <span className="text-xs font-black text-foreground truncate">
                  {isReadOnlyViewer
                    ? "LINE速報テキスト確認・コピー（閲覧モード）"
                    : "LINE速報テキスト確認・直接手直し"}
                </span>
                {hasManualTextOverride && !isReadOnlyViewer ? (
                  <button
                    type="button"
                    onClick={handleResetCurrentOutputManualText}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 text-[10.5px] font-black cursor-pointer active:scale-95 shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>自動生成に戻す</span>
                  </button>
                ) : (
                  <span className="px-2 py-0.5 rounded bg-muted text-muted-foreground border border-border text-[10px] font-bold shrink-0">
                    {hasManualTextOverride ? "手直し反映済" : "リアルタイム反映中"}
                  </span>
                )}
              </div>

              {/* 出力単位ワンタップ切替タブ */}
              <div className="shrink-0 grid grid-cols-4 gap-1 bg-muted p-1 rounded-xl border border-border">
                {(
                  [
                    { id: "full", label: "全文積み上げ" },
                    { id: "latest_inning", label: "直近イニング" },
                    { id: "lineup", label: "スタメン発表" },
                    { id: "game_set", label: "試合終了全文" },
                  ] as const
                ).map((tab) => {
                  const active = outputMode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setOutputMode(tab.id);
                      }}
                      className={cn(
                        "py-1.5 px-1 rounded-lg text-[11px] transition-all cursor-pointer",
                        active
                          ? "bg-card text-foreground border border-border font-black shadow-2xs"
                          : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                      )}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* 残り縦幅いっぱいに伸縮するプレビューテキストエリア（16pxでiOSズーム防止） */}
              <textarea
                value={displayedText}
                readOnly={isReadOnlyViewer}
                onChange={(e) => {
                  if (!isReadOnlyViewer) {
                    const val = e.target.value;
                    handleUpdateDoc(
                      (prev) => {
                        const nextMap = { ...(prev.manualTextOverrides || {}) };
                        if (val === autoGeneratedText) {
                          delete nextMap[outputMode];
                        } else {
                          nextMap[outputMode] = val;
                        }
                        const copy: LiveReportV2Document = { ...prev };
                        if (Object.keys(nextMap).length > 0) {
                          copy.manualTextOverrides = nextMap;
                        } else {
                          delete copy.manualTextOverrides;
                        }
                        return copy;
                      },
                      { preserveManualText: true }
                    );
                  }
                }}
                className="flex-1 min-h-0 w-full rounded-xl border border-border bg-card focus:border-primary p-3 text-base sm:text-sm font-bold text-foreground leading-relaxed outline-none resize-none font-sans"
                placeholder="ここにLINE速報テキストが自動生成されます"
              />
            </div>

            {/* 下部固定アクションバー（ボトムナビの代替配置） */}
            <div className="shrink-0 bg-card border-t-2 border-[#0f172a] shadow-[0_-4px_12px_rgba(15,23,42,0.08)] px-2.5 pt-2 pb-[max(env(safe-area-inset-bottom),10px)] flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab("pad")}
                className="h-10 px-3 rounded-xl border border-border bg-muted hover:bg-accent text-xs font-black text-foreground inline-flex items-center justify-center gap-1 shrink-0 cursor-pointer active:scale-95"
              >
                {isReadOnlyViewer ? (
                  <>
                    <Eye className="w-3.5 h-3.5 text-sky-600" />
                    <span>ライブへ</span>
                  </>
                ) : (
                  <>
                    <Zap className="w-3.5 h-3.5 text-amber-500" />
                    <span>入力へ</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => void handleCopyText()}
                className="flex-1 h-10 px-3 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black flex items-center justify-center gap-1.5 shadow-xs transition-all active:scale-95 cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="w-4 h-4 shrink-0" />
                    <span>コピー済！</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4 shrink-0" />
                    <span>コピー</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => void handleDirectSendPreviewTabLine()}
                className="flex-1 h-10 px-3 rounded-xl bg-[#06C755] hover:bg-[#05b34c] text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-xs transition-all active:scale-95 cursor-pointer"
              >
                <Share2 className="w-4 h-4 shrink-0" />
                <span>LINEで送る</span>
              </button>

              {!isReadOnlyViewer && (
                <button
                  type="button"
                  onClick={() => setShowResetConfirm(true)}
                  className="w-10 h-10 rounded-xl border border-border bg-card hover:bg-rose-500/10 text-muted-foreground hover:text-rose-600 flex items-center justify-center shrink-0 cursor-pointer active:scale-95"
                  title="この速報データを初期化"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════
            TAB 3: 記録済みイニング経過一覧 ＋ 下部固定アクションバー
           ════════════════════════════════════════════════════════════════ */}
        {activeTab === "timeline" && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="flex-1 min-h-0 overflow-y-auto p-2.5">
              <InningLogTimelineCard
                doc={doc}
                onChangeDoc={handleUpdateDoc}
                activeContextKey={activeContextKey}
                onStartRecording={() => setActiveTab("pad")}
                readOnly={isReadOnlyViewer}
                onSelectHalfForView={(inn, isBottom) => {
                  setViewerHalfOverride(
                    inn === doc.activeInning && isBottom === doc.activeIsBottom
                      ? null
                      : { inning: inn, isBottom }
                  );
                  setActiveTab("pad");
                }}
                onEditEntryOnPad={
                  !isReadOnlyViewer ? handleEditEntryOnPad : undefined
                }
              />
            </div>

            <div className="shrink-0 bg-card border-t-2 border-[#0f172a] shadow-[0_-4px_12px_rgba(15,23,42,0.08)] px-2.5 pt-2 pb-[max(env(safe-area-inset-bottom),10px)] flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab("pad")}
                className="flex-1 h-10 px-3 rounded-xl bg-[#0f172a] hover:bg-slate-800 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-xs transition-all active:scale-95 cursor-pointer"
              >
                {isReadOnlyViewer ? (
                  <>
                    <Eye className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    <span>ライブ閲覧へ</span>
                  </>
                ) : (
                  <>
                    <Zap className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>入力パッドへ</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => void handleCopyText()}
                className="h-10 px-3.5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black flex items-center justify-center gap-1.5 shadow-xs transition-all active:scale-95 cursor-pointer shrink-0"
              >
                {copied ? (
                  <>
                    <Check className="w-4 h-4 shrink-0" />
                    <span>コピー済</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4 shrink-0" />
                    <span>コピー</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleShareLine}
                className="flex-1 h-10 px-3 rounded-xl bg-[#06C755] hover:bg-[#05b34c] text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-xs transition-all active:scale-95 cursor-pointer"
              >
                <Share2 className="w-4 h-4 shrink-0" />
                <span>LINE送信</span>
              </button>
            </div>
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════
            TAB 4: 試合情報・出力ルール・速報担当の設定 ＋ 下部固定アクションバー
           ════════════════════════════════════════════════════════════════ */}
        {activeTab === "setup" && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="flex-1 min-h-0 overflow-y-auto p-2.5">
              <MatchAndHeaderSetupCard
                doc={doc}
                onChangeDoc={handleUpdateDoc}
                suggestedReporters={selectedMatch?.lineLiveAssignees || []}
                onOpenLineupTab={() => setActiveTab("lineup")}
                activeContextKey={activeContextKey}
                defaultExpanded={true}
                readOnly={isReadOnlyViewer}
                tournamentRules={activeTournamentRules}
                resolvedPitchRuleLabel={pitchSpec.ruleLabel}
                reactionPresets={reactionPresets}
                onChangeReactionPresets={handleChangeReactionPresets}
                focusSection={setupFocusSection}
                onConsumeFocusSection={() => setSetupFocusSection(null)}
              />
            </div>

            <div className="shrink-0 bg-card border-t-2 border-[#0f172a] shadow-[0_-4px_12px_rgba(15,23,42,0.08)] px-2.5 pt-2 pb-[max(env(safe-area-inset-bottom),10px)] flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab("lineup")}
                className="flex-1 min-w-0 h-10 px-2.5 sm:px-3 rounded-xl border border-border bg-muted hover:bg-accent text-xs font-black text-foreground flex items-center justify-center gap-1.5 transition-all active:scale-95 cursor-pointer whitespace-nowrap"
              >
                <Users className="w-3.5 h-3.5 text-primary shrink-0" />
                <span className="truncate">
                  {isReadOnlyViewer
                    ? `スタメン確認 (${filledLineupCount}/${doc.lineup.length})`
                    : `スタメン編成 (${filledLineupCount}/${doc.lineup.length})`}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("pad")}
                className="flex-1 min-w-0 h-10 px-2.5 sm:px-3 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black flex items-center justify-center gap-1.5 shadow-xs transition-all active:scale-95 cursor-pointer whitespace-nowrap"
              >
                {isReadOnlyViewer ? (
                  <>
                    <Eye className="w-3.5 h-3.5 text-sky-200 shrink-0" />
                    <span className="truncate">ライブ閲覧へ</span>
                  </>
                ) : (
                  <>
                    <Zap className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <span className="truncate">入力パッドへ</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleShareLine}
                className="h-10 px-3.5 rounded-xl bg-[#06C755] hover:bg-[#05b34c] text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-xs transition-all active:scale-95 cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Share2 className="w-4 h-4 shrink-0" />
                <span>LINE</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 起動時モード選択ダイアログ：試合連動（担当排他入力 / 閲覧モード） vs フリー作成 */}
      {mounted &&
        showEntryModeModal &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/75 animate-in fade-in duration-150"
            role="dialog"
            aria-modal="true"
            aria-labelledby="live-report-entry-mode-title"
          >
            <div
              className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden text-foreground max-h-[90dvh] flex flex-col animate-in slide-in-from-bottom-4 duration-150"
              onClick={(e) => e.stopPropagation()}
            >
              {/* A-3 上帯ダークキャップ */}
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-primary px-4 py-3 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-primary/20 text-sky-300 border border-primary/40 flex items-center justify-center shrink-0">
                    <Megaphone className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <h2
                      id="live-report-entry-mode-title"
                      className="text-sm font-black text-white truncate"
                    >
                      LINE試合速報を開始
                    </h2>
                    <p className="text-[10.5px] font-bold text-slate-300 truncate mt-0.5">
                      試合連動（担当入力・閲覧）かフリー作成を選択してください
                    </p>
                  </div>
                </div>
              </div>

              {/* 選択ボディ（クールスレートトレイ × 純白カード） */}
              <div className="p-3.5 sm:p-4 space-y-3 overflow-y-auto flex-1 min-h-0 bg-[#eef2f6] dark:bg-slate-900">
                {isLoadingContext ? (
                  <div className="rounded-2xl border border-border bg-card p-8 flex flex-col items-center justify-center gap-2.5 shadow-xs">
                    <Loader2 className="w-6 h-6 animate-spin text-primary" />
                    <p className="text-xs font-black text-muted-foreground">
                      試合・速報データを準備中...
                    </p>
                  </div>
                ) : (
                  <>
                    {/* ① 試合連動カード */}
                    <section className="relative rounded-2xl border border-border bg-card p-3.5 pt-4 space-y-3 shadow-xs overflow-hidden">
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-primary"
                      />
                      <div className="flex items-start gap-2.5">
                        <span className="w-9 h-9 rounded-xl bg-primary/12 text-primary flex items-center justify-center shrink-0">
                          <Calendar className="w-4.5 h-4.5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <h3 className="text-sm font-black text-foreground">
                              試合連動で開く
                            </h3>
                            <span className="px-2 py-0.5 rounded-full bg-primary/12 text-primary border border-primary/25 text-[10px] font-black">
                              担当入力・チーム閲覧
                            </span>
                          </div>
                          <p className="text-[11px] font-bold text-muted-foreground leading-relaxed mt-0.5">
                            入力崩れ防止のため、速報担当1名が入力し、担当以外のメンバーは閲覧モードでリアルタイム参照できます。
                          </p>
                        </div>
                      </div>

                      {matchSelectOptions.length > 0 ? (
                        <div className="space-y-2.5 pt-0.5">
                          <div className="space-y-1">
                            <span className="block text-[10.5px] font-black text-muted-foreground">
                              対象の試合を選択
                            </span>
                            <LiffSelect
                              value={entryMatchId}
                              onChange={(val) => setEntryMatchId(val)}
                              options={matchSelectOptions}
                              title="連動する試合を選択"
                              subtitle="登録済みの予定・試合中・終了試合と連携します"
                              searchable={true}
                              searchPlaceholder="対戦相手・日付・会場名で検索..."
                              size="md"
                              accent="primary"
                              className="w-full"
                            />
                          </div>

                          {/* 選択中試合の担当者・ロック状態インジケーター */}
                          {entrySelectedMatch && (
                            <div
                              className={cn(
                                "rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-[11px]",
                                entryLockedByOther
                                  ? "bg-sky-500/10 border-sky-500/35 text-sky-900 dark:text-sky-200"
                                  : entryIsMyAssigned || entryLockedByMe
                                  ? "bg-emerald-500/10 border-emerald-500/35 text-emerald-900 dark:text-emerald-200"
                                  : "bg-muted/70 border-border text-foreground"
                              )}
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                {entryLockedByOther ? (
                                  <Lock className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                                ) : (
                                  <UserCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                )}
                                <span className="font-black truncate">
                                  {entryLockedByOther
                                    ? `現在 ${
                                        entrySelectedMatch.editorName || "担当者"
                                      } さんが入力中`
                                    : entryHasAssignees
                                    ? `LINE速報担当: ${entrySelectedMatch.lineLiveAssignees.join(
                                        "・"
                                      )}`
                                    : "LINE速報担当: 未設定"}
                                </span>
                              </div>
                              <span
                                className={cn(
                                  "px-2 py-0.5 rounded-full text-[10px] font-black shrink-0 border",
                                  entryShouldDefaultToViewer
                                    ? "bg-sky-600 text-white border-sky-600"
                                    : "bg-emerald-600 text-white border-emerald-600"
                                )}
                              >
                                {!effectiveCanMutate
                                  ? "閲覧専用"
                                  : entryShouldDefaultToViewer
                                  ? "閲覧対象"
                                  : entryHasAssignees && entryIsMyAssigned
                                  ? "あなたが担当"
                                  : "入力可能"}
                              </span>
                            </div>
                          )}

                          {entryShouldDefaultToViewer ? (
                            <div className="space-y-2">
                              <button
                                type="button"
                                disabled={isApplyingEntryChoice || !entryMatchId}
                                onClick={() =>
                                  void handleConfirmEntryMatch("view", false)
                                }
                                className="w-full h-11 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-black flex items-center justify-center gap-2 shadow-xs transition-all active:scale-98 cursor-pointer"
                              >
                                {isApplyingEntryChoice ? (
                                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                                ) : (
                                  <Eye className="w-4 h-4 shrink-0" />
                                )}
                                <span>閲覧モードでライブ速報を見る</span>
                                <ArrowRight className="w-4 h-4 shrink-0" />
                              </button>

                              {effectiveCanMutate && (
                                <button
                                  type="button"
                                  disabled={isApplyingEntryChoice || !entryMatchId}
                                  onClick={() =>
                                    handleOpenTakeoverModal(entryMatchId)
                                  }
                                  className="w-full h-9 px-3 rounded-xl border border-border bg-muted/70 hover:bg-accent text-[11px] font-black text-foreground flex items-center justify-center gap-1.5 transition-all active:scale-98 cursor-pointer"
                                >
                                  <ArrowLeftRight className="w-3.5 h-3.5 text-primary shrink-0" />
                                  <span>担当変更・引き継いで自分が入力する</span>
                                </button>
                              )}
                            </div>
                          ) : (
                            <div className="space-y-2">
                              <button
                                type="button"
                                disabled={isApplyingEntryChoice || !entryMatchId}
                                onClick={() =>
                                  void handleConfirmEntryMatch("edit", false)
                                }
                                className="w-full h-11 px-4 rounded-xl bg-primary hover:bg-primary/90 disabled:opacity-50 text-primary-foreground text-xs font-black flex items-center justify-center gap-2 shadow-xs transition-all active:scale-98 cursor-pointer"
                              >
                                {isApplyingEntryChoice ? (
                                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                                ) : (
                                  <Zap className="w-4 h-4 text-amber-300 shrink-0" />
                                )}
                                <span>担当として速報を入力する</span>
                                <ArrowRight className="w-4 h-4 shrink-0" />
                              </button>

                              <button
                                type="button"
                                disabled={isApplyingEntryChoice || !entryMatchId}
                                onClick={() =>
                                  void handleConfirmEntryMatch("view", false)
                                }
                                className="w-full h-9 px-3 rounded-xl border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-[11px] font-black text-sky-800 dark:text-sky-200 flex items-center justify-center gap-1.5 transition-all active:scale-98 cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5 shrink-0" />
                                <span>閲覧モードで見る（参照専用）</span>
                              </button>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="rounded-xl border border-border bg-muted/60 p-3 space-y-2">
                          <p className="text-[11px] font-bold text-muted-foreground leading-relaxed">
                            現在チームに登録されている試合がありません。下の「フリー作成」ですぐ始めるか、先に試合日程を登録してください。
                          </p>
                          <Link
                            href="/liff/matches"
                            className="inline-flex items-center gap-1 text-[11px] font-black text-primary hover:underline"
                          >
                            <span>試合・スコア画面を確認する</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </Link>
                        </div>
                      )}
                    </section>

                    {/* ② フリー作成カード */}
                    <section className="relative rounded-2xl border border-border bg-card p-3.5 pt-4 space-y-3 shadow-xs overflow-hidden">
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-amber-500"
                      />
                      <div className="flex items-start gap-2.5">
                        <span className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                          <PenLine className="w-4.5 h-4.5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <h3 className="text-sm font-black text-foreground">
                              フリーで作成する
                            </h3>
                            <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35 text-[10px] font-black">
                              個人用・非共有
                            </span>
                          </div>
                          <p className="text-[11px] font-bold text-muted-foreground leading-relaxed mt-0.5">
                            急な練習試合やテスト入力向け。相手名・スタメンを自由に入力でき、他メンバーには共有されません。
                          </p>
                        </div>
                      </div>

                      {hasSavedFreeWork ? (
                        <div className="space-y-2 pt-0.5">
                          <div className="space-y-1">
                            <span className="block text-[10.5px] font-black text-muted-foreground">
                              保存済みのフリー速報
                            </span>
                            <LiffSelect
                              value={entryFreeId}
                              onChange={(val) => setEntryFreeId(val)}
                              options={freeSelectOptions}
                              title="個別保存したフリー速報を選択"
                              subtitle={`個人専用（非共有・現在${freeEntries.length}件）`}
                              searchable={false}
                              size="md"
                              accent="amber"
                              className="w-full"
                            />
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={handleConfirmEntryFree}
                              className="h-11 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black flex items-center justify-center gap-1.5 shadow-xs transition-all active:scale-98 cursor-pointer"
                            >
                              <PenLine className="w-4 h-4 shrink-0" />
                              <span>選択した速報を再開</span>
                            </button>

                            <button
                              type="button"
                              onClick={handleConfirmEntryCreateNewFree}
                              className="h-11 px-3 rounded-xl border border-amber-500/45 bg-amber-500/10 hover:bg-amber-500/20 text-amber-900 dark:text-amber-200 text-xs font-black flex items-center justify-center gap-1.5 transition-all active:scale-98 cursor-pointer"
                            >
                              <Plus className="w-4 h-4 shrink-0" />
                              <span>新しくフリー作成</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={handleConfirmEntryFree}
                          className="w-full h-11 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black flex items-center justify-center gap-2 shadow-xs transition-all active:scale-98 cursor-pointer"
                        >
                          <PenLine className="w-4 h-4 shrink-0" />
                          <span>フリー速報を始める</span>
                          <ArrowRight className="w-4 h-4 shrink-0" />
                        </button>
                      )}
                    </section>
                  </>
                )}
              </div>

              {/* Safe Area 対応フッター */}
              <div className="border-t border-border bg-card px-4 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 shrink-0">
                <button
                  type="button"
                  onClick={handleBackNavigation}
                  className="w-full h-10 rounded-xl border border-border bg-muted hover:bg-accent text-xs font-black text-foreground flex items-center justify-center gap-1.5 transition-all active:scale-98 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4 shrink-0" />
                  <span>前の画面へ戻る</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* 速報担当の引き継ぎ確認モーダル（createPortal + z-[10200]） */}
      {mounted &&
        showTakeoverConfirmModal &&
        createPortal(
          <div
            className="fixed inset-0 z-[10200] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/75 animate-in fade-in duration-150"
            role="dialog"
            aria-modal="true"
            onClick={() => {
              if (!isClaimingLock) setShowTakeoverConfirmModal(false);
            }}
          >
            <div
              className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden text-foreground"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-primary px-4 py-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ArrowLeftRight className="w-4 h-4 text-sky-400 shrink-0" />
                  <h3 className="text-sm font-black text-white">
                    速報の入力担当を引き継ぐ
                  </h3>
                </div>
                <button
                  type="button"
                  disabled={isClaimingLock}
                  onClick={() => setShowTakeoverConfirmModal(false)}
                  className="w-8 h-8 rounded-xl bg-slate-800 text-slate-200 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-2.5">
                <p className="text-xs font-black text-foreground leading-relaxed">
                  この試合のLINE速報の入力担当をあなたに切り替えますか？
                </p>
                {(takeoverTargetMatch?.editorName ||
                  (takeoverTargetMatch?.lineLiveAssignees.length ?? 0) > 0) && (
                  <div className="rounded-xl border border-border bg-muted/60 px-3 py-2 text-[11px] font-bold text-foreground">
                    現在の担当:{" "}
                    <span className="font-black text-primary">
                      {takeoverTargetMatch?.editorName ||
                        takeoverTargetMatch?.lineLiveAssignees.join("・")}
                    </span>
                  </div>
                )}
                <p className="text-[11px] font-bold text-muted-foreground leading-relaxed">
                  ※引き継ぐと、これまでの記録を引き継いだままあなたが入力できるようになり、前の担当者の画面は自動的に「閲覧モード」へ切り替わります。
                </p>
              </div>

              <div className="border-t border-border bg-muted/40 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 flex gap-2">
                <button
                  type="button"
                  disabled={isClaimingLock}
                  onClick={() => setShowTakeoverConfirmModal(false)}
                  className="flex-1 py-2.5 rounded-xl border border-border bg-card text-xs font-black text-foreground cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  disabled={isClaimingLock}
                  onClick={() => void handleExecuteTakeover()}
                  className="flex-1 py-2.5 rounded-xl bg-primary hover:bg-primary/90 disabled:opacity-50 text-primary-foreground text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                >
                  {isClaimingLock && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  )}
                  <span>引き継いで入力する</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* 初期化・フリー速報削除の確認モーダル（createPortal + z-[9999]） */}
      {mounted &&
        showResetConfirm &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/70 animate-in fade-in duration-150"
            role="dialog"
            aria-modal="true"
            onClick={() => setShowResetConfirm(false)}
          >
            <div
              className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden text-foreground"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-rose-500 px-4 py-3 flex items-center justify-between">
                <h3 className="text-sm font-black text-white">
                  {reportMode === "free" && freeEntries.length > 1
                    ? "選択中のフリー速報を削除"
                    : "速報データの初期化"}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowResetConfirm(false)}
                  className="w-8 h-8 rounded-xl bg-slate-800 text-slate-200 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-2">
                <p className="text-xs font-black text-foreground leading-relaxed">
                  {reportMode === "free" && freeEntries.length > 1
                    ? "現在選択している個人フリー速報を削除しますか？"
                    : "入力済みのイニング経過・打席記録を初期状態にリセットしますか？"}
                </p>
                <p className="text-[11px] font-bold text-muted-foreground leading-relaxed">
                  {reportMode === "match"
                    ? "※試合データ本体や登録済みスタメン・スコアブックは削除されません。"
                    : "※この操作は取り消せません。"}
                </p>
              </div>

              <div className="border-t border-border bg-muted/40 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowResetConfirm(false)}
                  className="flex-1 py-2.5 rounded-xl border border-border bg-card text-xs font-black text-foreground cursor-pointer"
                >
                  やめる
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (reportMode === "free") {
                      void handleDeleteCurrentFreeEntry();
                    } else {
                      void handleConfirmResetReport();
                    }
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black cursor-pointer active:scale-95"
                >
                  {reportMode === "free" && freeEntries.length > 1
                    ? "削除する"
                    : "初期化する"}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* LINE試合速報テキストの確認・自由編集・コピー・LINE転送モーダル */}
      {liveShareModalState.isOpen && (
        <LineTextShareModal
          isOpen={liveShareModalState.isOpen}
          onClose={() =>
            setLiveShareModalState((prev) => ({ ...prev, isOpen: false }))
          }
          title="LINE試合速報テキストの確認・共有"
          subtitle={
            doc.opponentName.trim()
              ? `${scoreTeamName} vs ${doc.opponentName.trim()}`
              : "出力形式を選んで編集・コピー・LINE転送"
          }
          accent="teal"
          contextKey={`live-share:${activeContextKey}:${liveShareModalState.presetMode}`}
          initialText={
            liveShareModalPresets.find(
              (p) => p.id === liveShareModalState.presetMode
            )?.text || displayedText
          }
          presets={liveShareModalPresets}
          activePresetId={liveShareModalState.presetMode}
          onSelectPreset={(id) =>
            setLiveShareModalState((prev) => ({
              ...prev,
              presetMode: id as LiveReportOutputMode,
            }))
          }
          liff={liff}
          copySuccessMessage="試合速報テキストをクリップボードにコピーしました！"
          lineSuccessMessage="LINEへ試合速報テキストを送信しました！"
        />
      )}
    </>
  );
}

export default function LiffNewsGeneratorPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-col flex-1 min-h-0 overflow-hidden bg-background">
          <div className="h-28 bg-[#0f172a] animate-pulse shrink-0" />
          <div className="flex-1 bg-slate-900 animate-pulse" />
          <div className="h-80 bg-card border-t-2 border-[#0f172a] animate-pulse shrink-0" />
        </div>
      }
    >
      <LiffNewsGeneratorContent />
    </Suspense>
  );
}
