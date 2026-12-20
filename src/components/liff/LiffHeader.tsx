// filepath: src/components/liff/LiffHeader.tsx
"use client";

import React, { useState, useEffect, useMemo } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Share2,
  Sun,
  Moon,
  Monitor,
  Check,
  User,
  Users,
  UserCircle,
  Settings,
  ShieldCheck,
  ExternalLink,
  KeyRound,
  Loader2,
  LogOut,
  Smartphone,
} from "lucide-react";
import { canManageCurrentTeam, useLiff } from "./LiffProvider";
import { warmupLiffEndpointForHref } from "@/lib/liff/api-cache";
import { buildShareableLiffPageUrl } from "@/lib/liff/liff-client";
import {
  handleLiffRootLinkClick,
  navigateToLiffRoot,
} from "@/lib/liff/navigation";
import { LIFF_WEBVIEW_RESUMED_EVENT } from "@/lib/liff/runtime-recovery";
import {
  LIFF_THEME_CHANGE_EVENT,
  syncLiffThemeClasses,
} from "@/lib/liff/theme-settings";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { JoinTeamModal } from "./JoinTeamModal";

const LineTextShareModal = dynamic(
  () =>
    import("./LineTextShareModal").then((m) => m.LineTextShareModal),
  { ssr: false }
);
const BrowserPwaGuideModal = dynamic(
  () =>
    import("./BrowserPwaGuideModal").then((m) => m.BrowserPwaGuideModal),
  { ssr: false }
);
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const APPEARANCES = [
  { id: "light", icon: Sun, label: "ライト" },
  { id: "dark", icon: Moon, label: "ダーク" },
  { id: "system", icon: Monitor, label: "端末連動" },
] as const;

type BrandLogoStage = "webp" | "png" | "fallback";

/**
 * 🛡️ 3段階フォールバック付きブランドロゴアイコン
 * - `.webp` -> `.png` -> インラインソリッドバッジの順にフォールバックし、通信瞬断や WebView GPU テクスチャ破棄でも絶対に空白化させない。
 * - `sticky` ヘッダー内での GPU レイヤー消失を防ぐため `img` 単体への `transform` トランジションを排除。
 */
function LiffBrandLogoMark({ compact = false }: { compact?: boolean }) {
  const [stage, setStage] = useState<BrandLogoStage>("webp");

  useEffect(() => {
    if (stage === "webp") return;
    const handleResume = () => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      setStage("webp");
    };
    window.addEventListener(LIFF_WEBVIEW_RESUMED_EVENT, handleResume);
    return () => {
      window.removeEventListener(LIFF_WEBVIEW_RESUMED_EVENT, handleResume);
    };
  }, [stage]);

  if (stage === "fallback") {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "rounded-[22%] bg-white dark:border dark:border-slate-700/70 flex items-center justify-center shrink-0 select-none",
          compact ? "h-8 w-8" : "h-10 w-10 sm:h-10.5 sm:w-10.5"
        )}
      >
        <svg
          viewBox="0 0 32 32"
          className={cn(compact ? "w-6 h-6" : "w-7.5 h-7.5")}
          fill="none"
        >
          <path
            d="M16 2.5L29.5 16L16 29.5L2.5 16L16 2.5Z"
            fill="#0284c7"
          />
          <path
            d="M16 2.5L20.1 6.6L10.7 16L20.1 25.4L16 29.5L2.5 16L16 2.5Z"
            fill="#1e3a8a"
          />
          <path
            d="M16 10.2L21.8 16L16 21.8L10.2 16L16 10.2Z"
            fill="#ffffff"
          />
        </svg>
      </span>
    );
  }

  return (
    <img
      src={stage === "webp" ? "/liff-logo.webp?v=3" : "/liff-logo.png?v=3"}
      alt="iScoreCloud LINEミニアプリ"
      width={compact ? 32 : 40}
      height={compact ? 32 : 40}
      decoding="sync"
      fetchPriority="high"
      onError={() => {
        setStage((prev) => (prev === "webp" ? "png" : "fallback"));
      }}
      className={cn(
        "rounded-[22%] bg-white dark:border dark:border-slate-700/70 object-contain shrink-0",
        compact ? "h-8 w-8" : "h-10 w-10 sm:h-10.5 sm:w-10.5"
      )}
    />
  );
}

interface LiffHeaderProps {
  title?: string;
  subtitle?: string;
  showBack?: boolean;
  compact?: boolean;
  shareData?: {
    title: string;
    text: string;
    url?: string;
  };
}

export function LiffHeader({ shareData, compact = false }: LiffHeaderProps) {
  const {
    liff,
    profile,
    isLoggedIn,
    isInClient,
    isStandalonePwa,
    login,
    openCurrentPageInExternalBrowser,
    logoutExternalBrowser,
    teams,
    currentTeam,
    selectTeam,
    isDemo,
    refreshTeams,
    clearPendingJoinCode,
  } = useLiff();
  const router = useRouter();
  const pathname = usePathname();
  const { theme, setTheme } = useTheme();
  const [isJoinModalOpen, setIsJoinModalOpen] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [isPwaModalOpen, setIsPwaModalOpen] = useState(false);
  const [pwaModalTab, setPwaModalTab] = useState<"guide" | "redeem">("guide");
  const [isOpeningBrowser, setIsOpeningBrowser] = useState(false);

  const handleOpenExternalBrowser = async () => {
    setIsOpeningBrowser(true);
    try {
      await openCurrentPageInExternalBrowser();
    } finally {
      setIsOpeningBrowser(false);
    }
  };

  // 保存されているアクセントカラー & デザインスタイルを全LIFF画面で自動復元
  useEffect(() => {
    syncLiffThemeClasses();
    const handleSync = () => {
      syncLiffThemeClasses();
    };
    window.addEventListener(LIFF_THEME_CHANGE_EVENT, handleSync);
    return () => window.removeEventListener(LIFF_THEME_CHANGE_EVENT, handleSync);
  }, []);

  const handleShare = () => {
    if (!shareData) return;
    setIsShareModalOpen(true);
  };

  const resolvedShareUrl = useMemo(() => {
    if (!shareData || !isShareModalOpen) return "";
    return buildShareableLiffPageUrl({
      explicitUrl: shareData.url,
      pathname,
      teamId: currentTeam?.id || null,
    });
  }, [shareData, isShareModalOpen, pathname, currentTeam?.id]);

  const initialShareBody = useMemo(() => {
    if (!shareData) return "";
    const cleanTitle = shareData.title.trim() || "iScoreCloud LINEミニアプリ";
    const cleanText = shareData.text.trim();
    return cleanText ? `⚾ ${cleanTitle}\n\n${cleanText}` : `⚾ ${cleanTitle}`;
  }, [shareData]);

  const orgDisplayName = currentTeam?.orgName || currentTeam?.name || "チーム";
  const teamDisplayName = isDemo
    ? "🌟 体験デモチーム"
    : currentTeam?.teamName || currentTeam?.shortName || "チームHUB";

  const displayName = profile?.displayName || "メンバー";
  const userInitial = displayName.slice(0, 1).toUpperCase();
  const visibleTeams = teams.filter((t) =>
    Boolean(t.id === "demo-team" || t.isDemo || t.isMember)
  );
  const appSubtitleLabel = isInClient
    ? "LINEミニアプリ"
    : isStandalonePwa
      ? "ホーム画面アプリ"
      : "ブラウザ版";
  const authStatusLabel = isLoggedIn
    ? isInClient
      ? "LINEミニアプリ連携中"
      : isStandalonePwa
        ? "ホーム画面アプリ（ログイン中）"
        : "ブラウザ版（LINEログイン中）"
    : "未ログイン（体験デモ）";

  return (
    <header
      className={cn(
        "sticky top-0 z-40 w-full shrink-0 bg-card border-b border-border shadow-xs transition-colors duration-200 pt-[env(safe-area-inset-top)]"
      )}
    >
      <div
        className={cn(
          "flex items-center justify-between",
          compact
            ? "h-10.5 px-2.5 sm:px-3 gap-2"
            : "h-14 sm:h-16 px-3 sm:px-4 gap-2 sm:gap-3"
        )}
      >
        {/* 🌟 1. 左側: ロゴ & ブランド (iScoreCloud LINEミニアプリ) */}
        <Link
          href="/liff"
          onPointerDown={() => warmupLiffEndpointForHref("/liff", currentTeam?.id)}
          onClick={(e) => handleLiffRootLinkClick(e, router, pathname)}
          className={cn(
            "flex items-center shrink-0 group outline-hidden",
            compact ? "gap-1.5" : "gap-2"
          )}
          title="チームHUBトップへ"
        >
          <LiffBrandLogoMark compact={compact} />
          <div className="flex flex-col justify-center">
            <h1
              className={cn(
                "pr-1 font-black italic tracking-tighter text-foreground leading-[0.95] group-hover:text-primary transition-colors",
                compact ? "text-[13.5px]" : "text-[15px] sm:text-lg"
              )}
            >
              iScore<span className="text-primary">Cloud</span>
            </h1>
            {!compact && (
              <span className="text-[10.5px] sm:text-[11px] font-bold text-muted-foreground tracking-tight leading-none -mt-px select-none whitespace-nowrap">
                {appSubtitleLabel}
              </span>
            )}
          </div>
        </Link>

        {/* 🌟 2. 右側: TeamSwitcher & UserProfileMenu */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 justify-end flex-1">
          {/* チーム切り替えバッジ (TeamSwitcher) — modal={false} で Radix の body pointer-events ロック残留を防止 */}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className={cn(
                  "flex items-center rounded-full border text-left text-foreground shadow-xs hover:opacity-90 transition-colors cursor-pointer flex-1 min-w-0 max-w-[190px] min-[400px]:max-w-[225px] sm:max-w-[285px] outline-hidden select-none",
                  compact ? "gap-1.5 pl-1 pr-2 py-0.5" : "gap-2 pl-1 pr-2.5 py-1",
                  isDemo
                    ? "bg-amber-50 dark:bg-slate-900 border-amber-500"
                    : "bg-muted border-border"
                )}
                title={`${orgDisplayName} (${teamDisplayName})`}
              >
                <Avatar
                  className={cn(
                    "border border-border bg-card shrink-0",
                    compact ? "h-6.5 w-6.5" : "h-8 w-8 sm:h-8.5 sm:w-8.5"
                  )}
                >
                  {currentTeam?.logoImageUrl && (
                    <AvatarImage
                      src={currentTeam.logoImageUrl}
                      alt={orgDisplayName}
                      className="object-contain"
                    />
                  )}
                  <AvatarFallback
                    className={cn(
                      "w-full h-full flex items-center justify-center font-black select-none bg-card text-primary",
                      compact ? "text-[10px]" : "text-xs"
                    )}
                  >
                    {orgDisplayName.slice(0, 2).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div className="flex flex-col justify-center overflow-hidden min-w-0 flex-1">
                  <span
                    className={cn(
                      "font-black tracking-tight text-foreground truncate leading-tight",
                      compact ? "text-[11px]" : "text-[11.5px] sm:text-xs"
                    )}
                  >
                    {orgDisplayName}
                  </span>
                  {!compact && (
                    <span
                      className={`text-[9.5px] font-black uppercase truncate leading-none mt-0.5 ${
                        isDemo
                          ? "text-amber-600 dark:text-amber-400 font-black"
                          : "text-muted-foreground font-bold"
                      }`}
                    >
                      {teamDisplayName}
                    </span>
                  )}
                </div>
                <ChevronDown className="h-3.5 w-3.5 text-primary shrink-0 ml-0.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="z-[10050] w-64 rounded-2xl border border-border bg-card p-1.5 shadow-xl space-y-1"
            >
              <DropdownMenuLabel className="text-[10px] font-bold text-muted-foreground uppercase px-2 py-1">
                チーム切り替え
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {visibleTeams.map((t) => {
                const itemOrgLabel = t.orgName || t.name || "チーム";
                return (
                  <DropdownMenuItem
                    key={t.id}
                    onSelect={() => {
                      const isTeamChanged = currentTeam?.id !== t.id;
                      selectTeam(t.id);
                      if (isTeamChanged) {
                        requestAnimationFrame(() => {
                          navigateToLiffRoot(router, pathname);
                        });
                      }
                    }}
                    className={`flex items-center justify-between p-2 cursor-pointer rounded-xl font-black text-xs ${
                      currentTeam?.id === t.id
                        ? "bg-primary/10 text-primary"
                        : "hover:bg-muted"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Avatar className="h-7 w-7 border border-border bg-card shrink-0">
                        {t.logoImageUrl && (
                          <AvatarImage
                            src={t.logoImageUrl}
                            alt={itemOrgLabel}
                            className="object-contain"
                          />
                        )}
                        <AvatarFallback className="text-[10px] font-black bg-card text-primary">
                          {itemOrgLabel.slice(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div className="flex flex-col min-w-0">
                        <span className="truncate">{itemOrgLabel}</span>
                        <span className="text-[9px] text-muted-foreground font-medium">
                          {t.teamName}
                        </span>
                      </div>
                    </div>
                    {currentTeam?.id === t.id && (
                      <Check className="w-4 h-4 text-primary shrink-0" />
                    )}
                  </DropdownMenuItem>
                );
              })}

              <DropdownMenuSeparator />
              {canManageCurrentTeam(currentTeam, isDemo) &&
                (isDemo ||
                  visibleTeams.filter(
                    (t) => t.id !== "demo-team" && !t.isDemo
                  ).length > 1) && (
                  <DropdownMenuItem
                    onSelect={() => {
                      router.push("/liff/admin/teams?sort=1");
                    }}
                    className="flex items-center gap-2 p-2 cursor-pointer font-black text-xs text-foreground hover:bg-muted rounded-xl"
                  >
                    <ArrowUpDown className="w-4 h-4 text-teal-600" />
                    <span>編成の並び順を設定</span>
                  </DropdownMenuItem>
                )}
              <DropdownMenuItem
                onSelect={() => setIsJoinModalOpen(true)}
                className="flex items-center gap-2 p-2 cursor-pointer font-black text-xs text-primary hover:bg-primary/10 rounded-xl"
              >
                <Users className="w-4 h-4" />
                <span>招待コードでチームに参加</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* 🌐 LINEミニアプリ内のみ：1タップでブラウザへ自動引き継ぎ起動 */}
          {isInClient && (
            <button
              type="button"
              onClick={() => void handleOpenExternalBrowser()}
              disabled={isOpeningBrowser}
              aria-label="ブラウザで開く（LINEと同時閲覧）"
              title="ブラウザで開く（LINEと同時閲覧）"
              className="h-8 w-8 sm:h-9 sm:w-9 rounded-full border border-border bg-muted hover:bg-muted/80 text-foreground flex items-center justify-center shrink-0 active:scale-95 transition-all cursor-pointer disabled:opacity-60"
            >
              {isOpeningBrowser ? (
                <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin text-primary" />
              ) : (
                <ExternalLink className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-primary" />
              )}
            </button>
          )}

          {/* 🌟 ユーザープロフィールメニュー（スリム化版） */}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="relative flex items-center justify-center rounded-full p-0 outline-hidden shrink-0 active:scale-95 transition-transform cursor-pointer"
                aria-label="ユーザーメニュー"
              >
                <Avatar
                  className={cn(
                    "border border-border hover:border-primary/60 transition-colors bg-card",
                    compact ? "h-7.5 w-7.5" : "h-9 w-9 sm:h-9.5 sm:w-9.5"
                  )}
                >
                  {profile?.pictureUrl && (
                    <AvatarImage src={profile.pictureUrl} alt={displayName} />
                  )}
                  <AvatarFallback
                    className={cn(
                      "bg-primary/20 text-primary font-black",
                      compact ? "text-xs" : "text-sm"
                    )}
                  >
                    {userInitial}
                  </AvatarFallback>
                </Avatar>
              </button>
            </DropdownMenuTrigger>

            <DropdownMenuContent
              align="end"
              className="z-[10050] w-68 sm:w-72 rounded-2xl border border-border bg-card p-2.5 shadow-2xl space-y-2"
            >
              {/* ユーザー情報ヘッダー */}
              <div className="flex items-center gap-2.5 p-2 rounded-xl bg-muted border border-border">
                <Avatar className="h-10 w-10 border border-border bg-card">
                  {profile?.pictureUrl && (
                    <AvatarImage src={profile.pictureUrl} alt={displayName} />
                  )}
                  <AvatarFallback className="bg-primary text-primary-foreground font-black text-sm">
                    {userInitial}
                  </AvatarFallback>
                </Avatar>
                <div className="flex flex-col min-w-0 flex-1">
                  <span className="text-xs sm:text-sm font-black text-foreground truncate">
                    {displayName}
                  </span>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        isLoggedIn ? "bg-[#06C755]" : "bg-amber-500"
                      }`}
                    />
                    <span className="text-[10px] font-bold text-muted-foreground truncate">
                      {authStatusLabel}
                    </span>
                  </div>
                </div>
              </div>

              {!isLoggedIn && (
                <div className="space-y-1">
                  <DropdownMenuItem
                    onClick={login}
                    className="flex items-center gap-2 p-2.5 cursor-pointer font-black text-xs text-white bg-[#06C755] hover:bg-[#05b34c] focus:bg-[#05b34c] focus:text-white rounded-xl"
                  >
                    <User className="w-4 h-4" />
                    <span>LINEでログインして名前を表示</span>
                  </DropdownMenuItem>
                  {!isInClient && (
                    <DropdownMenuItem
                      onSelect={() => {
                        setPwaModalTab("redeem");
                        setIsPwaModalOpen(true);
                      }}
                      className="flex items-center gap-2 p-2 cursor-pointer font-black text-xs text-primary hover:bg-primary/10 rounded-xl"
                    >
                      <KeyRound className="w-4 h-4" />
                      <span>6桁引き継ぎコードでログイン</span>
                    </DropdownMenuItem>
                  )}
                </div>
              )}

              <DropdownMenuSeparator className="bg-border" />

              {/* 👤 マイプロフィール & ⚙️ 画面・メニュー設定（＋管理者のみチーム管理） */}
              <div className="space-y-1">
                <DropdownMenuItem asChild>
                  <Link
                    href="/liff/profile"
                    onPointerDown={() =>
                      warmupLiffEndpointForHref("/liff/profile", currentTeam?.id)
                    }
                    className="flex items-center justify-between p-2 cursor-pointer rounded-xl hover:bg-muted transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-slate-500/12 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                        <UserCircle className="w-4.5 h-4.5" />
                      </span>
                      <div className="flex flex-col min-w-0">
                        <span className="text-xs font-black text-foreground">
                          マイプロフィール
                        </span>
                        <span className="text-[10px] font-bold text-muted-foreground truncate">
                          表示名・お子様紐付け・マイカー登録
                        </span>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
                  </Link>
                </DropdownMenuItem>

                <DropdownMenuItem asChild>
                  <Link
                    href="/liff/settings"
                    className="flex items-center justify-between p-2 cursor-pointer rounded-xl hover:bg-muted transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-slate-500/12 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                        <Settings className="w-4 h-4" />
                      </span>
                      <div className="flex flex-col min-w-0">
                        <span className="text-xs font-black text-foreground">
                          画面・メニュー設定
                        </span>
                        <span className="text-[10px] font-bold text-muted-foreground truncate">
                          ホーム・下部ナビ・外観カスタム
                        </span>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
                  </Link>
                </DropdownMenuItem>

                {canManageCurrentTeam(currentTeam, isDemo) && (
                  <DropdownMenuItem asChild>
                    <Link
                      href="/liff/admin"
                      onPointerDown={() =>
                        warmupLiffEndpointForHref("/liff/admin", currentTeam?.id)
                      }
                      className="flex items-center justify-between p-2 cursor-pointer rounded-xl hover:bg-muted transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-8 h-8 rounded-lg bg-slate-500/12 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                          <ShieldCheck className="w-4 h-4" />
                        </span>
                        <div className="flex flex-col min-w-0">
                          <span className="text-xs font-black text-foreground">
                            チーム管理
                          </span>
                          <span className="text-[10px] font-bold text-muted-foreground truncate">
                            参加承認・編成・権限・車両マスタ
                          </span>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
                    </Link>
                  </DropdownMenuItem>
                )}

                {isInClient && (
                  <DropdownMenuItem
                    onSelect={() => {
                      void handleOpenExternalBrowser();
                    }}
                    className="flex items-center justify-between p-2 cursor-pointer rounded-xl hover:bg-muted transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-primary/12 text-primary flex items-center justify-center shrink-0">
                        <ExternalLink className="w-4 h-4" />
                      </span>
                      <div className="flex flex-col min-w-0">
                        <span className="text-xs font-black text-foreground">
                          ブラウザで開く（LINEと同時閲覧）
                        </span>
                        <span className="text-[10px] font-bold text-muted-foreground truncate">
                          自動ログインで Safari / Chrome 起動
                        </span>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
                  </DropdownMenuItem>
                )}

                <DropdownMenuItem
                  onSelect={() => {
                    setPwaModalTab("guide");
                    setIsPwaModalOpen(true);
                  }}
                  className="flex items-center justify-between p-2 cursor-pointer rounded-xl hover:bg-muted transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-8 h-8 rounded-lg bg-teal-500/12 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
                      <Smartphone className="w-4 h-4" />
                    </span>
                    <div className="flex flex-col min-w-0">
                      <span className="text-xs font-black text-foreground">
                        ホーム画面アプリ・6桁コード
                      </span>
                      <span className="text-[10px] font-bold text-muted-foreground truncate">
                        独立アプリ追加手順と引き継ぎ発行
                      </span>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
                </DropdownMenuItem>
              </div>

              <DropdownMenuSeparator className="bg-border" />

              {/* 🌓 外観モード (クイック切替) */}
              <div className="pt-0.5">
                <p className="text-[10px] font-black text-muted-foreground mb-1.5 pl-1">
                  外観モード
                </p>
                <div className="flex gap-1 p-1 rounded-2xl bg-muted border border-border">
                  {APPEARANCES.map((a) => {
                    const Icon = a.icon;
                    const isActive = theme === a.id;
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          setTheme(a.id);
                        }}
                        className={cn(
                          "flex-1 flex flex-col items-center justify-center py-1.5 gap-1 rounded-xl border transition-all active:scale-95",
                          isActive
                            ? "bg-card border-border text-foreground font-black shadow-xs"
                            : "border-transparent text-muted-foreground hover:text-foreground font-bold"
                        )}
                      >
                        <Icon
                          className={cn("h-4 w-4", isActive && "text-primary")}
                        />
                        <span className="text-[10px] leading-tight">
                          {a.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* LINEシェア */}
              {shareData && (
                <>
                  <DropdownMenuSeparator className="bg-border" />
                  <DropdownMenuItem
                    onClick={handleShare}
                    className="flex items-center gap-2 p-2 cursor-pointer font-bold text-xs rounded-xl"
                  >
                    <Share2 className="w-4 h-4 text-[#06C755]" />
                    <span>LINEでチームに共有</span>
                  </DropdownMenuItem>
                </>
              )}

              {/* 外部ブラウザ・ホーム画面アプリからのログアウト */}
              {!isInClient && isLoggedIn && (
                <>
                  <DropdownMenuSeparator className="bg-border" />
                  <DropdownMenuItem
                    onSelect={() => {
                      void logoutExternalBrowser();
                    }}
                    className="flex items-center gap-2 p-2 cursor-pointer font-bold text-xs text-rose-600 dark:text-rose-400 focus:text-rose-600 rounded-xl"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>ブラウザからログアウト</span>
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* 🌟 iScore シグネチャーのソリッドテーマライン */}
      <div className="h-[2px] w-full bg-primary" />

      {/* チーム参加申請モーダル */}
      <JoinTeamModal
        isOpen={isJoinModalOpen}
        onClose={() => {
          clearPendingJoinCode();
          setIsJoinModalOpen(false);
        }}
        onSuccess={({ status }) => {
          clearPendingJoinCode();
          void refreshTeams();
          if (status === "active") {
            setIsJoinModalOpen(false);
            navigateToLiffRoot(router, pathname);
          }
        }}
      />

      {isPwaModalOpen && (
        <BrowserPwaGuideModal
          isOpen={isPwaModalOpen}
          onClose={() => setIsPwaModalOpen(false)}
          initialTab={pwaModalTab}
        />
      )}

      {shareData && isShareModalOpen && (
        <LineTextShareModal
          isOpen={isShareModalOpen}
          onClose={() => setIsShareModalOpen(false)}
          title="ページ共有テキストの作成・共有"
          subtitle={shareData.title}
          accent="teal"
          contextKey={`header:${pathname}:${shareData.title}`}
          initialText={initialShareBody}
          shareUrl={resolvedShareUrl}
          shareUrlChipLabel="ミニアプリURL"
          shareUrlPrefix="📲 ミニアプリで開く:"
          defaultIncludeUrl={true}
          liff={liff}
          copySuccessMessage="共有テキストをクリップボードにコピーしました！"
          lineSuccessMessage="LINEへ共有テキストを送信しました！"
        />
      )}
    </header>
  );
}
