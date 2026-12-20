// filepath: src/components/common/LineMiniAppLaunchCard.tsx
"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Check, Copy, Globe } from "lucide-react";
import { toast } from "sonner";
import {
  buildLineMiniAppTargets,
  getCachedLineMiniAppConfig,
  resolveLineMiniAppConfig,
  type LineMiniAppConfig,
} from "@/lib/line-miniapp";
import { LineMiniAppWordmarkImg } from "@/components/common/PublicWebShell";
import { QrCodeSvg } from "@/components/common/QrCodeSvg";

export function LineMiniAppLaunchCard() {
  const [config, setConfig] = useState<LineMiniAppConfig>(() =>
    getCachedLineMiniAppConfig()
  );
  const [configResolved, setConfigResolved] = useState<boolean>(() => {
    const cached = getCachedLineMiniAppConfig();
    return Boolean(cached.liffId || cached.miniAppUrl);
  });
  const [isCopied, setIsCopied] = useState(false);

  useEffect(() => {
    let active = true;
    void resolveLineMiniAppConfig().then((resolved) => {
      if (!active) return;
      setConfig(resolved);
      setConfigResolved(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const targets = useMemo(
    () => buildLineMiniAppTargets({ config }),
    [config]
  );

  // LINEミニアプリ起動URL（LIFF ID / ミニアプリURL優先）
  const lineLaunchUrl = targets.externalLineUrl || targets.qrTargetUrl;

  const handleCopyUrl = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(lineLaunchUrl);
      setIsCopied(true);
      toast.success("LINEミニアプリのURLをコピーしました");
      setTimeout(() => setIsCopied(false), 2000);
    } catch {
      toast.error("URLのコピーに失敗しました");
    }
  }, [lineLaunchUrl]);

  return (
    <div className="max-w-md mx-auto rounded-2xl border border-slate-700/80 dark:border-border bg-card shadow-xl overflow-hidden text-left">
      <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-[#06C755] px-6 py-4 flex items-center justify-between gap-5">
        <LineMiniAppWordmarkImg variant="white" heightPx={18} />
        <span className="px-2.5 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-[10px] font-black text-slate-200 shrink-0">
          無料・DL不要
        </span>
      </div>

      <div className="p-6 sm:p-7 flex flex-col items-center text-center space-y-6">
        {/* 1. LINEリンクボタン */}
        <div className="w-full space-y-2.5">
          <a
            href={lineLaunchUrl}
            id="launch-line-miniapp-btn"
            className="w-full h-14 px-6 rounded-2xl bg-[#06C755] hover:bg-[#05b34c] text-white font-black text-base flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-all"
          >
            <span>LINEミニアプリを開く</span>
            <ArrowUpRight className="w-4 h-4 shrink-0" />
          </a>
          <p className="text-[11px] font-bold text-muted-foreground">
            スマートフォンからはボタンタップでそのままLINEが起動します
          </p>

          <Link
            href="/liff"
            id="launch-browser-pwa-btn"
            className="w-full h-11 px-4 rounded-xl border border-border bg-muted hover:bg-muted/80 text-foreground font-black text-xs flex items-center justify-center gap-2 transition-colors active:scale-[0.98]"
          >
            <Globe className="w-4 h-4 text-primary shrink-0" />
            <span>ブラウザで開く（LINEトークと同時閲覧・PC/iPad）</span>
          </Link>
          <p className="text-[10.5px] font-bold text-muted-foreground leading-relaxed">
            Safari・Chromeからホーム画面に追加すると、LINEトークを見ながらも閉じずに使えます
          </p>
        </div>

        {/* 区切り線 */}
        <div className="w-full flex items-center gap-3">
          <div className="h-px flex-1 bg-border" />
          <span className="text-[11px] font-black tracking-wider text-muted-foreground">
            PCからは2次元コードで開く
          </span>
          <div className="h-px flex-1 bg-border" />
        </div>

        {/* 2. 中央2次元コード表示（外部API通信ゼロ・アプリ内SVG即時生成） */}
        <div className="flex flex-col items-center space-y-3 w-full">
          <div className="rounded-2xl border-2 border-slate-200 dark:border-slate-700 bg-white p-3 shadow-xs flex items-center justify-center w-48 h-48">
            {!configResolved ? (
              <div className="w-full h-full rounded-xl bg-slate-100 animate-pulse" />
            ) : (
              <QrCodeSvg
                value={targets.qrTargetUrl}
                size={164}
                alt="iScoreCloud LINEミニアプリ 2次元コード"
                className="w-[164px] h-[164px]"
              />
            )}
          </div>

          <p className="text-xs font-bold text-muted-foreground leading-relaxed">
            スマホのカメラ または LINEのQRコードリーダーで
            <br />
            読み取るとLINEミニアプリが起動します
          </p>

          <button
            type="button"
            id="copy-miniapp-url-btn"
            onClick={handleCopyUrl}
            className="h-9 px-3.5 rounded-xl border border-border bg-muted hover:bg-muted/80 text-foreground font-bold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            {isCopied ? (
              <>
                <Check className="w-3.5 h-3.5 text-[#06C755]" />
                <span>URLをコピーしました</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-muted-foreground" />
                <span>ミニアプリのリンクをコピー</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
