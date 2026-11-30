// filepath: src/components/liff/LiffConfirmDialog.tsx
"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, X } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface LiffConfirmOptions {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "primary";
}

interface PendingConfirmState extends LiffConfirmOptions {
  resolve: (confirmed: boolean) => void;
}

export function useLiffConfirmDialog(): {
  requestConfirm: (options: LiffConfirmOptions) => Promise<boolean>;
  confirmDialogNode: React.ReactNode;
} {
  const [pending, setPending] = useState<PendingConfirmState | null>(null);
  const pendingRef = useRef<PendingConfirmState | null>(null);

  useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);

  useEffect(() => {
    return () => {
      if (pendingRef.current) {
        pendingRef.current.resolve(false);
        pendingRef.current = null;
      }
    };
  }, []);

  const requestConfirm = useCallback(
    (options: LiffConfirmOptions): Promise<boolean> => {
      return new Promise<boolean>((resolve) => {
        if (pendingRef.current) {
          pendingRef.current.resolve(false);
        }
        setPending({
          ...options,
          resolve,
        });
      });
    },
    []
  );

  const settle = useCallback((confirmed: boolean) => {
    setPending((prev) => {
      if (prev) {
        prev.resolve(confirmed);
      }
      return null;
    });
  }, []);

  const confirmDialogNode =
    pending && typeof document !== "undefined"
      ? createPortal(
          <div
            className="fixed inset-0 z-[10350] bg-black/65 flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => settle(false)}
          >
            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="liff-confirm-dialog-title"
              className="w-full sm:max-w-md max-h-[88dvh] bg-card border-t sm:border border-border rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className={`bg-[#0f172a] text-slate-50 border-b-[3px] ${
                  pending.tone === "primary"
                    ? "border-primary"
                    : "border-rose-500"
                } px-4 py-3 flex items-center justify-between gap-2 shrink-0`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle
                    className={`w-4 h-4 shrink-0 ${
                      pending.tone === "primary"
                        ? "text-sky-400"
                        : "text-rose-400"
                    }`}
                  />
                  <h3
                    id="liff-confirm-dialog-title"
                    className="text-sm font-black truncate"
                  >
                    {pending.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => settle(false)}
                  aria-label="閉じる"
                  className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center shrink-0 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 overflow-y-auto flex-1 min-h-0 overscroll-contain">
                <p className="text-xs sm:text-sm text-foreground font-bold leading-relaxed whitespace-pre-wrap">
                  {pending.description}
                </p>
              </div>

              <div className="shrink-0 border-t border-border bg-card px-4 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => settle(false)}
                  className="h-10 px-4 rounded-xl font-bold text-xs border-border bg-card text-foreground hover:bg-muted"
                >
                  {pending.cancelLabel || "キャンセル"}
                </Button>
                <Button
                  type="button"
                  onClick={() => settle(true)}
                  className={`h-10 px-4 rounded-xl font-black text-xs text-white ${
                    pending.tone === "primary"
                      ? "bg-primary hover:bg-primary/90"
                      : "bg-rose-600 hover:bg-rose-700"
                  }`}
                >
                  {pending.confirmLabel || "実行する"}
                </Button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return { requestConfirm, confirmDialogNode };
}
