// filepath: src/components/liff/BrowserPwaGuideModal.tsx
"use client";

import React, { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  Monitor,
  RefreshCw,
  Smartphone,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useLiff } from "@/components/liff/LiffProvider";
import {
  detectClientPwaPlatform,
  formatSixDigitPairingCode,
  normalizeSixDigitPairingCode,
} from "@/lib/liff/browser-handoff";
import { cn } from "@/lib/utils";

type ModalTab = "guide" | "redeem";
type PlatformTab = "ios" | "android" | "desktop";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

interface BrowserPwaGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: ModalTab;
}

const APP_LAUNCH_URL = "https://iscorecloud.com/liff";

function formatRemainingTime(expiresAtMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((expiresAtMs - nowMs) / 1000));
  const min = Math.floor(diffSec / 60);
  const sec = diffSec % 60;
  return `${min}:${String(sec).padStart(2, "0")}`;
}

export function BrowserPwaGuideModal({
  isOpen,
  onClose,
  initialTab = "guide",
}: BrowserPwaGuideModalProps) {
  const {
    isInClient,
    isLoggedIn,
    isStandalonePwa,
    profile,
    currentTeam,
    login,
    openCurrentPageInExternalBrowser,
    redeemBrowserHandoffCode,
  } = useLiff();

  const [mounted, setMounted] = useState(false);
  const [activeTab, setActiveTab] = useState<ModalTab>(initialTab);
  const [platform, setPlatform] = useState<PlatformTab>("ios");
  const [isOpeningBrowser, setIsOpeningBrowser] = useState(false);

  // 6桁コード発行状態
  const [issuedCode, setIssuedCode] = useState<string>("");
  const [issuedExpiresAt, setIssuedExpiresAt] = useState<number>(0);
  const [isIssuingCode, setIsIssuingCode] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);
  const [urlCopied, setUrlCopied] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // 6桁コード入力状態
  const [inputCode, setInputCode] = useState("");
  const [isRedeeming, setIsRedeeming] = useState(false);
  const [redeemError, setRedeemError] = useState<string | null>(null);

  // Android Chrome インストールプロンプト
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    setMounted(true);
    setPlatform(detectClientPwaPlatform());
  }, []);

  useEffect(() => {
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setRedeemError(null);
      setNowMs(Date.now());
    }
  }, [initialTab, isOpen]);

  useEffect(() => {
    if (!isOpen || !issuedCode || !issuedExpiresAt) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, issuedCode, issuedExpiresAt]);

  const isCodeExpired = Boolean(issuedExpiresAt && nowMs >= issuedExpiresAt);

  const handleIssuePairCode = useCallback(async () => {
    setIsIssuingCode(true);
    try {
      const res = await fetch("/api/liff/browser-handoff/issue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "pair_code",
          teamId: currentTeam && !currentTeam.isDemo ? currentTeam.id : undefined,
          pictureUrl: profile?.pictureUrl,
        }),
        cache: "no-store",
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        code?: string;
        expiresAt?: number;
        error?: string;
      } | null;

      if (!res.ok || !json?.success || !json.code || !json.expiresAt) {
        toast.error(json?.error || "6桁コードの発行に失敗しました");
        return;
      }
      setIssuedCode(json.code);
      setIssuedExpiresAt(json.expiresAt);
      setNowMs(Date.now());
      setCodeCopied(false);
    } catch {
      toast.error("通信エラーにより6桁コードを発行できませんでした");
    } finally {
      setIsIssuingCode(false);
    }
  }, [currentTeam, profile?.pictureUrl]);

  const handleCopyCode = useCallback(async () => {
    if (!issuedCode) return;
    try {
      await navigator.clipboard.writeText(issuedCode);
      setCodeCopied(true);
      toast.success("6桁コードをコピーしました");
      window.setTimeout(() => setCodeCopied(false), 2000);
    } catch {
      toast.error("コピーに失敗しました");
    }
  }, [issuedCode]);

  const handleCopyAppUrl = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(APP_LAUNCH_URL);
      setUrlCopied(true);
      toast.success("アプリURLをコピーしました");
      window.setTimeout(() => setUrlCopied(false), 2000);
    } catch {
      toast.error("URLのコピーに失敗しました");
    }
  }, []);

  const handleOpenInBrowser = useCallback(async () => {
    setIsOpeningBrowser(true);
    try {
      await openCurrentPageInExternalBrowser();
    } finally {
      setIsOpeningBrowser(false);
    }
  }, [openCurrentPageInExternalBrowser]);

  const handleTriggerInstallPrompt = useCallback(async () => {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === "accepted") {
        toast.success("ホーム画面への追加を開始しました");
      }
      setInstallPrompt(null);
    } catch {
      // ignore prompt cancellation errors
    }
  }, [installPrompt]);

  const handleRedeemSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setRedeemError(null);
      const normalized = normalizeSixDigitPairingCode(inputCode);
      if (!normalized) {
        setRedeemError("6桁の数字を入力してください");
        return;
      }
      setIsRedeeming(true);
      try {
        const res = await redeemBrowserHandoffCode(normalized);
        if (res.ok) {
          setInputCode("");
          onClose();
        } else {
          setRedeemError(res.error || "ログインに失敗しました");
        }
      } finally {
        setIsRedeeming(false);
      }
    },
    [inputCode, onClose, redeemBrowserHandoffCode]
  );

  if (!mounted || !isOpen) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[10050] flex items-center justify-center bg-slate-950/70 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="ホーム画面アプリ・ブラウザ同時利用"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[90dvh] flex flex-col rounded-2xl border border-border bg-card shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* A-3 上帯ダークキャップ（単色ソリッド） */}
        <div className="shrink-0 bg-[#0f172a] text-slate-50 border-b-[3px] border-primary px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
              <Smartphone className="w-4 h-4 text-sky-400" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-black leading-tight text-white truncate">
                ホーム画面アプリ・6桁コード
              </h2>
              <p className="text-[10px] font-bold text-slate-300 truncate">
                LINEトークと閉じずに並行して使える独立アプリ化
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* タブ切替 */}
        <div className="shrink-0 px-4 pt-3 pb-2 bg-card border-b border-border">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-muted border border-border">
            <button
              type="button"
              onClick={() => setActiveTab("guide")}
              className={cn(
                "h-9 rounded-lg text-xs font-black transition-colors cursor-pointer",
                activeTab === "guide"
                  ? "bg-card text-foreground border border-border shadow-2xs"
                  : "text-muted-foreground hover:text-foreground border border-transparent"
              )}
            >
              ブラウザ・ホーム画面へ
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("redeem")}
              className={cn(
                "h-9 rounded-lg text-xs font-black transition-colors cursor-pointer",
                activeTab === "redeem"
                  ? "bg-card text-foreground border border-border shadow-2xs"
                  : "text-muted-foreground hover:text-foreground border border-transparent"
              )}
            >
              6桁コードでログイン
            </button>
          </div>
        </div>

        {/* 本文エリア */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {activeTab === "guide" ? (
            <>
              {/* 1. LINEミニアプリ内：1タップブラウザ起動 */}
              {isInClient && (
                <div className="rounded-xl border border-border bg-muted/60 p-3 space-y-2">
                  <p className="text-xs font-black text-foreground">
                    ① 今見ている画面をそのままブラウザで開く
                  </p>
                  <p className="text-[11px] font-bold text-muted-foreground leading-relaxed">
                    ログイン状態を自動引き継ぎして Safari / Chrome で開くため、LINEトークに戻ってもアプリが閉じません。
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleOpenInBrowser()}
                    disabled={isOpeningBrowser}
                    className="w-full h-11 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black flex items-center justify-center gap-2 shadow-xs active:scale-[0.98] transition-all cursor-pointer disabled:opacity-70"
                  >
                    {isOpeningBrowser ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ExternalLink className="w-4 h-4" />
                    )}
                    <span>今すぐブラウザで開く（自動ログイン）</span>
                  </button>
                </div>
              )}

              {/* 2. ログイン中：6桁引き継ぎコード発行 */}
              {isLoggedIn && (
                <div className="rounded-xl border border-border bg-card p-3.5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-black text-foreground flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5 text-primary" />
                        <span>ホーム画面アプリ用 6桁引き継ぎコード</span>
                      </p>
                      <p className="text-[11px] font-bold text-muted-foreground mt-0.5 leading-relaxed">
                        ホーム画面に追加したアプリで一度だけ入力すると、180日間自動ログインされます。
                      </p>
                    </div>
                  </div>

                  {issuedCode && !isCodeExpired ? (
                    <div className="rounded-xl border-2 border-primary bg-muted/50 p-3 space-y-2.5 text-center">
                      <div className="font-mono text-3xl font-black tracking-[0.22em] text-foreground select-all">
                        {formatSixDigitPairingCode(issuedCode)}
                      </div>
                      <div className="flex items-center justify-center gap-2 text-[11px] font-black text-primary">
                        <span>有効期限 残り {formatRemainingTime(issuedExpiresAt, nowMs)}</span>
                        <span className="text-muted-foreground">（1回限り）</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => void handleCopyCode()}
                          className="h-9 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          {codeCopied ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>コピー済</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>コピー</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleIssuePairCode()}
                          disabled={isIssuingCode}
                          className="h-9 rounded-lg border border-border bg-card hover:bg-muted text-foreground text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          {isIssuingCode ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="w-3.5 h-3.5" />
                          )}
                          <span>再発行</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleIssuePairCode()}
                      disabled={isIssuingCode}
                      className="w-full h-10 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                    >
                      {isIssuingCode ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <KeyRound className="w-4 h-4" />
                      )}
                      <span>
                        {issuedCode && isCodeExpired
                          ? "期限切れのため再発行する"
                          : "6桁コードを発行する（5分間有効）"}
                      </span>
                    </button>
                  )}
                </div>
              )}

              {/* 3. ホーム画面に追加する手順 */}
              <div className="rounded-xl border border-border bg-card p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-black text-foreground">
                    ホーム画面に追加する方法（完全アプリ風）
                  </p>
                  {isStandalonePwa && (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-black shrink-0">
                      利用中
                    </span>
                  )}
                </div>

                {installPrompt && (
                  <button
                    type="button"
                    onClick={() => void handleTriggerInstallPrompt()}
                    className="w-full h-10 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>この端末のホーム画面に追加する</span>
                  </button>
                )}

                <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-muted border border-border">
                  {(
                    [
                      { id: "ios", label: "iPhone", Icon: Smartphone },
                      { id: "android", label: "Android", Icon: Smartphone },
                      { id: "desktop", label: "PC・iPad", Icon: Monitor },
                    ] as const
                  ).map(({ id, label, Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setPlatform(id)}
                      className={cn(
                        "h-8 rounded-lg text-[11px] font-black inline-flex items-center justify-center gap-1 cursor-pointer",
                        platform === id
                          ? "bg-card text-foreground border border-border shadow-2xs"
                          : "text-muted-foreground hover:text-foreground border border-transparent"
                      )}
                    >
                      <Icon className="w-3 h-3 shrink-0" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                {platform === "ios" && (
                  <ol className="space-y-2 text-[11.5px] font-bold text-foreground leading-relaxed list-decimal list-inside">
                    <li>まず上のボタンまたは下のURLをコピーして <strong>Safari</strong> で開きます。</li>
                    <li>Safari下部の <strong>共有ボタン（□↑）</strong> をタップします。</li>
                    <li><strong>「ホーム画面に追加」</strong> を選んで「追加」を押します。</li>
                    <li>ホーム画面のアイコンから開き、初回だけ発行した <strong>6桁コード</strong> を入力すれば完了です。</li>
                  </ol>
                )}

                {platform === "android" && (
                  <ol className="space-y-2 text-[11.5px] font-bold text-foreground leading-relaxed list-decimal list-inside">
                    <li>上のボタンまたは下のURLをコピーして <strong>Chrome</strong> で開きます。</li>
                    <li>右上の <strong>メニュー（⋮）</strong> をタップします。</li>
                    <li><strong>「ホーム画面に追加」</strong> または「アプリをインストール」を選びます。</li>
                    <li>ホーム画面から起動し、<strong>6桁コード</strong> または LINEログインで完了です。</li>
                  </ol>
                )}

                {platform === "desktop" && (
                  <ol className="space-y-2 text-[11.5px] font-bold text-foreground leading-relaxed list-decimal list-inside">
                    <li>下のURLをブラウザ（Chrome / Edge / Safari）で開きます。</li>
                    <li>ブックマーク登録、またはアドレスバー右端の「インストール」を押します。</li>
                    <li>スマホのLINEミニアプリで発行した <strong>6桁コード</strong> か、LINEログインですぐ使えます。</li>
                  </ol>
                )}

                <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/60 px-2.5 py-2">
                  <span className="font-mono text-[11px] font-bold text-foreground truncate flex-1">
                    {APP_LAUNCH_URL}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyAppUrl()}
                    className="h-7 px-2.5 rounded-lg border border-border bg-card hover:bg-muted text-foreground text-[10.5px] font-black inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    {urlCopied ? (
                      <>
                        <Check className="w-3 h-3 text-[#06C755]" />
                        <span>済</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>URLコピー</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-4">
              <div className="rounded-xl border border-border bg-muted/60 p-3 text-[11.5px] font-bold text-foreground leading-relaxed">
                LINEミニアプリ（またはログイン済みのSafari）で右上アイコン ➔{" "}
                <strong>「ホーム画面アプリ・6桁コード」</strong>{" "}
                から6桁のコードを発行して入力してください。
              </div>

              <form onSubmit={handleRedeemSubmit} className="space-y-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="pwa-pair-code-input"
                    className="text-xs font-black text-foreground block"
                  >
                    6桁引き継ぎコード
                  </label>
                  <input
                    id="pwa-pair-code-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="123456"
                    value={inputCode}
                    onChange={(e) => {
                      setInputCode(e.target.value);
                      if (redeemError) setRedeemError(null);
                    }}
                    className="w-full h-14 rounded-xl border-2 border-border focus:border-primary bg-background px-4 text-center font-mono text-2xl font-black tracking-[0.25em] text-foreground outline-hidden"
                  />
                  {redeemError && (
                    <p className="text-[11px] font-black text-rose-600 dark:text-rose-400">
                      {redeemError}
                    </p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={isRedeeming}
                  className="w-full h-11 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black inline-flex items-center justify-center gap-2 shadow-xs cursor-pointer disabled:opacity-60"
                >
                  {isRedeeming ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <KeyRound className="w-4 h-4" />
                  )}
                  <span>このコードでログイン（180日間維持）</span>
                </button>
              </form>

              <div className="flex items-center gap-3">
                <div className="h-px flex-1 bg-border" />
                <span className="text-[10.5px] font-black text-muted-foreground">
                  または
                </span>
                <div className="h-px flex-1 bg-border" />
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={login}
                  className="w-full h-11 rounded-xl bg-[#06C755] hover:bg-[#05b34c] text-white text-xs font-black inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>LINEアカウントで直接ログイン</span>
                </button>
                <p className="text-[10.5px] font-bold text-muted-foreground leading-relaxed text-center">
                  ※ iPhoneのホーム画面アプリでは認証後にSafariへ戻る場合があるため、6桁コードのご利用が確実です。
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
