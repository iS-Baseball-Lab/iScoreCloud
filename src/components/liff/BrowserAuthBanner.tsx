// filepath: src/components/liff/BrowserAuthBanner.tsx
"use client";

import React, { useCallback, useState } from "react";
import { KeyRound, Loader2, LogIn, Smartphone, X } from "lucide-react";
import { useLiff } from "@/components/liff/LiffProvider";
import { BrowserPwaGuideModal } from "@/components/liff/BrowserPwaGuideModal";
import { normalizeSixDigitPairingCode } from "@/lib/liff/browser-handoff";

const BANNER_DISMISS_SESSION_KEY = "iscore_browser_auth_banner_dismissed_v1";

/**
 * 外部ブラウザ・ホーム画面アプリ（PWA）で未ログイン閲覧中のみ表示されるログイン導線
 * - iOS/Android ホーム画面アプリ（standalone）: 6桁引き継ぎコードをその場で直接入力できる A-3 カード
 * - 通常ブラウザ（Safari / Chrome / PC / iPad）: LINEログイン＆6桁コード導線のコンパクト帯
 */
export function BrowserAuthBanner() {
  const {
    isReady,
    isInClient,
    isStandalonePwa,
    isHandoffRedeeming,
    isLoggedIn,
    isLoadingTeam,
    login,
    redeemBrowserHandoffCode,
  } = useLiff();

  const [dismissed, setDismissed] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return sessionStorage.getItem(BANNER_DISMISS_SESSION_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [inlineCode, setInlineCode] = useState("");
  const [isRedeeming, setIsRedeeming] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [isRedeemModalOpen, setIsRedeemModalOpen] = useState(false);

  const handleDismiss = useCallback(() => {
    setDismissed(true);
    try {
      sessionStorage.setItem(BANNER_DISMISS_SESSION_KEY, "1");
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleInlineSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setInlineError(null);
      const normalized = normalizeSixDigitPairingCode(inlineCode);
      if (!normalized) {
        setInlineError("6桁の数字を入力してください");
        return;
      }
      setIsRedeeming(true);
      try {
        const res = await redeemBrowserHandoffCode(normalized);
        if (!res.ok) {
          setInlineError(res.error || "コードを確認できませんでした");
        } else {
          setInlineCode("");
        }
      } finally {
        setIsRedeeming(false);
      }
    },
    [inlineCode, redeemBrowserHandoffCode]
  );

  if (
    dismissed ||
    !isReady ||
    isLoadingTeam ||
    isInClient ||
    isLoggedIn ||
    isHandoffRedeeming
  ) {
    return null;
  }

  if (isStandalonePwa) {
    return (
      <div className="px-3 pt-3 shrink-0">
        <div className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
          <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-[#06C755] px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Smartphone className="w-4 h-4 text-[#06C755] shrink-0" />
              <span className="text-xs font-black text-white truncate">
                ホーム画面アプリ 初回ログイン
              </span>
            </div>
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="体験デモのまま閲覧する"
              className="w-6 h-6 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="p-3.5 space-y-2.5">
            <p className="text-[11px] font-bold text-muted-foreground leading-relaxed">
              LINEミニアプリ（またはSafari）の右上アイコン ➔{" "}
              <strong className="text-foreground">「ホーム画面アプリ・6桁コード」</strong>{" "}
              で6桁を発行して入力すると、以後180日間自動ログインされます。
            </p>

            <form onSubmit={handleInlineSubmit} className="flex items-center gap-2">
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="6桁コード"
                value={inlineCode}
                onChange={(e) => {
                  setInlineCode(e.target.value);
                  if (inlineError) setInlineError(null);
                }}
                className="flex-1 min-w-0 h-10 rounded-xl border border-border focus:border-primary bg-background px-3 text-center font-mono text-base font-black tracking-[0.2em] text-foreground outline-hidden"
              />
              <button
                type="submit"
                disabled={isRedeeming}
                className="h-10 px-4 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
              >
                {isRedeeming ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <KeyRound className="w-3.5 h-3.5" />
                )}
                <span>ログイン</span>
              </button>
            </form>

            {inlineError && (
              <p className="text-[11px] font-black text-rose-600 dark:text-rose-400">
                {inlineError}
              </p>
            )}

            <button
              type="button"
              onClick={login}
              className="w-full h-9 rounded-xl bg-[#06C755] hover:bg-[#05b34c] text-white text-[11.5px] font-black inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>LINEアカウントで直接ログイン</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="px-3 pt-2.5 shrink-0">
        <div className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
          <div className="bg-[#0f172a] text-slate-50 border-b-[2px] border-[#06C755] px-3 py-2 flex items-center justify-between gap-2">
            <span className="text-[11px] font-black truncate">
              ブラウザ版（未ログイン・体験デモ表示中）
            </span>
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="閉じる"
              className="w-6 h-6 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="px-3 py-2.5 flex items-center gap-2">
            <button
              type="button"
              onClick={login}
              className="flex-1 h-9 rounded-xl bg-[#06C755] hover:bg-[#05b34c] text-white text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5 shrink-0" />
              <span>LINEでログイン</span>
            </button>
            <button
              type="button"
              onClick={() => setIsRedeemModalOpen(true)}
              className="h-9 px-3 rounded-xl border border-border bg-muted hover:bg-muted/80 text-foreground text-xs font-black inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5 text-primary shrink-0" />
              <span>6桁コード</span>
            </button>
          </div>
        </div>
      </div>

      <BrowserPwaGuideModal
        isOpen={isRedeemModalOpen}
        onClose={() => setIsRedeemModalOpen(false)}
        initialTab="redeem"
      />
    </>
  );
}
