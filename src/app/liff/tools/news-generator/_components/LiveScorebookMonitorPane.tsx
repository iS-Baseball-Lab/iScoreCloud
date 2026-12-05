// filepath: src/app/liff/tools/news-generator/_components/LiveScorebookMonitorPane.tsx
"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Crosshair, Maximize2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { DigitalScorebookSheet } from "@/components/liff/DigitalScorebookSheet";
import { ScorebookCellGuideModal } from "@/components/liff/ScorebookCellGuideModal";
import {
  buildLiveScorebookPreviewBundle,
  LIVE_PENDING_ATBAT_ID,
  type LiveScorebookPendingInput,
} from "@/lib/liff/scorebook-live-converter";
import {
  DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
  type ScorebookSymbolRules,
} from "@/lib/liff/scorebook-symbol-rules";
import type { InspectedScorebookCellItem } from "@/lib/liff/scorebook-cell-guide";
import type {
  CompiledScorebookCell,
  CompiledScorebookSheetModel,
} from "@/lib/liff/scorebook-renderer-model";
import type { ScorebookRosterPlayer } from "@/types/scorebook-v2";
import type {
  LiveReportRosterPlayer,
  LiveReportV2Document,
} from "@/types/live-report-v2";

export type ScorebookPreviewZoomMode = "fit" | "standard" | "large";

export interface LiveScorebookMonitorPaneProps {
  doc: LiveReportV2Document;
  myTeamDisplayName?: string;
  rosterPlayers: ReadonlyArray<LiveReportRosterPlayer>;
  teamSymbolRules?: ScorebookSymbolRules | null;
  viewedInning: number;
  viewedIsBottom: boolean;
  pendingInput?: LiveScorebookPendingInput | null;
  activeContextKey: string;
  isActiveTab?: boolean;
}

const ZOOM_OPTIONS: ReadonlyArray<{
  value: ScorebookPreviewZoomMode;
  label: string;
}> = [
  { value: "fit", label: "全体" },
  { value: "standard", label: "標準" },
  { value: "large", label: "拡大" },
];

function getZoomWrapperWidthClass(mode: ScorebookPreviewZoomMode): string {
  if (mode === "fit") return "w-full";
  if (mode === "large") return "w-[1420px]";
  return "w-[1020px]";
}

function scrollContainerToHighlightedCell(
  container: HTMLDivElement | null,
  behavior: ScrollBehavior = "smooth"
): void {
  if (!container) return;
  const target = container.querySelector('[data-live-highlight-cell="true"]');
  if (!target) return;
  const containerRect = container.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  if (containerRect.width <= 0 || containerRect.height <= 0) return;

  const targetCenterX =
    container.scrollLeft +
    (targetRect.left - containerRect.left) +
    targetRect.width / 2;
  const targetCenterY =
    container.scrollTop +
    (targetRect.top - containerRect.top) +
    targetRect.height / 2;

  container.scrollTo({
    left: Math.max(0, targetCenterX - container.clientWidth / 2),
    top: Math.max(0, targetCenterY - container.clientHeight / 2),
    behavior,
  });
}

function collectSheetNavigationItems(
  model: CompiledScorebookSheetModel
): InspectedScorebookCellItem[] {
  const items: InspectedScorebookCellItem[] = [];
  for (const col of model.columns) {
    for (const row of model.batterRows) {
      const cellKey = `${col.inning}-${col.columnIndex}-${row.battingOrder}`;
      const cell = model.cellsByKey[cellKey];
      if (!cell) continue;
      if (cell.atBat?.id === LIVE_PENDING_ATBAT_ID) continue;
      if (!cell.atBat && !cell.isTiebreakRunnerOnly) continue;
      items.push({ cell, model });
    }
  }
  return items;
}

export function LiveScorebookMonitorPane({
  doc,
  myTeamDisplayName,
  rosterPlayers,
  teamSymbolRules,
  viewedInning,
  viewedIsBottom,
  pendingInput = null,
  activeContextKey,
  isActiveTab = true,
}: LiveScorebookMonitorPaneProps) {
  const [mounted, setMounted] = useState(false);
  const [sideOverride, setSideOverride] = useState<"top" | "bottom" | null>(
    null
  );
  const [zoomMode, setZoomMode] = useState<ScorebookPreviewZoomMode>("standard");
  const [fullScreenZoom, setFullScreenZoom] =
    useState<ScorebookPreviewZoomMode>("standard");
  const [isFullScreenOpen, setIsFullScreenOpen] = useState(false);
  const [inspectedCell, setInspectedCell] =
    useState<InspectedScorebookCellItem | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const fullScreenScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  // 表示対象の攻守や試合が切り替わったら手動の表/裏オーバーライドを解除
  useEffect(() => {
    setSideOverride(null);
  }, [viewedIsBottom, viewedInning, activeContextKey]);

  // 試合変更・タブ非表示時は開いていた全画面・解説モーダルを安全クローズ
  useEffect(() => {
    setIsFullScreenOpen(false);
    setInspectedCell(null);
  }, [activeContextKey]);

  useEffect(() => {
    if (!isActiveTab) {
      setIsFullScreenOpen(false);
      setInspectedCell(null);
    }
  }, [isActiveTab]);

  // Esc キーで全画面プレビューを閉じる（記号解説モーダル表示中はそちらを優先）
  useEffect(() => {
    if (!isFullScreenOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !inspectedCell) {
        setIsFullScreenOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullScreenOpen, inspectedCell]);

  const scorebookRosterPlayers = useMemo<ScorebookRosterPlayer[]>(
    () =>
      rosterPlayers.map((p) => ({
        id: p.id,
        name: p.name,
        nameKana: null,
        uniformNumber: p.uniformNumber || "",
        primaryPosition: p.mainPosition ?? null,
      })),
    [rosterPlayers]
  );

  const resolvedRules = useMemo<ScorebookSymbolRules>(
    () => teamSymbolRules ?? DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
    [teamSymbolRules]
  );

  const previewBundle = useMemo(
    () =>
      buildLiveScorebookPreviewBundle({
        doc,
        myTeamDisplayName,
        rosterPlayers: scorebookRosterPlayers,
        viewedInning,
        viewedIsBottom,
        pendingInput,
      }),
    [
      doc,
      myTeamDisplayName,
      scorebookRosterPlayers,
      viewedInning,
      viewedIsBottom,
      pendingInput,
    ]
  );

  const displayIsTop = sideOverride ? sideOverride === "top" : !viewedIsBottom;
  const activeModel = displayIsTop
    ? previewBundle.topModel
    : previewBundle.bottomModel;

  const activeTargetOnSheet =
    previewBundle.activeTarget &&
    previewBundle.activeTarget.isTop === displayIsTop
      ? previewBundle.activeTarget
      : null;
  const highlightCellKey = activeTargetOnSheet?.cellKey ?? null;
  const highlightCellLabel = activeTargetOnSheet?.badgeLabel ?? null;

  const navigationItems = useMemo(
    () => collectSheetNavigationItems(activeModel),
    [activeModel]
  );

  const handleCellClick = useCallback(
    (cell: CompiledScorebookCell) => {
      if (cell.atBat?.id === LIVE_PENDING_ATBAT_ID) return;
      if (!cell.atBat && !cell.isTiebreakRunnerOnly) return;
      setInspectedCell({ cell, model: activeModel });
    },
    [activeModel]
  );

  const handleScrollToCurrent = useCallback(
    (isFull: boolean, behavior: ScrollBehavior = "smooth") => {
      const targetEl = isFull
        ? fullScreenScrollRef.current
        : scrollContainerRef.current;
      scrollContainerToHighlightedCell(targetEl, behavior);
    },
    []
  );

  const pendingPitchCount = pendingInput?.pitches.length ?? 0;
  const pendingPlayText = pendingInput?.playText ?? "";

  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => {
      scrollContainerToHighlightedCell(scrollContainerRef.current, "smooth");
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [
    highlightCellKey,
    zoomMode,
    displayIsTop,
    pendingPitchCount,
    pendingPlayText,
  ]);

  useEffect(() => {
    if (!isFullScreenOpen) return;
    const rafId = window.requestAnimationFrame(() => {
      scrollContainerToHighlightedCell(fullScreenScrollRef.current, "auto");
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [isFullScreenOpen, highlightCellKey, fullScreenZoom, displayIsTop]);

  const topTeamShort =
    previewBundle.matchMeta.topTeamName.trim() || "先攻";
  const bottomTeamShort =
    previewBundle.matchMeta.bottomTeamName.trim() || "後攻";

  const statusBadgeClass =
    highlightCellLabel === "修正中"
      ? "bg-amber-600 text-white border-amber-500"
      : "bg-sky-600 text-white border-sky-500";

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-slate-900">
      {/* サブツールバー: 先攻/後攻切替・ステータス・ズーム・現在地・全画面 */}
      <div className="shrink-0 px-2 py-1 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="inline-flex items-center rounded-md bg-slate-800 p-0.5 border border-slate-700">
            <button
              type="button"
              onClick={() => setSideOverride("top")}
              className={cn(
                "px-2 py-0.5 rounded text-[10px] font-black transition-colors cursor-pointer whitespace-nowrap",
                displayIsTop
                  ? "bg-primary text-white"
                  : "text-slate-300 hover:text-white"
              )}
              title={`${topTeamShort}（表）のスコアシート`}
            >
              先攻(表)
            </button>
            <button
              type="button"
              onClick={() => setSideOverride("bottom")}
              className={cn(
                "px-2 py-0.5 rounded text-[10px] font-black transition-colors cursor-pointer whitespace-nowrap",
                !displayIsTop
                  ? "bg-primary text-white"
                  : "text-slate-300 hover:text-white"
              )}
              title={`${bottomTeamShort}（裏）のスコアシート`}
            >
              後攻(裏)
            </button>
          </div>

          {activeTargetOnSheet && highlightCellLabel && (
            <span
              className={cn(
                "px-1.5 py-0.5 rounded border text-[9.5px] font-black tracking-tight shrink-0",
                statusBadgeClass
              )}
            >
              {highlightCellLabel} {activeTargetOnSheet.inning}回{" "}
              {activeTargetOnSheet.battingOrder}番
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div className="inline-flex items-center rounded-md bg-slate-800 p-0.5 border border-slate-700">
            {ZOOM_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setZoomMode(opt.value)}
                className={cn(
                  "px-1.5 py-0.5 rounded text-[10px] font-bold transition-colors cursor-pointer whitespace-nowrap",
                  zoomMode === opt.value
                    ? "bg-slate-200 text-slate-900 font-black"
                    : "text-slate-300 hover:text-white"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => handleScrollToCurrent(false, "smooth")}
            disabled={!highlightCellKey}
            className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-slate-200 text-[10px] font-bold flex items-center gap-0.5 cursor-pointer shrink-0 whitespace-nowrap"
            title="現在の打席・修正中セルへスクロール"
          >
            <Crosshair className="w-3 h-3" />
            <span>現在地</span>
          </button>

          <button
            type="button"
            onClick={() => setIsFullScreenOpen(true)}
            className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[10px] font-bold flex items-center gap-0.5 cursor-pointer shrink-0 whitespace-nowrap"
            title="清書スコアブックを全画面表示"
          >
            <Maximize2 className="w-3 h-3" />
            <span>全画面</span>
          </button>
        </div>
      </div>

      {/* スクロール可能な公式用紙ビュー */}
      <div
        ref={scrollContainerRef}
        className="flex-1 min-h-0 overflow-auto bg-slate-200 p-1.5"
      >
        <div
          className={cn(
            getZoomWrapperWidthClass(zoomMode),
            "bg-white border border-slate-300 rounded shadow-sm overflow-hidden"
          )}
        >
          <DigitalScorebookSheet
            model={activeModel}
            matchMeta={previewBundle.matchMeta}
            rules={resolvedRules}
            highlightCellKey={highlightCellKey}
            highlightCellLabel={highlightCellLabel}
            onCellClick={handleCellClick}
            className="w-full h-auto block"
          />
        </div>
      </div>

      {/* 全画面清書スコアブックモーダル（A-3ダークヘッダーキャップ・ソリッド配色） */}
      {isFullScreenOpen &&
        mounted &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="リアルタイム清書スコアブック 全画面表示"
            className="fixed inset-0 z-[9950] bg-slate-950/90 flex flex-col animate-in fade-in duration-150"
          >
            {/* A-3 ダークヘッダーキャップ */}
            <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-primary px-3 py-2 flex items-center justify-between gap-2 shrink-0 flex-wrap">
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-2 py-0.5 rounded bg-primary text-primary-foreground text-[10px] font-black shrink-0">
                  清書リアルタイム
                </span>
                <span className="text-xs font-black truncate">
                  {displayIsTop ? topTeamShort : bottomTeamShort}（
                  {displayIsTop ? "先攻・表" : "後攻・裏"}）
                </span>
                {activeTargetOnSheet && highlightCellLabel && (
                  <span
                    className={cn(
                      "px-1.5 py-0.5 rounded border text-[10px] font-black shrink-0",
                      statusBadgeClass
                    )}
                  >
                    {highlightCellLabel} {activeTargetOnSheet.inning}回{" "}
                    {activeTargetOnSheet.battingOrder}番
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                <div className="inline-flex items-center rounded-md bg-slate-800 p-0.5 border border-slate-700">
                  <button
                    type="button"
                    onClick={() => setSideOverride("top")}
                    className={cn(
                      "px-2 py-0.5 rounded text-[11px] font-black transition-colors cursor-pointer",
                      displayIsTop
                        ? "bg-primary text-white"
                        : "text-slate-300 hover:text-white"
                    )}
                  >
                    先攻(表)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSideOverride("bottom")}
                    className={cn(
                      "px-2 py-0.5 rounded text-[11px] font-black transition-colors cursor-pointer",
                      !displayIsTop
                        ? "bg-primary text-white"
                        : "text-slate-300 hover:text-white"
                    )}
                  >
                    後攻(裏)
                  </button>
                </div>

                <div className="inline-flex items-center rounded-md bg-slate-800 p-0.5 border border-slate-700">
                  {ZOOM_OPTIONS.map((opt) => (
                    <button
                      key={`fs-${opt.value}`}
                      type="button"
                      onClick={() => setFullScreenZoom(opt.value)}
                      className={cn(
                        "px-2 py-0.5 rounded text-[11px] font-bold transition-colors cursor-pointer",
                        fullScreenZoom === opt.value
                          ? "bg-slate-200 text-slate-900 font-black"
                          : "text-slate-300 hover:text-white"
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => handleScrollToCurrent(true, "smooth")}
                  disabled={!highlightCellKey}
                  className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-slate-100 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  <span>現在地</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsFullScreenOpen(false)}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white text-[11px] font-black flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>閉じる</span>
                </button>
              </div>
            </div>

            {/* 全画面シート表示領域 */}
            <div
              ref={fullScreenScrollRef}
              className="flex-1 min-h-0 overflow-auto bg-slate-200 p-2 sm:p-3"
            >
              <div
                className={cn(
                  getZoomWrapperWidthClass(fullScreenZoom),
                  "mx-auto bg-white border border-slate-300 rounded-md shadow-md overflow-hidden"
                )}
              >
                <DigitalScorebookSheet
                  model={activeModel}
                  matchMeta={previewBundle.matchMeta}
                  rules={resolvedRules}
                  highlightCellKey={highlightCellKey}
                  highlightCellLabel={highlightCellLabel}
                  onCellClick={handleCellClick}
                  className="w-full h-auto block"
                />
              </div>
            </div>

            <div className="shrink-0 bg-slate-900 border-t border-slate-800 px-3 py-1 text-[10px] text-slate-300 flex items-center justify-between gap-2">
              <span>記録済みマスをタップすると公式スコア記号解説を確認できます</span>
              <span>チーム規則を自動適用</span>
            </div>
          </div>,
          document.body
        )}

      {/* 記録済みセルタップ時の公式記号解説モーダル (z-[9999]) */}
      <ScorebookCellGuideModal
        activeItem={inspectedCell}
        navigationItems={navigationItems}
        rules={resolvedRules}
        onSelectItem={(item) => setInspectedCell(item)}
        onClose={() => setInspectedCell(null)}
      />
    </div>
  );
}
