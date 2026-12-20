// filepath: src/components/liff/DeleteCarpoolModal.tsx
"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Info, Loader2, Trash2, X } from "lucide-react";

export interface DeleteCarpoolModalProps {
  isOpen: boolean;
  eventTitle: string;
  dateLabel?: string;
  carCount: number;
  passengerCount?: number;
  isPast?: boolean;
  isDeleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function DeleteCarpoolModal({
  isOpen,
  eventTitle,
  dateLabel,
  carCount,
  passengerCount,
  isPast = false,
  isDeleting,
  onCancel,
  onConfirm,
}: DeleteCarpoolModalProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isDeleting) {
        onCancel();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, isDeleting, onCancel]);

  if (!mounted || !isOpen) {
    return null;
  }

  const metaParts: string[] = [];
  if (dateLabel) metaParts.push(dateLabel);
  if (carCount > 0) metaParts.push(`${carCount}台`);
  if (typeof passengerCount === "number" && passengerCount > 0) {
    metaParts.push(`乗車${passengerCount}名`);
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[10050] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/70"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-carpool-modal-title"
      onClick={() => {
        if (!isDeleting) onCancel();
      }}
    >
      <div
        className="w-full sm:max-w-md max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden text-foreground"
        onClick={(e) => e.stopPropagation()}
      >
        {/* A-3 上帯ダークキャップ（危険操作: border-rose-600） */}
        <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-rose-600 px-4 py-3.5 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h3
                  id="delete-carpool-modal-title"
                  className="text-sm sm:text-base font-black text-white leading-snug"
                >
                  この配車データを削除しますか？
                </h3>
                {isPast && (
                  <span className="px-1.5 py-0.5 rounded bg-slate-700 text-slate-100 border border-slate-500 text-[10px] font-black shrink-0">
                    過去の配車
                  </span>
                )}
              </div>
              <p className="text-[11px] font-bold text-slate-300 mt-0.5 truncate">
                {eventTitle}
                {metaParts.length > 0 ? `（${metaParts.join("・")}）` : ""}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isDeleting}
            onClick={onCancel}
            aria-label="閉じる"
            className="w-8 h-8 rounded-xl text-slate-300 hover:text-white hover:bg-slate-800 flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* スクロール可能な注意喚起ボディ */}
        <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto">
          <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/60 border-2 border-rose-500 space-y-2">
            <p className="text-xs font-black text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>注意：この操作は取り消せません</span>
            </p>
            <p className="text-[11px] font-bold text-foreground leading-relaxed">
              この予定に紐づく<strong className="text-rose-700 dark:text-rose-300 font-black">以下の配車関連データがすべて削除</strong>され、復元することはできません。
            </p>
            <ul className="space-y-1 text-[11px] font-bold text-foreground/90 pl-1 pt-0.5">
              <li className="flex items-start gap-1.5">
                <span className="text-rose-600 font-black shrink-0">・</span>
                <span>全号車の運転手・車両設定・行き帰り同乗者</span>
              </li>
              <li className="flex items-start gap-1.5">
                <span className="text-rose-600 font-black shrink-0">・</span>
                <span>各号車の積載道具割当・積み忘れチェック記録</span>
              </li>
              <li className="flex items-start gap-1.5">
                <span className="text-rose-600 font-black shrink-0">・</span>
                <span>出発地・経由地・復路ルート設定および隊列位置データ</span>
              </li>
            </ul>
          </div>

          <div className="p-3 rounded-xl bg-muted/60 border border-border flex items-start gap-2 text-[11px] font-bold text-muted-foreground leading-relaxed">
            <Info className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
            <span>
              <strong className="text-foreground">予定表のスケジュール本体・メンバーの出欠回答・車出し回答は削除されません。</strong>
              必要に応じて後から配車表を作り直すことができます。
            </span>
          </div>
        </div>

        {/* フッターアクション（Safe Area完全対応） */}
        <div className="px-4 sm:px-5 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-4 bg-muted/40 border-t border-border grid grid-cols-2 gap-2.5 shrink-0">
          <button
            type="button"
            disabled={isDeleting}
            onClick={onCancel}
            className="h-11 px-4 rounded-2xl border border-border bg-card hover:bg-muted text-foreground text-xs font-black transition-all active:scale-95 cursor-pointer disabled:opacity-50"
          >
            キャンセル
          </button>

          <button
            type="button"
            disabled={isDeleting}
            onClick={onConfirm}
            className="h-11 px-4 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-sm transition-all active:scale-95 cursor-pointer disabled:opacity-60"
          >
            {isDeleting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>削除中...</span>
              </>
            ) : (
              <>
                <Trash2 className="w-4 h-4 shrink-0" />
                <span>配車を削除する</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
