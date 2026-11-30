// filepath: src/app/liff/umpire/page.tsx
"use client";

import React, {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  Award,
  BarChart3,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Flag,
  Loader2,
  MapPin,
  Plus,
  Scale,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Trophy,
  UserCheck,
  Zap,
} from "lucide-react";
import { LiffHeader } from "@/components/liff/LiffHeader";
import { LiffPageHeader } from "@/components/liff/LiffPageHeader";
import { LiffDataLoadErrorCard } from "@/components/liff/LiffDataLoadErrorCard";
import { LiffSelect } from "@/components/liff/LiffSelect";
import { useTeamGrounds } from "@/components/liff/LiffLocationPicker";
import { ImportantNoticeBanner } from "@/components/liff/ImportantNoticeBanner";
import { EmptyState } from "@/components/layout/EmptyState";
import { UmpireMechanicsDiagram } from "@/components/liff/UmpireMechanicsDiagram";
import { UmpireCheatSheetSection } from "@/components/liff/UmpireCheatSheetSection";
import {
  useLiff,
  useLiffPermissions,
  usePracticeMatchLabel,
  useScoreTeamDisplayName,
} from "@/components/liff/LiffProvider";
import {
  LIFF_CACHE_INVALIDATED_EVENT,
  fetchLiffJsonSWR,
  invalidateLiffApiCache,
  peekLiffApiCache,
} from "@/lib/liff/api-cache";
import { buildShareableLiffPageUrl } from "@/lib/liff/liff-client";
import { LIFF_WEBVIEW_RESUMED_EVENT } from "@/lib/liff/runtime-recovery";
import { cn } from "@/lib/utils";

const LineTextShareModal = dynamic(
  () =>
    import("@/components/liff/LineTextShareModal").then(
      (m) => m.LineTextShareModal
    ),
  { ssr: false }
);
import {
  DEFAULT_ENABLED_UMPIRE_SKILL_CATEGORIES,
  MATCH_ARRANGEMENT_MODE_OPTIONS,
  UMPIRE_DISPATCH_TYPE_OPTIONS,
  UMPIRE_GEAR_OPTIONS,
  UMPIRE_MEMBER_CATEGORY_OPTIONS,
  UMPIRE_PLATE_SCOPE_OPTIONS,
  UMPIRE_POSITION_META,
  buildDemoUmpireHubBundle,
  buildMatchUmpirePlanShareText,
  buildUmpireDispatchShareText,
  buildUmpireTrackRecordCsv,
  buildUmpireTrackRecordShareText,
  computeMemberUmpireTrackRecords,
  formatJaShortDate,
  getCertificationMeta,
  getSlotPositionDisplayLabel,
  getUmpireMemberCategoryMeta,
  hasFullPlateArmorGear,
  isMemberVisibleInUmpireSkillList,
  normalizeMatchDateKey,
  parseTeamUmpireSettings,
  resolveMemberEffectiveCategories,
  type MatchUmpirePlanItem,
  type TeamUmpireSettings,
  type TeamUmpireSkillProfile,
  type UmpireAdultMemberSummary,
  type UmpireDispatchRecordItem,
  type UmpireHubBundle,
  type UmpireHubTabId,
  type UmpireMemberCategoryKey,
} from "@/lib/liff/umpire-schema";
import type {
  SaveMatchUmpirePlanPayload,
  SaveUmpireSkillPayload,
  UpsertUmpireDispatchPayload,
} from "@/components/liff/UmpireManagementModals";

const EditUmpireSkillModal = dynamic(
  () =>
    import("@/components/liff/UmpireManagementModals").then(
      (m) => m.EditUmpireSkillModal
    ),
  { ssr: false }
);
const MatchUmpirePlanModal = dynamic(
  () =>
    import("@/components/liff/UmpireManagementModals").then(
      (m) => m.MatchUmpirePlanModal
    ),
  { ssr: false }
);
const UpsertUmpireDispatchModal = dynamic(
  () =>
    import("@/components/liff/UmpireManagementModals").then(
      (m) => m.UpsertUmpireDispatchModal
    ),
  { ssr: false }
);

interface UmpireHubApiResponse extends UmpireHubBundle {
  success: boolean;
  isDemo?: boolean;
  canManageAllSkills?: boolean;
  canManageAssignments?: boolean;
  error?: string;
}

const DEMO_UMPIRE_STORAGE_KEY = "iscore_demo_umpire_hub_v1";

interface StoredDemoUmpireOverrides {
  umpireSettings?: TeamUmpireSettings;
  skillProfiles?: TeamUmpireSkillProfile[];
  matchPlans?: MatchUmpirePlanItem[];
  dispatches?: UmpireDispatchRecordItem[];
}

function loadDemoUmpireBundle(todayKey: string): UmpireHubBundle {
  const base = buildDemoUmpireHubBundle(todayKey);
  if (typeof window === "undefined") return base;
  try {
    const raw = localStorage.getItem(DEMO_UMPIRE_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as StoredDemoUmpireOverrides;
    const umpireSettings = parsed.umpireSettings
      ? parseTeamUmpireSettings(parsed.umpireSettings)
      : base.umpireSettings;
    const skillProfiles = Array.isArray(parsed.skillProfiles)
      ? parsed.skillProfiles
      : base.skillProfiles;
    const matchPlans = Array.isArray(parsed.matchPlans)
      ? parsed.matchPlans
      : base.matchPlans;
    const dispatches = Array.isArray(parsed.dispatches)
      ? parsed.dispatches
      : base.dispatches;
    const trackRecords = computeMemberUmpireTrackRecords({
      adultMembers: base.adultMembers,
      skillProfiles,
      matchPlans,
      dispatches,
      yearFilter: "all",
      todayDateKey: todayKey,
    });
    return {
      ...base,
      umpireSettings,
      skillProfiles,
      matchPlans,
      dispatches,
      trackRecords,
    };
  } catch {
    return base;
  }
}

function saveDemoUmpireOverrides(next: StoredDemoUmpireOverrides): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(DEMO_UMPIRE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

function buildUmpireApiUrl(teamId: string, userName: string): string {
  const qs = new URLSearchParams({ teamId });
  if (userName) qs.set("userName", userName);
  return `/api/liff/umpire?${qs.toString()}`;
}

function getClientTodayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const HUB_TABS: ReadonlyArray<{
  id: UmpireHubTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "positioning", label: "立ち位置図解", icon: Compass },
  { id: "cheatsheet", label: "判定カンペ", icon: Scale },
  { id: "assignments", label: "割当・派遣実績", icon: Flag },
  { id: "skills", label: "スキル・用具", icon: Award },
];

type SkillFilterMode = "all" | "plate" | "base" | "dispatch" | "certified";

function UmpireHubContent() {
  const searchParams = useSearchParams();
  const { liff, currentTeam, profile } = useLiff();
  const { scoreTeamName: teamDisplayName } = useScoreTeamDisplayName("自チーム");
  const practiceMatchLabel = usePracticeMatchLabel();
  const perms = useLiffPermissions();

  const activeTeamId = useMemo(() => {
    if (currentTeam?.id) return currentTeam.id;
    if (typeof window !== "undefined") {
      return localStorage.getItem("iscore_selectedTeamId") || "demo-team";
    }
    return "demo-team";
  }, [currentTeam?.id]);
  const isDemoTeam =
    activeTeamId === "demo-team" || Boolean(currentTeam?.isDemo);
  const userName = useMemo(() => {
    if (profile?.displayName) return profile.displayName;
    if (typeof window !== "undefined") {
      return localStorage.getItem("iscore_user_name") || "";
    }
    return "";
  }, [profile?.displayName]);
  const apiUrl = useMemo(
    () => buildUmpireApiUrl(activeTeamId, userName),
    [activeTeamId, userName]
  );

  const { grounds } = useTeamGrounds(activeTeamId);

  const initialTabFromQuery = useMemo<UmpireHubTabId>(() => {
    const raw = searchParams.get("tab");
    if (raw === "dispatch") return "assignments";
    if (
      raw === "positioning" ||
      raw === "cheatsheet" ||
      raw === "assignments" ||
      raw === "skills"
    ) {
      return raw;
    }
    if (searchParams.get("matchId")) return "assignments";
    if (searchParams.get("editMe") === "1") return "skills";
    return "positioning";
  }, [searchParams]);

  const initialCached = useMemo(() => {
    if (typeof window === "undefined" || activeTeamId === "demo-team") {
      return null;
    }
    const cached = peekLiffApiCache<UmpireHubApiResponse>(apiUrl);
    return cached?.success && Array.isArray(cached.adultMembers)
      ? cached
      : null;
  }, [activeTeamId, apiUrl]);

  const [activeTab, setActiveTab] = useState<UmpireHubTabId>(initialTabFromQuery);
  const [bundle, setBundle] = useState<UmpireHubBundle | null>(() => {
    if (typeof window === "undefined") return null;
    if (activeTeamId === "demo-team") {
      return loadDemoUmpireBundle(getClientTodayDateKey());
    }
    if (initialCached) {
      return {
        myMemberId: initialCached.myMemberId ?? null,
        umpireSettings: parseTeamUmpireSettings(initialCached.umpireSettings),
        adultMembers: initialCached.adultMembers,
        skillProfiles: initialCached.skillProfiles || [],
        matchPlans: initialCached.matchPlans || [],
        dispatches: initialCached.dispatches || [],
        trackRecords: initialCached.trackRecords || [],
      };
    }
    return null;
  });

  const [serverCanManageAllSkills, setServerCanManageAllSkills] =
    useState<boolean>(() => Boolean(initialCached?.canManageAllSkills));
  const [serverCanManageAssignments, setServerCanManageAssignments] =
    useState<boolean>(() => Boolean(initialCached?.canManageAssignments));
  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(
    () => bundle === null
  );
  const [loadError, setLoadError] = useState<string | null>(null);

  // 割当・派遣・スキル一覧タブ内の表示ステート
  const [showPastMatches, setShowPastMatches] = useState<boolean>(false);
  const [selectedYear, setSelectedYear] = useState<string>("all");
  const [skillFilter, setSkillFilter] = useState<SkillFilterMode>("all");
  const [categorySubFilter, setCategorySubFilter] = useState<
    "all" | UmpireMemberCategoryKey
  >("all");
  const [isCategorySettingsOpen, setIsCategorySettingsOpen] =
    useState<boolean>(false);
  const [isSavingCategorySettings, setIsSavingCategorySettings] =
    useState<boolean>(false);

  // モーダルステート
  const [editingSkillMember, setEditingSkillMember] =
    useState<UmpireAdultMemberSummary | null>(null);
  const [editingMatchPlan, setEditingMatchPlan] =
    useState<MatchUmpirePlanItem | null>(null);
  const [isDispatchModalOpen, setIsDispatchModalOpen] = useState<boolean>(false);
  const [editingDispatch, setEditingDispatch] =
    useState<UmpireDispatchRecordItem | null>(null);
  const [isSavingModal, setIsSavingModal] = useState<boolean>(false);

  const handledDeepLinkRef = useRef<string | null>(null);

  useEffect(() => {
    setActiveTab(initialTabFromQuery);
  }, [initialTabFromQuery]);

  // チーム切替時のスコープ完全リセット＆キャッシュ即時復元
  useEffect(() => {
    setLoadError(null);
    setCategorySubFilter("all");
    setIsCategorySettingsOpen(false);
    handledDeepLinkRef.current = null;
    if (activeTeamId === "demo-team") {
      setBundle(loadDemoUmpireBundle(getClientTodayDateKey()));
      setServerCanManageAllSkills(true);
      setServerCanManageAssignments(true);
      setIsInitialLoading(false);
      return;
    }
    const cached = peekLiffApiCache<UmpireHubApiResponse>(apiUrl);
    if (cached?.success && Array.isArray(cached.adultMembers)) {
      setBundle({
        myMemberId: cached.myMemberId ?? null,
        umpireSettings: parseTeamUmpireSettings(cached.umpireSettings),
        adultMembers: cached.adultMembers,
        skillProfiles: cached.skillProfiles || [],
        matchPlans: cached.matchPlans || [],
        dispatches: cached.dispatches || [],
        trackRecords: cached.trackRecords || [],
      });
      setServerCanManageAllSkills(Boolean(cached.canManageAllSkills));
      setServerCanManageAssignments(Boolean(cached.canManageAssignments));
      setIsInitialLoading(false);
    } else {
      setBundle(null);
      setServerCanManageAllSkills(false);
      setServerCanManageAssignments(false);
      setIsInitialLoading(true);
    }
  }, [activeTeamId, apiUrl]);

  const loadData = useCallback(
    async (forceRefresh = false) => {
      if (activeTeamId === "demo-team") {
        setBundle(loadDemoUmpireBundle(getClientTodayDateKey()));
        setServerCanManageAllSkills(true);
        setServerCanManageAssignments(true);
        setLoadError(null);
        setIsInitialLoading(false);
        return;
      }

      try {
        const applyPayload = (res: UmpireHubApiResponse) => {
          if (!res?.success) return;
          setBundle({
            myMemberId: res.myMemberId ?? null,
            umpireSettings: parseTeamUmpireSettings(res.umpireSettings),
            adultMembers: res.adultMembers || [],
            skillProfiles: res.skillProfiles || [],
            matchPlans: res.matchPlans || [],
            dispatches: res.dispatches || [],
            trackRecords: res.trackRecords || [],
          });
          setServerCanManageAllSkills(Boolean(res.canManageAllSkills));
          setServerCanManageAssignments(Boolean(res.canManageAssignments));
          setLoadError(null);
          setIsInitialLoading(false);
        };

        const data = await fetchLiffJsonSWR<UmpireHubApiResponse>(apiUrl, {
          forceRefresh,
          onRevalidate: (fresh) => {
            if (fresh?.success) applyPayload(fresh);
          },
        });

        if (!data?.success) {
          throw new Error(
            data?.error || "審判サポート情報の読み込みに失敗しました"
          );
        }
        applyPayload(data);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "審判サポート情報の取得に失敗しました";
        setLoadError(msg);
        setIsInitialLoading(false);
      }
    },
    [activeTeamId, apiUrl]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    const onResume = () => {
      void loadData(true);
    };
    window.addEventListener(LIFF_CACHE_INVALIDATED_EVENT, onResume);
    window.addEventListener(LIFF_WEBVIEW_RESUMED_EVENT, onResume);
    window.addEventListener("online", onResume);
    return () => {
      window.removeEventListener(LIFF_CACHE_INVALIDATED_EVENT, onResume);
      window.removeEventListener(LIFF_WEBVIEW_RESUMED_EVENT, onResume);
      window.removeEventListener("online", onResume);
    };
  }, [loadData]);

  const canManageAllSkills =
    isDemoTeam ||
    serverCanManageAllSkills ||
    perms.canManageTeam ||
    perms.canManageOps ||
    perms.canManagePlayers ||
    perms.canEditSchedule;

  const canManageAssignments =
    isDemoTeam ||
    serverCanManageAssignments ||
    canManageAllSkills ||
    perms.canEditScore;

  const canMutate = isDemoTeam || perms.canMutate;

  // URLディープリンク（?matchId=... または ?editMe=1）による対象モーダル自動起動
  useEffect(() => {
    if (!bundle || !canMutate) return;
    const qMatchId = searchParams.get("matchId");
    const qEditMe = searchParams.get("editMe");
    const qTab = searchParams.get("tab");
    const sig = `${activeTeamId}:${qTab || ""}:${qMatchId || ""}:${qEditMe || ""}`;
    if (handledDeepLinkRef.current === sig) return;

    if (
      qMatchId &&
      canManageAssignments &&
      (!qTab || qTab === "assignments" || qTab === "dispatch")
    ) {
      const targetPlan = bundle.matchPlans.find((m) => m.matchId === qMatchId);
      if (targetPlan) {
        handledDeepLinkRef.current = sig;
        if (targetPlan.status === "finished") {
          setShowPastMatches(true);
        }
        setEditingMatchPlan(targetPlan);
      }
    } else if (qEditMe === "1") {
      const me =
        bundle.adultMembers.find((m) => m.isMe) ||
        (isDemoTeam ? bundle.adultMembers[0] : null);
      if (me) {
        handledDeepLinkRef.current = sig;
        setEditingSkillMember(me);
      }
    }
  }, [
    activeTeamId,
    bundle,
    canManageAssignments,
    canMutate,
    isDemoTeam,
    searchParams,
  ]);

  const todayKey = useMemo(() => getClientTodayDateKey(), []);

  const profileByMemberId = useMemo(() => {
    const map = new Map<string, TeamUmpireSkillProfile>();
    for (const p of bundle?.skillProfiles || []) {
      map.set(p.memberId, p);
    }
    return map;
  }, [bundle?.skillProfiles]);

  const availableYears = useMemo(() => {
    const years = new Set<string>();
    years.add(String(new Date().getFullYear()));
    for (const m of bundle?.matchPlans || []) {
      const y = normalizeMatchDateKey(m.date).slice(0, 4);
      if (/^\d{4}$/.test(y)) years.add(y);
    }
    for (const d of bundle?.dispatches || []) {
      const y = normalizeMatchDateKey(d.dispatchDate).slice(0, 4);
      if (/^\d{4}$/.test(y)) years.add(y);
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [bundle?.dispatches, bundle?.matchPlans]);

  const computedTrackRecords = useMemo(() => {
    if (!bundle) return [];
    return computeMemberUmpireTrackRecords({
      adultMembers: bundle.adultMembers,
      skillProfiles: bundle.skillProfiles,
      matchPlans: bundle.matchPlans,
      dispatches: bundle.dispatches,
      yearFilter: selectedYear,
      todayDateKey: todayKey,
    });
  }, [bundle, selectedYear, todayKey]);

  const upcomingMatches = useMemo(
    () =>
      (bundle?.matchPlans || [])
        .filter((m) => m.status === "scheduled" || m.status === "live")
        .sort((a, b) => a.date.localeCompare(b.date)),
    [bundle?.matchPlans]
  );

  const pastMatches = useMemo(
    () =>
      (bundle?.matchPlans || [])
        .filter((m) => m.status !== "scheduled" && m.status !== "live")
        .sort((a, b) => b.date.localeCompare(a.date)),
    [bundle?.matchPlans]
  );

  const myMember = useMemo(
    () => bundle?.adultMembers.find((m) => m.isMe) || null,
    [bundle?.adultMembers]
  );

  const isAssignedToMe = useCallback(
    (disp: UmpireDispatchRecordItem): boolean => {
      const myId = myMember?.id || bundle?.myMemberId || null;
      const myName = (myMember?.name || userName || "").trim();
      return disp.assignments.some(
        (a) =>
          Boolean(myId && a.memberId === myId) ||
          Boolean(myName && a.memberName.trim() === myName)
      );
    },
    [bundle?.myMemberId, myMember?.id, myMember?.name, userName]
  );

  const myUpcomingDuties = useMemo(() => {
    if (!bundle || !myMember) return [];
    const items: Array<{
      key: string;
      date: string;
      badge: string;
      title: string;
      roleText: string;
    }> = [];

    for (const m of upcomingMatches) {
      if (m.arrangementMode === "league_assigned") continue;
      const mySlot = m.slots.find(
        (s) =>
          s.source === "my_team" &&
          (s.memberId === myMember.id || s.assigneeName === myMember.name)
      );
      if (mySlot) {
        items.push({
          key: `m-${m.matchId}`,
          date: m.date,
          badge: `${m.crewSize}人制`,
          title: `vs ${m.opponent}`,
          roleText: getSlotPositionDisplayLabel(mySlot.position, m.crewSize),
        });
      } else if (
        !m.hasExplicitPlan &&
        m.fallbackOpsAssignees.includes(myMember.name)
      ) {
        items.push({
          key: `m-${m.matchId}`,
          date: m.date,
          badge: "試合担当",
          title: `vs ${m.opponent}`,
          roleText: "審判担当",
        });
      }
    }

    for (const d of bundle.dispatches) {
      if (d.status !== "scheduled") continue;
      const myAsg = d.assignments.find(
        (a) => a.memberId === myMember.id || a.memberName === myMember.name
      );
      if (myAsg) {
        items.push({
          key: `d-${d.id}`,
          date: d.dispatchDate,
          badge: "連盟派遣",
          title: d.title,
          roleText: UMPIRE_POSITION_META[myAsg.position]?.label || "派遣審判",
        });
      }
    }

    return items.sort((a, b) => a.date.localeCompare(b.date));
  }, [bundle, myMember, upcomingMatches]);

  const effectiveUmpireSettings = useMemo(
    () => parseTeamUmpireSettings(bundle?.umpireSettings),
    [bundle?.umpireSettings]
  );

  const categoryMemberCounts = useMemo(() => {
    const counts: Record<UmpireMemberCategoryKey, number> = {
      staff: 0,
      father: 0,
      mother: 0,
      player: 0,
      other: 0,
    };
    for (const m of bundle?.adultMembers || []) {
      const prof = profileByMemberId.get(m.id) || null;
      const resolved = resolveMemberEffectiveCategories(m, prof);
      for (const cat of resolved.effectiveCategories) {
        counts[cat] = (counts[cat] || 0) + 1;
      }
    }
    return counts;
  }, [bundle?.adultMembers, profileByMemberId]);

  const visibleSkillMembers = useMemo(() => {
    const members = bundle?.adultMembers || [];
    return members.filter((m) =>
      isMemberVisibleInUmpireSkillList({
        member: m,
        profile: profileByMemberId.get(m.id) || null,
        settings: effectiveUmpireSettings,
      })
    );
  }, [bundle?.adultMembers, effectiveUmpireSettings, profileByMemberId]);

  const filteredSkillMembers = useMemo(() => {
    return visibleSkillMembers.filter((m) => {
      const p = profileByMemberId.get(m.id);
      if (categorySubFilter !== "all") {
        const resolved = resolveMemberEffectiveCategories(m, p || null);
        if (!resolved.effectiveCategories.includes(categorySubFilter)) {
          return false;
        }
      }
      if (skillFilter === "plate") return Boolean(p?.canPlate);
      if (skillFilter === "base") {
        return Boolean(p?.canFirstThird || p?.canSecond || p?.canPlate);
      }
      if (skillFilter === "dispatch") return Boolean(p?.canLeagueDispatch);
      if (skillFilter === "certified") {
        return Boolean(
          p &&
            (p.certification === "jsbb_1" ||
              p.certification === "jsbb_2" ||
              p.certification === "jsbb_3" ||
              p.certification === "league_cert")
        );
      }
      return true;
    });
  }, [categorySubFilter, profileByMemberId, skillFilter, visibleSkillMembers]);

  const skillSummaryCounts = useMemo(() => {
    let plateCount = 0;
    let baseCount = 0;
    let dispatchCount = 0;
    let armorCount = 0;
    for (const m of visibleSkillMembers) {
      const p = profileByMemberId.get(m.id);
      if (!p) continue;
      if (p.canPlate) plateCount += 1;
      if (p.canFirstThird || p.canSecond || p.canPlate) baseCount += 1;
      if (p.canLeagueDispatch) dispatchCount += 1;
      if (hasFullPlateArmorGear(p.ownedGear)) armorCount += 1;
    }
    return {
      plateCount,
      baseCount,
      dispatchCount,
      armorCount,
    };
  }, [profileByMemberId, visibleSkillMembers]);

  const modalCandidateMembers = useMemo(() => {
    const allMembers = bundle?.adultMembers || [];
    const visibleIds = new Set(visibleSkillMembers.map((m) => m.id));
    if (editingMatchPlan) {
      for (const s of editingMatchPlan.slots) {
        if (s.memberId) visibleIds.add(s.memberId);
      }
    }
    if (editingDispatch) {
      for (const a of editingDispatch.assignments) {
        if (a.memberId) visibleIds.add(a.memberId);
      }
    }
    return allMembers.filter((m) => visibleIds.has(m.id));
  }, [
    bundle?.adultMembers,
    editingDispatch,
    editingMatchPlan,
    visibleSkillMembers,
  ]);

  // =========================================================
  // 保存・更新ハンドラ
  // =========================================================
  const handleUpdateUmpireSettings = async (
    nextSettingsInput: Partial<TeamUmpireSettings>
  ) => {
    if (!bundle) return;
    const prevSettings = effectiveUmpireSettings;
    const nextSettings = parseTeamUmpireSettings({
      ...prevSettings,
      ...nextSettingsInput,
    });

    if (
      categorySubFilter !== "all" &&
      !nextSettings.enabledSkillCategories.includes(categorySubFilter)
    ) {
      setCategorySubFilter("all");
    }

    setBundle((prev) =>
      prev ? { ...prev, umpireSettings: nextSettings } : prev
    );

    if (isDemoTeam) {
      saveDemoUmpireOverrides({
        umpireSettings: nextSettings,
        skillProfiles: bundle.skillProfiles,
        matchPlans: bundle.matchPlans,
        dispatches: bundle.dispatches,
      });
      toast.success("表示カテゴリー設定を更新しました（体験デモ）");
      return;
    }

    setIsSavingCategorySettings(true);
    try {
      const res = await fetch("/api/liff/umpire/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId: activeTeamId,
          ...nextSettings,
        }),
      });
      const json = (await res.json()) as {
        success: boolean;
        umpireSettings?: TeamUmpireSettings;
        error?: string;
      };
      if (!res.ok || !json.success) {
        throw new Error(json.error || "表示カテゴリー設定の保存に失敗しました");
      }
      invalidateLiffApiCache();
      toast.success("スキル一覧の表示カテゴリー設定を保存しました");
    } catch (err) {
      setBundle((prev) =>
        prev ? { ...prev, umpireSettings: prevSettings } : prev
      );
      toast.error(
        err instanceof Error
          ? err.message
          : "表示カテゴリー設定の保存に失敗しました"
      );
    } finally {
      setIsSavingCategorySettings(false);
    }
  };

  const handleToggleEnabledCategory = (catId: UmpireMemberCategoryKey) => {
    const current = effectiveUmpireSettings.enabledSkillCategories;
    const isEnabled = current.includes(catId);
    if (isEnabled && current.length <= 1) {
      toast.error("少なくとも1つのカテゴリーを選択してください");
      return;
    }
    const nextList = isEnabled
      ? current.filter((c) => c !== catId)
      : UMPIRE_MEMBER_CATEGORY_OPTIONS.map((c) => c.id).filter(
          (id) => current.includes(id) || id === catId
        );
    void handleUpdateUmpireSettings({ enabledSkillCategories: nextList });
  };

  const handleSaveSkill = async (payload: SaveUmpireSkillPayload) => {
    if (!bundle) return;
    setIsSavingModal(true);
    try {
      const nextProf: TeamUmpireSkillProfile = {
        id:
          profileByMemberId.get(payload.memberId)?.id ||
          `uprof_${payload.memberId}`,
        memberId: payload.memberId,
        memberName: payload.memberName,
        memberCategory: payload.memberCategory,
        certification: payload.certification,
        canPlate: payload.plateScope !== "none",
        plateScope: payload.plateScope,
        canFirstThird: payload.canFirstThird,
        canSecond: payload.canSecond,
        canLeagueDispatch: payload.canLeagueDispatch,
        experienceYears: payload.experienceYears,
        ownedGear: payload.ownedGear,
        availabilityNote: payload.availabilityNote,
        updatedAtIso: new Date().toISOString(),
      };

      if (isDemoTeam) {
        const nextSkills = [
          ...bundle.skillProfiles.filter((p) => p.memberId !== payload.memberId),
          nextProf,
        ];
        saveDemoUmpireOverrides({
          umpireSettings: effectiveUmpireSettings,
          skillProfiles: nextSkills,
          matchPlans: bundle.matchPlans,
          dispatches: bundle.dispatches,
        });
        setBundle(loadDemoUmpireBundle(todayKey));
        setEditingSkillMember(null);
        toast.success("審判スキル・所有用具を保存しました（体験デモ）");
        return;
      }

      const res = await fetch("/api/liff/umpire/skills", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId: activeTeamId,
          ...payload,
        }),
      });
      const json = (await res.json()) as { success: boolean; error?: string };
      if (!res.ok || !json.success) {
        throw new Error(json.error || "審判スキルの保存に失敗しました");
      }

      invalidateLiffApiCache();
      await loadData(true);
      setEditingSkillMember(null);
      toast.success(`${payload.memberName} さんの審判スキルを保存しました`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "審判スキルの保存に失敗しました"
      );
    } finally {
      setIsSavingModal(false);
    }
  };

  const handleSaveMatchPlan = async (payload: SaveMatchUmpirePlanPayload) => {
    if (!bundle) return;
    setIsSavingModal(true);
    try {
      if (isDemoTeam) {
        const nextPlans = bundle.matchPlans.map((mp) => {
          if (mp.matchId !== payload.matchId) return mp;
          const myNames = Array.from(
            new Set(
              payload.slots
                .filter((s) => s.source === "my_team" && s.assigneeName.trim())
                .map((s) => s.assigneeName.trim())
            )
          );
          return {
            ...mp,
            crewSize: payload.crewSize,
            arrangementMode: payload.arrangementMode,
            slots: payload.slots,
            groundRuleMemo: payload.groundRuleMemo,
            hasExplicitPlan: true,
            isOpsNone: payload.arrangementMode === "league_assigned",
            myTeamAssigneeNames:
              payload.arrangementMode === "league_assigned" ? [] : myNames,
          };
        });
        saveDemoUmpireOverrides({
          umpireSettings: effectiveUmpireSettings,
          skillProfiles: bundle.skillProfiles,
          matchPlans: nextPlans,
          dispatches: bundle.dispatches,
        });
        setBundle(loadDemoUmpireBundle(todayKey));
        setEditingMatchPlan(null);
        toast.success("試合の審判クルー割当を保存しました（体験デモ）");
        return;
      }

      const res = await fetch(
        `/api/liff/umpire/match-plan/${encodeURIComponent(payload.matchId)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId: activeTeamId,
            crewSize: payload.crewSize,
            arrangementMode: payload.arrangementMode,
            slots: payload.slots,
            groundRuleMemo: payload.groundRuleMemo,
          }),
        }
      );
      const json = (await res.json()) as { success: boolean; error?: string };
      if (!res.ok || !json.success) {
        throw new Error(json.error || "審判割当の保存に失敗しました");
      }

      invalidateLiffApiCache();
      await loadData(true);
      setEditingMatchPlan(null);
      toast.success("審判割当を保存し、試合詳細の当日のしおりへ同期しました！");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "審判割当の保存に失敗しました"
      );
    } finally {
      setIsSavingModal(false);
    }
  };

  const handleSaveDispatch = async (payload: UpsertUmpireDispatchPayload) => {
    if (!bundle) return;
    setIsSavingModal(true);
    try {
      if (isDemoTeam) {
        const nextItem: UmpireDispatchRecordItem = {
          id: payload.id || `demo-disp-${Date.now()}`,
          dispatchDate: payload.dispatchDate,
          startTime: payload.startTime,
          endTime: payload.endTime,
          dispatchType: payload.dispatchType,
          status: payload.status,
          title: payload.title,
          leagueOrTournament: payload.leagueOrTournament,
          venueName: payload.venueName,
          matchCardText: payload.matchCardText,
          crewSize: payload.crewSize,
          assignments: payload.assignments,
          belongingsOrUniform: payload.belongingsOrUniform,
          importantNotice: payload.importantNotice,
          notes: payload.notes,
          createdByName: userName || "体験ユーザー",
          updatedAtIso: new Date().toISOString(),
        };
        const nextDispatches = payload.id
          ? bundle.dispatches.map((d) => (d.id === payload.id ? nextItem : d))
          : [nextItem, ...bundle.dispatches];
        nextDispatches.sort((a, b) =>
          b.dispatchDate.localeCompare(a.dispatchDate)
        );
        saveDemoUmpireOverrides({
          umpireSettings: effectiveUmpireSettings,
          skillProfiles: bundle.skillProfiles,
          matchPlans: bundle.matchPlans,
          dispatches: nextDispatches,
        });
        setBundle(loadDemoUmpireBundle(todayKey));
        setIsDispatchModalOpen(false);
        setEditingDispatch(null);
        toast.success(
          payload.id
            ? "審判派遣データを更新しました（体験デモ）"
            : "審判派遣データを登録しました（体験デモ）"
        );
        return;
      }

      const isEdit = Boolean(payload.id);
      const url = isEdit
        ? `/api/liff/umpire/dispatches/${encodeURIComponent(payload.id!)}`
        : "/api/liff/umpire/dispatches";
      const res = await fetch(url, {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId: activeTeamId,
          userName,
          ...payload,
        }),
      });
      const json = (await res.json()) as { success: boolean; error?: string };
      if (!res.ok || !json.success) {
        throw new Error(json.error || "審判派遣データの保存に失敗しました");
      }

      invalidateLiffApiCache();
      await loadData(true);
      setIsDispatchModalOpen(false);
      setEditingDispatch(null);
      toast.success(
        isEdit ? "審判派遣データを更新しました" : "審判派遣データを登録しました"
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "審判派遣データの保存に失敗しました"
      );
    } finally {
      setIsSavingModal(false);
    }
  };

  const handleToggleDispatchCompleted = async (
    disp: UmpireDispatchRecordItem
  ) => {
    if (!bundle || !canMutate) return;
    const nextStatus = disp.status === "completed" ? "scheduled" : "completed";

    if (isDemoTeam) {
      const nextDispatches = bundle.dispatches.map((d) =>
        d.id === disp.id ? { ...d, status: nextStatus as "scheduled" | "completed" } : d
      );
      saveDemoUmpireOverrides({
        umpireSettings: effectiveUmpireSettings,
        skillProfiles: bundle.skillProfiles,
        matchPlans: bundle.matchPlans,
        dispatches: nextDispatches,
      });
      setBundle(loadDemoUmpireBundle(todayKey));
      toast.success(
        nextStatus === "completed"
          ? "実績確定に変更しました"
          : "派遣予定に戻しました"
      );
      return;
    }

    try {
      const res = await fetch(
        `/api/liff/umpire/dispatches/${encodeURIComponent(disp.id)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId: activeTeamId,
            userName,
            status: nextStatus,
          }),
        }
      );
      const json = (await res.json()) as { success: boolean; error?: string };
      if (!res.ok || !json.success) {
        throw new Error(json.error || "ステータスの変更に失敗しました");
      }
      invalidateLiffApiCache();
      await loadData(true);
      toast.success(
        nextStatus === "completed"
          ? "派遣実績として確定しました！"
          : "派遣予定に戻しました"
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "ステータスの変更に失敗しました"
      );
    }
  };

  const handleDeleteDispatch = async (id: string) => {
    if (!bundle) return;
    setIsSavingModal(true);
    try {
      if (isDemoTeam) {
        const nextDispatches = bundle.dispatches.filter((d) => d.id !== id);
        saveDemoUmpireOverrides({
          umpireSettings: effectiveUmpireSettings,
          skillProfiles: bundle.skillProfiles,
          matchPlans: bundle.matchPlans,
          dispatches: nextDispatches,
        });
        setBundle(loadDemoUmpireBundle(todayKey));
        setIsDispatchModalOpen(false);
        setEditingDispatch(null);
        toast.success("審判派遣データを削除しました（体験デモ）");
        return;
      }

      const res = await fetch(
        `/api/liff/umpire/dispatches/${encodeURIComponent(
          id
        )}?teamId=${encodeURIComponent(activeTeamId)}`,
        { method: "DELETE" }
      );
      const json = (await res.json()) as { success: boolean; error?: string };
      if (!res.ok || !json.success) {
        throw new Error(json.error || "削除に失敗しました");
      }

      invalidateLiffApiCache();
      await loadData(true);
      setIsDispatchModalOpen(false);
      setEditingDispatch(null);
      toast.success("審判派遣データを削除しました");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "削除に失敗しました");
    } finally {
      setIsSavingModal(false);
    }
  };

  const [umpireShareModal, setUmpireShareModal] = useState<{
    key: string;
    title: string;
    subtitle: string;
    text: string;
  } | null>(null);

  useEffect(() => {
    setUmpireShareModal(null);
  }, [activeTeamId]);

  const umpirePageUrl = useMemo(() => {
    if (!umpireShareModal) return "";
    return buildShareableLiffPageUrl({
      pathname: "/liff/umpire",
      teamId: activeTeamId || null,
      queryParams: { tab: "assignments" },
      inheritCurrentSearch: false,
    });
  }, [umpireShareModal, activeTeamId]);

  const openUmpireShareModal = (params: {
    key: string;
    title: string;
    subtitle: string;
    text: string;
  }) => {
    setUmpireShareModal(params);
  };

  const handleDownloadCsv = () => {
    const csv = buildUmpireTrackRecordCsv(computedTrackRecords);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const yearSuffix = selectedYear === "all" ? "全期間" : `${selectedYear}年`;
    a.href = url;
    a.download = `審判実績集計_${teamDisplayName}_${yearSuffix}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success("審判実績CSVをダウンロードしました");
  };

  const maxTrackGames = useMemo(
    () => Math.max(1, ...computedTrackRecords.map((r) => r.totalGames)),
    [computedTrackRecords]
  );

  return (
    <div className="flex flex-col flex-1">
      <LiffHeader />

      <div className="p-4 space-y-4">
        <LiffPageHeader
          title="審判サポート・派遣管理"
          subtitle="立ち位置図解・判定カンペ・スキル＆割当実績"
          icon={
            <span className="w-9 h-9 rounded-2xl bg-[#0f172a] text-amber-300 border border-slate-700 flex items-center justify-center shadow-xs">
              <Scale className="w-5 h-5" />
            </span>
          }
          shareData={{
            title: "審判サポート・立ち位置＆判定カンペ",
            text: `${teamDisplayName} の審判サポートページ（2・3・4人制立ち位置図解・判定カンペ・審判割当＆派遣管理）`,
            url: `/liff/umpire?tab=${activeTab}`,
          }}
        />

        {/* ━━━ 4タブ切替ピルバー（現場で片手1タップ切替） ━━━ */}
        <div className="grid grid-cols-4 gap-1 bg-card p-1 rounded-2xl border border-border shadow-xs">
          {HUB_TABS.map((tab) => {
            const TabIcon = tab.icon;
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "py-2 px-1 rounded-xl flex flex-col items-center justify-center gap-1 transition-all cursor-pointer select-none",
                  isSelected
                    ? "bg-[#0f172a] text-white dark:bg-primary dark:text-primary-foreground shadow-2xs font-black"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50 font-bold"
                )}
              >
                <TabIcon
                  className={cn(
                    "w-4 h-4 shrink-0",
                    isSelected ? "text-amber-300 dark:text-primary-foreground" : ""
                  )}
                />
                <span className="text-[10px] sm:text-[11px] leading-none tracking-tight truncate max-w-full">
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>

        {/* ━━━ タブ1: 2・3・4人制 立ち位置＆ローテーション図解（通信不要で0ms即表示！） ━━━ */}
        {activeTab === "positioning" && <UmpireMechanicsDiagram />}

        {/* ━━━ タブ2: 現場即引き 判定カンペ・コール早見帖（通信不要で0ms即表示！） ━━━ */}
        {activeTab === "cheatsheet" && (
          <UmpireCheatSheetSection teamId={activeTeamId} />
        )}

        {/* ━━━ タブ3 & タブ4: D1データ連動領域 ━━━ */}
        {(activeTab === "assignments" || activeTab === "skills") && (
          <>
            {isInitialLoading && !bundle ? (
              <div className="rounded-2xl border border-border bg-card p-8 flex flex-col items-center justify-center gap-2 text-muted-foreground">
                <Loader2 className="w-6 h-6 animate-spin text-primary" />
                <p className="text-xs font-bold">審判データを読み込んでいます...</p>
              </div>
            ) : !bundle && loadError ? (
              <LiffDataLoadErrorCard
                title="審判データの読み込みに失敗しました"
                description={loadError}
                onRetry={() => void loadData(true)}
              />
            ) : bundle ? (
              activeTab === "assignments" ? (
                <div className="space-y-4">
                  {/* ⚡ ログイン本人の今後の審判予定ハイライト */}
                  {myUpcomingDuties.length > 0 && (
                    <section className="rounded-2xl border-2 border-amber-500 bg-amber-500/10 p-3.5 space-y-2 shadow-xs">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-7 h-7 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center shrink-0">
                            <Zap className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-black text-foreground">
                              あなたの今後の審判担当予定（{myUpcomingDuties.length}件）
                            </p>
                            <p className="text-[10px] font-bold text-muted-foreground">
                              試合前に立ち位置図解・判定カンペを確認できます
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveTab("positioning")}
                          className="px-2.5 py-1.5 rounded-xl bg-[#0f172a] text-amber-300 text-[10.5px] font-black shrink-0 cursor-pointer"
                        >
                          立ち位置確認
                        </button>
                      </div>

                      <div className="space-y-1.5">
                        {myUpcomingDuties.map((duty) => (
                          <div
                            key={duty.key}
                            className="p-2.5 rounded-xl bg-card border border-amber-500/40 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <span className="text-[10.5px] font-black text-muted-foreground mr-1.5">
                                {formatJaShortDate(duty.date)}
                              </span>
                              <span className="font-black text-foreground">
                                {duty.title}
                              </span>
                            </div>
                            <span className="px-2 py-0.5 rounded bg-amber-500 text-slate-950 text-[10.5px] font-black shrink-0">
                              {duty.badge}・{duty.roleText}
                            </span>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* ━━━ ① 自チーム試合の審判クルー割当（2/3/4人制 ＆ 当日のしおり自動同期） ━━━ */}
                  <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
                    <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-primary px-4 py-3 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Trophy className="w-4 h-4 text-amber-400 shrink-0" />
                        <div className="min-w-0">
                          <h2 className="text-xs sm:text-sm font-black text-white truncate">
                            自チーム試合の審判割当
                          </h2>
                          <p className="text-[10px] font-bold text-slate-300 truncate">
                            試合詳細「当日のしおり・審判枠」と自動双方向同期
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 bg-slate-800 p-0.5 rounded-xl border border-slate-700 shrink-0">
                        <button
                          type="button"
                          onClick={() => setShowPastMatches(false)}
                          className={cn(
                            "px-2 py-1 rounded-lg text-[10px] cursor-pointer",
                            !showPastMatches
                              ? "bg-primary text-primary-foreground font-black"
                              : "text-slate-300 font-bold"
                          )}
                        >
                          予定({upcomingMatches.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowPastMatches(true)}
                          className={cn(
                            "px-2 py-1 rounded-lg text-[10px] cursor-pointer",
                            showPastMatches
                              ? "bg-primary text-primary-foreground font-black"
                              : "text-slate-300 font-bold"
                          )}
                        >
                          終了({pastMatches.length})
                        </button>
                      </div>
                    </div>

                    <div className="p-3.5 space-y-2.5">
                      {(showPastMatches ? pastMatches : upcomingMatches).length ===
                      0 ? (
                        <EmptyState
                          icon={Trophy}
                          title={
                            showPastMatches
                              ? "過去の試合データがありません"
                              : "予定されている試合がありません"
                          }
                          description="「試合・スコア」から試合日程を登録すると、ここで球審・塁審の編成と割当を行えます"
                        />
                      ) : (
                        (showPastMatches ? pastMatches : upcomingMatches)
                          .slice(0, showPastMatches ? 20 : 30)
                          .map((mp) => {
                            const matchTypeLabel =
                              mp.matchType === "official"
                                ? mp.tournamentName || "公式戦"
                                : practiceMatchLabel;
                            const modeMeta = MATCH_ARRANGEMENT_MODE_OPTIONS.find(
                              (o) => o.id === mp.arrangementMode
                            );
                            const shareText = buildMatchUmpirePlanShareText(
                              teamDisplayName,
                              mp
                            );

                            return (
                              <div
                                key={mp.matchId}
                                className="rounded-xl border border-border bg-muted/25 p-3 space-y-2.5"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0 space-y-0.5">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-xs font-black text-foreground tabular-nums">
                                        {formatJaShortDate(mp.date)}
                                      </span>
                                      <span
                                        className={cn(
                                          "px-1.5 py-0.5 rounded text-[9.5px] font-black",
                                          mp.matchType === "official"
                                            ? "bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35"
                                            : "bg-primary/12 text-primary border border-primary/25"
                                        )}
                                      >
                                        {matchTypeLabel}
                                      </span>
                                      <span className="px-1.5 py-0.5 rounded bg-[#0f172a] text-amber-300 text-[9.5px] font-black">
                                        {mp.arrangementMode === "league_assigned"
                                          ? "連盟派遣のみ"
                                          : `${mp.crewSize}人制・${
                                              modeMeta?.shortLabel || "相互"
                                            }`}
                                      </span>
                                    </div>
                                    <p className="text-xs sm:text-sm font-black text-foreground truncate">
                                      vs {mp.opponent}
                                    </p>
                                    {mp.venueName && (
                                      <p className="text-[10.5px] font-bold text-muted-foreground flex items-center gap-1">
                                        <MapPin className="w-3 h-3 shrink-0" />
                                        <span className="truncate">
                                          {mp.venueName}
                                        </span>
                                      </p>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <Link
                                      href={`/liff/matches?id=${encodeURIComponent(
                                        mp.matchId
                                      )}`}
                                      className="px-2 py-1 rounded-lg bg-card hover:bg-muted border border-border text-[10.5px] font-bold text-foreground inline-flex items-center gap-1"
                                    >
                                      <span>試合詳細</span>
                                      <ExternalLink className="w-3 h-3" />
                                    </Link>
                                    {canMutate && canManageAssignments && (
                                      <button
                                        type="button"
                                        onClick={() => setEditingMatchPlan(mp)}
                                        className="px-2.5 py-1 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        <Edit3 className="w-3 h-3" />
                                        <span>割当</span>
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {/* スロット内訳ピル */}
                                {mp.arrangementMode === "league_assigned" ? (
                                  <p className="text-[11px] font-bold text-muted-foreground bg-card px-2.5 py-1.5 rounded-lg border border-border">
                                    大会本部・連盟派遣審判のみ（自チームからの審判出し不要）
                                  </p>
                                ) : (
                                  <div className="grid grid-cols-2 gap-1.5">
                                    {mp.slots.map((s) => {
                                      const posLabel =
                                        getSlotPositionDisplayLabel(
                                          s.position,
                                          mp.crewSize
                                        );
                                      const valText =
                                        s.source === "my_team" && s.assigneeName
                                          ? s.assigneeName
                                          : s.source === "opponent"
                                          ? "相手チーム"
                                          : s.source === "league"
                                          ? "本部・連盟"
                                          : "未定";
                                      const isMyTeamFilled =
                                        s.source === "my_team" &&
                                        Boolean(s.assigneeName);

                                      return (
                                        <div
                                          key={`${mp.matchId}-${s.position}`}
                                          className={cn(
                                            "px-2.5 py-1.5 rounded-lg border text-[11px] flex items-center justify-between gap-1.5",
                                            isMyTeamFilled
                                              ? "bg-card border-primary/35"
                                              : "bg-card/70 border-border"
                                          )}
                                        >
                                          <span className="font-black text-muted-foreground shrink-0">
                                            {posLabel}
                                          </span>
                                          <span
                                            className={cn(
                                              "font-black truncate",
                                              isMyTeamFilled
                                                ? "text-primary"
                                                : s.source === "unset"
                                                ? "text-rose-600 dark:text-rose-400"
                                                : "text-foreground"
                                            )}
                                          >
                                            {valText}
                                          </span>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}

                                {(mp.groundRuleMemo || mp.fallbackOpsNote) && (
                                  <p className="text-[10.5px] font-bold text-muted-foreground px-0.5">
                                    📌 {mp.groundRuleMemo || mp.fallbackOpsNote}
                                  </p>
                                )}

                                <div className="flex items-center justify-end gap-1.5 pt-0.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openUmpireShareModal({
                                        key: `crew:${mp.matchId}`,
                                        title: "審判割当連絡文の作成・共有",
                                        subtitle: `${mp.date} vs ${mp.opponent}`,
                                        text: shareText,
                                      })
                                    }
                                    className="px-3 py-1 rounded-lg bg-[#06C755] hover:bg-[#05b34c] text-white text-[10.5px] font-black inline-flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
                                  >
                                    <Share2 className="w-3 h-3" />
                                    <span>LINE共有・コピー</span>
                                  </button>
                                </div>
                              </div>
                            );
                          })
                      )}
                    </div>
                  </section>

                  {/* ━━━ ② 連盟派遣・大会本部割当・審判講習会 ━━━ */}
                  <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
                    <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 px-4 py-3 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Flag className="w-4 h-4 text-teal-400 shrink-0" />
                        <div className="min-w-0">
                          <h2 className="text-xs sm:text-sm font-black text-white truncate">
                            連盟派遣・他試合審判・講習会
                          </h2>
                          <p className="text-[10px] font-bold text-slate-300 truncate">
                            他会場への義務派遣・本部割当・伝達講習の予定と実績
                          </p>
                        </div>
                      </div>

                      {canMutate && canManageAssignments && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingDispatch(null);
                            setIsDispatchModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-[11px] font-black shrink-0 cursor-pointer active:scale-95 transition-all"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>派遣登録</span>
                        </button>
                      )}
                    </div>

                    <div className="p-3.5 space-y-2.5">
                      {bundle.dispatches.length === 0 ? (
                        <div className="space-y-2.5">
                          <EmptyState
                            icon={Flag}
                            title="連盟派遣・講習記録はまだありません"
                            description="区大会・連盟公式戦への他会場審判派遣や、春季・秋季審判講習会の参加実績を記録できます"
                          />
                          {canMutate && canManageAssignments && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingDispatch(null);
                                setIsDispatchModalOpen(true);
                              }}
                              className="w-full py-2.5 rounded-xl bg-primary text-primary-foreground text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <Plus className="w-4 h-4" />
                              <span>最初の審判派遣・講習を登録する</span>
                            </button>
                          )}
                        </div>
                      ) : (
                        bundle.dispatches.map((disp) => {
                          const typeMeta = UMPIRE_DISPATCH_TYPE_OPTIONS.find(
                            (t) => t.id === disp.dispatchType
                          );
                          const shareText = buildUmpireDispatchShareText(
                            teamDisplayName,
                            disp
                          );
                          const canEditThisDispatch =
                            canMutate &&
                            (canManageAssignments ||
                              Boolean(disp.canDelete) ||
                              isAssignedToMe(disp));

                          return (
                            <div
                              key={disp.id}
                              className="rounded-xl border border-border bg-muted/25 p-3 space-y-2.5"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-xs font-black text-foreground tabular-nums">
                                      {formatJaShortDate(disp.dispatchDate)}
                                      {disp.startTime
                                        ? ` ${disp.startTime}〜${disp.endTime || ""}`
                                        : ""}
                                    </span>
                                    <span className="px-2 py-0.5 rounded bg-teal-500/15 text-teal-800 dark:text-teal-300 border border-teal-500/35 text-[9.5px] font-black">
                                      {typeMeta?.shortLabel || "連盟派遣"}
                                    </span>
                                    <span
                                      className={cn(
                                        "px-2 py-0.5 rounded text-[9.5px] font-black border",
                                        disp.status === "completed"
                                          ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/35"
                                          : disp.status === "cancelled"
                                          ? "bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/30"
                                          : "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35"
                                      )}
                                    >
                                      {disp.status === "completed"
                                        ? "実績確定"
                                        : disp.status === "cancelled"
                                        ? "中止・取消"
                                        : "派遣予定"}
                                    </span>
                                  </div>

                                  <p className="text-xs sm:text-sm font-black text-foreground leading-snug">
                                    {disp.title}
                                  </p>

                                  <div className="flex items-center gap-2 flex-wrap text-[10.5px] font-bold text-muted-foreground">
                                    {disp.venueName && (
                                      <span className="inline-flex items-center gap-0.5">
                                        <MapPin className="w-3 h-3 shrink-0" />
                                        {disp.venueName}
                                      </span>
                                    )}
                                    {disp.leagueOrTournament && (
                                      <span>🏆 {disp.leagueOrTournament}</span>
                                    )}
                                    {disp.matchCardText && (
                                      <span>⚾ {disp.matchCardText}</span>
                                    )}
                                  </div>
                                </div>

                                {canEditThisDispatch && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingDispatch(disp);
                                      setIsDispatchModalOpen(true);
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-card hover:bg-muted border border-border text-[10.5px] font-black text-foreground inline-flex items-center gap-1 shrink-0 cursor-pointer"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                    <span>編集</span>
                                  </button>
                                )}
                              </div>

                              {/* 派遣メンバーピル */}
                              <div className="flex flex-wrap gap-1.5">
                                {disp.assignments.map((asg, idx) => (
                                  <span
                                    key={`${disp.id}-asg-${idx}`}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-card border border-border text-[11px] font-black text-foreground"
                                  >
                                    <span>{asg.memberName}</span>
                                    <span className="px-1.5 py-0.2 rounded bg-primary/12 text-primary text-[10px]">
                                      {UMPIRE_POSITION_META[asg.position]?.shortLabel ||
                                        asg.position}
                                      {asg.position !== "CLINIC" &&
                                      asg.gameCount > 1
                                        ? `×${asg.gameCount}`
                                        : ""}
                                    </span>
                                  </span>
                                ))}
                              </div>

                              {disp.belongingsOrUniform && (
                                <p className="text-[10.5px] font-bold text-foreground/85 bg-card px-2.5 py-1.5 rounded-lg border border-border">
                                  👕 {disp.belongingsOrUniform}
                                </p>
                              )}

                              <ImportantNoticeBanner notice={disp.importantNotice} />

                              {disp.notes && (
                                <p className="text-[10.5px] font-bold text-muted-foreground">
                                  📝 {disp.notes}
                                </p>
                              )}

                              <div className="flex items-center justify-between gap-2 pt-0.5 flex-wrap">
                                {canEditThisDispatch &&
                                disp.status !== "cancelled" ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleToggleDispatchCompleted(disp)
                                    }
                                    className={cn(
                                      "px-2.5 py-1 rounded-lg text-[10.5px] font-black inline-flex items-center gap-1 border cursor-pointer",
                                      disp.status === "completed"
                                        ? "bg-emerald-500/12 text-emerald-800 dark:text-emerald-300 border-emerald-500/35"
                                        : "bg-card hover:bg-muted text-foreground border-border"
                                    )}
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    <span>
                                      {disp.status === "completed"
                                        ? "実績確定済"
                                        : "1タップで実績確定"}
                                    </span>
                                  </button>
                                ) : (
                                  <span />
                                )}

                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openUmpireShareModal({
                                        key: `disp:${disp.id}`,
                                        title: "審判派遣・講習案内文の作成・共有",
                                        subtitle: `${disp.dispatchDate} ・ ${disp.title}`,
                                        text: shareText,
                                      })
                                    }
                                    className="px-3 py-1 rounded-lg bg-[#06C755] hover:bg-[#05b34c] text-white text-[10.5px] font-black inline-flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
                                  >
                                    <Share2 className="w-3 h-3" />
                                    <span>LINE共有・コピー</span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </section>

                  {/* ━━━ ③ 年間審判実績ランキング ＆ 負担バランス可視化 ━━━ */}
                  <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
                    <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 px-4 py-3 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <BarChart3 className="w-4 h-4 text-amber-400 shrink-0" />
                        <div className="min-w-0">
                          <h2 className="text-xs sm:text-sm font-black text-white truncate">
                            審判実績・負担バランス集計
                          </h2>
                          <p className="text-[10px] font-bold text-slate-300 truncate">
                            チーム試合＋連盟派遣＋講習会を自動合算
                          </p>
                        </div>
                      </div>

                      <div className="w-28 shrink-0">
                        <LiffSelect
                          value={selectedYear}
                          onChange={setSelectedYear}
                          options={[
                            { value: "all", label: "全期間" },
                            ...availableYears.map((y) => ({
                              value: y,
                              label: `${y}年`,
                            })),
                          ]}
                          title="集計対象年を選択"
                          accent="amber"
                          size="xs"
                          variant="dark"
                          searchable={false}
                        />
                      </div>
                    </div>

                    <div className="p-3.5 space-y-3">
                      {/* KPI 4分割ソリッドタイル */}
                      <div className="grid grid-cols-4 gap-1.5">
                        <div className="rounded-xl border border-border bg-muted/40 p-2 text-center">
                          <span className="text-[9.5px] font-bold text-muted-foreground block">
                            延べ担当
                          </span>
                          <span className="text-sm font-black text-primary tabular-nums">
                            {computedTrackRecords.reduce(
                              (s, r) => s + r.totalGames,
                              0
                            )}
                          </span>
                          <span className="text-[9px] font-bold text-muted-foreground ml-0.5">
                            枠
                          </span>
                        </div>
                        <div className="rounded-xl border border-border bg-muted/40 p-2 text-center">
                          <span className="text-[9.5px] font-bold text-muted-foreground block">
                            自試合
                          </span>
                          <span className="text-sm font-black text-foreground tabular-nums">
                            {computedTrackRecords.reduce(
                              (s, r) => s + r.teamMatchGames,
                              0
                            )}
                          </span>
                          <span className="text-[9px] font-bold text-muted-foreground ml-0.5">
                            枠
                          </span>
                        </div>
                        <div className="rounded-xl border border-border bg-muted/40 p-2 text-center">
                          <span className="text-[9.5px] font-bold text-muted-foreground block">
                            連盟派遣
                          </span>
                          <span className="text-sm font-black text-teal-600 dark:text-teal-400 tabular-nums">
                            {computedTrackRecords.reduce(
                              (s, r) => s + r.dispatchGames,
                              0
                            )}
                          </span>
                          <span className="text-[9px] font-bold text-muted-foreground ml-0.5">
                            枠
                          </span>
                        </div>
                        <div className="rounded-xl border border-border bg-muted/40 p-2 text-center">
                          <span className="text-[9.5px] font-bold text-muted-foreground block">
                            講習受講
                          </span>
                          <span className="text-sm font-black text-amber-600 dark:text-amber-400 tabular-nums">
                            {computedTrackRecords.reduce(
                              (s, r) => s + r.clinicCount,
                              0
                            )}
                          </span>
                          <span className="text-[9px] font-bold text-muted-foreground ml-0.5">
                            名
                          </span>
                        </div>
                      </div>

                      {computedTrackRecords.length === 0 ? (
                        <EmptyState
                          icon={BarChart3}
                          title="対象期間の審判記録がありません"
                          description="試合の審判割当または連盟派遣を登録すると自動で集計されます"
                        />
                      ) : (
                        <>
                          <div className="divide-y divide-border rounded-xl border border-border bg-card overflow-hidden">
                            {computedTrackRecords.map((rec) => {
                              const certMeta = getCertificationMeta(
                                rec.certification
                              );
                              const barPct = Math.round(
                                (rec.totalGames / maxTrackGames) * 100
                              );
                              return (
                                <div
                                  key={rec.memberKey}
                                  className="p-3 space-y-1.5"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <span className="text-xs font-black text-foreground truncate">
                                        {rec.memberName}
                                      </span>
                                      {rec.certification !== "none" && (
                                        <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35 text-[9.5px] font-black shrink-0">
                                          {certMeta.shortLabel}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1 shrink-0">
                                      <span className="text-xs font-black text-foreground tabular-nums">
                                        計 {rec.totalGames} 試合
                                      </span>
                                      {rec.upcomingGames > 0 && (
                                        <span className="text-[10px] font-bold text-muted-foreground">
                                          (予定{rec.upcomingGames})
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  {/* ソリッド負荷ゲージバー（グラデーションゼロ） */}
                                  <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                                    <div
                                      className="h-full bg-primary rounded-full transition-all"
                                      style={{ width: `${Math.max(4, barPct)}%` }}
                                    />
                                  </div>

                                  <div className="flex items-center gap-1.5 flex-wrap text-[10px] font-bold text-muted-foreground">
                                    <span className="px-1.5 py-0.5 rounded bg-muted text-foreground">
                                      球審 {rec.plateCount}
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded bg-muted text-foreground">
                                      塁審 {rec.baseCount}
                                    </span>
                                    <span className="px-1.5 py-0.5 rounded bg-teal-500/12 text-teal-700 dark:text-teal-300">
                                      派遣 {rec.dispatchGames}
                                    </span>
                                    {rec.clinicCount > 0 && (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300">
                                        講習 {rec.clinicCount}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          {/* 共有＆CSV出力バー */}
                          <div className="grid grid-cols-2 gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                const yearLabel =
                                  selectedYear === "all"
                                    ? "全期間"
                                    : `${selectedYear}年`;
                                openUmpireShareModal({
                                  key: `track:${selectedYear}`,
                                  title: "審判実績集計の作成・共有",
                                  subtitle: `${teamDisplayName}（${yearLabel}）`,
                                  text: buildUmpireTrackRecordShareText({
                                    teamName: teamDisplayName,
                                    yearLabel,
                                    records: computedTrackRecords,
                                  }),
                                });
                              }}
                              className="py-2.5 px-3 rounded-xl bg-[#06C755] hover:bg-[#05b34c] text-white text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
                            >
                              <Share2 className="w-3.5 h-3.5" />
                              <span>LINE共有・コピー</span>
                            </button>

                            <button
                              type="button"
                              onClick={handleDownloadCsv}
                              className="py-2.5 px-3 rounded-xl bg-card hover:bg-muted border border-border text-xs font-black text-foreground flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5 text-primary" />
                              <span>CSV出力</span>
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </section>
                </div>
              ) : (
                /* ━━━ タブ4: 審判スキル・資格・所有用具台帳 ━━━ */
                <div className="space-y-4">
                  {/* 本人セルフ登録カード */}
                  {myMember && canMutate && (
                    <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
                      <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 px-4 py-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <UserCheck className="w-4 h-4 text-amber-400 shrink-0" />
                          <span className="text-xs sm:text-sm font-black text-white truncate">
                            あなたの審判スキル・所有用具
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setEditingSkillMember(myMember)}
                          className="px-2.5 py-1 rounded-xl bg-amber-500 text-slate-950 text-[11px] font-black inline-flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>
                            {profileByMemberId.has(myMember.id)
                              ? "変更する"
                              : "登録する"}
                          </span>
                        </button>
                      </div>

                      <div className="p-3.5">
                        {(() => {
                          const myProf = profileByMemberId.get(myMember.id);
                          if (!myProf) {
                            return (
                              <p className="text-xs font-bold text-muted-foreground">
                                「1・3塁審ならできる」「インジケーターを持っている」「練習中」など、現在の状況をお気軽にご登録ください！
                              </p>
                            );
                          }
                          const certMeta = getCertificationMeta(
                            myProf.certification
                          );
                          const plateMeta = UMPIRE_PLATE_SCOPE_OPTIONS.find(
                            (o) => o.id === myProf.plateScope
                          );
                          return (
                            <div className="space-y-2">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35 text-[10.5px] font-black">
                                  {certMeta.shortLabel}
                                </span>
                                <span className="px-2 py-0.5 rounded bg-primary/12 text-primary border border-primary/25 text-[10.5px] font-black">
                                  {plateMeta?.shortLabel || "塁審のみ"}
                                </span>
                                {myProf.canFirstThird && (
                                  <span className="px-2 py-0.5 rounded bg-teal-500/12 text-teal-700 dark:text-teal-300 text-[10.5px] font-black">
                                    1・3塁審OK
                                  </span>
                                )}
                                {myProf.canSecond && (
                                  <span className="px-2 py-0.5 rounded bg-teal-500/12 text-teal-700 dark:text-teal-300 text-[10.5px] font-black">
                                    2塁審OK
                                  </span>
                                )}
                                {myProf.canLeagueDispatch && (
                                  <span className="px-2 py-0.5 rounded bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[10.5px] font-black">
                                    連盟派遣OK
                                  </span>
                                )}
                              </div>
                              {myProf.ownedGear.length > 0 && (
                                <p className="text-[11px] font-bold text-muted-foreground">
                                  🧰 所有用具:{" "}
                                  {myProf.ownedGear
                                    .map(
                                      (gid) =>
                                        UMPIRE_GEAR_OPTIONS.find(
                                          (g) => g.id === gid
                                        )?.shortLabel || gid
                                    )
                                    .join("・")}
                                </p>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    </section>
                  )}

                  {/* チーム全体の審判スキル＆所有用具台帳 */}
                  <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
                    <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-primary px-4 py-3 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0" />
                        <div className="min-w-0">
                          <h2 className="text-xs sm:text-sm font-black text-white truncate">
                            チーム審判スキル・所有用具台帳
                          </h2>
                          <p className="text-[10px] font-bold text-slate-300 truncate">
                            球審可否・連盟資格・個人防具の有無を一覧管理
                          </p>
                        </div>
                      </div>

                      {canManageAllSkills && (
                        <button
                          type="button"
                          onClick={() =>
                            setIsCategorySettingsOpen((prev) => !prev)
                          }
                          className={cn(
                            "px-2.5 py-1.5 rounded-xl border text-[10.5px] font-black inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors",
                            isCategorySettingsOpen
                              ? "bg-amber-500 text-slate-950 border-amber-400"
                              : "bg-slate-800 hover:bg-slate-700 text-slate-100 border-slate-600"
                          )}
                        >
                          <SlidersHorizontal className="w-3 h-3 shrink-0" />
                          <span>表示カテゴリー設定</span>
                          {isCategorySettingsOpen ? (
                            <ChevronUp className="w-3 h-3 shrink-0" />
                          ) : (
                            <ChevronDown className="w-3 h-3 shrink-0" />
                          )}
                        </button>
                      )}
                    </div>

                    <div className="p-3.5 space-y-3">
                      {/* 表示対象メンバーカテゴリー サマリーバー ＆ インライン設定パネル */}
                      <div className="rounded-xl border border-border bg-muted/40 p-2.5 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                            <span className="text-[10.5px] font-black text-muted-foreground shrink-0">
                              表示対象:
                            </span>
                            {effectiveUmpireSettings.enabledSkillCategories.map(
                              (catKey) => {
                                const meta = getUmpireMemberCategoryMeta(catKey);
                                return (
                                  <span
                                    key={catKey}
                                    className="px-2 py-0.5 rounded-md bg-card border border-border text-[10.5px] font-black text-foreground inline-flex items-center gap-1"
                                  >
                                    <span>{meta.emoji}</span>
                                    <span>{meta.shortLabel}</span>
                                  </span>
                                );
                              }
                            )}
                            <span className="text-[10px] font-bold text-muted-foreground tabular-nums">
                              （計 {visibleSkillMembers.length} 名）
                            </span>
                          </div>

                          {canManageAllSkills && (
                            <button
                              type="button"
                              onClick={() =>
                                setIsCategorySettingsOpen((prev) => !prev)
                              }
                              className="text-[10.5px] font-black text-primary hover:underline inline-flex items-center gap-0.5 shrink-0 cursor-pointer"
                            >
                              <span>
                                {isCategorySettingsOpen
                                  ? "設定を閉じる"
                                  : "カテゴリー変更"}
                              </span>
                              {isCategorySettingsOpen ? (
                                <ChevronUp className="w-3 h-3" />
                              ) : (
                                <ChevronDown className="w-3 h-3" />
                              )}
                            </button>
                          )}
                        </div>

                        {canManageAllSkills && isCategorySettingsOpen && (
                          <div className="pt-2.5 border-t border-border space-y-3">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-[11px] font-black text-foreground">
                                一覧・割当候補に表示するメンバーカテゴリー（複数選択可）
                              </p>
                              {isSavingCategorySettings && (
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-primary shrink-0" />
                              )}
                            </div>

                            {/* ワンタップ定番プリセット */}
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <button
                                type="button"
                                onClick={() =>
                                  void handleUpdateUmpireSettings({
                                    enabledSkillCategories: [
                                      ...DEFAULT_ENABLED_UMPIRE_SKILL_CATEGORIES,
                                    ],
                                  })
                                }
                                className="px-2 py-1 rounded-lg bg-card hover:bg-muted border border-border text-[10px] font-black text-foreground cursor-pointer"
                              >
                                学童標準（スタッフ・父・他）
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleUpdateUmpireSettings({
                                    enabledSkillCategories: [
                                      "staff",
                                      "father",
                                      "mother",
                                      "other",
                                    ],
                                  })
                                }
                                className="px-2 py-1 rounded-lg bg-card hover:bg-muted border border-border text-[10px] font-black text-foreground cursor-pointer"
                              >
                                スタッフ＋父＋母
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleUpdateUmpireSettings({
                                    enabledSkillCategories: [
                                      "staff",
                                      "player",
                                      "other",
                                    ],
                                  })
                                }
                                className="px-2 py-1 rounded-lg bg-card hover:bg-muted border border-border text-[10px] font-black text-foreground cursor-pointer"
                              >
                                草野球・学生（スタッフ・選手）
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleUpdateUmpireSettings({
                                    enabledSkillCategories: [
                                      "staff",
                                      "father",
                                      "mother",
                                      "player",
                                      "other",
                                    ],
                                  })
                                }
                                className="px-2 py-1 rounded-lg bg-card hover:bg-muted border border-border text-[10px] font-black text-foreground cursor-pointer"
                              >
                                全メンバー表示
                              </button>
                            </div>

                            {/* 5カテゴリー個別トグルカード */}
                            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                              {UMPIRE_MEMBER_CATEGORY_OPTIONS.map((cat) => {
                                const enabled =
                                  effectiveUmpireSettings.enabledSkillCategories.includes(
                                    cat.id
                                  );
                                const count = categoryMemberCounts[cat.id] || 0;
                                return (
                                  <button
                                    key={cat.id}
                                    type="button"
                                    disabled={isSavingCategorySettings}
                                    onClick={() =>
                                      handleToggleEnabledCategory(cat.id)
                                    }
                                    className={cn(
                                      "p-2.5 rounded-xl border text-left flex items-center justify-between gap-1.5 cursor-pointer transition-all",
                                      enabled
                                        ? "bg-card border-2 border-primary text-foreground shadow-2xs"
                                        : "bg-card/70 hover:bg-card border-border text-muted-foreground"
                                    )}
                                  >
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-1">
                                        <span className="text-xs">
                                          {cat.emoji}
                                        </span>
                                        <span className="text-xs font-black truncate">
                                          {cat.shortLabel}
                                        </span>
                                      </div>
                                      <span className="text-[9.5px] font-bold text-muted-foreground block tabular-nums">
                                        該当 {count}名
                                      </span>
                                    </div>
                                    <span
                                      className={cn(
                                        "w-4 h-4 rounded-full flex items-center justify-center shrink-0 border",
                                        enabled
                                          ? "bg-primary border-primary text-primary-foreground"
                                          : "bg-muted border-border text-transparent"
                                      )}
                                    >
                                      <Check className="w-2.5 h-2.5" />
                                    </span>
                                  </button>
                                );
                              })}
                            </div>

                            {/* 補助条件トグル（役職「審判」・登録済み保護） */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                disabled={isSavingCategorySettings}
                                onClick={() =>
                                  void handleUpdateUmpireSettings({
                                    alwaysIncludeUmpireRole:
                                      !effectiveUmpireSettings.alwaysIncludeUmpireRole,
                                  })
                                }
                                className={cn(
                                  "px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 cursor-pointer",
                                  effectiveUmpireSettings.alwaysIncludeUmpireRole
                                    ? "bg-amber-500/12 border-amber-500/45 text-foreground"
                                    : "bg-card border-border text-muted-foreground"
                                )}
                              >
                                <span className="text-[11px] font-black">
                                  ⚖️ 役職「審判」（兼務含む）は常時表示
                                </span>
                                <span className="text-[10px] font-black shrink-0">
                                  {effectiveUmpireSettings.alwaysIncludeUmpireRole
                                    ? "ON"
                                    : "OFF"}
                                </span>
                              </button>

                              <button
                                type="button"
                                disabled={isSavingCategorySettings}
                                onClick={() =>
                                  void handleUpdateUmpireSettings({
                                    alwaysIncludeRegisteredSkills:
                                      !effectiveUmpireSettings.alwaysIncludeRegisteredSkills,
                                  })
                                }
                                className={cn(
                                  "px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 cursor-pointer",
                                  effectiveUmpireSettings.alwaysIncludeRegisteredSkills
                                    ? "bg-teal-500/12 border-teal-500/45 text-foreground"
                                    : "bg-card border-border text-muted-foreground"
                                )}
                              >
                                <span className="text-[11px] font-black">
                                  🛡️ スキル・用具登録済みメンバーは常時表示
                                </span>
                                <span className="text-[10px] font-black shrink-0">
                                  {effectiveUmpireSettings.alwaysIncludeRegisteredSkills
                                    ? "ON"
                                    : "OFF"}
                                </span>
                              </button>
                            </div>

                            <p className="text-[10px] font-bold text-muted-foreground">
                              ※お名前だけで「父／母」等の判別が難しいメンバーは、各メンバーの「登録／編集」から個別にカテゴリーを指定できます。
                            </p>
                          </div>
                        )}
                      </div>

                      {/* 体制サマリー4枠 */}
                      <div className="grid grid-cols-4 gap-1.5">
                        <div className="rounded-xl border border-border bg-muted/40 p-2 text-center">
                          <span className="text-[9.5px] font-bold text-muted-foreground block">
                            球審OK
                          </span>
                          <span className="text-sm font-black text-primary tabular-nums">
                            {skillSummaryCounts.plateCount}
                          </span>
                          <span className="text-[9px] font-bold text-muted-foreground ml-0.5">
                            名
                          </span>
                        </div>
                        <div className="rounded-xl border border-border bg-muted/40 p-2 text-center">
                          <span className="text-[9.5px] font-bold text-muted-foreground block">
                            塁審OK
                          </span>
                          <span className="text-sm font-black text-teal-600 dark:text-teal-400 tabular-nums">
                            {skillSummaryCounts.baseCount}
                          </span>
                          <span className="text-[9px] font-bold text-muted-foreground ml-0.5">
                            名
                          </span>
                        </div>
                        <div className="rounded-xl border border-border bg-muted/40 p-2 text-center">
                          <span className="text-[9.5px] font-bold text-muted-foreground block">
                            派遣OK
                          </span>
                          <span className="text-sm font-black text-amber-600 dark:text-amber-400 tabular-nums">
                            {skillSummaryCounts.dispatchCount}
                          </span>
                          <span className="text-[9px] font-bold text-muted-foreground ml-0.5">
                            名
                          </span>
                        </div>
                        <div className="rounded-xl border border-border bg-muted/40 p-2 text-center">
                          <span className="text-[9.5px] font-bold text-muted-foreground block">
                            個人防具
                          </span>
                          <span className="text-sm font-black text-foreground tabular-nums">
                            {skillSummaryCounts.armorCount}
                          </span>
                          <span className="text-[9px] font-bold text-muted-foreground ml-0.5">
                            名
                          </span>
                        </div>
                      </div>

                      {/* カテゴリー別クイック絞り込みピル（2カテゴリー以上有効時） */}
                      {effectiveUmpireSettings.enabledSkillCategories.length >
                        1 && (
                        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                          <button
                            type="button"
                            onClick={() => setCategorySubFilter("all")}
                            className={cn(
                              "px-2.5 py-1 rounded-full text-[10.5px] border shrink-0 cursor-pointer",
                              categorySubFilter === "all"
                                ? "bg-primary text-primary-foreground border-primary font-black"
                                : "bg-card text-muted-foreground border-border font-bold"
                            )}
                          >
                            全区分
                          </button>
                          {effectiveUmpireSettings.enabledSkillCategories.map(
                            (catKey) => {
                              const meta = getUmpireMemberCategoryMeta(catKey);
                              const active = categorySubFilter === catKey;
                              return (
                                <button
                                  key={catKey}
                                  type="button"
                                  onClick={() => setCategorySubFilter(catKey)}
                                  className={cn(
                                    "px-2.5 py-1 rounded-full text-[10.5px] border shrink-0 cursor-pointer inline-flex items-center gap-1",
                                    active
                                      ? "bg-primary text-primary-foreground border-primary font-black"
                                      : "bg-card text-muted-foreground border-border font-bold"
                                  )}
                                >
                                  <span>{meta.emoji}</span>
                                  <span>{meta.shortLabel}</span>
                                </button>
                              );
                            }
                          )}
                        </div>
                      )}

                      {/* スキル条件フィルタピル */}
                      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                        {(
                          [
                            { id: "all", label: "全スキル" },
                            { id: "plate", label: "球審OK" },
                            { id: "base", label: "塁審OK" },
                            { id: "dispatch", label: "連盟派遣OK" },
                            { id: "certified", label: "公認・講習済" },
                          ] as const
                        ).map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setSkillFilter(f.id)}
                            className={cn(
                              "px-2.5 py-1 rounded-full text-[10.5px] border shrink-0 cursor-pointer",
                              skillFilter === f.id
                                ? "bg-[#0f172a] text-white border-[#0f172a] dark:bg-primary dark:border-primary font-black"
                                : "bg-card text-muted-foreground border-border font-bold"
                            )}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>

                      {filteredSkillMembers.length === 0 ? (
                        <EmptyState
                          icon={Award}
                          title="該当するメンバーがいません"
                          description="表示カテゴリー設定またはフィルタ条件を切り替えてください"
                        />
                      ) : (
                        <div className="divide-y divide-border rounded-xl border border-border bg-card overflow-hidden">
                          {filteredSkillMembers.map((mem) => {
                            const prof = profileByMemberId.get(mem.id);
                            const certMeta = getCertificationMeta(
                              prof?.certification || "none"
                            );
                            const resolvedCat =
                              resolveMemberEffectiveCategories(
                                mem,
                                prof || null
                              );
                            const primaryCatMeta = getUmpireMemberCategoryMeta(
                              resolvedCat.primaryCategory
                            );
                            const canEditThisMember =
                              canMutate && (mem.isMe || canManageAllSkills);

                            return (
                              <div key={mem.id} className="p-3 space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-xs font-black text-foreground">
                                        {mem.name}
                                      </span>
                                      {mem.isMe && (
                                        <span className="px-1.5 py-0.2 rounded bg-amber-500 text-slate-950 text-[9px] font-black">
                                          あなた
                                        </span>
                                      )}
                                      <span className="px-1.5 py-0.2 rounded bg-muted text-foreground border border-border text-[9.5px] font-bold">
                                        {primaryCatMeta.emoji}{" "}
                                        {primaryCatMeta.shortLabel}
                                      </span>
                                      {(mem.role === "umpire" ||
                                        mem.subRoles?.includes("umpire")) && (
                                        <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35 text-[9.5px] font-black">
                                          役職:審判
                                        </span>
                                      )}
                                      {mem.subLabel &&
                                        mem.subLabel !== "審判" && (
                                          <span className="px-1.5 py-0.2 rounded bg-muted text-muted-foreground border border-border text-[9.5px] font-bold">
                                            {mem.subLabel}
                                          </span>
                                        )}
                                    </div>
                                    {mem.childSummary && (
                                      <p className="text-[10px] font-bold text-muted-foreground">
                                        選手: {mem.childSummary}
                                      </p>
                                    )}
                                  </div>

                                  {canEditThisMember && (
                                    <button
                                      type="button"
                                      onClick={() => setEditingSkillMember(mem)}
                                      className="px-2.5 py-1 rounded-lg bg-card hover:bg-muted border border-border text-[10.5px] font-black text-foreground inline-flex items-center gap-1 shrink-0 cursor-pointer"
                                    >
                                      <Edit3 className="w-3 h-3 text-primary" />
                                      <span>{prof ? "編集" : "登録"}</span>
                                    </button>
                                  )}
                                </div>

                                {prof ? (
                                  <div className="space-y-1.5">
                                    <div className="flex items-center gap-1 flex-wrap">
                                      <span
                                        className={cn(
                                          "px-2 py-0.5 rounded text-[10px] font-black border",
                                          prof.certification !== "none"
                                            ? "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35"
                                            : "bg-muted text-muted-foreground border-border"
                                        )}
                                      >
                                        {certMeta.shortLabel}
                                        {prof.experienceYears !== null
                                          ? ` (${prof.experienceYears}年)`
                                          : ""}
                                      </span>

                                      {prof.plateScope === "official" && (
                                        <span className="px-2 py-0.5 rounded bg-primary/12 text-primary border border-primary/30 text-[10px] font-black">
                                          公式球審◎
                                        </span>
                                      )}
                                      {prof.plateScope === "practice_only" && (
                                        <span className="px-2 py-0.5 rounded bg-primary/12 text-primary border border-primary/30 text-[10px] font-black">
                                          OP球審○
                                        </span>
                                      )}
                                      {prof.canFirstThird && (
                                        <span className="px-2 py-0.5 rounded bg-teal-500/12 text-teal-700 dark:text-teal-300 border border-teal-500/30 text-[10px] font-black">
                                          1・3塁審OK
                                        </span>
                                      )}
                                      {prof.canSecond && (
                                        <span className="px-2 py-0.5 rounded bg-teal-500/12 text-teal-700 dark:text-teal-300 border border-teal-500/30 text-[10px] font-black">
                                          2塁審OK
                                        </span>
                                      )}
                                      {prof.canLeagueDispatch && (
                                        <span className="px-2 py-0.5 rounded bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[10px] font-black">
                                          連盟派遣OK
                                        </span>
                                      )}
                                    </div>

                                    {prof.ownedGear.length > 0 && (
                                      <div className="flex items-center gap-1 flex-wrap text-[10px] font-bold text-muted-foreground">
                                        <span>🧰</span>
                                        {prof.ownedGear.map((gid) => (
                                          <span
                                            key={`${mem.id}-${gid}`}
                                            className="px-1.5 py-0.2 rounded bg-muted text-foreground"
                                          >
                                            {UMPIRE_GEAR_OPTIONS.find(
                                              (g) => g.id === gid
                                            )?.shortLabel || gid}
                                          </span>
                                        ))}
                                      </div>
                                    )}

                                    {prof.availabilityNote && (
                                      <p className="text-[10.5px] font-bold text-muted-foreground">
                                        💬 {prof.availabilityNote}
                                      </p>
                                    )}
                                  </div>
                                ) : (
                                  <p className="text-[10.5px] font-bold text-muted-foreground">
                                    審判スキル未登録
                                  </p>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </section>
                </div>
              )
            ) : null}
          </>
        )}

        {/* ボトムナビ干渉防止スペーサー（必須規約） */}
        <div
          className="h-8 w-full shrink-0 pointer-events-none select-none"
          aria-hidden="true"
        />
      </div>

      {/* 各種編集モーダル（条件付きマウント） */}
      {editingSkillMember && (
        <EditUmpireSkillModal
          isOpen={Boolean(editingSkillMember)}
          onClose={() => setEditingSkillMember(null)}
          member={editingSkillMember}
          existingProfile={
            profileByMemberId.get(editingSkillMember.id) || null
          }
          isSaving={isSavingModal}
          onSave={handleSaveSkill}
        />
      )}

      {editingMatchPlan && bundle && (
        <MatchUmpirePlanModal
          isOpen={Boolean(editingMatchPlan)}
          onClose={() => setEditingMatchPlan(null)}
          plan={editingMatchPlan}
          adultMembers={modalCandidateMembers}
          skillProfiles={bundle.skillProfiles}
          trackRecords={computedTrackRecords}
          isSaving={isSavingModal}
          onSave={handleSaveMatchPlan}
        />
      )}

      {isDispatchModalOpen && bundle && (
        <UpsertUmpireDispatchModal
          isOpen={isDispatchModalOpen}
          onClose={() => {
            setIsDispatchModalOpen(false);
            setEditingDispatch(null);
          }}
          editingItem={editingDispatch}
          adultMembers={modalCandidateMembers}
          skillProfiles={bundle.skillProfiles}
          grounds={grounds}
          canDelete={
            isDemoTeam ||
            Boolean(
              editingDispatch
                ? editingDispatch.canDelete ?? canManageAssignments
                : canManageAssignments
            )
          }
          isSaving={isSavingModal}
          onSave={handleSaveDispatch}
          onDelete={handleDeleteDispatch}
        />
      )}

      {umpireShareModal && (
        <LineTextShareModal
          isOpen={Boolean(umpireShareModal)}
          onClose={() => setUmpireShareModal(null)}
          title={umpireShareModal.title}
          subtitle={umpireShareModal.subtitle}
          accent="teal"
          contextKey={`umpire:${umpireShareModal.key}`}
          initialText={umpireShareModal.text}
          shareUrl={umpirePageUrl}
          shareUrlChipLabel="審判ページURL"
          shareUrlPrefix="📲 審判サポート・割当を確認:"
          defaultIncludeUrl={false}
          liff={liff}
          copySuccessMessage="審判連絡文をクリップボードにコピーしました！"
          lineSuccessMessage="LINEへ審判連絡文を送信しました！"
        />
      )}
    </div>
  );
}

export default function LiffUmpirePage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-col flex-1">
          <LiffHeader />
          <div className="p-4">
            <div className="rounded-2xl border border-border bg-card p-8 flex items-center justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-primary" />
            </div>
          </div>
        </div>
      }
    >
      <UmpireHubContent />
    </Suspense>
  );
}
