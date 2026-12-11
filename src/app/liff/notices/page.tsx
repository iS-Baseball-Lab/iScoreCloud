// filepath: src/app/liff/notices/page.tsx
"use client";

import React, {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  BellRing,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Eye,
  FileText,
  Loader2,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  ThumbsUp,
  Users,
  X,
} from "lucide-react";
import { LiffHeader } from "@/components/liff/LiffHeader";
import { LiffPageHeader } from "@/components/liff/LiffPageHeader";
import { LiffDataLoadErrorCard } from "@/components/liff/LiffDataLoadErrorCard";
import {
  LiffSelect,
  type LiffSelectOption,
} from "@/components/liff/LiffSelect";
import { EmptyState } from "@/components/layout/EmptyState";
import {
  useLiff,
  useLiffPermissions,
  useScoreTeamDisplayName,
} from "@/components/liff/LiffProvider";
import {
  LIFF_CACHE_INVALIDATED_EVENT,
  fetchLiffJsonSWR,
  invalidateLiffApiCache,
  peekLiffApiCache,
} from "@/lib/liff/api-cache";
import { openExternalUrlInDefaultBrowser } from "@/lib/liff/external-link";
import { LIFF_WEBVIEW_RESUMED_EVENT } from "@/lib/liff/runtime-recovery";
import {
  buildLineMiniAppTargets,
  getCachedLineMiniAppConfig,
} from "@/lib/line-miniapp";

const LineTextShareModal = dynamic(
  () =>
    import("@/components/liff/LineTextShareModal").then(
      (m) => m.LineTextShareModal
    ),
  { ssr: false }
);
import {
  NOTICE_CATEGORY_SELECT_OPTIONS,
  buildDemoNoticesBundle,
  buildNoticeLineShareText,
  formatJstShortDateTime,
  getNoticeCategoryMeta,
  getNoticeTargetScopeMeta,
  isNoticeEffectivelyPinned,
  isRecipientInTargetScope,
  type NoticeCategory,
  type NoticeDetailItem,
  type NoticeReadStampItem,
  type NoticeRecipientItem,
} from "@/lib/liff/notices-schema";
import type { UpsertNoticeFormPayload } from "@/components/liff/NoticeBoardModals";
import { cn } from "@/lib/utils";

const CreateOrEditNoticeModal = dynamic(
  () =>
    import("@/components/liff/NoticeBoardModals").then(
      (m) => m.CreateOrEditNoticeModal
    ),
  { ssr: false }
);

const NoticeReadStatusModal = dynamic(
  () =>
    import("@/components/liff/NoticeBoardModals").then(
      (m) => m.NoticeReadStatusModal
    ),
  { ssr: false }
);

const PdfCanvasViewer = dynamic(
  () =>
    import("@/components/common/PdfCanvasViewer").then(
      (m) => m.PdfCanvasViewer
    ),
  { ssr: false }
);

interface NoticesApiResponse {
  success: boolean;
  isDemo?: boolean;
  error?: string;
  canPost?: boolean;
  myRecipientKey?: string | null;
  myDisplayName?: string;
  recipients?: NoticeRecipientItem[];
  notices?: NoticeDetailItem[];
}

const CATEGORY_FILTER_OPTIONS: ReadonlyArray<LiffSelectOption> = [
  { value: "all", label: "すべてのカテゴリ" },
  ...NOTICE_CATEGORY_SELECT_OPTIONS,
];

function buildNoticesEndpoint(teamId: string, userName: string): string {
  const qs = new URLSearchParams({ teamId });
  if (userName) qs.set("userName", userName);
  return `/api/liff/notices?${qs.toString()}`;
}

function getTodayIsoLocal(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
    2,
    "0"
  )}-${String(now.getDate()).padStart(2, "0")}`;
}

function resolveAbsoluteAssetUrl(rawUrl: string | null | undefined): string {
  if (!rawUrl) return "";
  const trimmed = rawUrl.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (!trimmed.startsWith("/")) return "";
  const targets = buildLineMiniAppTargets({
    config: getCachedLineMiniAppConfig(),
    subPath: "",
  });
  try {
    const origin = new URL(targets.shareableWebUrl).origin;
    return `${origin}${trimmed}`;
  } catch {
    return `https://iscorecloud.com${trimmed}`;
  }
}

const URL_TOKEN_RE = /(https?:\/\/[^\s<>"']+)/g;

function renderBodyWithSafeLinks(text: string): React.ReactNode {
  const parts = text.split(URL_TOKEN_RE);
  return parts.map((part, idx) => {
    if (/^https?:\/\//i.test(part)) {
      return (
        <button
          key={idx}
          type="button"
          onClick={() => openExternalUrlInDefaultBrowser(part)}
          className="text-primary underline break-all font-bold inline cursor-pointer text-left"
        >
          {part}
        </button>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function applyOptimisticAckToNotice(params: {
  notice: NoticeDetailItem;
  memberKey: string;
  readerName: string;
  nextConfirmed: boolean;
  myRecipientKey: string | null;
  recipients: readonly NoticeRecipientItem[];
}): NoticeDetailItem {
  const {
    notice,
    memberKey,
    readerName,
    nextConfirmed,
    myRecipientKey,
    recipients,
  } = params;
  const nowSec = Math.floor(Date.now() / 1000);
  const nowLabel = formatJstShortDateTime(nowSec);
  const recObj = recipients.find((r) => r.memberKey === memberKey);

  const selectedSet = new Set(notice.targetMemberIds);
  const isTargetMember = recObj
    ? isRecipientInTargetScope(recObj, notice.targetScope, selectedSet) &&
      (!recObj.isOnLeave || notice.targetScope === "selected")
    : false;

  let nextConfirmedList = notice.confirmedRecipients.filter(
    (s) => s.memberKey !== memberKey
  );
  let nextUnconfirmedList = notice.unconfirmedRecipients.filter(
    (u) => u.memberKey !== memberKey
  );
  let nextExtraList = notice.extraConfirmedStamps.filter(
    (e) => e.memberKey !== memberKey
  );

  if (nextConfirmed) {
    const stamp: NoticeReadStampItem = {
      memberKey,
      readerName: recObj?.name || readerName || "メンバー",
      group: recObj?.group || "other",
      roleLabel: recObj?.roleLabel || "メンバー",
      confirmedAtSec: nowSec,
      confirmedAtLabel: nowLabel,
    };
    if (isTargetMember) {
      nextConfirmedList = [stamp, ...nextConfirmedList];
    } else {
      nextExtraList = [stamp, ...nextExtraList];
    }
  } else if (isTargetMember && recObj) {
    nextUnconfirmedList = [...nextUnconfirmedList, recObj];
  }

  const isMe = myRecipientKey === memberKey;
  return {
    ...notice,
    confirmedRecipients: nextConfirmedList,
    unconfirmedRecipients: nextUnconfirmedList,
    extraConfirmedStamps: nextExtraList,
    confirmedCount: nextConfirmedList.length,
    unconfirmedCount: nextUnconfirmedList.length,
    myConfirmed: isMe ? nextConfirmed : notice.myConfirmed,
    myConfirmedAtLabel: isMe
      ? nextConfirmed
        ? nowLabel
        : null
      : notice.myConfirmedAtLabel,
  };
}

function LiffNoticesContent() {
  const searchParams = useSearchParams();
  const focusNoticeId = searchParams.get("id") || "";
  const { currentTeam, profile, isDemo, liff } = useLiff();
  const {
    canEditSchedule,
    canManagePlayers,
    canManageOps,
    canManageTeam,
    canMutate,
    isDemoMode,
  } = useLiffPermissions();
  const { scoreTeamName } = useScoreTeamDisplayName("チーム");

  const callerName = useMemo(() => {
    if (profile?.displayName) return profile.displayName;
    if (typeof window !== "undefined") {
      return localStorage.getItem("iscore_user_name") || "";
    }
    return "";
  }, [profile?.displayName]);

  const effectiveTeamId = useMemo(() => {
    if (currentTeam?.id) return currentTeam.id;
    if (typeof window !== "undefined") {
      return localStorage.getItem("iscore_selectedTeamId") || "demo-team";
    }
    return "demo-team";
  }, [currentTeam?.id]);

  const initialCache = useMemo(() => {
    if (typeof window === "undefined") return null;
    return peekLiffApiCache<NoticesApiResponse>(
      buildNoticesEndpoint(effectiveTeamId, callerName)
    );
  }, [callerName, effectiveTeamId]);

  const [notices, setNotices] = useState<NoticeDetailItem[]>(
    () => initialCache?.notices ?? []
  );
  const [recipients, setRecipients] = useState<NoticeRecipientItem[]>(
    () => initialCache?.recipients ?? []
  );
  const [myRecipientKey, setMyRecipientKey] = useState<string | null>(
    () => initialCache?.myRecipientKey ?? null
  );
  const [myDisplayName, setMyDisplayName] = useState<string>(
    () => initialCache?.myDisplayName || callerName || "メンバー"
  );
  const [serverCanPost, setServerCanPost] = useState<boolean>(
    () => Boolean(initialCache?.canPost)
  );
  const [isLoading, setIsLoading] = useState<boolean>(() => !initialCache);
  const [loadError, setLoadError] = useState<boolean>(false);

  const [statusFilter, setStatusFilter] = useState<
    "all" | "pinned" | "unconfirmed"
  >("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);

  const [isEditorOpen, setIsEditorOpen] = useState<boolean>(false);
  const [editingNotice, setEditingNotice] = useState<NoticeDetailItem | null>(
    null
  );
  const [statusModalNoticeId, setStatusModalNoticeId] = useState<string | null>(
    null
  );
  const [busyAckId, setBusyAckId] = useState<string | null>(null);
  const [busyProxyKey, setBusyProxyKey] = useState<string | null>(null);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [previewPdf, setPreviewPdf] = useState<{
    url: string;
    name: string;
  } | null>(null);
  const [mounted, setMounted] = useState(false);

  const hasDataRef = useRef<boolean>(Boolean(initialCache));
  const prevTeamIdRef = useRef<string>(effectiveTeamId);
  const scrolledFocusIdRef = useRef<string>("");

  useEffect(() => {
    setMounted(true);
  }, []);

  const canPost =
    isDemo ||
    isDemoMode ||
    serverCanPost ||
    canManageTeam ||
    canManageOps ||
    canManagePlayers ||
    canEditSchedule;

  const canStamp = isDemo || isDemoMode || canMutate || canPost;

  const applyPayload = useCallback(
    (data: NoticesApiResponse) => {
      if (!data || data.success === false) {
        if (!hasDataRef.current) setLoadError(true);
        setIsLoading(false);
        return;
      }
      setLoadError(false);
      setNotices(Array.isArray(data.notices) ? data.notices : []);
      setRecipients(Array.isArray(data.recipients) ? data.recipients : []);
      setMyRecipientKey(data.myRecipientKey ?? null);
      if (data.myDisplayName) setMyDisplayName(data.myDisplayName);
      if (typeof data.canPost === "boolean") setServerCanPost(data.canPost);
      hasDataRef.current = true;
      setIsLoading(false);
    },
    []
  );

  const loadNotices = useCallback(
    async (forceRefresh = false) => {
      if (!effectiveTeamId) return;
      if (effectiveTeamId === "demo-team" || isDemo) {
        const demo = buildDemoNoticesBundle(getTodayIsoLocal());
        setNotices((prev) => (prev.length > 0 && !forceRefresh ? prev : demo.notices));
        setRecipients(demo.recipients);
        setMyRecipientKey(demo.myRecipientKey);
        setMyDisplayName(demo.myDisplayName);
        setServerCanPost(true);
        hasDataRef.current = true;
        setLoadError(false);
        setIsLoading(false);
        return;
      }

      const endpoint = buildNoticesEndpoint(effectiveTeamId, callerName);
      const cached = !forceRefresh
        ? peekLiffApiCache<NoticesApiResponse>(endpoint)
        : null;
      if (cached && cached.success !== false) {
        applyPayload(cached);
      } else if (!hasDataRef.current) {
        setIsLoading(true);
      }

      try {
        const fresh = await fetchLiffJsonSWR<NoticesApiResponse>(endpoint, {
          forceRefresh,
          onRevalidate: (revalidated) => applyPayload(revalidated),
        });
        applyPayload(fresh);
      } catch (err) {
        console.error("[LiffNoticesPage] load error:", err);
        if (!hasDataRef.current) {
          setLoadError(true);
        }
        setIsLoading(false);
      }
    },
    [applyPayload, callerName, effectiveTeamId, isDemo]
  );

  useEffect(() => {
    if (prevTeamIdRef.current !== effectiveTeamId) {
      prevTeamIdRef.current = effectiveTeamId;
      const nextCached = peekLiffApiCache<NoticesApiResponse>(
        buildNoticesEndpoint(effectiveTeamId, callerName)
      );
      if (!nextCached) {
        setNotices([]);
        setRecipients([]);
        setMyRecipientKey(null);
        hasDataRef.current = false;
        setLoadError(false);
      }
    }
    void loadNotices(false);
  }, [callerName, effectiveTeamId, loadNotices]);

  useEffect(() => {
    const onRefresh = () => {
      if (effectiveTeamId !== "demo-team" && !isDemo) {
        void loadNotices(true);
      }
    };
    window.addEventListener(LIFF_CACHE_INVALIDATED_EVENT, onRefresh);
    window.addEventListener(LIFF_WEBVIEW_RESUMED_EVENT, onRefresh);
    window.addEventListener("online", onRefresh);
    return () => {
      window.removeEventListener(LIFF_CACHE_INVALIDATED_EVENT, onRefresh);
      window.removeEventListener(LIFF_WEBVIEW_RESUMED_EVENT, onRefresh);
      window.removeEventListener("online", onRefresh);
    };
  }, [effectiveTeamId, isDemo, loadNotices]);

  // ?id=... 指定で遷移してきた場合は該当カードへ自動スクロール
  useEffect(() => {
    if (!focusNoticeId || notices.length === 0) return;
    if (scrolledFocusIdRef.current === focusNoticeId) return;
    const el = document.getElementById(`notice-card-${focusNoticeId}`);
    if (el) {
      scrolledFocusIdRef.current = focusNoticeId;
      requestAnimationFrame(() => {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }, [focusNoticeId, notices]);

  const pinnedCount = useMemo(
    () => notices.filter((n) => n.isEffectivelyPinned).length,
    [notices]
  );

  const myUnconfirmedCount = useMemo(
    () =>
      notices.filter(
        (n) => n.requireAck && n.isMyTarget && !n.myConfirmed
      ).length,
    [notices]
  );

  const filteredNotices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return notices.filter((n) => {
      if (statusFilter === "pinned" && !n.isEffectivelyPinned) return false;
      if (
        statusFilter === "unconfirmed" &&
        (!n.requireAck || !n.isMyTarget || n.myConfirmed)
      ) {
        return false;
      }
      if (categoryFilter !== "all" && n.category !== categoryFilter) {
        return false;
      }
      if (q) {
        const hay = `${n.title} ${n.content} ${n.categoryLabel} ${
          n.createdByName || ""
        }`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [categoryFilter, notices, searchQuery, statusFilter]);

  const activeStatusModalNotice = useMemo(
    () => notices.find((n) => n.id === statusModalNoticeId) || null,
    [notices, statusModalNoticeId]
  );

  // 1タップ「確認しました」処理（0ms楽観的更新）
  const handleToggleSelfAck = async (notice: NoticeDetailItem) => {
    if (!canStamp || busyAckId === notice.id) return;
    const nextConfirmed = !notice.myConfirmed;
    const selfKey = myRecipientKey || "self-member";

    const prevSnapshot = notices;
    setNotices((curr) =>
      curr.map((item) =>
        item.id === notice.id
          ? applyOptimisticAckToNotice({
              notice: item,
              memberKey: selfKey,
              readerName: myDisplayName || callerName || "メンバー",
              nextConfirmed,
              myRecipientKey: selfKey,
              recipients,
            })
          : item
      )
    );
    if (!myRecipientKey) setMyRecipientKey(selfKey);

    if (effectiveTeamId === "demo-team" || isDemo) {
      toast.success(
        nextConfirmed ? "「確認しました」を記録しました！" : "確認スタンプを取り消しました"
      );
      return;
    }

    setBusyAckId(notice.id);
    try {
      const res = await fetch(
        `/api/liff/notices/${encodeURIComponent(notice.id)}/ack`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId: effectiveTeamId,
            confirmed: nextConfirmed,
            userName: callerName,
          }),
        }
      );
      const data = (await res.json()) as { success: boolean; error?: string };
      if (!res.ok || !data.success) {
        throw new Error(data.error || "確認スタンプの保存に失敗しました");
      }
      invalidateLiffApiCache();
      toast.success(
        nextConfirmed ? "「確認しました」を記録しました！" : "確認スタンプを取り消しました"
      );
      void loadNotices(true);
    } catch (err) {
      setNotices(prevSnapshot);
      toast.error(
        err instanceof Error ? err.message : "確認スタンプの保存に失敗しました"
      );
    } finally {
      setBusyAckId(null);
    }
  };

  // 管理者による既読モーダル内の代理チェック・解除
  const handleProxyToggleAck = async (
    noticeId: string,
    memberKey: string,
    readerName: string,
    nextConfirmed: boolean
  ) => {
    const prevSnapshot = notices;
    setNotices((curr) =>
      curr.map((item) =>
        item.id === noticeId
          ? applyOptimisticAckToNotice({
              notice: item,
              memberKey,
              readerName,
              nextConfirmed,
              myRecipientKey,
              recipients,
            })
          : item
      )
    );

    if (effectiveTeamId === "demo-team" || isDemo) {
      toast.success(
        nextConfirmed ? `${readerName} さんを確認済みにしました` : "確認済みを解除しました"
      );
      return;
    }

    setBusyProxyKey(memberKey);
    try {
      const res = await fetch(
        `/api/liff/notices/${encodeURIComponent(noticeId)}/ack`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId: effectiveTeamId,
            confirmed: nextConfirmed,
            targetMemberKey: memberKey,
            targetReaderName: readerName,
            userName: callerName,
          }),
        }
      );
      const data = (await res.json()) as { success: boolean; error?: string };
      if (!res.ok || !data.success) {
        throw new Error(data.error || "更新に失敗しました");
      }
      invalidateLiffApiCache();
      void loadNotices(true);
    } catch (err) {
      setNotices(prevSnapshot);
      toast.error(err instanceof Error ? err.message : "更新に失敗しました");
    } finally {
      setBusyProxyKey(null);
    }
  };

  // 1タップ ピン留め切替（指導者・管理者）
  const handleQuickTogglePin = async (notice: NoticeDetailItem) => {
    if (!canPost) return;
    const nextPinned = !notice.isEffectivelyPinned;
    const todayKey = getTodayIsoLocal();

    const prevSnapshot = notices;
    setNotices((curr) => {
      const updated = curr.map((item) =>
        item.id === notice.id
          ? {
              ...item,
              isPinned: nextPinned,
              pinUntilDate: nextPinned ? null : null,
              isEffectivelyPinned: isNoticeEffectivelyPinned(
                nextPinned,
                null,
                todayKey
              ),
            }
          : item
      );
      return [...updated].sort((a, b) => {
        if (a.isEffectivelyPinned !== b.isEffectivelyPinned) {
          return a.isEffectivelyPinned ? -1 : 1;
        }
        return b.createdAtSec - a.createdAtSec;
      });
    });

    if (effectiveTeamId === "demo-team" || isDemo) {
      toast.success(
        nextPinned ? "ホーム上部にピン留めしました📌" : "ピン留めを解除しました"
      );
      return;
    }

    try {
      const res = await fetch(
        `/api/liff/notices/${encodeURIComponent(notice.id)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamId: effectiveTeamId,
            isPinned: nextPinned,
            pinUntilDate: null,
          }),
        }
      );
      const data = (await res.json()) as { success: boolean; error?: string };
      if (!res.ok || !data.success) {
        throw new Error(data.error || "ピン留めの更新に失敗しました");
      }
      invalidateLiffApiCache();
      toast.success(
        nextPinned ? "ホーム上部にピン留めしました📌" : "ピン留めを解除しました"
      );
      void loadNotices(true);
    } catch (err) {
      setNotices(prevSnapshot);
      toast.error(
        err instanceof Error ? err.message : "ピン留めの更新に失敗しました"
      );
    }
  };

  // 投稿・編集保存
  const handleUpsertNotice = async (payload: UpsertNoticeFormPayload) => {
    const todayKey = getTodayIsoLocal();

    if (effectiveTeamId === "demo-team" || isDemo) {
      const catMeta = getNoticeCategoryMeta(payload.category);
      const scopeMeta = getNoticeTargetScopeMeta(payload.targetScope);
      const nowSec = Math.floor(Date.now() / 1000);
      const selectedSet = new Set(payload.targetMemberIds);
      const targetRecs = recipients.filter(
        (r) =>
          isRecipientInTargetScope(r, payload.targetScope, selectedSet) &&
          (!r.isOnLeave || payload.targetScope === "selected")
      );

      if (editingNotice) {
        setNotices((curr) =>
          curr
            .map((item) =>
              item.id === editingNotice.id
                ? {
                    ...item,
                    title: payload.title,
                    content: payload.content,
                    category: payload.category,
                    categoryLabel: catMeta.label,
                    categoryShortLabel: catMeta.shortLabel,
                    categoryIcon: catMeta.icon,
                    isPinned: payload.isPinned,
                    pinUntilDate: payload.pinUntilDate,
                    isEffectivelyPinned: isNoticeEffectivelyPinned(
                      payload.isPinned,
                      payload.pinUntilDate,
                      todayKey
                    ),
                    targetScope: payload.targetScope,
                    targetScopeLabel: scopeMeta.label,
                    targetScopeShortLabel: scopeMeta.shortLabel,
                    targetMemberIds: payload.targetMemberIds,
                    requireAck: payload.requireAck,
                    imageUrl: payload.imageUrl,
                    pdfUrl: payload.pdfUrl,
                    pdfName: payload.pdfName,
                    updatedAtSec: nowSec,
                  }
                : item
            )
            .sort((a, b) => {
              if (a.isEffectivelyPinned !== b.isEffectivelyPinned) {
                return a.isEffectivelyPinned ? -1 : 1;
              }
              return b.createdAtSec - a.createdAtSec;
            })
        );
        toast.success("お知らせを更新しました（体験デモ）");
      } else {
        const newNotice: NoticeDetailItem = {
          id: `demo-notice-${Date.now()}`,
          teamId: "demo-team",
          title: payload.title,
          content: payload.content,
          category: payload.category,
          categoryLabel: catMeta.label,
          categoryShortLabel: catMeta.shortLabel,
          categoryIcon: catMeta.icon,
          isPinned: payload.isPinned,
          pinUntilDate: payload.pinUntilDate,
          isEffectivelyPinned: isNoticeEffectivelyPinned(
            payload.isPinned,
            payload.pinUntilDate,
            todayKey
          ),
          targetScope: payload.targetScope,
          targetScopeLabel: scopeMeta.label,
          targetScopeShortLabel: scopeMeta.shortLabel,
          targetMemberIds: payload.targetMemberIds,
          requireAck: payload.requireAck,
          imageUrl: payload.imageUrl,
          pdfUrl: payload.pdfUrl,
          pdfName: payload.pdfName,
          createdByUserId: "demo-user",
          createdByName: myDisplayName || "指導者",
          createdAtSec: nowSec,
          updatedAtSec: nowSec,
          createdAtLabel: formatJstShortDateTime(nowSec),
          isMyTarget: true,
          myConfirmed: false,
          myConfirmedAtLabel: null,
          targetCount: targetRecs.length,
          confirmedCount: 0,
          unconfirmedCount: targetRecs.length,
          confirmedRecipients: [],
          unconfirmedRecipients: targetRecs,
          extraConfirmedStamps: [],
        };
        setNotices((curr) =>
          [newNotice, ...curr].sort((a, b) => {
            if (a.isEffectivelyPinned !== b.isEffectivelyPinned) {
              return a.isEffectivelyPinned ? -1 : 1;
            }
            return b.createdAtSec - a.createdAtSec;
          })
        );
        toast.success("お知らせを投稿しました！（体験デモ）");
      }
      setIsEditorOpen(false);
      setEditingNotice(null);
      return;
    }

    const url = editingNotice
      ? `/api/liff/notices/${encodeURIComponent(editingNotice.id)}`
      : "/api/liff/notices";
    const method = editingNotice ? "PUT" : "POST";

    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        teamId: effectiveTeamId,
        ...payload,
        authorName: callerName || myDisplayName,
      }),
    });
    const data = (await res.json()) as { success: boolean; error?: string };
    if (!res.ok || !data.success) {
      throw new Error(data.error || "お知らせの保存に失敗しました");
    }

    invalidateLiffApiCache();
    setIsEditorOpen(false);
    setEditingNotice(null);
    toast.success(
      editingNotice ? "お知らせを更新しました" : "お知らせを投稿しました！"
    );
    await loadNotices(true);
  };

  // 削除
  const handleDeleteNotice = async (noticeId: string) => {
    if (effectiveTeamId === "demo-team" || isDemo) {
      setNotices((curr) => curr.filter((n) => n.id !== noticeId));
      setIsEditorOpen(false);
      setEditingNotice(null);
      toast.success("お知らせを削除しました（体験デモ）");
      return;
    }

    const res = await fetch(
      `/api/liff/notices/${encodeURIComponent(
        noticeId
      )}?teamId=${encodeURIComponent(effectiveTeamId)}`,
      { method: "DELETE" }
    );
    const data = (await res.json()) as { success: boolean; error?: string };
    if (!res.ok || !data.success) {
      throw new Error(data.error || "お知らせの削除に失敗しました");
    }
    invalidateLiffApiCache();
    setIsEditorOpen(false);
    setEditingNotice(null);
    toast.success("お知らせを削除しました");
    await loadNotices(true);
  };

  const [sharingNotice, setSharingNotice] = useState<NoticeDetailItem | null>(
    null
  );

  useEffect(() => {
    setSharingNotice(null);
  }, [effectiveTeamId]);

  const sharingNoticeText = useMemo(() => {
    if (!sharingNotice) return "";
    const targets = buildLineMiniAppTargets({
      config: getCachedLineMiniAppConfig(),
      subPath: "/notices",
    });
    return buildNoticeLineShareText(sharingNotice, {
      teamName: scoreTeamName,
      appUrl: targets.qrTargetUrl,
    });
  }, [sharingNotice, scoreTeamName]);

  const hasActiveSearchFilter =
    categoryFilter !== "all" || searchQuery.trim().length > 0;
  const activeCategoryLabel = useMemo(() => {
    if (categoryFilter === "all") return null;
    const meta = getNoticeCategoryMeta(categoryFilter);
    return `${meta.icon} ${meta.shortLabel}`;
  }, [categoryFilter]);

  return (
    <div className="flex flex-col flex-1">
      <LiffHeader
        shareData={{
          title: `${scoreTeamName} お知らせ・回覧板`,
          text: "重要連絡・配布PDF・1タップ既読確認はこちらから！",
        }}
      />

      <div className="p-4 space-y-3.5">
        <LiffPageHeader
          title="お知らせ・回覧板"
          subtitle="重要連絡のピン留め・資料添付・1タップ既読スタンプ"
          icon={<BellRing className="w-5 h-5 text-amber-500" />}
          shareData={{
            title: `${scoreTeamName} お知らせ・回覧板`,
            text: "チームの回覧板・重要連絡を確認できます",
          }}
          rightElement={
            canPost ? (
              <button
                type="button"
                onClick={() => {
                  setEditingNotice(null);
                  setIsEditorOpen(true);
                }}
                className="min-h-[42px] px-4 rounded-xl bg-primary hover:bg-primary/90 active:scale-[0.98] text-primary-foreground text-xs sm:text-sm font-black flex items-center gap-1.5 shadow-xs cursor-pointer shrink-0 transition-transform"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>新規投稿</span>
              </button>
            ) : undefined
          }
        />

        {/* 未確認アラートバナー（本人が未確認の回覧板がある場合のみ表示） */}
        {myUnconfirmedCount > 0 && (
          <div className="rounded-2xl border-2 border-primary/45 bg-card p-3 shadow-xs flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-10 h-10 rounded-xl bg-primary text-primary-foreground flex items-center justify-center shrink-0">
                <BellRing className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-black text-foreground leading-tight">
                  未確認の回覧板が{" "}
                  <span className="text-primary tabular-nums">
                    {myUnconfirmedCount}件
                  </span>{" "}
                  あります
                </p>
                <p className="text-[11px] font-bold text-muted-foreground mt-0.5">
                  内容を確認して下の「確認しました」をタップ
                </p>
              </div>
            </div>

            {statusFilter !== "unconfirmed" ? (
              <button
                type="button"
                onClick={() => setStatusFilter("unconfirmed")}
                className="min-h-[42px] px-3.5 rounded-xl bg-primary hover:bg-primary/90 active:scale-[0.98] text-primary-foreground text-xs font-black shrink-0 cursor-pointer transition-transform"
              >
                未確認を見る
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStatusFilter("all")}
                className="min-h-[42px] px-3 rounded-xl border border-border bg-muted/60 hover:bg-muted text-foreground text-xs font-black shrink-0 cursor-pointer"
              >
                すべて表示
              </button>
            )}
          </div>
        )}

        {/* フィルター ＆ 折りたたみ検索バー（A-3 ソリッドカード） */}
        <section className="rounded-2xl border border-border bg-card p-2.5 shadow-xs space-y-2">
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-muted border border-border">
            <button
              type="button"
              onClick={() => setStatusFilter("all")}
              className={cn(
                "min-h-[44px] px-2 rounded-lg text-xs font-black flex items-center justify-center gap-1 transition-colors cursor-pointer",
                statusFilter === "all"
                  ? "bg-card text-foreground shadow-xs border border-border/60"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <span>すべて</span>
              <span className="text-[11px] tabular-nums opacity-80">
                ({notices.length})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter("unconfirmed")}
              className={cn(
                "min-h-[44px] px-2 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 transition-colors cursor-pointer",
                statusFilter === "unconfirmed"
                  ? "bg-card text-primary shadow-xs border border-primary/35"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <span>未確認</span>
              <span
                className={cn(
                  "min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-black tabular-nums inline-flex items-center justify-center",
                  myUnconfirmedCount > 0
                    ? "bg-rose-600 text-white"
                    : "bg-muted-foreground/15 text-muted-foreground"
                )}
              >
                {myUnconfirmedCount}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter("pinned")}
              className={cn(
                "min-h-[44px] px-2 rounded-lg text-xs font-black flex items-center justify-center gap-1 transition-colors cursor-pointer",
                statusFilter === "pinned"
                  ? "bg-card text-rose-600 dark:text-rose-400 shadow-xs border border-rose-500/35"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Pin className="w-3.5 h-3.5 shrink-0" />
              <span>重要</span>
              <span className="text-[11px] tabular-nums opacity-80">
                ({pinnedCount})
              </span>
            </button>
          </div>

          {/* カテゴリ・キーワード絞り込みトグル */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsSearchOpen((prev) => !prev)}
              aria-expanded={isSearchOpen}
              className={cn(
                "flex-1 min-h-[42px] px-3 rounded-xl border text-xs font-black flex items-center justify-between gap-2 transition-colors cursor-pointer",
                isSearchOpen || hasActiveSearchFilter
                  ? "border-amber-500/50 bg-amber-500/8 text-foreground"
                  : "border-border bg-muted/40 hover:bg-muted text-muted-foreground"
              )}
            >
              <span className="flex items-center gap-2 min-w-0">
                <SlidersHorizontal className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span className="truncate">
                  {hasActiveSearchFilter
                    ? [
                        activeCategoryLabel,
                        searchQuery.trim() ? `「${searchQuery.trim()}」` : null,
                      ]
                        .filter(Boolean)
                        .join(" / ")
                    : "カテゴリ・キーワードで絞り込む"}
                </span>
              </span>
              <ChevronDown
                className={cn(
                  "w-4 h-4 shrink-0 transition-transform",
                  isSearchOpen && "rotate-180"
                )}
              />
            </button>

            {hasActiveSearchFilter && (
              <button
                type="button"
                onClick={() => {
                  setCategoryFilter("all");
                  setSearchQuery("");
                }}
                className="min-h-[42px] px-3 rounded-xl border border-border bg-card hover:bg-muted text-xs font-black text-muted-foreground hover:text-foreground inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>解除</span>
              </button>
            )}
          </div>

          {isSearchOpen && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              <LiffSelect
                value={categoryFilter}
                onChange={(val) => setCategoryFilter(val)}
                options={CATEGORY_FILTER_OPTIONS}
                title="カテゴリで絞り込み"
                accent="amber"
                size="md"
                className="w-full"
              />
              <div className="relative">
                <Search className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="キーワードでお知らせを検索..."
                  className="w-full h-11 pl-10 pr-10 rounded-xl border border-border bg-background text-sm font-bold text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="w-9 h-9 rounded-lg absolute right-1 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground flex items-center justify-center cursor-pointer"
                    aria-label="検索条件をクリア"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          )}
        </section>

        {/* エラー状態 */}
        {loadError && notices.length === 0 ? (
          <LiffDataLoadErrorCard
            title="お知らせの読み込みに失敗しました"
            onRetry={() => void loadNotices(true)}
          />
        ) : isLoading && notices.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card p-10 flex flex-col items-center justify-center gap-2 shadow-xs">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
            <p className="text-xs font-bold text-muted-foreground">
              お知らせを読み込んでいます...
            </p>
          </div>
        ) : filteredNotices.length === 0 ? (
          <EmptyState
            icon={BellRing}
            title={
              notices.length === 0
                ? "お知らせはまだありません"
                : statusFilter === "unconfirmed" && myUnconfirmedCount === 0
                ? "未確認の回覧板はありません"
                : "条件に一致するお知らせがありません"
            }
            description={
              notices.length === 0
                ? "指導者・管理者から連絡や回覧板を投稿できます"
                : statusFilter === "unconfirmed" && myUnconfirmedCount === 0
                ? "対象の回覧板はすべて確認済みです！"
                : "フィルターまたは検索ワードを変更してください"
            }
            action={
              notices.length === 0 && canPost ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditingNotice(null);
                    setIsEditorOpen(true);
                  }}
                  className="min-h-[48px] px-5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-black inline-flex items-center gap-2 shadow-xs cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>最初のお知らせを投稿する</span>
                </button>
              ) : notices.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter("all");
                    setCategoryFilter("all");
                    setSearchQuery("");
                  }}
                  className="min-h-[46px] px-5 rounded-xl border border-border bg-card hover:bg-muted text-sm font-black text-foreground cursor-pointer"
                >
                  すべてのお知らせを表示
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-4">
            {filteredNotices.map((notice) => {
              const catMeta = getNoticeCategoryMeta(notice.category);
              const isHighlighted = focusNoticeId === notice.id;
              const isNeedsMyAck =
                notice.requireAck && notice.isMyTarget && !notice.myConfirmed;
              const isMyConfirmedAck =
                notice.requireAck && notice.isMyTarget && notice.myConfirmed;
              const progressPct =
                notice.targetCount > 0
                  ? Math.min(
                      100,
                      Math.round(
                        (notice.confirmedCount / notice.targetCount) * 100
                      )
                    )
                  : 100;
              const isStampBusy = busyAckId === notice.id;

              return (
                <article
                  key={notice.id}
                  id={`notice-card-${notice.id}`}
                  className={cn(
                    "rounded-2xl border bg-card shadow-xs overflow-hidden scroll-mt-16",
                    isHighlighted
                      ? "border-primary ring-2 ring-primary/35"
                      : isNeedsMyAck
                      ? notice.isEffectivelyPinned
                        ? "border-rose-500/70 ring-1 ring-rose-500/20"
                        : "border-primary/65 ring-1 ring-primary/15"
                      : "border-border"
                  )}
                >
                  {/* A-3 上帯ダークキャップ（視認情報に特化してスッキリ配置） */}
                  <div
                    className={cn(
                      "px-4 py-2.5 bg-[#0f172a] text-slate-50 border-b-[3px] flex items-center justify-between gap-2 flex-wrap",
                      notice.isEffectivelyPinned
                        ? "border-rose-500"
                        : catMeta.capBorderClass
                    )}
                  >
                    <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                      {notice.isEffectivelyPinned && (
                        <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10.5px] font-black inline-flex items-center gap-1 shrink-0">
                          <Pin className="w-3 h-3" />
                          <span>重要</span>
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-slate-100 text-[11px] font-black shrink-0">
                        {catMeta.icon} {catMeta.shortLabel}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-800/80 text-slate-300 text-[10.5px] font-bold shrink-0">
                        対象：{notice.targetScopeShortLabel}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 ml-auto">
                      {isNeedsMyAck && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10.5px] font-black inline-flex items-center gap-1 shrink-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-rose-600" />
                          <span>要確認</span>
                        </span>
                      )}
                      {isMyConfirmedAck && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10.5px] font-black inline-flex items-center gap-1 shrink-0">
                          <Check className="w-3 h-3" />
                          <span>確認済</span>
                        </span>
                      )}
                      {notice.createdAtLabel && (
                        <span className="text-[11px] font-bold text-slate-300 tabular-nums">
                          {notice.createdAtLabel}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* カード本体 */}
                  <div className="p-4 space-y-4 bg-card">
                    {/* タイトル ＆ 投稿者 */}
                    <div className="space-y-1.5">
                      <h3 className="text-[16px] sm:text-[17px] font-black text-foreground leading-snug">
                        {notice.title}
                      </h3>
                      {(notice.createdByName ||
                        (notice.isEffectivelyPinned && notice.pinUntilDate)) && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-bold text-muted-foreground">
                          {notice.createdByName && (
                            <span>投稿：{notice.createdByName}</span>
                          )}
                          {notice.isEffectivelyPinned && notice.pinUntilDate && (
                            <span className="text-rose-600 dark:text-rose-400">
                              ピン留め期限：{notice.pinUntilDate}まで
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* 本文（屋外でも読みやすいサイズ＆行間） */}
                    <div className="text-[14.5px] font-medium text-foreground whitespace-pre-wrap leading-[1.75] break-words">
                      {renderBodyWithSafeLinks(notice.content)}
                    </div>

                    {/* 添付画像表示 */}
                    {notice.imageUrl && (
                      <div className="rounded-xl border border-border overflow-hidden bg-muted/30">
                        <button
                          type="button"
                          onClick={() => setPreviewImageUrl(notice.imageUrl)}
                          className="w-full block relative group cursor-pointer"
                        >
                          <img
                            src={notice.imageUrl}
                            alt={notice.title}
                            loading="lazy"
                            className="w-full max-h-72 object-contain bg-slate-950/5 dark:bg-slate-950/40"
                          />
                          <span className="min-h-[34px] px-3 py-1 rounded-xl bg-[#0f172a] text-white text-xs font-black inline-flex items-center gap-1.5 absolute bottom-2.5 right-2.5 shadow-sm">
                            <Eye className="w-3.5 h-3.5" />
                            <span>タップで拡大</span>
                          </span>
                        </button>
                      </div>
                    )}

                    {/* 添付PDF表示（スマホで確実に押せる44px 2列ボタン） */}
                    {notice.pdfUrl && (
                      <div className="p-3.5 rounded-xl border border-amber-500/40 bg-amber-500/8 space-y-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-10 h-10 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center shrink-0">
                            <FileText className="w-5 h-5" />
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs sm:text-sm font-black text-foreground break-all line-clamp-2">
                              {notice.pdfName || "添付資料.pdf"}
                            </p>
                            <p className="text-[11px] font-bold text-muted-foreground">
                              PDF添付資料
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewPdf({
                                url: notice.pdfUrl!,
                                name: notice.pdfName || "添付資料.pdf",
                              })
                            }
                            className="min-h-[44px] px-3 rounded-xl bg-[#0f172a] hover:bg-slate-800 active:scale-[0.98] text-white text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer transition-transform"
                          >
                            <Eye className="w-4 h-4 shrink-0" />
                            <span>アプリ内表示</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openExternalUrlInDefaultBrowser(
                                resolveAbsoluteAssetUrl(notice.pdfUrl)
                              )
                            }
                            className="min-h-[44px] px-3 rounded-xl border border-border bg-card hover:bg-muted active:scale-[0.98] text-foreground text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer transition-transform"
                          >
                            <ExternalLink className="w-4 h-4 shrink-0" />
                            <span>ブラウザで開く</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* 1タップ「確認しました」大型CTA ＆ 統合確認状況パネル */}
                    {notice.requireAck && (
                      <div className="rounded-2xl border border-border bg-muted/40 p-3 space-y-2.5">
                        {notice.isMyTarget ? (
                          notice.myConfirmed ? (
                            /* 確認済み：誤タップ取消を防ぐ安心デザイン＋独立「取消」ボタン */
                            <div className="w-full min-h-[56px] px-4 py-3 rounded-xl border-2 border-emerald-600/45 bg-emerald-600/10 flex items-center justify-between gap-3">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="w-8 h-8 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                                  {isStampBusy ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                  ) : (
                                    <Check className="w-4 h-4 stroke-[3]" />
                                  )}
                                </span>
                                <div className="min-w-0">
                                  <p className="text-sm font-black text-emerald-800 dark:text-emerald-300 leading-tight">
                                    確認しました（既読済）
                                  </p>
                                  {notice.myConfirmedAtLabel && (
                                    <p className="text-[11px] font-bold text-emerald-700/85 dark:text-emerald-300/85 tabular-nums mt-0.5">
                                      {notice.myConfirmedAtLabel} に確認
                                    </p>
                                  )}
                                </div>
                              </div>

                              <button
                                type="button"
                                disabled={!canStamp || isStampBusy}
                                onClick={() => void handleToggleSelfAck(notice)}
                                className="min-h-[40px] px-3 rounded-xl border border-emerald-600/35 bg-card hover:bg-emerald-600/10 active:scale-[0.97] text-xs font-black text-emerald-800 dark:text-emerald-300 inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-55 transition-transform"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>取消</span>
                              </button>
                            </div>
                          ) : (
                            /* 未確認：絶対に押し間違えない特大 54px プライマリボタン */
                            <button
                              type="button"
                              disabled={!canStamp || isStampBusy}
                              onClick={() => void handleToggleSelfAck(notice)}
                              className="w-full min-h-[54px] px-5 py-3.5 rounded-xl bg-primary hover:bg-primary/90 active:scale-[0.98] text-primary-foreground text-[15px] font-black flex items-center justify-center gap-2.5 shadow-sm transition-all cursor-pointer disabled:opacity-55"
                            >
                              {isStampBusy ? (
                                <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                              ) : (
                                <ThumbsUp className="w-5 h-5 shrink-0" />
                              )}
                              <span>確認しました</span>
                            </button>
                          )
                        ) : (
                          <div className="w-full min-h-[46px] px-4 py-2.5 rounded-xl border border-border bg-card text-muted-foreground text-xs font-black flex items-center justify-center gap-1.5">
                            <span>対象外のお知らせ（閲覧のみ）</span>
                          </div>
                        )}

                        {/* 確認状況（既読・未確認一覧への統合カードボタン） */}
                        <button
                          type="button"
                          onClick={() => setStatusModalNoticeId(notice.id)}
                          className="w-full min-h-[60px] p-3.5 rounded-xl border border-border bg-card hover:bg-muted/60 active:scale-[0.99] transition-all text-left space-y-2 cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-2 text-xs font-black text-foreground min-w-0">
                              <Users className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                              <span className="truncate">既読・未確認メンバー</span>
                            </span>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-xs font-black text-foreground tabular-nums">
                                {notice.confirmedCount}/{notice.targetCount}名
                              </span>
                              {notice.unconfirmedCount > 0 ? (
                                <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/35 text-amber-800 dark:text-amber-300 text-[10.5px] font-black tabular-nums">
                                  未確認 {notice.unconfirmedCount}
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full bg-emerald-600/15 border border-emerald-600/35 text-emerald-700 dark:text-emerald-300 text-[10.5px] font-black">
                                  全員確認済
                                </span>
                              )}
                              <ChevronRight className="w-4 h-4 text-muted-foreground" />
                            </div>
                          </div>

                          <div className="h-2.5 w-full rounded-full bg-muted border border-border overflow-hidden">
                            <div
                              className="h-full bg-emerald-600 transition-all duration-300"
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                        </button>
                      </div>
                    )}

                    {/* 下部アクションバー（管理者：ピン留め・編集 / 全員：LINE共有・コピー すべて 44px以上） */}
                    <div className="pt-3 border-t border-border flex flex-wrap items-center gap-2">
                      {canPost && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleQuickTogglePin(notice)}
                            className={cn(
                              "min-h-[44px] px-3.5 rounded-xl border text-xs font-black inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer",
                              notice.isEffectivelyPinned
                                ? "bg-rose-600/12 border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-600/18"
                                : "bg-muted/45 border-border text-foreground hover:bg-muted"
                            )}
                          >
                            <Pin className="w-4 h-4 shrink-0" />
                            <span>
                              {notice.isEffectivelyPinned ? "ピン留め中" : "ピン留め"}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setEditingNotice(notice);
                              setIsEditorOpen(true);
                            }}
                            className="min-h-[44px] px-3.5 rounded-xl border border-border bg-muted/45 hover:bg-muted text-foreground text-xs font-black inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer"
                          >
                            <Pencil className="w-4 h-4 shrink-0" />
                            <span>編集</span>
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => setSharingNotice(notice)}
                        className="flex-1 sm:flex-none sm:ml-auto min-h-[44px] px-4 rounded-xl bg-[#06C755] hover:bg-[#05b34c] text-white text-xs sm:text-sm font-black inline-flex items-center justify-center gap-1.5 shadow-2xs active:scale-[0.98] transition-all cursor-pointer"
                      >
                        <Send className="w-4 h-4 shrink-0" />
                        <span>LINE共有・コピー</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* ボトムナビ干渉防止スペーサー */}
        <div
          className="h-8 w-full shrink-0 pointer-events-none select-none"
          aria-hidden="true"
        />
      </div>

      {/* 投稿・編集モーダル */}
      {isEditorOpen && (
        <CreateOrEditNoticeModal
          isOpen={isEditorOpen}
          teamId={effectiveTeamId}
          editingNotice={editingNotice}
          recipients={recipients}
          onClose={() => {
            setIsEditorOpen(false);
            setEditingNotice(null);
          }}
          onSubmit={handleUpsertNotice}
          onDelete={handleDeleteNotice}
        />
      )}

      {/* 既読・未確認一覧モーダル */}
      {activeStatusModalNotice && (
        <NoticeReadStatusModal
          notice={activeStatusModalNotice}
          canPost={canPost}
          busyMemberKey={busyProxyKey}
          onClose={() => setStatusModalNoticeId(null)}
          onToggleMemberAck={handleProxyToggleAck}
        />
      )}

      {/* お知らせ文面の確認・自由編集・コピー・LINE共有モーダル */}
      {sharingNotice && (
        <LineTextShareModal
          isOpen={Boolean(sharingNotice)}
          onClose={() => setSharingNotice(null)}
          title="お知らせ連絡文の作成・共有"
          subtitle={sharingNotice.title}
          accent="amber"
          contextKey={`notice:${sharingNotice.id}`}
          initialText={sharingNoticeText}
          liff={liff}
          copySuccessMessage="お知らせ文面をクリップボードにコピーしました！"
          lineSuccessMessage="LINEへお知らせ文面を送信しました！"
        />
      )}

      {/* 添付画像 全画面プレビューモーダル (createPortal z-[10050]) */}
      {mounted &&
        previewImageUrl &&
        createPortal(
          <div
            className="fixed inset-0 z-[10050] bg-black/85 flex flex-col items-center justify-center p-4"
            onClick={() => setPreviewImageUrl(null)}
          >
            <div
              className="w-full max-w-2xl rounded-2xl border border-slate-700 bg-[#0f172a] overflow-hidden shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-2.5 border-b border-slate-700 flex items-center justify-between">
                <span className="text-sm font-black text-white">
                  添付画像プレビュー
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewImageUrl(null)}
                  className="w-10 h-10 rounded-full bg-slate-800 hover:bg-slate-700 text-white flex items-center justify-center cursor-pointer"
                  aria-label="閉じる"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-2 max-h-[80dvh] overflow-y-auto overscroll-contain flex items-center justify-center bg-slate-950">
                <img
                  src={previewImageUrl}
                  alt="添付画像拡大表示"
                  className="max-w-full max-h-[75dvh] object-contain"
                />
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* 添付PDF アプリ内プレビューモーダル (createPortal z-[10050]) */}
      {mounted &&
        previewPdf &&
        createPortal(
          <div
            className="fixed inset-0 z-[10050] bg-black/75 flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setPreviewPdf(null)}
          >
            <div
              className="w-full sm:max-w-2xl max-h-[90dvh] rounded-t-2xl sm:rounded-2xl border border-border bg-card overflow-hidden flex flex-col shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="text-xs sm:text-sm font-black text-white truncate">
                    {previewPdf.name}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      openExternalUrlInDefaultBrowser(
                        resolveAbsoluteAssetUrl(previewPdf.url)
                      )
                    }
                    className="min-h-[38px] px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>ブラウザ</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewPdf(null)}
                    className="w-10 h-10 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center cursor-pointer"
                    aria-label="閉じる"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3 bg-muted/40">
                <PdfCanvasViewer
                  url={previewPdf.url}
                  title={previewPdf.name}
                />
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

export default function LiffNoticesPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-col flex-1 p-6 items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
        </div>
      }
    >
      <LiffNoticesContent />
    </Suspense>
  );
}
