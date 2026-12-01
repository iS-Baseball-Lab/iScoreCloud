// filepath: src/components/liff/LineOfficialAccountCard.tsx
"use client";

import React, { useCallback, useEffect, useState } from "react";
import { SiLine } from "react-icons/si";
import {
  ArrowUpRight,
  CheckCircle2,
  Pin,
  X,
} from "lucide-react";
import {
  buildLineOfficialAccountAddUrl,
  dismissOfficialAccountBanner,
  getLineOfficialAccountId,
  isOfficialAccountBannerDismissed,
  readCachedOfficialAccountConfirmedFriend,
  resolveCombinedOfficialAccountFriendship,
  shouldRenderOfficialAccountHomeBanner,
  syncCachedOfficialAccountConfirmedFriend,
} from "@/lib/line-official-account";
import { LIFF_WEBVIEW_RESUMED_EVENT } from "@/lib/liff/runtime-recovery";
import { useLiff } from "./LiffProvider";

type OfficialAccountCardVariant =
  | "home-banner"
  | "join-complete"
  | "profile-section"
  | "menu-bar";

interface LineOfficialAccountCardProps {
  variant: OfficialAccountCardVariant;
  onActionClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
  className?: string;
}

const OA_FRIENDSHIP_SYNC_EVENT = "iscore:oa-friendship-sync";
let inflightFriendshipCheck: Promise<boolean | null> | null = null;
let lastFriendshipValue: boolean | null = null;
let lastFriendshipCheckedAt = 0;

function broadcastFriendshipUpdate(value: boolean | null): void {
  lastFriendshipValue = value;
  lastFriendshipCheckedAt = Date.now();
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(OA_FRIENDSHIP_SYNC_EVENT, { detail: { value } })
    );
  }
}

/**
 * iScoreCloud LINE公式アカウント（@261gfepc）への友だち追加・トーク起動導線コンポーネント
 * - LIFF SDK (`liff.getFriendship()`) とサーバー側 Messaging API (`GET /api/liff/official-account-friendship`) の2系統で友だち状態を自動判定
 * - 静的HTML生成時および判定中はホームバナーを描画しないことでページ更新時のちらつきを完全防止
 * - 友だち追加画面からアプリへ戻った際（focus / visibilitychange / WebView復帰）に自動再検証して即座に状態反映
 */
export function LineOfficialAccountCard({
  variant,
  onActionClick,
  className,
}: LineOfficialAccountCardProps) {
  const { liff, isInClient, isLoggedIn, isReady, profile } = useLiff();
  const [mounted, setMounted] = useState(false);
  const [friendFlag, setFriendFlag] = useState<boolean | null>(() => lastFriendshipValue);
  const [friendshipResolved, setFriendshipResolved] = useState<boolean>(
    () => lastFriendshipCheckedAt > 0
  );
  const [dismissed, setDismissed] = useState(false);
  const [cachedConfirmedFriend, setCachedConfirmedFriend] = useState(false);

  const officialAccountUrl = buildLineOfficialAccountAddUrl();
  const officialAccountId = getLineOfficialAccountId();

  useEffect(() => {
    setMounted(true);
    setDismissed(isOfficialAccountBannerDismissed());
    setCachedConfirmedFriend(
      readCachedOfficialAccountConfirmedFriend(profile?.userId)
    );
  }, [profile?.userId]);

  // 同一画面内の複数インスタンス（ホームバナー・メニューバー等）で友だち状態をリアルタイム同期
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onSync = (ev: Event) => {
      const detail = (ev as CustomEvent<{ value?: boolean | null }>).detail;
      const nextVal = detail?.value ?? null;
      setFriendFlag(nextVal);
      setFriendshipResolved(true);
      if (nextVal === true) {
        setCachedConfirmedFriend(true);
      } else if (nextVal === false) {
        setCachedConfirmedFriend(false);
      }
    };
    window.addEventListener(OA_FRIENDSHIP_SYNC_EVENT, onSync);
    return () => {
      window.removeEventListener(OA_FRIENDSHIP_SYNC_EVENT, onSync);
    };
  }, []);

  const runFriendshipCheck = useCallback(
    async (forceRefresh = false) => {
      if (!isReady) return;
      if (!isLoggedIn) {
        setFriendshipResolved(true);
        return;
      }

      const now = Date.now();
      if (!forceRefresh && lastFriendshipCheckedAt > 0 && now - lastFriendshipCheckedAt < 3000) {
        setFriendFlag(lastFriendshipValue);
        setFriendshipResolved(true);
        return;
      }

      if (!inflightFriendshipCheck || forceRefresh) {
        inflightFriendshipCheck = resolveCombinedOfficialAccountFriendship({
          liff,
          isLoggedIn,
        }).finally(() => {
          inflightFriendshipCheck = null;
        });
      }

      const flag = await inflightFriendshipCheck;
      if (flag === true) {
        syncCachedOfficialAccountConfirmedFriend(true, profile?.userId);
      } else if (flag === false) {
        syncCachedOfficialAccountConfirmedFriend(false, profile?.userId);
      }
      broadcastFriendshipUpdate(flag);
    },
    [isLoggedIn, isReady, liff, profile?.userId]
  );

  useEffect(() => {
    if (!isReady) return;
    void runFriendshipCheck(false);
  }, [isReady, runFriendshipCheck]);

  // LINEの友だち追加画面からアプリへ戻ってきた際に友だち状態を強制再検証する
  useEffect(() => {
    if (typeof window === "undefined" || !isReady || !isLoggedIn) {
      return;
    }
    const handleResume = () => {
      if (document.visibilityState === "hidden") return;
      void runFriendshipCheck(true);
    };
    window.addEventListener("focus", handleResume);
    document.addEventListener("visibilitychange", handleResume);
    window.addEventListener(LIFF_WEBVIEW_RESUMED_EVENT, handleResume);
    return () => {
      window.removeEventListener("focus", handleResume);
      document.removeEventListener("visibilitychange", handleResume);
      window.removeEventListener(LIFF_WEBVIEW_RESUMED_EVENT, handleResume);
    };
  }, [isLoggedIn, isReady, runFriendshipCheck]);

  const linkTargetProps = isInClient
    ? {}
    : ({ target: "_blank", rel: "noopener noreferrer" } as const);

  const handleDismiss = () => {
    dismissOfficialAccountBanner();
    setDismissed(true);
  };

  const handleAddClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    // クリックしただけでは友だち追加を完了していない可能性があるため自動非表示にせず、復帰時の再検証で自動判定する
    onActionClick?.(e);
  };

  // 1. ホーム画面のスリム案内カード（ハイドレーション後・未友だち＆未非表示時のみ描画してちらつきゼロ）
  if (variant === "home-banner") {
    const isAwaitingFriendshipCheck =
      !isReady || (isLoggedIn && !friendshipResolved);
    const shouldShow = shouldRenderOfficialAccountHomeBanner({
      mounted,
      dismissed,
      cachedConfirmedFriend,
      friendFlag,
      isAwaitingFriendshipCheck,
    });

    if (!shouldShow) {
      return null;
    }

    return (
      <section
        aria-label="公式LINE友だち追加のご案内"
        className={`rounded-2xl border border-border bg-card shadow-xs overflow-hidden ${className || ""}`}
      >
        <div className="h-[3px] w-full bg-[#06C755]" />
        <div className="p-3 sm:p-3.5 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0">
              <span className="w-9 h-9 rounded-xl bg-[#06C755] text-white flex items-center justify-center shrink-0 shadow-2xs mt-0.5">
                <SiLine className="w-5 h-5" />
              </span>
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <h3 className="text-xs font-black text-foreground leading-tight">
                    公式LINEを追加して1タップ起動
                  </h3>
                  <span className="px-1.5 py-0.5 rounded-md bg-muted border border-border text-[9.5px] font-mono font-bold text-muted-foreground">
                    {officialAccountId}
                  </span>
                </div>
                <p className="text-[11px] font-bold text-muted-foreground leading-snug">
                  友だち追加してトークをピン留めすると、次回から下部ボタンですぐ開けます。
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="この案内を閉じる"
              className="w-7 h-7 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={officialAccountUrl}
              {...linkTargetProps}
              onClick={handleAddClick}
              className="flex-1 h-9 px-3.5 rounded-xl bg-[#06C755] hover:bg-[#05b34c] active:scale-[0.98] text-white font-black text-xs inline-flex items-center justify-center gap-1.5 shadow-2xs transition-all"
            >
              <SiLine className="w-4 h-4 shrink-0" />
              <span>公式LINEを友だち追加</span>
              <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
            </a>
            <button
              type="button"
              onClick={handleDismiss}
              className="h-9 px-3 rounded-xl bg-muted hover:bg-muted/80 border border-border text-muted-foreground hover:text-foreground font-bold text-[11px] shrink-0 cursor-pointer transition-colors"
            >
              追加済み
            </button>
          </div>
        </div>
      </section>
    );
  }

  // 2. チーム参加申請・完了モーダル内の案内カード（友だち済み確定時は非表示）
  if (variant === "join-complete") {
    if (friendFlag === true || (friendFlag === null && cachedConfirmedFriend)) {
      return null;
    }

    return (
      <div
        className={`p-3.5 rounded-2xl bg-muted border border-border border-l-4 border-l-[#06C755] text-left space-y-2.5 ${className || ""}`}
      >
        <div className="space-y-1">
          <p className="text-xs font-black text-foreground flex items-center gap-1.5">
            <Pin className="w-3.5 h-3.5 text-[#06C755] shrink-0" />
            <span>次回から1タップで開くために（おすすめ）</span>
          </p>
          <p className="text-[11px] font-bold text-muted-foreground leading-relaxed">
            iScoreCloud公式アカウント（{officialAccountId}）を友だち追加してトークをピン留めしておくと、下部ボタンからいつでもすぐ起動できます。
          </p>
        </div>
        <a
          href={officialAccountUrl}
          {...linkTargetProps}
          onClick={handleAddClick}
          className="w-full h-10 px-4 rounded-xl bg-[#06C755] hover:bg-[#05b34c] active:scale-[0.98] text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-2xs transition-all"
        >
          <SiLine className="w-4 h-4 shrink-0" />
          <span>公式LINEを友だち追加する</span>
          <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
        </a>
      </div>
    );
  }

  const isConfirmedFriend =
    friendFlag === true || (friendFlag === null && cachedConfirmedFriend);

  // 3. ボトムナビ「メニュー」シート内の常設スリムバー
  if (variant === "menu-bar") {
    return (
      <div className={`mx-5 mt-3 shrink-0 ${className || ""}`}>
        <a
          href={officialAccountUrl}
          {...linkTargetProps}
          onClick={handleAddClick}
          className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-2xl border border-[#06C755]/35 bg-card hover:bg-muted/50 active:scale-[0.99] shadow-xs transition-all"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-[#06C755] text-white flex items-center justify-center shrink-0 shadow-2xs">
              <SiLine className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <p className="text-xs font-black text-foreground truncate leading-tight">
                  iScoreCloud 公式LINE
                </p>
                {isConfirmedFriend && (
                  <span className="px-1.5 py-0.2 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25 text-[9px] font-black shrink-0 inline-flex items-center gap-0.5">
                    <CheckCircle2 className="w-2.5 h-2.5" />
                    <span>追加済</span>
                  </span>
                )}
              </div>
              <p className="text-[10px] font-bold text-muted-foreground truncate leading-tight mt-0.5">
                {isConfirmedFriend
                  ? `トークのピン留めで下部ボタンから1タップ起動（${officialAccountId}）`
                  : `友だち追加＆ピン留めで次回すぐ開けます（${officialAccountId}）`}
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1.5 rounded-xl bg-[#06C755] text-white text-[11px] font-black inline-flex items-center gap-1 shrink-0">
            <span>{isConfirmedFriend ? "開く" : "追加"}</span>
            <ArrowUpRight className="w-3 h-3" />
          </span>
        </a>
      </div>
    );
  }

  // 4. マイプロフィール画面（/liff/profile）の常設 A-3 セクション
  return (
    <section
      className={`rounded-2xl border border-border bg-card shadow-xs overflow-hidden ${className || ""}`}
    >
      <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-[#06C755] px-4 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-7 h-7 rounded-xl bg-[#06C755] text-white flex items-center justify-center shrink-0">
            <SiLine className="w-4 h-4" />
          </span>
          <h2 className="text-sm font-black text-white truncate">
            iScoreCloud 公式LINE
          </h2>
        </div>
        {isConfirmedFriend ? (
          <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 text-[10px] font-black inline-flex items-center gap-1 shrink-0">
            <CheckCircle2 className="w-3 h-3" />
            <span>友だち追加済み</span>
          </span>
        ) : (
          <span className="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-[10px] font-mono font-bold text-slate-300 shrink-0">
            {officialAccountId}
          </span>
        )}
      </div>

      <div className="p-4 space-y-3">
        <p className="text-xs font-bold text-muted-foreground leading-relaxed">
          公式アカウント（<span className="font-mono text-foreground">{officialAccountId}</span>）を友だち追加し、LINEのトーク一覧でピン留めしておくと、下部メニューからいつでも1タップでアプリを起動できます。
        </p>

        <div className="rounded-xl bg-muted border border-border px-3 py-2.5 space-y-1">
          <p className="text-[11px] font-black text-foreground">
            💬 1対1トークで確認・ワンタップ回答に対応
          </p>
          <p className="text-[11px] font-bold text-muted-foreground leading-snug">
            公式LINEのトークで「<span className="text-foreground">今週末</span>」「<span className="text-foreground">出欠</span>」「<span className="text-foreground">配車</span>」「<span className="text-foreground">試合</span>」「<span className="text-foreground">当番</span>」「<span className="text-foreground">お知らせ</span>」「<span className="text-foreground">球場</span>」「<span className="text-foreground">集金</span>」「<span className="text-foreground">成績</span>」「<span className="text-foreground">メニュー</span>」と送るとすぐ応答します。
          </p>
        </div>

        <a
          href={officialAccountUrl}
          {...linkTargetProps}
          onClick={handleAddClick}
          className="w-full h-11 px-4 rounded-2xl bg-[#06C755] hover:bg-[#05b34c] active:scale-[0.98] text-white font-black text-xs flex items-center justify-center gap-2 shadow-xs transition-all"
        >
          <SiLine className="w-4 h-4 shrink-0" />
          <span>
            {isConfirmedFriend
              ? "公式LINEアカウントを開く"
              : "公式LINEを友だち追加する"}
          </span>
          <ArrowUpRight className="w-4 h-4 shrink-0" />
        </a>
      </div>
    </section>
  );
}
