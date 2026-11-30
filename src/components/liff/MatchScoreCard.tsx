// filepath: src/components/liff/MatchScoreCard.tsx
"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { warmupLiffMatchDetail } from "@/lib/liff/api-cache";
import { format, differenceInSeconds, intervalToDuration } from "date-fns";
import { ja } from "date-fns/locale";
import { 
  BookOpen,
  Calendar, 
  Camera,
  MapPin, 
  ChevronDown, 
  ChevronUp, 
  ChevronRight,
  Play, 
  Users,
  FileText,
  ShieldCheck,
  ClipboardList,
  Clock,
  Plus,
  Zap,
  Car,
  Package,
  ParkingCircle,
  Megaphone,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { MatchDayOps } from "@/types/match";
import {
  useLiff,
  useLiffPermissions,
  usePracticeMatchLabel,
} from "@/components/liff/LiffProvider";
import {
  parseSafeMatchDate,
  hasMatchTime,
  isDemoMatchId,
  loadCustomDemoMatches,
} from "@/lib/liff/demo-lineup";
import {
  DEMO_SCHEDULED_MATCH_CARPOOL_SYNC,
  findMyFamilyCarpoolMatches,
  isAssigneeMatchingIdentity,
  parseMatchDayOpsJson,
  splitPresetAndCustomStaffRoles,
  type LiffMatchScheduleSyncInfo,
  type LiffMyMatchIdentity,
} from "@/lib/liff/match-day-ops";
import {
  resolveMatchCardPhotoMelt,
  resolveMatchCardStatusModel,
  type MatchCardResultKind,
  type MatchCardStatusModel,
} from "@/lib/liff/match-card-bg";

export {
  resolveMatchCardStatusModel,
  type MatchCardResultKind,
  type MatchCardStatusModel,
};

export interface MatchCardData {
  id: string;
  opponent: string;
  date: string;
  status: string; // 'scheduled' | 'live' | 'finished' | 'rainout'
  myScore: number;
  opponentScore: number;
  matchType?: string;
  youtubeUrl?: string | null;
  venueName?: string | null;
  venueShortName?: string | null;
  venueParkingInfo?: string | null;
  venueSpikeRule?: string | null;
  surfaceDetails?: string | null;
  tournamentName?: string | null;
  battingOrder?: "first" | "second";
  innings?: number;
  myInningScores?: number[];
  opponentInningScores?: number[];
  myHits?: number;
  opponentHits?: number;
  myErrors?: number;
  opponentErrors?: number;
  hasLineup?: boolean;
  hasScorebook?: boolean;
  hasPhotos?: boolean;
  photoCount?: number;
  galleryAlbumId?: string | null;
  matchDayOps?: MatchDayOps | null;
  scheduleSync?: LiffMatchScheduleSyncInfo | null;
}

interface MatchScoreCardProps {
  match?: MatchCardData | null;
  teamName?: string;
  initialExpanded?: boolean;
  priorityPhoto?: boolean;
  isLoading?: boolean;
}

// 🌟 試合カード用スケルトンローダー（A-3 上帯ダークキャップ × 3状態ランプ × スコアプレート対応）
export function MatchScoreCardSkeleton(_props?: { hasVideo?: boolean }) {
  return (
    <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-xs animate-pulse">
      {/* A-3 ダークヘッダーキャップ（左：種別・大会名 ／ 右：スコア・写真・動画 3ランプ） */}
      <div className="px-3 sm:px-3.5 py-2 bg-[#0f172a] border-b-[3px] border-primary flex items-center justify-between gap-2">
        <div className="h-4 w-28 bg-slate-700 rounded" />
        <div className="flex items-center gap-1">
          <div className="h-5 w-12 bg-slate-800 rounded-md" />
          <div className="h-5 w-11 bg-slate-800 rounded-md" />
          <div className="h-5 w-11 bg-slate-800 rounded-md" />
        </div>
      </div>

      {/* カードボディ（上部フォト領域余白付き） */}
      <div className="relative bg-card overflow-hidden">
        <div className="h-30 sm:h-34 bg-muted/55 border-b border-border/40" />
        <div className="p-3.5 sm:p-4 space-y-3">
          {/* スコア対戦エリア */}
          <div className="flex items-center justify-between py-1 gap-3">
            <div className="space-y-1.5 flex-1">
              <div className="h-5 w-32 bg-muted rounded" />
              <div className="h-3.5 w-40 bg-muted rounded" />
            </div>
            <div className="h-13 w-25 bg-muted rounded-xl border border-border" />
          </div>

          {/* 下部情報 */}
          <div className="flex items-center justify-between pt-2.5 border-t border-border/60 gap-2">
            <div className="h-3.5 w-16 bg-muted rounded" />
            <div className="flex items-center gap-1.5">
              <div className="h-7 w-24 bg-muted rounded-lg" />
              <div className="h-7 w-24 bg-muted rounded-lg" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// 現場仕様：スコアのフォーマット関数
const formatScoreDisplay = (score: number | null | undefined, isBottom: boolean, isInningFinal: boolean, isHomeWinning: boolean) => {
  if (isBottom && isInningFinal && isHomeWinning && (score === null || score === undefined)) {
    return "x";
  }
  if (score === null || score === undefined) {
    return "-";
  }
  return score;
};

// 安全に日付をフォーマットするヘルパー（日本語曜日・Safari/iOS LINE内ブラウザ対応）
const formatSafeDate = (dateStr: string, fmt: string) => {
  try {
    const d = parseSafeMatchDate(dateStr);
    if (!d || isNaN(d.getTime())) return dateStr;
    const effectiveFmt = fmt === "MM/dd(E) HH:mm" && !hasMatchTime(dateStr) ? "MM/dd(E)" : fmt;
    return format(d, effectiveFmt, { locale: ja });
  } catch (e) {
    return dateStr;
  }
};

// イニング配列を安全に取り出すヘルパー
const normalizeInningScores = (raw: unknown): number[] => {
  if (Array.isArray(raw)) return raw as number[];
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as number[]) : [];
    } catch {
      return [];
    }
  }
  return [];
};

// 🌟 カウントダウン用サブコンポーネント（不正日付防止 ＋ 省電力アダプティブ更新：1時間超は分単位更新・バックグラウンド時は完全停止）
function computeMatchCountdownState(date: string): {
  label: string;
  nextDelayMs: number | null;
} {
  try {
    const target = parseSafeMatchDate(date);
    if (!target || isNaN(target.getTime())) {
      return { label: "--:--", nextDelayMs: null };
    }
    const now = new Date();
    const diff = differenceInSeconds(target, now);

    if (isNaN(diff) || diff <= 0) {
      return { label: "START", nextDelayMs: null };
    }

    const duration = intervalToDuration({ start: now, end: target });
    const h = String(duration.hours || 0).padStart(2, "0");
    const m = String(duration.minutes || 0).padStart(2, "0");
    const s = String(duration.seconds || 0).padStart(2, "0");

    // 開始まで1時間以上ある場合は分単位表示とし、次の「分」の切り替わりまでタイマーを休止してCPU消費を98%削減
    if (diff >= 3600) {
      const label = duration.days
        ? `${duration.days}日 ${h}:${m}`
        : `${Number(duration.hours || 0)}時間${m}分`;
      const secondsIntoMinute = diff % 60;
      const nextDelayMs = Math.min(
        60_000,
        Math.max(1_000, (secondsIntoMinute === 0 ? 60 : secondsIntoMinute) * 1000)
      );
      return { label, nextDelayMs };
    }

    return { label: `00:${m}:${s}`, nextDelayMs: 1_000 };
  } catch {
    return { label: "--:--", nextDelayMs: null };
  }
}

function MatchCountdown({ date }: { date: string }) {
  const [timeLeft, setTimeLeft] = useState(() => computeMatchCountdownState(date).label);

  useEffect(() => {
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const clearTimer = () => {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    };

    const tick = () => {
      clearTimer();
      if (disposed) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        return;
      }
      const { label, nextDelayMs } = computeMatchCountdownState(date);
      setTimeLeft(label);
      if (nextDelayMs !== null) {
        timerId = setTimeout(tick, nextDelayMs);
      }
    };

    tick();

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        tick();
      } else {
        clearTimer();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      disposed = true;
      clearTimer();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [date]);

  return (
    <span className="font-mono text-xs font-black text-primary tabular-nums tracking-tight">
      {timeLeft}
    </span>
  );
}

export function MatchScoreCard({
  match,
  teamName = "自チーム",
  initialExpanded = false,
  priorityPhoto = false,
  isLoading = false,
}: MatchScoreCardProps) {
  const router = useRouter();
  const { profile, currentTeam } = useLiff();
  const {
    canManagePlayers,
    canEditScore,
    canEditSchedule,
    canManageTeam,
  } = useLiffPermissions();
  const [isExpanded, setIsExpanded] = useState(initialExpanded);
  const [isCustomRolesExpanded, setIsCustomRolesExpanded] = useState(false);
  const practiceMatchLabel = usePracticeMatchLabel();

  const handleDetailPointerDown = useCallback(
    (scheduledFlag: boolean) => {
      if (!match?.id) return;
      router.prefetch("/liff/matches");
      warmupLiffMatchDetail(match.id, scheduledFlag, currentTeam?.id);
    },
    [currentTeam?.id, match?.id, router]
  );

  // SKILL.md 規約5: 対象試合変更時に初期展開状態を同期し、カード折りたたみ時に手動追加役割の展開状態もリセット
  useEffect(() => {
    setIsExpanded(initialExpanded);
    setIsCustomRolesExpanded(false);
  }, [match?.id, initialExpanded]);

  useEffect(() => {
    if (!isExpanded) {
      setIsCustomRolesExpanded(false);
    }
  }, [isExpanded]);

  if (isLoading || !match) {
    return <MatchScoreCardSkeleton />;
  }

  const canEditMatch =
    canManagePlayers ||
    canEditScore ||
    canEditSchedule ||
    canManageTeam ||
    isDemoMatchId(match.id);

  const {
    hasScorebook,
    hasPhotos: hasMatchPhotos,
    hasVideo: hasMatchVideo,
    photoGalleryHref,
    resultCapLabel,
    mySideSublabel,
    headerTournamentLabel,
    isLive,
    isRainout,
    isFuture,
    isScheduledMatch,
    showLineupAction,
    isWin,
    isLoss,
  } = resolveMatchCardStatusModel(match, practiceMatchLabel);

  const matchTypeBadgeText =
    match.matchType === "official"
      ? "公式戦"
      : match.matchType === "exchange"
      ? "交流戦"
      : practiceMatchLabel;

  const photoMeltAsset = resolveMatchCardPhotoMelt({
    matchId: match.id,
    isScheduledMatch,
    isRainout,
  });

  let effectiveRawOps: unknown = match.matchDayOps ?? null;
  if (isDemoMatchId(match.id) && typeof window !== "undefined") {
    const savedDemoMatch = loadCustomDemoMatches().find((m) => m.id === match.id);
    if (savedDemoMatch && savedDemoMatch.matchDayOps !== undefined) {
      effectiveRawOps = savedDemoMatch.matchDayOps;
    }
  }

  const normalizedOps = effectiveRawOps ? parseMatchDayOpsJson(effectiveRawOps) : null;
  const {
    presetRoles,
    customRoles,
    assignedPresetCount,
    nonePresetCount,
    activePresetCount,
    assignedTotalCount,
    noneTotalCount,
    isAllRolesNone,
  } = splitPresetAndCustomStaffRoles(normalizedOps);
  const viewerIdentity: LiffMyMatchIdentity | null = profile?.displayName
    ? {
        memberId: null,
        memberName: profile.displayName,
        displayName: profile.displayName,
        childNames: [],
      }
    : null;
  const hasMyCustomRole = customRoles.some(
    (r) =>
      !r.isNone &&
      r.assignees.some((person) => isAssigneeMatchingIdentity(person, viewerIdentity))
  );

  const effectiveScheduleSync =
    match.scheduleSync ??
    (isDemoMatchId(match.id) && isScheduledMatch
      ? DEMO_SCHEDULED_MATCH_CARPOOL_SYNC
      : null);
  const carpoolMode = normalizedOps?.carpoolMode || "auto";
  const showCarpoolSection = isScheduledMatch && carpoolMode !== "none";
  const isNoCarpool = carpoolMode === "no_carpool";
  const isLocalGather = carpoolMode === "local_gather";
  const hideVehicleBreakdown = isNoCarpool || isLocalGather;
  const cars = effectiveScheduleSync?.cars || [];
  const totalPassengers = cars.reduce((sum, c) => sum + c.passengers.length, 0);
  const myFamilyCars = findMyFamilyCarpoolMatches(cars, viewerIdentity);
  const autoCargoDrivers = cars
    .filter((c) => c.isCargo)
    .map((c) => c.driverName)
    .join("・");
  const effectiveCargoNote =
    normalizedOps?.cargoCarMember ||
    (!hideVehicleBreakdown && cars.length === 0 ? autoCargoDrivers : "") ||
    "";
  const effectiveCarLimit =
    normalizedOps?.carLimitNote ||
    (match.venueParkingInfo &&
    match.venueParkingInfo !== "駐車場ルールは管理者にお問い合わせください"
      ? match.venueParkingInfo.trim()
      : "");
  const hasCarpoolSubNotes = Boolean(
    effectiveCargoNote || effectiveCarLimit || normalizedOps?.carpoolSummaryNote
  );
  const carpoolPageHref = effectiveScheduleSync?.eventId
    ? `/liff/carpool?eventId=${encodeURIComponent(effectiveScheduleSync.eventId)}`
    : "/liff/carpool";

  const carpoolFooterSuffix = !showCarpoolSection
    ? ""
    : isNoCarpool
    ? " • 配車なし"
    : isLocalGather
    ? " • 現地集合"
    : cars.length > 0
    ? ` • 配車 ${cars.length}台(${totalPassengers}名)`
    : carpoolMode === "away_carpool"
    ? " • 遠征配車"
    : "";

  const footerStatusLabel =
    match.status === "finished"
      ? "試合終了"
      : isLive
      ? "試合中"
      : isRainout
      ? "雨天中止"
      : isAllRolesNone
      ? `予定 • 役割なし${carpoolFooterSuffix}`
      : assignedTotalCount > 0 || noneTotalCount > 0 || customRoles.length > 0
      ? `予定 • 役割 ${assignedPresetCount}/${activePresetCount}枠${
          nonePresetCount > 0 ? `(なし${nonePresetCount})` : ""
        }${customRoles.length > 0 ? `＋追加${customRoles.length}` : ""}${carpoolFooterSuffix}`
      : `予定 • 役割未設定${carpoolFooterSuffix}`;

  const firstScore = match.battingOrder === "second" ? match.opponentScore : match.myScore;
  const secondScore = match.battingOrder === "second" ? match.myScore : match.opponentScore;
  const isHomeWinning = !isFuture && match.status !== "scheduled" && secondScore > firstScore;

  const myScores = normalizeInningScores(match.myInningScores);
  const oppScores = normalizeInningScores(match.opponentInningScores);
  const topScores = match.battingOrder === "second" ? oppScores : myScores;
  const bottomScores = match.battingOrder === "second" ? myScores : oppScores;

  const topTeamName = match.battingOrder === "second" ? match.opponent : teamName;
  const bottomTeamName = match.battingOrder === "second" ? teamName : match.opponent;
  const isMyFirst = match.battingOrder !== "second";

  const inningCount = Math.max(match.innings || 7, topScores.length, bottomScores.length, 7);

  return (
    <div
      className={cn(
        "group relative overflow-hidden transition-all duration-200 ease-out",
        "rounded-2xl border border-border bg-card shadow-xs",
        isExpanded && "border-primary/50 shadow-sm"
      )}
    >
      {/* 🌟 1. A-3 上帯ダークキャップ ＆ 背景フォト染み込みスコアサマリー */}
      <div
        className="cursor-pointer"
        onClick={() => setIsExpanded(!isExpanded)}
      >
        {/* A-3 上帯ダークキャップ（左：種別・大会名 ／ 右：スコア取込・写真・動画の3状態常時表示ランプ） */}
        <div className="px-3 sm:px-3.5 py-2 bg-[#0f172a] text-slate-50 border-b-[3px] border-primary flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <span
              className={cn(
                "text-center text-[10px] font-black px-1.5 py-0.5 rounded shrink-0 leading-tight",
                match.matchType === "official"
                  ? "bg-amber-400 text-slate-950"
                  : match.matchType === "exchange"
                  ? "bg-sky-400 text-slate-950"
                  : "bg-slate-700 text-slate-100"
              )}
            >
              {matchTypeBadgeText}
            </span>

            {headerTournamentLabel && (
              <span className="text-[11px] sm:text-xs font-bold text-slate-100 truncate min-w-0">
                {headerTournamentLabel}
              </span>
            )}
          </div>

          <div
            className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-[#070d19] p-0.5 border border-slate-800"
            aria-label="スコア・写真・動画の登録状況"
          >
            {/* ① スコア取り込みランプ */}
            {hasScorebook ? (
              <Link
                href={`/liff/matches?id=${encodeURIComponent(match.id)}&section=scorebook`}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={() => handleDetailPointerDown(isScheduledMatch)}
                aria-label="スコア取込済（タップで清書スコアブックへ）"
                title="スコア取込済（タップで清書スコアブックへ）"
                className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-md bg-emerald-400 hover:bg-emerald-300 text-slate-950 border border-emerald-300 text-[10px] font-black leading-tight transition-colors active:scale-95 whitespace-nowrap"
              >
                <BookOpen className="w-2.5 h-2.5 shrink-0 stroke-[2.5]" />
                <span>スコア</span>
              </Link>
            ) : (
              <span
                aria-label="スコア未取込"
                title="スコア未取込"
                className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-md bg-[#11192c] text-slate-500 border border-slate-800 text-[10px] font-bold leading-tight select-none whitespace-nowrap"
              >
                <BookOpen className="w-2.5 h-2.5 shrink-0 text-slate-600" />
                <span>スコア</span>
              </span>
            )}

            {/* ② 写真ランプ */}
            {hasMatchPhotos ? (
              <Link
                href={photoGalleryHref}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={() => router.prefetch("/liff/gallery")}
                aria-label={
                  match.photoCount
                    ? `写真 ${match.photoCount}枚登録済（タップでアルバムへ）`
                    : "写真登録済（タップでアルバムへ）"
                }
                title={
                  match.photoCount
                    ? `写真 ${match.photoCount}枚（タップでアルバムへ）`
                    : "写真あり（タップでアルバムへ）"
                }
                className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-md bg-amber-400 hover:bg-amber-300 text-slate-950 border border-amber-300 text-[10px] font-black leading-tight transition-colors active:scale-95 whitespace-nowrap"
              >
                <Camera className="w-2.5 h-2.5 shrink-0 stroke-[2.5]" />
                <span>写真</span>
              </Link>
            ) : (
              <span
                aria-label="写真未登録"
                title="写真未登録"
                className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-md bg-[#11192c] text-slate-500 border border-slate-800 text-[10px] font-bold leading-tight select-none whitespace-nowrap"
              >
                <Camera className="w-2.5 h-2.5 shrink-0 text-slate-600" />
                <span>写真</span>
              </span>
            )}

            {/* ③ 動画ランプ（公式YouTubeブランドレッド #FF0000 単色ソリッド） */}
            {hasMatchVideo ? (
              <Link
                href={`/liff/matches?id=${encodeURIComponent(match.id)}&section=video`}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={() => handleDetailPointerDown(isScheduledMatch)}
                aria-label="試合動画あり（タップで動画再生へ）"
                title="試合動画あり（タップで動画再生へ）"
                className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-md bg-[#FF0000] hover:bg-[#CC0000] text-white border border-[#ff4d4d] text-[10px] font-black leading-tight transition-colors active:scale-95 whitespace-nowrap"
              >
                <Play className="w-2.5 h-2.5 fill-current shrink-0" />
                <span>動画</span>
              </Link>
            ) : (
              <span
                aria-label="動画未登録"
                title="動画未登録"
                className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-md bg-[#11192c] text-slate-500 border border-slate-800 text-[10px] font-bold leading-tight select-none whitespace-nowrap"
              >
                <Play className="w-2.5 h-2.5 shrink-0 text-slate-600" />
                <span>動画</span>
              </span>
            )}
          </div>
        </div>

        {/* 純白ボディ：対戦相手・日時球場・勝敗＆点数プレート（動画の有無にかかわらず予定・試合中・終了すべて上部背景フォト染み込み表現） */}
        <div className="relative bg-card overflow-hidden">
          {photoMeltAsset && (
            <div
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-50 sm:h-54 pointer-events-none select-none overflow-hidden"
            >
              <img
                src={photoMeltAsset.src}
                alt=""
                width={960}
                height={640}
                loading={priorityPhoto ? "eager" : "lazy"}
                decoding="async"
                style={{
                  WebkitMaskImage:
                    "linear-gradient(to bottom, rgba(0,0,0,0.96) 0%, rgba(0,0,0,0.88) 36%, rgba(0,0,0,0.28) 66%, rgba(0,0,0,0.05) 85%, rgba(0,0,0,0) 100%)",
                  maskImage:
                    "linear-gradient(to bottom, rgba(0,0,0,0.96) 0%, rgba(0,0,0,0.88) 36%, rgba(0,0,0,0.28) 66%, rgba(0,0,0,0.05) 85%, rgba(0,0,0,0) 100%)",
                }}
                className={cn(
                  "w-full h-full object-cover transition-transform duration-500 ease-out sm:group-hover:scale-[1.03]",
                  photoMeltAsset.objectPosition
                )}
              />
            </div>
          )}

          <div
            className={cn(
              "relative z-10 p-3.5 sm:p-4",
              photoMeltAsset && "pt-34 sm:pt-38"
            )}
          >
            <div className="flex items-center justify-between gap-2.5 sm:gap-3">
              {/* 左側：対戦相手・日時球場 */}
              <div className="flex-1 min-w-0">
                <h3 className="text-base sm:text-lg font-black truncate text-foreground tracking-tight">
                  vs {match.opponent}
                </h3>

                <p className="text-[10.5px] sm:text-[11.5px] font-bold text-muted-foreground flex items-center gap-1.5 mt-1 truncate">
                  <Calendar className="h-3 w-3 shrink-0 text-primary" />
                  <span>{formatSafeDate(match.date, "MM/dd(E) HH:mm")}</span>
                  <span className="text-border">|</span>
                  <MapPin className="h-3 w-3 shrink-0 text-primary" />
                  <span className="truncate">
                    {(match.venueShortName && match.venueShortName.trim() !== "")
                      ? match.venueShortName.trim()
                      : (match.venueName && match.venueName.trim() !== "")
                      ? match.venueName.trim()
                      : (match.surfaceDetails && match.surfaceDetails.trim() !== "")
                      ? match.surfaceDetails.trim()
                      : "球場未設定"}
                  </span>
                </p>
              </div>

              {/* 右側：勝敗ステータス帯付き・高コントラスト点数プレート ＆ アコーディオンアイコン */}
              <div className="flex items-center gap-1.5 shrink-0">
                {isRainout ? (
                  <div className="rounded-xl overflow-hidden border border-slate-300 dark:border-slate-700 bg-card shadow-xs text-center min-w-[88px]">
                    <div className="px-2.5 py-0.5 bg-sky-700 text-white text-[9.5px] font-black tracking-wider leading-tight">
                      {resultCapLabel}
                    </div>
                    <div className="px-2.5 py-1.5 bg-card">
                      <p className="text-[11px] font-black text-muted-foreground leading-none">
                        ☔ 中止
                      </p>
                    </div>
                  </div>
                ) : isFuture ? (
                  <div className="rounded-xl overflow-hidden border border-slate-300 dark:border-slate-700 bg-card shadow-xs text-center min-w-[92px]">
                    <div className="px-2.5 py-0.5 bg-[#0f172a] text-slate-100 text-[9.5px] font-black tracking-wider leading-tight">
                      {resultCapLabel}
                    </div>
                    <div className="px-2.5 py-1.5 bg-card">
                      <MatchCountdown date={match.date} />
                    </div>
                  </div>
                ) : isScheduledMatch ? (
                  <div className="rounded-xl overflow-hidden border border-slate-300 dark:border-slate-700 bg-card shadow-xs text-center min-w-[88px]">
                    <div className="px-2.5 py-0.5 bg-[#0f172a] text-slate-100 text-[9.5px] font-black tracking-wider leading-tight">
                      STATUS
                    </div>
                    <div className="px-2.5 py-1.5 bg-card">
                      <span className="text-xs font-black text-primary leading-none">
                        試合予定
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl overflow-hidden border border-slate-300 dark:border-slate-700 bg-card shadow-xs min-w-[100px] sm:min-w-[110px]">
                    {/* 上段：WIN / LOSE / DRAW / LIVE ソリッドヘッダー帯 */}
                    <div
                      className={cn(
                        "px-2.5 py-0.5 text-center text-[10px] sm:text-[10.5px] font-black tracking-[0.14em] leading-tight flex items-center justify-center gap-1",
                        isLive
                          ? "bg-rose-600 text-white"
                          : isWin
                          ? "bg-blue-600 text-white"
                          : isLoss
                          ? "bg-rose-600 text-white"
                          : "bg-slate-600 text-white"
                      )}
                    >
                      {isLive && (
                        <span className="w-1.5 h-1.5 rounded-full bg-white shrink-0" />
                      )}
                      <span>{resultCapLabel}</span>
                    </div>

                    {/* 下段：純白高視認の得点 - 失点 表示 */}
                    <div className="px-2.5 sm:px-3 py-1.5 bg-card flex items-center justify-center gap-1.5">
                      <div className="text-center min-w-[28px]">
                        <p
                          className={cn(
                            "text-[8.5px] font-black leading-none mb-0.5 whitespace-nowrap",
                            isWin
                              ? "text-blue-600 dark:text-sky-400"
                              : "text-slate-600 dark:text-slate-300"
                          )}
                        >
                          {mySideSublabel}
                        </p>
                        <span
                          className={cn(
                            "font-mono text-[22px] sm:text-2xl font-black tabular-nums leading-none tracking-tight block",
                            isWin
                              ? "text-blue-600 dark:text-sky-400"
                              : "text-slate-950 dark:text-slate-50"
                          )}
                        >
                          {match.myScore}
                        </span>
                      </div>

                      <span className="text-xs font-black text-slate-400 leading-none pt-2.5 select-none">
                        -
                      </span>

                      <div className="text-center min-w-[28px]">
                        <p className="text-[8.5px] font-bold text-muted-foreground leading-none mb-0.5 whitespace-nowrap">
                          相手
                        </p>
                        <span
                          className={cn(
                            "font-mono text-[22px] sm:text-2xl font-black tabular-nums leading-none tracking-tight block",
                            isLoss
                              ? "text-rose-600 dark:text-rose-400"
                              : isWin
                              ? "text-slate-600 dark:text-slate-300"
                              : "text-slate-950 dark:text-slate-50"
                          )}
                        >
                          {match.opponentScore}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                <div className="text-muted-foreground">
                  {isExpanded ? <ChevronUp className="h-4 w-4 text-primary" /> : <ChevronDown className="h-4 w-4" />}
                </div>
              </div>
            </div>

          {/* 🌟 2.5 折りたたみ時のワンタップ・クイックアクション（展開後フッターとデザイン・文言を完全統一） */}
          {!isExpanded && (
            <div
              className="mt-3 pt-2.5 border-t border-border/70 flex items-center justify-between gap-2 flex-wrap"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="text-[10px] font-bold text-muted-foreground pl-0.5">
                {footerStatusLabel}
              </span>
              <div className="flex items-center justify-end gap-1.5 ml-auto">
                {canEditMatch && showLineupAction && (
                  <Link
                    href={`/liff/matches/lineup?id=${match.id}`}
                    onPointerDown={() => router.prefetch("/liff/matches/lineup")}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-card border border-border text-primary hover:border-primary/40 hover:bg-muted/50 text-xs font-black transition-all active:scale-95 shadow-2xs shrink-0 whitespace-nowrap"
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>{match.hasLineup ? "スタメン編集" : "スタメン登録"}</span>
                  </Link>
                )}
                <Link
                  href={`/liff/matches?id=${match.id}`}
                  onPointerDown={() => handleDetailPointerDown(isScheduledMatch)}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-black transition-all active:scale-95 shadow-2xs shrink-0 whitespace-nowrap"
                >
                  {isScheduledMatch ? (
                    <>
                      <ClipboardList className="w-3.5 h-3.5" />
                      <span>しおり・詳細</span>
                    </>
                  ) : (
                    <>
                      <FileText className="w-3.5 h-3.5" />
                      <span>スコア・詳細</span>
                    </>
                  )}
                </Link>
              </div>
            </div>
          )}

          {/* 🌟 3. アコーディオン展開：予定の試合は「当日の役割担当」、ライブ・終了試合は「イニングスコアボード」 */}
          {isExpanded && (
            <div className="mt-3 pt-3 border-t border-border animate-in fade-in slide-in-from-top-2 duration-200">
              <div className="w-full overflow-hidden rounded-xl border border-border bg-card shadow-xs flex flex-col">
                {isScheduledMatch ? (
                  <>
                    {/* A-3 上帯ダークキャップ（当日の役割担当） */}
                    <div className="px-3 py-1.5 bg-[#0f172a] text-slate-100 border-b-2 border-amber-500 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <ShieldCheck className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span className="text-[11px] font-black text-white truncate">
                          当日の役割担当
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 border border-slate-700 text-[10px] font-black font-mono tabular-nums shrink-0">
                          {isAllRolesNone
                            ? "役割なし"
                            : `${assignedPresetCount}/${activePresetCount}枠${
                                nonePresetCount > 0 ? `・なし${nonePresetCount}` : ""
                              }${customRoles.length > 0 ? `＋追加${customRoles.length}` : ""}`}
                        </span>
                      </div>
                      {normalizedOps?.gatherTime && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-300 truncate max-w-[155px] shrink-0">
                          <Clock className="w-3 h-3 shrink-0" />
                          <span className="truncate">{normalizedOps.gatherTime}</span>
                        </span>
                      )}
                    </div>

                    {/* ① 固定の役割（全枠「なし」設定時は1行サマリー、通常は全8枠表示） */}
                    {isAllRolesNone && presetRoles.every((r) => !r.note) ? (
                      <div className="px-3 py-2.5 flex items-center justify-between gap-2 bg-card text-xs">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-muted text-muted-foreground border border-border text-[10.5px] font-black shrink-0">
                          役割なし
                        </span>
                        <span className="text-[11px] font-bold text-muted-foreground text-right">
                          この試合の役割分担はありません
                        </span>
                      </div>
                    ) : (
                      <div className="divide-y divide-border text-xs">
                        {presetRoles.map((role) => (
                          <div
                            key={role.roleKey}
                            className="px-3 py-1.5 flex items-start justify-between gap-2 odd:bg-card even:bg-muted/30"
                          >
                            <div className="min-w-0 shrink-0 pt-0.5">
                              <span
                                className={cn(
                                  "inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-black leading-tight",
                                  role.isAssigned
                                    ? "bg-slate-900 text-white dark:bg-slate-800"
                                    : "bg-muted text-muted-foreground border border-border"
                                )}
                              >
                                {role.roleLabel}
                              </span>
                            </div>

                            <div className="flex-1 min-w-0 text-right">
                              <div className="flex flex-wrap items-center justify-end gap-1">
                                {role.isNone ? (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-muted text-muted-foreground border border-border text-[11px] font-black">
                                    なし
                                  </span>
                                ) : role.assignees.length > 0 ? (
                                  role.assignees.map((person) => {
                                    const isMe = isAssigneeMatchingIdentity(
                                      person,
                                      viewerIdentity
                                    );
                                    return (
                                      <span
                                        key={`${role.roleKey}-${person}`}
                                        className={cn(
                                          "inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-black",
                                          isMe
                                            ? "bg-amber-400 text-slate-950 border border-amber-500 shadow-2xs"
                                            : "bg-primary/10 text-primary border border-primary/25"
                                        )}
                                      >
                                        {isMe && <Zap className="w-3 h-3 shrink-0" />}
                                        <span>{person}</span>
                                      </span>
                                    );
                                  })
                                ) : (
                                  <span className="text-[11px] font-bold text-muted-foreground">
                                    {role.note ? "メモ参照" : "未定"}
                                  </span>
                                )}
                              </div>
                              {role.note && (
                                <p className="text-[10px] font-bold text-muted-foreground mt-0.5 break-words">
                                  {role.note}
                                </p>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* ② 手動追加したカスタム役割（折りたたみ・タップ展開） */}
                    {customRoles.length > 0 && (
                      <div
                        className="border-t border-border bg-card"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => setIsCustomRolesExpanded((prev) => !prev)}
                          className="w-full px-3 py-2 bg-muted/50 hover:bg-muted/80 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Plus className="w-3.5 h-3.5 text-primary shrink-0" />
                            <span className="text-[11px] font-black text-foreground truncate">
                              追加の役割（{customRoles.length}枠）
                            </span>
                            {hasMyCustomRole && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-amber-400 text-slate-950 border border-amber-500 text-[9.5px] font-black shrink-0">
                                <Zap className="w-2.5 h-2.5 shrink-0" />
                                <span>担当あり</span>
                              </span>
                            )}
                          </div>
                          <span className="inline-flex items-center gap-1 text-[10.5px] font-black text-primary shrink-0">
                            <span>{isCustomRolesExpanded ? "閉じる" : "展開する"}</span>
                            {isCustomRolesExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </span>
                        </button>

                        {isCustomRolesExpanded && (
                          <div className="divide-y divide-border border-t border-border text-xs animate-in fade-in duration-150">
                            {customRoles.map((role) => (
                              <div
                                key={role.roleKey}
                                className="px-3 py-1.5 flex items-start justify-between gap-2 odd:bg-card even:bg-muted/30"
                              >
                                <div className="min-w-0 shrink-0 pt-0.5 flex items-center gap-1">
                                  <span
                                    className={cn(
                                      "inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-black leading-tight",
                                      role.isAssigned
                                        ? "bg-slate-800 text-white"
                                        : "bg-muted text-muted-foreground border border-border"
                                    )}
                                  >
                                    {role.roleLabel}
                                  </span>
                                </div>

                                <div className="flex-1 min-w-0 text-right">
                                  <div className="flex flex-wrap items-center justify-end gap-1">
                                    {role.isNone ? (
                                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-muted text-muted-foreground border border-border text-[11px] font-black">
                                        なし
                                      </span>
                                    ) : role.assignees.length > 0 ? (
                                      role.assignees.map((person) => {
                                        const isMe = isAssigneeMatchingIdentity(
                                          person,
                                          viewerIdentity
                                        );
                                        return (
                                          <span
                                            key={`${role.roleKey}-${person}`}
                                            className={cn(
                                              "inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-black",
                                              isMe
                                                ? "bg-amber-400 text-slate-950 border border-amber-500 shadow-2xs"
                                                : "bg-primary/10 text-primary border border-primary/25"
                                            )}
                                          >
                                            {isMe && <Zap className="w-3 h-3 shrink-0" />}
                                            <span>{person}</span>
                                          </span>
                                        );
                                      })
                                    ) : (
                                      <span className="text-[11px] font-bold text-muted-foreground">
                                        {role.note ? "メモ参照" : "未定"}
                                      </span>
                                    )}
                                  </div>
                                  {role.note && (
                                    <p className="text-[10px] font-bold text-muted-foreground mt-0.5 break-words">
                                      {role.note}
                                    </p>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* ③ 配車・移動案内（carpoolMode === 'none' 時は非表示） */}
                    {showCarpoolSection && (
                      <div className="border-t border-border bg-card">
                        {/* A-3 上帯ダークキャップ（配車・移動 = border-teal-500） */}
                        <div className="px-3 py-1.5 bg-[#0f172a] text-slate-100 border-b-2 border-teal-500 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Car className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                            <span className="text-[11px] font-black text-white truncate">
                              配車・移動案内
                            </span>
                            {isNoCarpool ? (
                              <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-black shrink-0">
                                配車なし
                              </span>
                            ) : isLocalGather ? (
                              <span className="px-1.5 py-0.5 rounded bg-teal-400 text-slate-950 text-[10px] font-black shrink-0">
                                現地集合
                              </span>
                            ) : cars.length > 0 ? (
                              <span className="px-1.5 py-0.5 rounded bg-teal-500 text-slate-950 text-[10px] font-black font-mono tabular-nums shrink-0">
                                {cars.length}台 / {totalPassengers}名
                              </span>
                            ) : carpoolMode === "away_carpool" ? (
                              <span className="px-1.5 py-0.5 rounded bg-slate-800 text-teal-300 border border-slate-700 text-[10px] font-black shrink-0">
                                遠征配車
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 text-[10px] font-black shrink-0">
                                未登録
                              </span>
                            )}
                          </div>

                          {!hideVehicleBreakdown && (
                            <Link
                              href={carpoolPageHref}
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-0.5 text-[10px] font-black text-teal-300 hover:text-teal-200 shrink-0"
                            >
                              <span>配車表</span>
                              <ChevronRight className="w-3 h-3" />
                            </Link>
                          )}
                        </div>

                        <div className="divide-y divide-border text-xs">
                          {isNoCarpool ? (
                            <div className="px-3 py-2 flex items-center gap-2 bg-muted/40">
                              <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white text-[10.5px] font-black shrink-0">
                                配車なし
                              </span>
                              <span className="text-[11px] font-bold text-foreground leading-snug">
                                チーム配車は行いません（各自移動・集合）
                              </span>
                            </div>
                          ) : isLocalGather ? (
                            <div className="px-3 py-2 flex items-center gap-2 bg-muted/40">
                              <span className="px-2 py-0.5 rounded-md bg-teal-700 text-white text-[10.5px] font-black shrink-0">
                                現地集合
                              </span>
                              <span className="text-[11px] font-bold text-foreground leading-snug">
                                現地集合（各自での移動をお願いします）
                              </span>
                            </div>
                          ) : cars.length > 0 ? (
                            cars.map((car) => {
                              const myCar = myFamilyCars.find(
                                (mc) => mc.carNumber === car.carNumber
                              );
                              const cleanPassengerNames = car.passengers.map((p) =>
                                p.name
                                  .replace(/\s*\((?:選手|保護者|指導者)\)\s*$/g, "")
                                  .trim()
                              );
                              return (
                                <div
                                  key={car.carNumber}
                                  className={cn(
                                    "px-3 py-2 space-y-1",
                                    myCar
                                      ? "bg-teal-500/[0.08]"
                                      : "odd:bg-card even:bg-muted/30"
                                  )}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                      <span className="w-5 h-5 rounded-md bg-teal-600 text-white font-mono tabular-nums text-[10.5px] font-black inline-flex items-center justify-center shrink-0">
                                        {car.carNumber}
                                      </span>
                                      <span className="text-xs font-black text-foreground truncate">
                                        {car.driverName}
                                      </span>
                                      {car.carModel && car.carModel !== "登録車" && (
                                        <span className="text-[10px] font-bold text-muted-foreground truncate">
                                          {car.carModel}
                                        </span>
                                      )}
                                      {car.isCargo && (
                                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/40 text-[9.5px] font-black shrink-0">
                                          <Package className="w-2.5 h-2.5 shrink-0" />
                                          <span>道具車</span>
                                        </span>
                                      )}
                                      {myCar && (
                                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-amber-400 text-slate-950 border border-amber-500 text-[9.5px] font-black shrink-0">
                                          <Zap className="w-2.5 h-2.5 shrink-0" />
                                          <span>
                                            {myCar.isDriver ? "運転担当" : "乗車"}
                                          </span>
                                        </span>
                                      )}
                                    </div>
                                    <span className="font-mono tabular-nums text-[10.5px] font-black text-muted-foreground shrink-0">
                                      {car.passengers.length}/{car.capacity}名
                                    </span>
                                  </div>

                                  <p className="pl-6.5 text-[10.5px] font-bold text-muted-foreground leading-snug break-words">
                                    {cleanPassengerNames.length > 0
                                      ? `乗車: ${cleanPassengerNames.join("・")}`
                                      : "乗車メンバー未割当"}
                                  </p>
                                </div>
                              );
                            })
                          ) : (
                            <div className="px-3 py-2 flex items-center justify-between gap-2 bg-card">
                              <span className="text-[11px] font-bold text-muted-foreground">
                                {carpoolMode === "away_carpool"
                                  ? "遠征乗り合い配車（号車・乗車メンバー調整中）"
                                  : "配車未登録（日程の配車表または詳細から設定）"}
                              </span>
                            </div>
                          )}

                          {hasCarpoolSubNotes && (
                            <div className="px-3 py-2 bg-muted/30 space-y-1 text-[10.5px]">
                              {effectiveCargoNote && (
                                <div className="flex items-start gap-1.5 font-bold text-foreground">
                                  <Package className="w-3.5 h-3.5 text-primary shrink-0 mt-0.5" />
                                  <span className="break-words">
                                    道具車: {effectiveCargoNote}
                                  </span>
                                </div>
                              )}
                              {effectiveCarLimit && (
                                <div className="flex items-start gap-1.5 font-bold text-amber-800 dark:text-amber-300">
                                  <ParkingCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                                  <span className="break-words">
                                    駐車: {effectiveCarLimit}
                                  </span>
                                </div>
                              )}
                              {normalizedOps?.carpoolSummaryNote && (
                                <p className="font-bold text-muted-foreground whitespace-pre-line break-words">
                                  💬 {normalizedOps.carpoolSummaryNote}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="overflow-x-auto scrollbar-none">
                    <table className="w-full text-center whitespace-nowrap text-xs">
                      <thead>
                        <tr className="border-b-2 border-primary bg-[#0f172a] text-[10px] text-slate-200 font-black">
                          <th className="p-1.5 text-left pl-2.5 min-w-[90px] text-slate-300">TEAM</th>
                          {Array.from({ length: inningCount }).map((_, i) => (
                            <th key={i} className="w-6 p-1.5 font-mono tabular-nums">{i + 1}</th>
                          ))}
                          <th className="w-8 p-1.5 bg-primary text-primary-foreground font-black border-l border-slate-700 font-mono tabular-nums">R</th>
                          <th className="w-6 p-1.5 font-mono tabular-nums">H</th>
                          <th className="w-6 p-1.5 pr-2.5 font-mono tabular-nums">E</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border text-xs font-black">
                        {/* 先攻チーム */}
                        <tr className="hover:bg-muted/40">
                          <td className="p-1.5 text-left pl-2.5 font-black truncate max-w-[100px] text-foreground">
                            {topTeamName}
                          </td>
                          {Array.from({ length: inningCount }).map((_, i) => {
                            const disp = formatScoreDisplay(topScores[i], false, false, false);
                            const scored = typeof topScores[i] === "number" && (topScores[i] as number) > 0;
                            return (
                              <td key={i} className="p-1.5 font-mono tabular-nums">
                                {scored && isMyFirst ? (
                                  <span className="inline-block min-w-5 px-1 py-0.5 rounded bg-primary text-primary-foreground font-black leading-none">
                                    {disp}
                                  </span>
                                ) : (
                                  <span className={scored ? "text-foreground font-black" : "text-muted-foreground font-bold"}>
                                    {disp}
                                  </span>
                                )}
                              </td>
                            );
                          })}
                          <td className="p-1.5 font-mono tabular-nums bg-muted/60 text-primary font-black border-l border-border text-sm">
                            {isFuture ? "-" : firstScore}
                          </td>
                          <td className="p-1.5 font-mono tabular-nums text-foreground text-[11px] font-bold">
                            {isFuture ? "-" : (match.battingOrder === "second" ? match.opponentHits ?? "-" : match.myHits ?? "-")}
                          </td>
                          <td className="p-1.5 pr-2.5 font-mono tabular-nums text-muted-foreground text-[11px] font-bold">
                            {isFuture ? "-" : (match.battingOrder === "second" ? match.opponentErrors ?? "-" : match.myErrors ?? "-")}
                          </td>
                        </tr>

                        {/* 後攻チーム */}
                        <tr className="hover:bg-muted/40">
                          <td className="p-1.5 text-left pl-2.5 font-black truncate max-w-[100px] text-foreground">
                            {bottomTeamName}
                          </td>
                          {Array.from({ length: inningCount }).map((_, i) => {
                            const disp = formatScoreDisplay(bottomScores[i], true, i === inningCount - 1, isHomeWinning);
                            const scored = typeof bottomScores[i] === "number" && (bottomScores[i] as number) > 0;
                            return (
                              <td key={i} className="p-1.5 font-mono tabular-nums">
                                {scored && !isMyFirst ? (
                                  <span className="inline-block min-w-5 px-1 py-0.5 rounded bg-primary text-primary-foreground font-black leading-none">
                                    {disp}
                                  </span>
                                ) : (
                                  <span className={scored ? "text-foreground font-black" : "text-muted-foreground font-bold"}>
                                    {disp}
                                  </span>
                                )}
                              </td>
                            );
                          })}
                          <td className="p-1.5 font-mono tabular-nums bg-muted/60 text-primary font-black border-l border-border text-sm">
                            {isFuture ? "-" : secondScore}
                          </td>
                          <td className="p-1.5 font-mono tabular-nums text-foreground text-[11px] font-bold">
                            {isFuture ? "-" : (match.battingOrder === "second" ? match.myHits ?? "-" : match.opponentHits ?? "-")}
                          </td>
                          <td className="p-1.5 pr-2.5 font-mono tabular-nums text-muted-foreground text-[11px] font-bold">
                            {isFuture ? "-" : (match.battingOrder === "second" ? match.myErrors ?? "-" : match.opponentErrors ?? "-")}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}

                {/* フッターアクション：左に速報作成、右にスタメン登録 ＆ しおり/スコア詳細 */}
                <div
                  className="p-2 bg-muted/60 border-t border-border flex items-center justify-between gap-1.5 flex-wrap"
                  onClick={(e) => e.stopPropagation()}
                >
                  {!isRainout ? (
                    <Link
                      href={`/liff/tools/news-generator?matchId=${encodeURIComponent(match.id)}`}
                      className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-lg bg-card border border-border text-foreground hover:border-primary/40 hover:bg-muted/50 text-[11px] sm:text-xs font-black transition-all active:scale-95 shadow-2xs shrink-0 whitespace-nowrap"
                    >
                      <Megaphone className="w-3.5 h-3.5 text-primary shrink-0" />
                      <span>{canEditMatch ? "速報作成" : "速報閲覧"}</span>
                    </Link>
                  ) : (
                    <span className="text-[10px] font-bold text-muted-foreground pl-1">
                      {footerStatusLabel}
                    </span>
                  )}

                  <div className="flex items-center justify-end gap-1.5 ml-auto">
                    {canEditMatch && showLineupAction && (
                      <Link
                        href={`/liff/matches/lineup?id=${match.id}`}
                        onPointerDown={() => router.prefetch("/liff/matches/lineup")}
                        className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-lg bg-card border border-border text-primary hover:border-primary/40 hover:bg-muted/50 text-[11px] sm:text-xs font-black transition-all active:scale-95 shadow-2xs shrink-0 whitespace-nowrap"
                      >
                        <Users className="w-3.5 h-3.5 shrink-0" />
                        <span>{match.hasLineup ? "スタメン編集" : "スタメン登録"}</span>
                      </Link>
                    )}
                    <Link
                      href={`/liff/matches?id=${match.id}`}
                      onPointerDown={() => handleDetailPointerDown(isScheduledMatch)}
                      className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 text-[11px] sm:text-xs font-black transition-all active:scale-95 shadow-2xs shrink-0 whitespace-nowrap"
                    >
                      {isScheduledMatch ? (
                        <>
                          <ClipboardList className="w-3.5 h-3.5 shrink-0" />
                          <span>しおり・詳細</span>
                        </>
                      ) : (
                        <>
                          <FileText className="w-3.5 h-3.5 shrink-0" />
                          <span>スコア・詳細</span>
                        </>
                      )}
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          )}
          </div>
        </div>
      </div>
    </div>
  );
}
