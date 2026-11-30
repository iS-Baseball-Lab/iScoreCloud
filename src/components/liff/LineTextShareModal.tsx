// filepath: src/components/liff/LineTextShareModal.tsx
"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Liff } from "@line/liff";
import {
  Check,
  ClipboardCopy,
  Copy,
  Link2,
  Loader2,
  RotateCcw,
  Send,
  Undo2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useLiff } from "@/components/liff/LiffProvider";
import { sharePlainTextViaLine } from "@/lib/liff/liff-client";

export type LineTextShareAccent = "teal" | "green" | "amber" | "primary";

export interface LineTextSharePreset {
  id: string;
  label: string;
  text: string;
}

export interface LineTextShareToggleOption {
  id: string;
  active: boolean;
  activeLabel: string;
  inactiveLabel: string;
  icon?: React.ReactNode;
  onToggle: () => void;
}

export interface LineTextShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  badgeText?: string;
  accent?: LineTextShareAccent;
  /** 対象アイテム切替時などに強制初期化する一意キー */
  contextKey?: string;
  /** ベースとなる自動生成テキスト（presets 指定時は選択中プリセットが優先） */
  initialText: string;
  /** 用途切替タブ（例: 案内文 / リマインド文、全文 / 直近イニング / スタメン発表 など） */
  presets?: LineTextSharePreset[];
  activePresetId?: string;
  onSelectPreset?: (presetId: string) => void;
  /** 上部の補助トグルチップ（例: 未申告メンバー名を記載 など） */
  toggleOptions?: LineTextShareToggleOption[];
  /** ミニアプリ・該当ページの共有URL（指定時はワンタップURL追加・解除チップを表示） */
  shareUrl?: string | null;
  /** URLチップのラベル（例: "ミニアプリURL" / "予定ページURL"） */
  shareUrlChipLabel?: string;
  /** URLブロックの見出し行（例: "📲 ミニアプリで開く:"） */
  shareUrlPrefix?: string;
  /** 初期状態で URL を本文末尾に含めるかどうか */
  defaultIncludeUrl?: boolean;
  liff?: Liff | null;
  placeholder?: string;
  copySuccessMessage?: string;
  lineSuccessMessage?: string;
  /** 親モーダルの上に重ねる場合の z-index クラス（既定: "z-[9999]"） */
  zIndexClass?: string;
}

interface ResetUndoSnapshot {
  text: string;
  includeUrl: boolean;
  selectedPresetId: string;
  isManuallyEdited: boolean;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function collapseExcessBlankLines(value: string): string {
  return value.replace(/\n{3,}/g, "\n\n").trim();
}

export function composeTextWithOptionalUrl(
  baseText: string,
  shareUrl: string | null | undefined,
  shareUrlPrefix: string,
  includeUrl: boolean
): string {
  const trimmedBase = baseText.trim();
  const cleanUrl = shareUrl?.trim() || "";
  if (!includeUrl || !cleanUrl) {
    return trimmedBase;
  }
  if (trimmedBase.includes(cleanUrl)) {
    return trimmedBase;
  }
  const urlBlock = `${shareUrlPrefix}\n${cleanUrl}`;
  return trimmedBase ? `${trimmedBase}\n\n${urlBlock}` : urlBlock;
}

export function applyUrlToggleToEditedText(
  currentText: string,
  shareUrl: string,
  shareUrlPrefix: string,
  nextWithUrl: boolean
): string {
  const cleanShareUrl = shareUrl.trim();
  if (!cleanShareUrl) return currentText;

  const urlBlock = `${shareUrlPrefix}\n${cleanShareUrl}`;
  if (nextWithUrl) {
    const trimmed = currentText.replace(/\s+$/, "");
    if (!trimmed.includes(cleanShareUrl)) {
      return trimmed ? `${trimmed}\n\n${urlBlock}` : urlBlock;
    }
    return trimmed;
  }

  const blockPattern = new RegExp(
    `\\n*${escapeRegExp(shareUrlPrefix)}\\n${escapeRegExp(cleanShareUrl)}`,
    "g"
  );
  const urlOnlyPattern = new RegExp(`\\n*${escapeRegExp(cleanShareUrl)}`, "g");
  return collapseExcessBlankLines(
    currentText.replace(blockPattern, "").replace(urlOnlyPattern, "")
  );
}

const ACCENT_CAP_STYLES: Record<
  LineTextShareAccent,
  { borderClass: string; iconBoxClass: string }
> = {
  teal: {
    borderClass: "border-teal-500",
    iconBoxClass: "bg-teal-500/20 text-teal-300 border border-teal-400/30",
  },
  green: {
    borderClass: "border-[#06C755]",
    iconBoxClass: "bg-[#06C755]/20 text-[#2ee075] border border-[#06C755]/40",
  },
  amber: {
    borderClass: "border-amber-500",
    iconBoxClass: "bg-amber-500/20 text-amber-300 border border-amber-400/30",
  },
  primary: {
    borderClass: "border-primary",
    iconBoxClass: "bg-primary/25 text-white border border-white/20",
  },
};

export function LineTextShareModal({
  isOpen,
  onClose,
  title,
  subtitle,
  badgeText,
  accent = "teal",
  contextKey,
  initialText,
  presets,
  activePresetId,
  onSelectPreset,
  toggleOptions,
  shareUrl,
  shareUrlChipLabel = "ミニアプリURL",
  shareUrlPrefix = "📲 ミニアプリで開く:",
  defaultIncludeUrl = false,
  liff: liffProp,
  placeholder = "共有するテキストを入力してください...",
  copySuccessMessage = "テキストをクリップボードにコピーしました！",
  lineSuccessMessage = "LINEへテキストを送信しました！",
  zIndexClass = "z-[9999]",
}: LineTextShareModalProps) {
  const { liff: contextLiff } = useLiff();
  const effectiveLiff = liffProp !== undefined ? liffProp : contextLiff;

  const [mounted, setMounted] = useState(false);
  const [internalPresetId, setInternalPresetId] = useState<string>(
    () => activePresetId || presets?.[0]?.id || ""
  );
  const effectivePresetId = activePresetId ?? internalPresetId;

  const cleanShareUrl = shareUrl?.trim() || "";
  const initialIncludeUrl = Boolean(cleanShareUrl && defaultIncludeUrl);

  const [includeUrl, setIncludeUrl] = useState<boolean>(initialIncludeUrl);
  const [isManuallyEdited, setIsManuallyEdited] = useState<boolean>(false);
  const [undoSnapshot, setUndoSnapshot] = useState<ResetUndoSnapshot | null>(null);
  const [isCopied, setIsCopied] = useState<boolean>(false);
  const [isSharingLine, setIsSharingLine] = useState<boolean>(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeBaseText = useMemo(() => {
    if (presets && presets.length > 0) {
      const matched =
        presets.find((p) => p.id === effectivePresetId) || presets[0];
      return matched ? matched.text : initialText;
    }
    return initialText;
  }, [presets, effectivePresetId, initialText]);

  const currentAutoText = useMemo(
    () =>
      composeTextWithOptionalUrl(
        activeBaseText,
        cleanShareUrl,
        shareUrlPrefix,
        includeUrl
      ),
    [activeBaseText, cleanShareUrl, shareUrlPrefix, includeUrl]
  );

  const [text, setText] = useState<string>(currentAutoText);

  useEffect(() => {
    setMounted(true);
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  // モーダルオープン時・対象コンテキスト切替時に初期化
  const prevOpenRef = useRef<boolean>(false);
  const prevContextKeyRef = useRef<string | undefined>(contextKey);

  useEffect(() => {
    const justOpened = isOpen && !prevOpenRef.current;
    const contextChanged = isOpen && contextKey !== prevContextKeyRef.current;
    prevOpenRef.current = isOpen;
    prevContextKeyRef.current = contextKey;

    if (justOpened || contextChanged) {
      const nextPreset = activePresetId || presets?.[0]?.id || "";
      setInternalPresetId(nextPreset);
      const nextIncUrl = Boolean(cleanShareUrl && defaultIncludeUrl);
      setIncludeUrl(nextIncUrl);
      setIsManuallyEdited(false);
      setUndoSnapshot(null);
      setIsCopied(false);

      const base =
        presets && presets.length > 0
          ? (presets.find((p) => p.id === nextPreset) || presets[0])?.text ??
            initialText
          : initialText;
      setText(
        composeTextWithOptionalUrl(base, cleanShareUrl, shareUrlPrefix, nextIncUrl)
      );
    }
  }, [
    isOpen,
    contextKey,
    activePresetId,
    presets,
    initialText,
    cleanShareUrl,
    shareUrlPrefix,
    defaultIncludeUrl,
  ]);

  // 未手編集時はオプション変更・プリセット切替に自動追従
  useEffect(() => {
    if (!isOpen) return;
    if (!isManuallyEdited) {
      setText(currentAutoText);
    }
  }, [isOpen, isManuallyEdited, currentAutoText]);

  // ESCキーで閉じる
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSharingLine) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, isSharingLine, onClose]);

  const handleSelectPresetTab = (presetId: string) => {
    if (onSelectPreset) {
      onSelectPreset(presetId);
    } else {
      setInternalPresetId(presetId);
    }
    setIsManuallyEdited(false);
    setUndoSnapshot(null);
    setIsCopied(false);
  };

  const handleToggleIncludeUrl = () => {
    if (!cleanShareUrl) return;
    const nextWithUrl = !includeUrl;
    setIncludeUrl(nextWithUrl);
    setUndoSnapshot(null);
    setIsCopied(false);

    if (!isManuallyEdited) {
      setText(
        composeTextWithOptionalUrl(
          activeBaseText,
          cleanShareUrl,
          shareUrlPrefix,
          nextWithUrl
        )
      );
      return;
    }

    // 手動編集済みの文面も保護したまま末尾のURLブロックのみ追加・除去
    setText(
      applyUrlToggleToEditedText(
        text,
        cleanShareUrl,
        shareUrlPrefix,
        nextWithUrl
      )
    );
  };

  const defaultPresetId = activePresetId || presets?.[0]?.id || "";
  const initialDefaultText = useMemo(() => {
    const base =
      presets && presets.length > 0
        ? (presets.find((p) => p.id === defaultPresetId) || presets[0])?.text ??
          initialText
        : initialText;
    return composeTextWithOptionalUrl(
      base,
      cleanShareUrl,
      shareUrlPrefix,
      initialIncludeUrl
    );
  }, [
    presets,
    defaultPresetId,
    initialText,
    cleanShareUrl,
    shareUrlPrefix,
    initialIncludeUrl,
  ]);

  const canReset =
    isManuallyEdited ||
    includeUrl !== initialIncludeUrl ||
    text !== currentAutoText;

  const handleReset = useCallback(() => {
    if (!canReset) return;
    const snapshot: ResetUndoSnapshot = {
      text,
      includeUrl,
      selectedPresetId: effectivePresetId,
      isManuallyEdited,
    };
    setUndoSnapshot(snapshot);
    setIncludeUrl(initialIncludeUrl);
    setIsManuallyEdited(false);
    setIsCopied(false);

    const resetText = composeTextWithOptionalUrl(
      activeBaseText,
      cleanShareUrl,
      shareUrlPrefix,
      initialIncludeUrl
    );
    setText(resetText);

    toast("初期状態のテキストにリセットしました", {
      action: {
        label: "元に戻す",
        onClick: () => {
          if (snapshot.selectedPresetId) {
            onSelectPreset?.(snapshot.selectedPresetId);
          }
          setText(snapshot.text);
          setIncludeUrl(snapshot.includeUrl);
          setIsManuallyEdited(snapshot.isManuallyEdited);
          setUndoSnapshot(null);
        },
      },
    });
  }, [
    canReset,
    text,
    includeUrl,
    effectivePresetId,
    isManuallyEdited,
    initialIncludeUrl,
    activeBaseText,
    cleanShareUrl,
    shareUrlPrefix,
    initialDefaultText,
    onSelectPreset,
  ]);

  const handleRestoreUndo = useCallback(() => {
    if (!undoSnapshot) return;
    if (undoSnapshot.selectedPresetId) {
      onSelectPreset?.(undoSnapshot.selectedPresetId);
    }
    setText(undoSnapshot.text);
    setIncludeUrl(undoSnapshot.includeUrl);
    setIsManuallyEdited(undoSnapshot.isManuallyEdited);
    setUndoSnapshot(null);
  }, [undoSnapshot, onSelectPreset]);

  const handleCopyClipboard = useCallback(async () => {
    const clean = text.trim();
    if (!clean) {
      toast.error("コピーするテキストが空です");
      return;
    }

    let copied = false;
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(clean);
        copied = true;
      }
    } catch {
      // WebView フォールバックへ
    }

    if (!copied && typeof document !== "undefined") {
      try {
        const textarea = document.createElement("textarea");
        textarea.value = clean;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        copied = document.execCommand("copy");
        document.body.removeChild(textarea);
      } catch {
        // ignore fallback error
      }
    }

    if (copied) {
      setIsCopied(true);
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = setTimeout(() => {
        setIsCopied(false);
      }, 2200);
      toast.success(copySuccessMessage);
    } else {
      toast.error("クリップボードへのコピーに失敗しました");
    }
  }, [text, copySuccessMessage]);

  const handleShareViaLine = useCallback(async () => {
    const clean = text.trim();
    if (!clean || isSharingLine) {
      if (!clean) toast.error("転送するテキストが空です");
      return;
    }

    setIsSharingLine(true);
    try {
      const outcome = await sharePlainTextViaLine({
        text: clean,
        liff: effectiveLiff,
      });
      if (outcome === "shared") {
        toast.success(lineSuccessMessage);
      }
    } finally {
      setIsSharingLine(false);
    }
  }, [text, isSharingLine, effectiveLiff, lineSuccessMessage]);

  if (!mounted || !isOpen || typeof document === "undefined") {
    return null;
  }

  const capStyle = ACCENT_CAP_STYLES[accent];
  const hasPresets = Boolean(presets && presets.length > 1);
  const hasToggleRow =
    Boolean(cleanShareUrl) || Boolean(toggleOptions && toggleOptions.length > 0);

  return createPortal(
    <div
      className={`fixed inset-0 ${zIndexClass} flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 animate-in fade-in duration-150`}
    >
      <div
        className="absolute inset-0"
        onClick={() => !isSharingLine && onClose()}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden flex flex-col max-h-[89dvh] sm:max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* A-3 上帯ダークキャップ（出欠共有モーダルと完全統一） */}
        <div
          className={`bg-[#0f172a] text-slate-50 border-b-[3px] ${capStyle.borderClass} px-4 py-3 flex items-start justify-between gap-2 shrink-0`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <span
              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${capStyle.iconBoxClass}`}
            >
              <ClipboardCopy className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h3 className="text-sm font-black text-white">{title}</h3>
                {badgeText && (
                  <span className="text-[10px] text-amber-300 font-black px-1.5 py-0.5 rounded bg-slate-800 border border-amber-400/35 shrink-0">
                    {badgeText}
                  </span>
                )}
              </div>
              {subtitle && (
                <p className="text-[11px] text-slate-300 font-bold mt-0.5 truncate">
                  {subtitle}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={isSharingLine}
            onClick={onClose}
            className="p-1.5 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 active:scale-90 shrink-0 transition-colors cursor-pointer disabled:opacity-50"
            aria-label="閉じる"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* メイン操作エリア */}
        <div className="flex-1 min-h-0 flex flex-col p-3.5 sm:p-4 gap-3 overflow-y-auto no-scrollbar">
          {/* ① プリセット切替 ＆ 補助オプションバー（該当機能のみ表示） */}
          {(hasPresets || hasToggleRow) && (
            <div className="rounded-xl border border-border bg-muted/35 p-2.5 space-y-2 shrink-0">
              {hasPresets && presets && (
                <div
                  className="grid gap-1 p-1 rounded-xl bg-muted border border-border"
                  style={{
                    gridTemplateColumns: `repeat(${Math.min(
                      presets.length,
                      4
                    )}, minmax(0, 1fr))`,
                  }}
                >
                  {presets.map((preset) => {
                    const active = preset.id === effectivePresetId;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleSelectPresetTab(preset.id)}
                        className={`py-1.5 px-1.5 rounded-lg text-[11px] transition-all cursor-pointer truncate ${
                          active
                            ? "bg-card text-foreground border border-border font-black shadow-2xs"
                            : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              )}

              {hasToggleRow && (
                <div
                  className={`flex items-center gap-1.5 flex-wrap ${
                    hasPresets ? "pt-1 border-t border-border/70" : ""
                  }`}
                >
                  {toggleOptions?.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        if (isManuallyEdited) {
                          setUndoSnapshot({
                            text,
                            includeUrl,
                            selectedPresetId: effectivePresetId,
                            isManuallyEdited: true,
                          });
                          setIsManuallyEdited(false);
                        } else {
                          setUndoSnapshot(null);
                        }
                        setIsCopied(false);
                        opt.onToggle();
                      }}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10.5px] font-black border transition-all active:scale-95 cursor-pointer ${
                        opt.active
                          ? "bg-teal-600 text-white border-teal-600 shadow-2xs"
                          : "bg-card text-muted-foreground border border-border hover:text-foreground hover:bg-muted"
                      }`}
                    >
                      {opt.icon}
                      <span>
                        {opt.active ? opt.activeLabel : opt.inactiveLabel}
                      </span>
                    </button>
                  ))}

                  {cleanShareUrl && (
                    <button
                      type="button"
                      onClick={handleToggleIncludeUrl}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10.5px] font-black border transition-all active:scale-95 cursor-pointer ${
                        includeUrl
                          ? "bg-teal-600 text-white border-teal-600 shadow-2xs"
                          : "bg-card text-muted-foreground border border-border hover:text-foreground hover:bg-muted"
                      }`}
                    >
                      <Link2 className="w-3 h-3 shrink-0" />
                      <span>
                        {includeUrl
                          ? `✓ ${shareUrlChipLabel}あり`
                          : `＋ ${shareUrlChipLabel}を追加`}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ② テキストプレビュー・自由編集エリア ＆ リセットボタン */}
          <div className="flex-1 min-h-[185px] flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2 px-0.5 shrink-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <label className="text-xs font-black text-foreground truncate">
                  テキスト内容（自由に編集可能）
                </label>
                {isManuallyEdited && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[9.5px] font-black shrink-0">
                    編集済
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="text-[10px] font-bold text-muted-foreground tabular-nums">
                  {text.length.toLocaleString()}文字
                </span>

                {undoSnapshot ? (
                  <button
                    type="button"
                    onClick={handleRestoreUndo}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-500 text-slate-950 border border-amber-500 text-[10.5px] font-black active:scale-95 transition-all cursor-pointer"
                  >
                    <Undo2 className="w-3 h-3 shrink-0" />
                    <span>元に戻す</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!canReset}
                    onClick={handleReset}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-card hover:bg-muted text-foreground border border-border text-[10.5px] font-black active:scale-95 transition-all cursor-pointer disabled:opacity-35 disabled:pointer-events-none"
                    title="編集や挿入を初期状態に戻す"
                  >
                    <RotateCcw className="w-3 h-3 shrink-0" />
                    <span>リセット</span>
                  </button>
                )}
              </div>
            </div>

            <textarea
              value={text}
              onChange={(e) => {
                const val = e.target.value;
                setText(val);
                setIsManuallyEdited(val !== currentAutoText);
                if (undoSnapshot) setUndoSnapshot(null);
                if (isCopied) setIsCopied(false);
              }}
              placeholder={placeholder}
              style={{ WebkitOverflowScrolling: "touch" }}
              className="flex-1 min-h-[180px] sm:min-h-[220px] w-full p-3 text-xs leading-relaxed font-medium rounded-xl bg-muted/35 border border-border focus:outline-none focus:border-primary text-foreground placeholder:text-muted-foreground resize-none select-text"
            />
          </div>
        </div>

        {/* 下部アクションバー（Safe Area対応・出欠共有モーダルと完全同一の2ボタン配置） */}
        <div className="px-4 py-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 border-t border-border bg-card flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={!text.trim()}
            onClick={() => void handleCopyClipboard()}
            className="flex-1 h-11 px-3 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black flex items-center justify-center gap-1.5 shadow-xs active:scale-95 transition-all cursor-pointer disabled:opacity-50"
          >
            {isCopied ? (
              <>
                <Check className="w-4 h-4 shrink-0" />
                <span>コピー完了！</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 shrink-0" />
                <span>クリップボードにコピー</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={!text.trim() || isSharingLine}
            onClick={() => void handleShareViaLine()}
            className="flex-1 h-11 px-3 rounded-xl bg-[#06C755] hover:bg-[#05b34c] text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-xs active:scale-95 transition-all cursor-pointer disabled:opacity-50"
          >
            {isSharingLine ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>起動中...</span>
              </>
            ) : (
              <>
                <Send className="w-4 h-4 shrink-0" />
                <span>LINEで転送</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
