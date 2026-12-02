// filepath: src/components/liff/LineRichMenuAdminCard.tsx
"use client";

import React, { useCallback, useEffect, useState } from "react";
import { SiLine } from "react-icons/si";
import {
  CheckCircle2,
  Loader2,
  RefreshCw,
  Send,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { useLiff } from "./LiffProvider";

interface RichMenuStatusResponse {
  success: boolean;
  hasBotToken?: boolean;
  appLaunchUrl?: string;
  defaultRichMenuId?: string | null;
  isSixPanelActive?: boolean;
  richMenus?: Array<{
    richMenuId: string;
    name: string;
    areaCount: number;
  }>;
  error?: string;
}

/**
 * SYSTEM_ADMIN 専用：公式LINE 6分割リッチメニューのワンタップ配信・状態確認カード（A-3 ソリッド規格）
 */
export function LineRichMenuAdminCard() {
  const { isSystemAdmin, currentTeam } = useLiff();
  const [loading, setLoading] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [statusData, setStatusData] = useState<RichMenuStatusResponse | null>(
    null
  );

  const teamQuery = currentTeam?.id
    ? `?teamId=${encodeURIComponent(currentTeam.id)}`
    : "";

  const fetchStatus = useCallback(async () => {
    if (!isSystemAdmin) return;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/liff/admin/mgmt/line-richmenu/status${teamQuery}`,
        { cache: "no-store" }
      );
      const json = (await res.json()) as RichMenuStatusResponse;
      if (res.ok && json.success) {
        setStatusData(json);
      } else {
        setStatusData({
          success: false,
          error: json.error || "状態の取得に失敗しました",
        });
      }
    } catch {
      setStatusData({
        success: false,
        error: "通信エラーにより状態を取得できませんでした",
      });
    } finally {
      setLoading(false);
    }
  }, [isSystemAdmin, teamQuery]);

  useEffect(() => {
    if (isSystemAdmin) {
      void fetchStatus();
    }
  }, [isSystemAdmin, fetchStatus]);

  if (!isSystemAdmin) {
    return null;
  }

  const handleDeploy = async () => {
    if (deploying) return;
    setDeploying(true);
    try {
      const res = await fetch(
        `/api/liff/admin/mgmt/line-richmenu/deploy${teamQuery}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        }
      );
      const json = (await res.json()) as {
        success?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.success) {
        toast.error(json.error || "リッチメニューの反映に失敗しました");
        return;
      }
      toast.success(
        json.message || "6分割リッチメニューを公式LINEへ反映しました"
      );
      await fetchStatus();
    } catch {
      toast.error("通信エラーが発生しました");
    } finally {
      setDeploying(false);
    }
  };

  const handleClearDefault = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      const res = await fetch(
        `/api/liff/admin/mgmt/line-richmenu/default${teamQuery}`,
        { method: "DELETE" }
      );
      const json = (await res.json()) as {
        success?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.success) {
        toast.error(json.error || "解除に失敗しました");
        return;
      }
      toast.success(json.message || "APIデフォルト設定を解除しました");
      await fetchStatus();
    } catch {
      toast.error("通信エラーが発生しました");
    } finally {
      setClearing(false);
    }
  };

  const isSixPanelActive = Boolean(statusData?.isSixPanelActive);
  const hasDefaultMenu = Boolean(statusData?.defaultRichMenuId);

  return (
    <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
      <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-[#06C755] px-4 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-7 h-7 rounded-xl bg-[#06C755] text-white flex items-center justify-center shrink-0">
            <SiLine className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-black text-white truncate">
              公式LINE 6分割リッチメニュー配信
            </h2>
            <p className="text-[10px] font-bold text-slate-300 truncate">
              SYSTEM_ADMIN 専用（Messaging API 直接反映）
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void fetchStatus()}
          disabled={loading}
          aria-label="リッチメニュー状態を再確認"
          className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center shrink-0 cursor-pointer transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      <div className="p-4 space-y-3.5">
        {/* プレビュー画像 */}
        <div className="rounded-xl border border-border overflow-hidden bg-muted">
          <img
            src="/line-richmenu-6panel.jpg?v=2"
            alt="iScoreCloud 公式LINE 6分割リッチメニュー"
            className="w-full h-auto block"
          />
        </div>

        {/* 現在の状態 */}
        <div className="rounded-xl bg-muted border border-border px-3 py-2.5 space-y-1.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-muted-foreground">配信状態</span>
            {loading ? (
              <span className="font-black text-muted-foreground">確認中…</span>
            ) : isSixPanelActive ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[10px] font-black">
                <CheckCircle2 className="w-3 h-3" />
                <span>6分割メニュー反映済み</span>
              </span>
            ) : hasDefaultMenu ? (
              <span className="px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-500/30 text-[10px] font-black">
                別メニュー設定中
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full bg-slate-500/15 text-slate-700 dark:text-slate-300 border border-slate-500/30 text-[10px] font-black">
                API側 未設定
              </span>
            )}
          </div>

          {statusData?.appLaunchUrl && (
            <div className="text-[10.5px] font-bold text-muted-foreground break-all">
              アプリ起動リンク：
              <span className="font-mono text-foreground ml-1">
                {statusData.appLaunchUrl}
              </span>
            </div>
          )}

          {statusData?.error && (
            <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
              ⚠️ {statusData.error}
            </p>
          )}
        </div>

        <p className="text-[11px] font-bold text-muted-foreground leading-relaxed">
          ボタンを押すと「アプリ起動・今週末まとめ・出欠回答・配車・試合・全メニュー」の6分割メニューを全友だちの標準メニューとして即時登録します。
          ※LINE Official Account Manager 側で手動作成した旧リッチメニューが表示中の場合は、そちらを「停止」にすると即座に切り替わります。
        </p>

        <div className="flex flex-col sm:flex-row gap-2">
          <button
            type="button"
            onClick={() => void handleDeploy()}
            disabled={deploying || statusData?.hasBotToken === false}
            className="flex-1 h-11 px-4 rounded-2xl bg-[#06C755] hover:bg-[#05b34c] active:scale-[0.98] disabled:opacity-50 text-white font-black text-xs inline-flex items-center justify-center gap-2 shadow-xs cursor-pointer transition-all"
          >
            {deploying ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
            <span>
              {deploying
                ? "公式LINEへ反映中…"
                : isSixPanelActive
                  ? "6分割リッチメニューを再反映"
                  : "6分割リッチメニューを公式LINEへ反映"}
            </span>
          </button>

          {hasDefaultMenu && (
            <button
              type="button"
              onClick={() => void handleClearDefault()}
              disabled={clearing}
              className="h-11 px-3.5 rounded-2xl bg-muted hover:bg-muted/80 border border-border text-muted-foreground hover:text-foreground font-black text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
            >
              {clearing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              <span>API設定解除</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
