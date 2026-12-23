// filepath: src/app/liff/tools/scorebook-import/_components/Step1MatchAndImages.tsx
"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import {
  Camera,
  ImagePlus,
  RotateCw,
  Sparkles,
  Plus,
  Calendar,
  CheckCircle2,
  Trash2,
  Crop,
  ChevronDown,
  ChevronUp,
  Loader2,
  BookOpen,
  Settings,
  X,
  AlertCircle,
  Scan,
  RotateCcw,
  Zap,
  PenLine,
  ArrowRight,
} from "lucide-react";
import { ScorebookCameraModal } from "@/components/liff/ScorebookCameraModal";
import {
  LiffSelect,
  type LiffSelectOption,
} from "@/components/liff/LiffSelect";
import { usePracticeMatchLabel } from "@/components/liff/LiffProvider";
import { isGenericMatchTournamentName } from "@/lib/liff/scorebook-symbol-rules";
import { loadLiffScoreSettings } from "@/lib/liff/score-settings";
import { bilinearGridPoint, clamp1000 } from "@/lib/liff/scorebook-grid";
import type { ScorebookDraftMeta } from "@/lib/liff/scorebook-draft";
import { ActionStatusBanner } from "./ActionStatusBanner";
import {
  FourCornerFineTuner,
  clampSingleCornerInQuad,
  type CornerKey,
} from "./FourCornerFineTuner";
import type {
  ImportScopeMode,
  NormalizedPoint,
  ScorebookGridCorners,
  ScorebookMatchSummary,
  ScorebookTimingEntry,
} from "@/types/scorebook-v2";
import type { PreprocessedScorebookImage } from "@/lib/liff/scorebook-image";

const DEFAULT_PERSPECTIVE_CORNERS: ScorebookGridCorners = {
  tl: [35, 35],
  tr: [965, 35],
  br: [965, 965],
  bl: [35, 965],
};

export interface SheetImageState {
  file: File | null;
  rotationDeg: 0 | 90 | 180 | 270;
  fineTiltDeg: number;
  perspectiveCorners: ScorebookGridCorners | null;
  enhancePencil: boolean;
  cropTop: number;
  cropBottom: number;
  cropLeft: number;
  cropRight: number;
  processed: PreprocessedScorebookImage | null;
  isProcessing: boolean;
}

interface Step1MatchAndImagesProps {
  matches: ScorebookMatchSummary[];
  selectedMatchId: string;
  onSelectMatchId: (id: string) => void;
  onCreateMatch: (payload: {
    opponent: string;
    date: string;
    matchType: "official" | "practice" | "exchange";
    tournamentName: string;
    battingOrder: "first" | "second";
    innings: number;
  }) => Promise<void>;
  isCreatingMatch: boolean;
  importScope: ImportScopeMode;
  onChangeImportScope: (scope: ImportScopeMode) => void;
  topImage: SheetImageState;
  bottomImage: SheetImageState;
  onSelectSheetFile: (isTop: boolean, file: File | null) => void;
  onRotateSheet: (isTop: boolean) => void;
  onToggleEnhance: (isTop: boolean) => void;
  onUpdateCrop: (
    isTop: boolean,
    edge: "cropTop" | "cropBottom" | "cropLeft" | "cropRight",
    val: number
  ) => void;
  onUpdateFineTilt: (isTop: boolean, deg: number) => void;
  onUpdatePerspectiveCorners: (
    isTop: boolean,
    corners: ScorebookGridCorners | null
  ) => void;
  teamLegendUrl: string | null;
  legendOverrideDataUrl: string | null;
  isLegendProcessing?: boolean;
  onSelectLegendOverride: (file: File | null) => void;
  onNavigateScoreSettings?: () => void;
  onStartAnalyzeStructure: () => void;
  isAnalyzingStructure: boolean;
  structureProgressLabel?: string;
  structureStartedAtMs?: number | null;
  structureActiveLabel?: string | null;
  structureActiveStartedAtMs?: number | null;
  structureCompletedTimings?: ScorebookTimingEntry[];
  errorMessage?: string | null;
  onDismissError?: () => void;
  onReportError?: (message: string) => void;
  onLoadSavedScorebook?: () => void;
  isLoadingSavedScorebook?: boolean;
  onRequestDeleteSavedScorebook?: () => void;
  isDeletingSavedScorebook?: boolean;
  canImport?: boolean;
  canEditDigitalScore?: boolean;
  onStartManualScorebook?: () => void;
  onStartFromLiveReport?: () => void;
  isInitializingDigitalDraft?: boolean;
  initializingDigitalMode?: "manual" | "from-live" | null;
  savedDraftMetas?: ScorebookDraftMeta[];
  onResumeDraftForMatch?: (matchId: string) => void;
  onDiscardDraftForMatch?: (matchId: string) => void;
  isDemoMode?: boolean;
}

type ImagePickerTarget = "top" | "bottom" | "legend";

function isSupportedImageFile(file: File): boolean {
  const mime = (file.type || "").toLowerCase();
  const name = (file.name || "").toLowerCase();
  if (
    mime === "application/pdf" ||
    mime.startsWith("video/") ||
    mime.startsWith("audio/") ||
    mime.startsWith("text/") ||
    mime.includes("spreadsheet") ||
    mime.includes("excel") ||
    mime.includes("wordprocessing") ||
    mime.includes("presentation") ||
    mime === "application/zip"
  ) {
    return false;
  }
  if (
    /\.(pdf|xlsx?|xlsm|csv|docx?|pptx?|zip|mp4|mov|avi|mp3|wav|txt)$/i.test(
      name
    )
  ) {
    return false;
  }
  return true;
}

interface PerspectiveCornerEditorProps {
  previewUrl: string;
  appliedCorners: ScorebookGridCorners | null;
  isProcessing: boolean;
  onApply: (corners: ScorebookGridCorners) => void;
  onReset: () => void;
}

function PerspectiveCornerEditor({
  previewUrl,
  appliedCorners,
  isProcessing,
  onApply,
  onReset,
}: PerspectiveCornerEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [draft, setDraft] = useState<ScorebookGridCorners>(
    () => appliedCorners || DEFAULT_PERSPECTIVE_CORNERS
  );
  const [selectedCorner, setSelectedCorner] = useState<CornerKey>("tl");
  const [draggingKey, setDraggingKey] = useState<CornerKey | null>(null);

  useEffect(() => {
    setDraft(appliedCorners || DEFAULT_PERSPECTIVE_CORNERS);
  }, [appliedCorners]);

  const updatePointFromClient = (
    key: CornerKey,
    clientX: number,
    clientY: number
  ) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;
    const nx = clamp1000(((clientX - rect.left) / rect.width) * 1000);
    const ny = clamp1000(((clientY - rect.top) / rect.height) * 1000);

    setDraft((prev) => ({
      ...prev,
      [key]: clampSingleCornerInQuad(prev, key, nx, ny, 120, 140),
    }));
  };

  const handleMeta: Array<{
    key: CornerKey;
    label: string;
    isTopRow: boolean;
    isRightCol: boolean;
  }> = [
    { key: "tl", label: "左上", isTopRow: true, isRightCol: false },
    { key: "tr", label: "右上", isTopRow: true, isRightCol: true },
    { key: "br", label: "右下", isTopRow: false, isRightCol: true },
    { key: "bl", label: "左下", isTopRow: false, isRightCol: false },
  ];

  const polyPoints = `${draft.tl[0]},${draft.tl[1]} ${draft.tr[0]},${draft.tr[1]} ${draft.br[0]},${draft.br[1]} ${draft.bl[0]},${draft.bl[1]}`;

  const hasUnappliedChanges =
    !appliedCorners ||
    draft.tl[0] !== appliedCorners.tl[0] ||
    draft.tl[1] !== appliedCorners.tl[1] ||
    draft.tr[0] !== appliedCorners.tr[0] ||
    draft.tr[1] !== appliedCorners.tr[1] ||
    draft.br[0] !== appliedCorners.br[0] ||
    draft.br[1] !== appliedCorners.br[1] ||
    draft.bl[0] !== appliedCorners.bl[0] ||
    draft.bl[1] !== appliedCorners.bl[1];

  return (
    <div className="space-y-2.5">
      <p className="text-[10px] font-bold text-foreground leading-relaxed">
        画像上の4隅で大まかに合わせたあと、下の<strong>目盛りスライダー（上下・左右）</strong>で4点それぞれをミリ単位で微調整し、「この4隅で真っ直ぐ補正」を押してください。
      </p>

      <div className="rounded-2xl overflow-clip bg-neutral-950 border border-border p-5 sm:p-6 select-none">
        <div ref={containerRef} className="relative w-full select-none">
          <img
            src={previewUrl}
            alt="4隅歪み補正プレビュー"
            className="w-full h-auto block pointer-events-none select-none"
          />

          <svg
            viewBox="0 0 1000 1000"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none overflow-visible"
          >
            {/* 外側マスク表現＆選択ポリゴン */}
            <polygon
              points={polyPoints}
              fill="rgba(14, 165, 233, 0.12)"
              stroke="#0ea5e9"
              strokeWidth="4.5"
            />
            {/* 3分割の歪み確認ガイド線 */}
            {[0.25, 0.5, 0.75].map((r) => {
              const hL = bilinearGridPoint(draft, 0, r);
              const hR = bilinearGridPoint(draft, 1, r);
              const vT = bilinearGridPoint(draft, r, 0);
              const vB = bilinearGridPoint(draft, r, 1);
              return (
                <g key={r}>
                  <line
                    x1={hL[0]}
                    y1={hL[1]}
                    x2={hR[0]}
                    y2={hR[1]}
                    stroke="rgba(56, 189, 248, 0.7)"
                    strokeWidth="2.5"
                    strokeDasharray="10 8"
                  />
                  <line
                    x1={vT[0]}
                    y1={vT[1]}
                    x2={vB[0]}
                    y2={vB[1]}
                    stroke="rgba(56, 189, 248, 0.7)"
                    strokeWidth="2.5"
                    strokeDasharray="10 8"
                  />
                </g>
              );
            })}
            {/* 各4隅の中心十字ターゲット（丸印で角が隠れない透過クロスヘア） */}
            {handleMeta.map(({ key }) => {
              const pt = draft[key];
              const isSelected = selectedCorner === key;
              const color = isSelected ? "#f59e0b" : "#38bdf8";
              return (
                <g key={`cross-${key}`}>
                  <line
                    x1={pt[0] - 18}
                    y1={pt[1]}
                    x2={pt[0] + 18}
                    y2={pt[1]}
                    stroke={color}
                    strokeWidth={isSelected ? "4" : "3"}
                  />
                  <line
                    x1={pt[0]}
                    y1={pt[1] - 18}
                    x2={pt[0]}
                    y2={pt[1] + 18}
                    stroke={color}
                    strokeWidth={isSelected ? "4" : "3"}
                  />
                </g>
              );
            })}
          </svg>

          {/* 角が透けて見える中抜きリング型4隅ドラッグ＆選択ハンドル */}
          {handleMeta.map(({ key, label, isTopRow, isRightCol }) => {
            const pt = draft[key];
            const isDragging = draggingKey === key;
            const isSelected = selectedCorner === key;
            return (
              <button
                key={key}
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setSelectedCorner(key);
                  setDraggingKey(key);
                }}
                onPointerMove={(e) => {
                  if (draggingKey !== key) return;
                  e.preventDefault();
                  updatePointFromClient(key, e.clientX, e.clientY);
                }}
                onPointerUp={(e) => {
                  if (draggingKey === key) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                    setDraggingKey(null);
                  }
                }}
                onPointerCancel={() => setDraggingKey(null)}
                style={{
                  left: `${pt[0] / 10}%`,
                  top: `${pt[1] / 10}%`,
                }}
                className={`absolute -translate-x-1/2 -translate-y-1/2 w-9 h-9 rounded-full border-2 shadow-md touch-none cursor-grab active:cursor-grabbing transition-transform ${
                  isDragging
                    ? "border-primary bg-primary/25 scale-125 z-20"
                    : isSelected
                    ? "border-primary bg-primary/15 ring-2 ring-white/80 z-20"
                    : "border-white/80 bg-black/35 z-10"
                }`}
                aria-label={`${label}を選択・ドラッグ調整`}
              >
                <span
                  className={`absolute ${
                    isRightCol ? "right-0" : "left-0"
                  } px-1.5 py-0.5 rounded text-[8px] font-black whitespace-nowrap pointer-events-none shadow-2xs ${
                    isTopRow ? "-bottom-4" : "-top-4"
                  } ${
                    isSelected
                      ? "bg-primary text-primary-foreground"
                      : "bg-black/80 text-white"
                  }`}
                >
                  {label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 目盛りによる4点個別（上下・左右）微調整パネル＋4倍/8倍拡大ルーペ */}
      <FourCornerFineTuner
        previewUrl={previewUrl}
        corners={draft}
        selectedCorner={selectedCorner}
        onSelectCorner={setSelectedCorner}
        onChangeCorner={(key, nextPt) =>
          setDraft((prev) => ({ ...prev, [key]: nextPt }))
        }
        minGapX={120}
        minGapY={140}
        disabled={isProcessing}
        accentColor="sky"
        targetDescription="スコアブック用紙の外枠の角"
      />

      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={isProcessing}
          onClick={() => onApply(draft)}
          className="flex-1 py-2.5 px-3 rounded-xl bg-primary hover:bg-primary/90 disabled:opacity-50 text-primary-foreground text-xs font-black flex items-center justify-center gap-1.5 shadow-xs active:scale-98 transition-all cursor-pointer"
        >
          <Scan className="w-3.5 h-3.5" />
          <span>
            {appliedCorners && hasUnappliedChanges
              ? "微調整した4隅で再補正する"
              : "この4隅で真っ直ぐ補正"}
          </span>
        </button>

        {appliedCorners && (
          <button
            type="button"
            disabled={isProcessing}
            onClick={onReset}
            className="py-2.5 px-3 rounded-xl bg-card border border-border hover:bg-muted text-foreground text-xs font-black flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5 text-muted-foreground" />
            <span>解除</span>
          </button>
        )}
      </div>
    </div>
  );
}

export function Step1MatchAndImages({
  matches,
  selectedMatchId,
  onSelectMatchId,
  onCreateMatch,
  isCreatingMatch,
  importScope,
  onChangeImportScope,
  topImage,
  bottomImage,
  onSelectSheetFile,
  onRotateSheet,
  onToggleEnhance,
  onUpdateCrop,
  onUpdateFineTilt,
  onUpdatePerspectiveCorners,
  teamLegendUrl,
  legendOverrideDataUrl,
  isLegendProcessing = false,
  onSelectLegendOverride,
  onNavigateScoreSettings,
  onStartAnalyzeStructure,
  isAnalyzingStructure,
  structureProgressLabel,
  structureStartedAtMs = null,
  structureActiveLabel = null,
  structureActiveStartedAtMs = null,
  structureCompletedTimings = [],
  errorMessage,
  onDismissError,
  onReportError,
  onLoadSavedScorebook,
  isLoadingSavedScorebook = false,
  onRequestDeleteSavedScorebook,
  isDeletingSavedScorebook = false,
  canImport = true,
  canEditDigitalScore,
  onStartManualScorebook,
  onStartFromLiveReport,
  isInitializingDigitalDraft = false,
  initializingDigitalMode = null,
  savedDraftMetas = [],
  onResumeDraftForMatch,
  onDiscardDraftForMatch,
  isDemoMode = false,
}: Step1MatchAndImagesProps) {
  const effectiveCanEditDigital = canEditDigitalScore ?? canImport;
  const isDigitalInitBusy = Boolean(isInitializingDigitalDraft);
  const practiceMatchLabel = usePracticeMatchLabel();
  const lastCameraTargetRef = useRef<ImagePickerTarget>("top");
  const [cameraTarget, setCameraTarget] = useState<ImagePickerTarget | null>(
    null
  );
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [matchImportFilter, setMatchImportFilter] = useState<
    "all" | "unimported" | "imported"
  >("all");
  const [newOpponent, setNewOpponent] = useState("");
  const [newDate, setNewDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [newMatchType, setNewMatchType] = useState<
    "official" | "practice" | "exchange"
  >("practice");
  const [newTournamentName, setNewTournamentName] = useState("");
  const [newBattingOrder, setNewBattingOrder] = useState<"first" | "second">(
    "first"
  );
  const [newInnings, setNewInnings] = useState<number>(7);

  useEffect(() => {
    const saved = loadLiffScoreSettings();
    setNewInnings(saved.defaultInnings);
    setNewMatchType(saved.defaultMatchType);
  }, []);

  useEffect(() => {
    if (!effectiveCanEditDigital && showCreateForm) {
      setShowCreateForm(false);
    }
  }, [effectiveCanEditDigital, showCreateForm]);

  const [openCropSide, setOpenCropSide] = useState<"top" | "bottom" | null>(
    null
  );
  const [adjustTab, setAdjustTab] = useState<"perspective" | "tilt_crop">(
    "perspective"
  );

  const openCameraModal = (target: ImagePickerTarget) => {
    if (!canImport) return;
    lastCameraTargetRef.current = target;
    setCameraTarget(target);
  };

  const dispatchPickedFile = (target: ImagePickerTarget, file: File) => {
    if (!canImport) return;
    if (!isSupportedImageFile(file)) {
      onReportError?.(
        "PDF等の書類ではなく、スコアブックの写真（JPG・PNG画像）を選択してください"
      );
      return;
    }
    if (target === "top") {
      onSelectSheetFile(true, file);
    } else if (target === "bottom") {
      onSelectSheetFile(false, file);
    } else {
      onSelectLegendOverride(file);
    }
  };

  const handleNativeFileChange = (
    target: ImagePickerTarget,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const inputEl = e.currentTarget;
    if (!canImport) {
      inputEl.value = "";
      return;
    }
    const picked = inputEl.files?.[0] ?? null;
    if (!picked) {
      inputEl.value = "";
      return;
    }
    window.setTimeout(() => {
      dispatchPickedFile(target, picked);
      inputEl.value = "";
    }, 50);
  };

  const handleCameraCaptured = (target: ImagePickerTarget, file: File) => {
    dispatchPickedFile(target, file);
  };

  const selectedMatch = matches.find((m) => m.id === selectedMatchId) || null;
  const importedMatchesCount = matches.filter((m) =>
    Boolean(m.hasExistingAtBats)
  ).length;
  const unimportedMatchesCount = matches.length - importedMatchesCount;
  const visibleMatches = matches.filter((m) => {
    if (matchImportFilter === "imported") return Boolean(m.hasExistingAtBats);
    if (matchImportFilter === "unimported") return !m.hasExistingAtBats;
    return true;
  });
  const isMyTeamFirst = selectedMatch
    ? selectedMatch.battingOrder === "first"
    : true;

  const needTop = importScope === "both" || importScope === "top_only";
  const needBottom = importScope === "both" || importScope === "bottom_only";

  const isPreprocessingAny =
    (needTop && topImage.isProcessing) ||
    (needBottom && bottomImage.isProcessing) ||
    isLegendProcessing;

  const preprocessingDetail =
    topImage.isProcessing && bottomImage.isProcessing
      ? "先攻・後攻シートの回転・余白カット・文字くっきり補正を適用しています..."
      : topImage.isProcessing
      ? "先攻（表）シートの高精細画像を準備しています..."
      : bottomImage.isProcessing
      ? "後攻（裏）シートの高精細画像を準備しています..."
      : "スコア記号早見表の画像を読み込んでいます...";

  const canProceed =
    canImport &&
    Boolean(selectedMatchId) &&
    (!needTop || Boolean(topImage.processed)) &&
    (!needBottom || Boolean(bottomImage.processed)) &&
    !topImage.isProcessing &&
    !bottomImage.isProcessing &&
    !isLegendProcessing &&
    !isAnalyzingStructure &&
    !isDigitalInitBusy;

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveCanEditDigital || !newOpponent.trim()) return;
    await onCreateMatch({
      opponent: newOpponent.trim(),
      date: newDate,
      matchType: newMatchType,
      tournamentName: newTournamentName.trim(),
      battingOrder: newBattingOrder,
      innings: newInnings,
    });
    setNewOpponent("");
    setShowCreateForm(false);
  };

  const renderSheetUploader = (isTop: boolean) => {
    const state = isTop ? topImage : bottomImage;
    const isMyTeamSide = (isTop && isMyTeamFirst) || (!isTop && !isMyTeamFirst);
    const sideTitle = isTop ? "先攻（表）シート" : "後攻（裏）シート";
    const teamBadge = selectedMatch
      ? isMyTeamSide
        ? "自チームの攻撃"
        : `相手（${selectedMatch.opponent}）の攻撃`
      : isTop
      ? "表の攻撃"
      : "裏の攻撃";
    const cropKey = isTop ? "top" : "bottom";
    const isCropOpen = openCropSide === cropKey;
    const isControlsDisabled =
      !canImport || state.isProcessing || isAnalyzingStructure;

    const targetKey: ImagePickerTarget = isTop ? "top" : "bottom";

    return (
      <div className="rounded-2xl border border-border bg-card shadow-xs p-4 space-y-3 overflow-hidden">
        <div className="-mx-4 -mt-4 px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] border-primary flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`px-2.5 py-0.5 rounded-lg text-[10px] font-black shrink-0 ${
                isMyTeamSide
                  ? "bg-primary/20 text-blue-300 border border-primary/40"
                  : "bg-slate-800 text-slate-300 border border-slate-700"
              }`}
            >
              {teamBadge}
            </span>
            <h3 className="text-sm font-black text-white truncate">
              {sideTitle}
            </h3>
          </div>

          {canImport && (state.isProcessing || state.processed || state.file) && (
            <button
              type="button"
              disabled={isAnalyzingStructure}
              onClick={() => onSelectSheetFile(isTop, null)}
              className="px-2.5 py-1 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 hover:text-white text-[10px] font-black flex items-center gap-1 shrink-0 transition-colors cursor-pointer disabled:opacity-50"
              title={state.isProcessing ? "処理を中断してクリア" : "画像を削除"}
            >
              {state.isProcessing ? (
                <>
                  <X className="w-3.5 h-3.5" />
                  <span>中断</span>
                </>
              ) : (
                <>
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>削除</span>
                </>
              )}
            </button>
          )}
        </div>

        {!state.processed && !state.isProcessing ? (
          <div className="rounded-2xl border border-dashed border-border bg-card shadow-xs p-5 flex flex-col items-center text-center space-y-3">
            <p className="text-[11px] font-bold text-muted-foreground leading-relaxed">
              1ページ（片面）全体が枠いっぱいに入るよう、影を避けて真上から撮影してください
            </p>
            <div className="grid grid-cols-2 gap-2.5 w-full">
              <button
                type="button"
                disabled={isControlsDisabled}
                onClick={() => openCameraModal(targetKey)}
                className="py-3 px-3 rounded-2xl bg-primary hover:bg-primary/90 text-primary-foreground font-black text-xs flex items-center justify-center gap-1.5 shadow-xs active:scale-95 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Camera className="w-4 h-4 shrink-0" />
                <span>カメラ撮影</span>
              </button>

              {isControlsDisabled ? (
                <span
                  aria-disabled="true"
                  className="py-3 px-3 rounded-2xl bg-card border border-border text-foreground font-black text-xs flex items-center justify-center gap-1.5 opacity-50 cursor-not-allowed"
                >
                  <ImagePlus className="w-4 h-4 text-primary shrink-0" />
                  <span>アルバム選択</span>
                </span>
              ) : (
                <div className="relative overflow-hidden py-3 px-3 rounded-2xl bg-card border border-border text-foreground font-black text-xs flex items-center justify-center gap-1.5 shadow-2xs hover:bg-muted">
                  <ImagePlus className="w-4 h-4 text-primary shrink-0 pointer-events-none" />
                  <span className="pointer-events-none">アルバム選択</span>
                  <input
                    type="file"
                    accept="image/*"
                    aria-label={`${sideTitle}をアルバムから選択`}
                    onChange={(e) => handleNativeFileChange(targetKey, e)}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                  />
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {/* プレビュー画像 */}
            <div className="relative rounded-2xl overflow-hidden bg-neutral-950 border border-border aspect-4/3 flex items-center justify-center">
              {!state.processed ? (
                <div className="flex flex-col items-center gap-2.5 text-white px-4 text-center">
                  <Loader2 className="w-6 h-6 animate-spin text-primary" />
                  <span className="text-[11px] font-bold">
                    高精細画像を準備中...
                  </span>
                </div>
              ) : (
                <>
                  <img
                    src={state.processed.dataUrl}
                    alt={sideTitle}
                    className={`w-full h-full object-contain transition-opacity ${
                      state.isProcessing ? "opacity-65" : "opacity-100"
                    }`}
                  />
                  {/* 傾き微調整中は水平確認用のガイドラインをオーバーレイ表示 */}
                  {isCropOpen && adjustTab === "tilt_crop" && (
                    <div className="absolute inset-0 pointer-events-none flex flex-col justify-evenly">
                      {[1, 2, 3, 4, 5].map((lineNo) => (
                        <div
                          key={lineNo}
                          className="w-full border-t border-dashed border-primary/75"
                        />
                      ))}
                    </div>
                  )}
                  {state.isProcessing && (
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                      <div className="px-3 py-1.5 rounded-full bg-neutral-900/90 border border-white/20 text-white text-[11px] font-black flex items-center gap-1.5 shadow-md">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />
                        <span>補正を反映中...</span>
                      </div>
                    </div>
                  )}
                </>
              )}
              {state.processed && (
                <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between pointer-events-none">
                  <div className="flex items-center gap-1">
                    {state.perspectiveCorners && (
                      <span className="px-2 py-0.5 rounded-md bg-primary text-primary-foreground text-[9px] font-black shadow-2xs">
                        4隅歪み補正済
                      </span>
                    )}
                    {Math.abs(state.fineTiltDeg) >= 0.1 && (
                      <span className="px-2 py-0.5 rounded-md bg-primary text-primary-foreground text-[9px] font-black shadow-2xs">
                        傾き{state.fineTiltDeg > 0 ? `+${state.fineTiltDeg}` : state.fineTiltDeg}°
                      </span>
                    )}
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-black/75 text-white text-[9px] font-bold">
                    {state.processed.width}×{state.processed.height}px
                  </span>
                </div>
              )}
            </div>

            {/* 回転・鉛筆くっきり補正・歪み＆余白補正バー */}
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                disabled={isControlsDisabled}
                onClick={() => onRotateSheet(isTop)}
                className="py-2 px-2 rounded-xl bg-card hover:bg-muted disabled:opacity-50 border border-border text-[11px] font-black text-foreground flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer disabled:cursor-not-allowed"
              >
                <RotateCw className="w-3.5 h-3.5 text-primary" />
                <span>90°回転</span>
              </button>

              <button
                type="button"
                disabled={isControlsDisabled}
                onClick={() => onToggleEnhance(isTop)}
                className={`py-2 px-2 rounded-xl border text-[11px] flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  state.enhancePencil
                    ? "bg-primary/12 text-primary border-primary/35 font-black shadow-2xs"
                    : "bg-card hover:bg-muted text-muted-foreground hover:text-foreground border-border font-bold"
                }`}
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0 text-primary" />
                <span className="truncate">
                  {state.enhancePencil ? "濃さ強調ON" : "原本高精細"}
                </span>
              </button>

              <button
                type="button"
                disabled={isControlsDisabled}
                onClick={() =>
                  setOpenCropSide(isCropOpen ? null : cropKey)
                }
                className={`py-2 px-2 rounded-xl border text-[11px] flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  state.perspectiveCorners ||
                  Math.abs(state.fineTiltDeg) >= 0.1 ||
                  state.cropTop > 0 ||
                  state.cropBottom > 0 ||
                  state.cropLeft > 0 ||
                  state.cropRight > 0 ||
                  isCropOpen
                    ? "bg-primary/12 text-primary border-primary/35 font-black shadow-2xs"
                    : "bg-card hover:bg-muted text-muted-foreground hover:text-foreground border-border font-bold"
                }`}
              >
                <Crop className="w-3.5 h-3.5 shrink-0 text-primary" />
                <span className="truncate">歪み・余白</span>
                {isCropOpen ? (
                  <ChevronUp className="w-3 h-3 shrink-0" />
                ) : (
                  <ChevronDown className="w-3 h-3 shrink-0" />
                )}
              </button>
            </div>

            {/* 撮り直し・別画像への差し替えクイックバー */}
            {state.processed && !state.isProcessing && (
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={isControlsDisabled}
                  onClick={() => openCameraModal(targetKey)}
                  className="py-1.5 px-2 rounded-xl bg-card hover:bg-muted border border-border text-[10px] font-black text-muted-foreground hover:text-foreground flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Camera className="w-3 h-3 text-primary shrink-0" />
                  <span>カメラで撮り直す</span>
                </button>

                {isControlsDisabled ? (
                  <span
                    aria-disabled="true"
                    className="py-1.5 px-2 rounded-xl bg-card border border-border text-[10px] font-black text-muted-foreground flex items-center justify-center gap-1 opacity-50 cursor-not-allowed"
                  >
                    <ImagePlus className="w-3 h-3 text-primary shrink-0" />
                    <span>別画像に変更</span>
                  </span>
                ) : (
                  <div className="relative overflow-hidden py-1.5 px-2 rounded-xl bg-card hover:bg-muted border border-border text-[10px] font-black text-muted-foreground hover:text-foreground flex items-center justify-center gap-1">
                    <ImagePlus className="w-3 h-3 text-primary shrink-0 pointer-events-none" />
                    <span className="pointer-events-none">別画像に変更</span>
                    <input
                      type="file"
                      accept="image/*"
                      aria-label={`${sideTitle}を別画像に変更`}
                      onChange={(e) => handleNativeFileChange(targetKey, e)}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                    />
                  </div>
                )}
              </div>
            )}

            {/* 4隅台形・歪み補正 ＆ 傾き角度・余白カットパネル */}
            {isCropOpen && state.processed && (
              <div className="p-3 rounded-2xl bg-muted border border-border space-y-3">
                <div className="grid grid-cols-2 gap-1 bg-card p-1 rounded-2xl border border-border">
                  <button
                    type="button"
                    onClick={() => setAdjustTab("perspective")}
                    className={`py-1.5 px-2 rounded-xl text-[11px] transition-all cursor-pointer ${
                      adjustTab === "perspective"
                        ? "bg-primary text-primary-foreground shadow-xs border border-primary font-black"
                        : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                    }`}
                  >
                    4隅台形・歪み補正
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdjustTab("tilt_crop")}
                    className={`py-1.5 px-2 rounded-xl text-[11px] transition-all cursor-pointer ${
                      adjustTab === "tilt_crop"
                        ? "bg-primary text-primary-foreground shadow-xs border border-primary font-black"
                        : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
                    }`}
                  >
                    傾き角度・余白カット
                  </button>
                </div>

                {adjustTab === "perspective" ? (
                  <PerspectiveCornerEditor
                    previewUrl={
                      state.processed.unwarpedPreviewDataUrl ||
                      state.processed.dataUrl
                    }
                    appliedCorners={state.perspectiveCorners}
                    isProcessing={state.isProcessing}
                    onApply={(corners) =>
                      onUpdatePerspectiveCorners(isTop, corners)
                    }
                    onReset={() => onUpdatePerspectiveCorners(isTop, null)}
                  />
                ) : (
                  <div className="space-y-3">
                    {/* 微細な傾き角度補正 (-10° 〜 +10°) */}
                    <div className="p-2.5 rounded-xl bg-card border border-border space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-black text-foreground">
                        <span>傾き角度の水平補正（-10°〜+10°）</span>
                        <span className="text-primary">
                          {state.fineTiltDeg > 0
                            ? `+${state.fineTiltDeg.toFixed(1)}°`
                            : `${state.fineTiltDeg.toFixed(1)}°`}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-10}
                        max={10}
                        step={0.5}
                        value={state.fineTiltDeg}
                        onChange={(e) =>
                          onUpdateFineTilt(isTop, Number(e.target.value))
                        }
                        className="w-full accent-primary"
                      />
                      <div className="grid grid-cols-5 gap-1">
                        {[
                          { label: "-1°", delta: -1 },
                          { label: "-0.5°", delta: -0.5 },
                          { label: "0°に戻す", reset: true as const },
                          { label: "+0.5°", delta: 0.5 },
                          { label: "+1°", delta: 1 },
                        ].map((btn) => (
                          <button
                            key={btn.label}
                            type="button"
                            onClick={() => {
                              if ("reset" in btn && btn.reset) {
                                onUpdateFineTilt(isTop, 0);
                              } else if ("delta" in btn) {
                                const next = Math.max(
                                  -10,
                                  Math.min(
                                    10,
                                    Math.round(
                                      (state.fineTiltDeg + btn.delta) * 2
                                    ) / 2
                                  )
                                );
                                onUpdateFineTilt(isTop, next);
                              }
                            }}
                            className="py-1 px-1 rounded-lg bg-muted border border-border hover:bg-muted/80 text-[10px] font-black text-foreground active:scale-95 transition-all cursor-pointer"
                          >
                            {btn.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* 上下左右余白トリミング */}
                    <div className="space-y-2">
                      <p className="text-[10px] font-bold text-muted-foreground">
                        机の背景やリング金具など不要な端をカットすると文字の認識精度が上がります（0〜30%）
                      </p>
                      <div className="grid grid-cols-2 gap-3">
                        {(
                          [
                            { key: "cropTop", label: "上端カット" },
                            { key: "cropBottom", label: "下端カット" },
                            { key: "cropLeft", label: "左端カット" },
                            { key: "cropRight", label: "右端カット" },
                          ] as const
                        ).map((edge) => (
                          <div key={edge.key} className="space-y-1">
                            <div className="flex justify-between text-[10px] font-black text-foreground">
                              <span>{edge.label}</span>
                              <span>{Math.round(state[edge.key] * 100)}%</span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={30}
                              step={2}
                              value={Math.round(state[edge.key] * 100)}
                              onChange={(e) =>
                                onUpdateCrop(
                                  isTop,
                                  edge.key,
                                  Number(e.target.value) / 100
                                )
                              }
                              className="w-full accent-primary"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const activeCameraTitle =
    cameraTarget === "top"
      ? "先攻（表）シートを撮影"
      : cameraTarget === "bottom"
      ? "後攻（裏）シートを撮影"
      : "スコア記号早見表を撮影";

  return (
    <div className="space-y-4">
      {/* アプリ内カメラモーダル */}
      {canImport && (
        <ScorebookCameraModal
          isOpen={cameraTarget !== null}
          title={activeCameraTitle}
          onClose={() => setCameraTarget(null)}
          onCapture={(file) => {
            handleCameraCaptured(lastCameraTargetRef.current, file);
          }}
        />
      )}

      {/* ① 対象試合の選択・新規作成 */}
      <section className="rounded-2xl border border-border bg-card shadow-xs p-4 space-y-3 overflow-hidden">
        <div className="-mx-4 -mt-4 px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] border-primary flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-full bg-primary/20 text-blue-300 border border-primary/40 text-[11px] font-black flex items-center justify-center">
              1
            </span>
            <h2 className="text-sm font-black text-white">
              取り込み先の試合を選択
            </h2>
          </div>

          {effectiveCanEditDigital ? (
            <button
              type="button"
              onClick={() => setShowCreateForm((prev) => !prev)}
              className="px-2.5 py-1.5 rounded-xl bg-primary/20 hover:bg-primary/30 border border-primary/40 text-blue-200 hover:text-white text-[11px] font-black flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showCreateForm ? "閉じる" : "新規試合を作成"}</span>
            </button>
          ) : (
            <span className="px-2.5 py-1 rounded-xl bg-slate-800 border border-slate-700 text-slate-300 text-[10px] font-black">
              {isDemoMode ? "体験デモ対象外" : "閲覧専用"}
            </span>
          )}
        </div>

        {!showCreateForm || !effectiveCanEditDigital ? (
          <div className="space-y-2.5">
            {matches.length === 0 ? (
              <div className="p-4 rounded-2xl border border-dashed border-border bg-card shadow-xs text-center space-y-2">
                <p className="text-xs font-bold text-muted-foreground">
                  {effectiveCanEditDigital
                    ? "まだ試合が登録されていません。「新規試合を作成」から試合枠を作成してください。"
                    : "まだ試合が登録されていません。"}
                </p>
              </div>
            ) : (
              <>
                {/* スコアブック取込状況フィルター */}
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      {
                        key: "all" as const,
                        label: `すべて (${matches.length})`,
                      },
                      {
                        key: "unimported" as const,
                        label: `⬜ 未取込 (${unimportedMatchesCount})`,
                      },
                      {
                        key: "imported" as const,
                        label: `✅ 取込済 (${importedMatchesCount})`,
                      },
                    ] as const
                  ).map((item) => {
                    const active = matchImportFilter === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => {
                          setMatchImportFilter(item.key);
                          const nextList = matches.filter((m) => {
                            if (item.key === "imported")
                              return Boolean(m.hasExistingAtBats);
                            if (item.key === "unimported")
                              return !m.hasExistingAtBats;
                            return true;
                          });
                          if (
                            nextList.length > 0 &&
                            !nextList.some((m) => m.id === selectedMatchId)
                          ) {
                            onSelectMatchId(nextList[0].id);
                          }
                        }}
                        className={`py-1.5 px-1.5 rounded-xl text-[10px] transition-all truncate cursor-pointer tabular-nums ${
                          active
                            ? "bg-primary/12 text-primary border border-primary/35 font-black shadow-2xs"
                            : "bg-card text-muted-foreground border border-border hover:text-foreground hover:bg-muted font-bold"
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>

                {visibleMatches.length === 0 ? (
                  <div className="p-3 rounded-2xl border border-dashed border-border bg-card shadow-xs text-center">
                    <p className="text-[11px] font-bold text-muted-foreground">
                      {matchImportFilter === "imported"
                        ? "スコアブック取込済みの試合はまだありません"
                        : "未取込の試合はありません（すべての試合が取込済みです）"}
                    </p>
                  </div>
                ) : (
                  <LiffSelect
                    value={selectedMatchId}
                    onChange={(val) => onSelectMatchId(val)}
                    title="取り込み対象の試合を選択"
                    subtitle="スコアブックを取り込む試合を選択してください"
                    searchable={true}
                    searchPlaceholder="日付・対戦相手・大会名で検索..."
                    size="lg"
                    className="w-full rounded-2xl bg-muted"
                    triggerPrefix={
                      <Calendar className="w-4 h-4 text-primary" />
                    }
                    ariaLabel="取り込み対象の試合を選択"
                    options={visibleMatches.map((m): LiffSelectOption => {
                      const orderTag =
                        m.battingOrder === "first" ? "先攻" : "後攻";
                      return {
                        value: m.id,
                        label: `${m.date} vs ${m.opponent}（${orderTag}）`,
                        badge: m.hasExistingAtBats
                          ? "取込済"
                          : m.hasLiveReport
                          ? "速報あり"
                          : "未取込",
                        badgeTone: m.hasExistingAtBats
                          ? "emerald"
                          : m.hasLiveReport
                          ? "teal"
                          : "slate",
                        sublabel: m.tournamentName
                          ? `${m.tournamentName}${
                              m.hasExistingAtBats
                                ? ` / 現在スコア ${m.myScore}-${m.opponentScore}`
                                : m.hasLiveReport
                                ? ` / LINE速報 ${m.liveReportPlayCount || 0}プレー記録済`
                                : ""
                            }`
                          : m.hasExistingAtBats
                          ? `現在スコア: ${m.myScore} - ${m.opponentScore}`
                          : m.hasLiveReport
                          ? `LINE速報: ${m.liveReportPlayCount || 0}プレー記録済`
                          : undefined,
                        keywords: `${m.opponent} ${m.date} ${
                          m.tournamentName || ""
                        } ${orderTag}`,
                      };
                    })}
                  />
                )}
              </>
            )}

            {selectedMatch && (() => {
              const isOfficialMatch = selectedMatch.matchType === "official";
              const isExchangeMatch = selectedMatch.matchType === "exchange";
              return (
                <div className="flex items-center justify-between gap-2 flex-wrap px-3 py-2 rounded-xl bg-muted border border-border text-[11px] font-bold">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {selectedMatch.hasExistingAtBats ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-black bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/25">
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                        <span>スコア取込済</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-black bg-card text-muted-foreground border-border">
                        スコア未取込
                      </span>
                    )}
                    <span className="text-muted-foreground">
                      <strong className="text-foreground font-black">
                        {selectedMatch.battingOrder === "first"
                          ? "自チーム【先攻（表）】"
                          : "自チーム【後攻（裏）】"}
                      </strong>
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isOfficialMatch ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-500/12 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[10px] font-black">
                        公式戦
                      </span>
                    ) : isExchangeMatch ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-sky-500/12 text-sky-700 dark:text-sky-300 border border-sky-500/30 text-[10px] font-black">
                        交流戦
                      </span>
                    ) : null}
                    <span className="text-muted-foreground">
                      {selectedMatch.tournamentName &&
                      !isGenericMatchTournamentName(
                        selectedMatch.tournamentName,
                        practiceMatchLabel
                      )
                        ? selectedMatch.tournamentName
                        : isOfficialMatch
                        ? "公式戦"
                        : isExchangeMatch
                        ? "交流戦"
                        : practiceMatchLabel}
                    </span>
                  </div>
                </div>
              );
            })()}

            {effectiveCanEditDigital &&
              selectedMatch?.hasExistingAtBats &&
              onLoadSavedScorebook && (
                <div className="p-3.5 rounded-2xl border border-border border-l-4 border-l-emerald-500 bg-card shadow-xs space-y-2.5">
                  <div className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-xs font-black text-foreground">
                        保存済みのスコア・打席データがあります（現在スコア:{" "}
                        {selectedMatch.myScore} - {selectedMatch.opponentScore}）
                      </p>
                      <p className="text-[10px] font-bold text-muted-foreground leading-relaxed">
                        AI再解析なしで保存済みデータをそのまま呼び出して修正できます。また、速報取込後に下の画像選択から手書きスコアブック写真を取り込むと、速報の打順・交代・結果をガイドにしつつ1球BSO・守備番号を高精度統合します。
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={
                      isLoadingSavedScorebook ||
                      isDeletingSavedScorebook ||
                      isAnalyzingStructure ||
                      isDigitalInitBusy
                    }
                    onClick={onLoadSavedScorebook}
                    className="w-full h-11 px-4 rounded-xl bg-primary hover:bg-primary/90 disabled:opacity-50 text-primary-foreground text-xs font-black flex items-center justify-center gap-1.5 shadow-xs active:scale-98 transition-all cursor-pointer"
                  >
                    {isLoadingSavedScorebook ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span>保存済みデータを読み込み中...</span>
                      </>
                    ) : (
                      <>
                        <BookOpen className="w-4 h-4 shrink-0" />
                        <span>保存済みの打席・成績データを呼び出して修正する</span>
                      </>
                    )}
                  </button>

                  {onRequestDeleteSavedScorebook && (
                    <button
                      type="button"
                      disabled={
                        isLoadingSavedScorebook ||
                        isDeletingSavedScorebook ||
                        isAnalyzingStructure ||
                        isDigitalInitBusy
                      }
                      onClick={onRequestDeleteSavedScorebook}
                      className="w-full h-9 px-3 rounded-xl bg-card hover:bg-rose-50 dark:hover:bg-rose-950/50 disabled:opacity-50 border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 text-[11px] font-black flex items-center justify-center gap-1.5 active:scale-98 transition-all cursor-pointer"
                    >
                      {isDeletingSavedScorebook ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          <span>個人データを削除中...</span>
                        </>
                      ) : (
                        <>
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          <span>保存済みの個人データ（打席・成績）を削除する</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              )}

            {canImport && selectedMatch?.hasLiveReport && (
              <div className="p-3 rounded-2xl border border-border border-l-4 border-l-teal-500 bg-card shadow-xs flex items-start gap-2">
                <Zap className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5 min-w-0">
                  <p className="text-xs font-black text-foreground">
                    速報×手書き ハイブリッド高精度取り込み対応（LINE速報{" "}
                    {selectedMatch.liveReportPlayCount || 0}プレー記録済）
                  </p>
                  <p className="text-[10px] font-bold text-muted-foreground leading-relaxed">
                    下の枠から手書きスコアブック写真をAI取り込みすると、速報の打順・打撃結果・選手交代を自動ガイドにして誤読を抑えつつ、紙面の1球ごとのBSO記号・守備番号を上乗せ統合します（食い違い箇所のみSTEP 3に自動表示）。
                  </p>
                </div>
              </div>
            )}

            {/* 紙スコア写真なしの「LINE速報から清書生成」＆「直接デジタル手入力」（AI消費ゼロ） */}
            {effectiveCanEditDigital &&
              selectedMatch &&
              (onStartManualScorebook || onStartFromLiveReport) && (
                <div className="rounded-2xl border border-border bg-card shadow-xs p-3.5 space-y-2.5 overflow-hidden">
                  <div className="-mx-3.5 -mt-3.5 px-3.5 py-2.5 bg-[#0f172a] text-slate-50 border-b-[3px] border-primary flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <PenLine className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                      <span className="text-xs font-black text-white truncate">
                        紙スコア写真なしで記録・清書
                      </span>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[9px] font-black shrink-0">
                      AI消費ゼロ
                    </span>
                  </div>

                  <p className="text-[10px] font-bold text-muted-foreground leading-relaxed">
                    紙スコアブックを撮影しなくても、当日のLINE試合速報データからの自動清書や、登録スタメンを使った直接デジタル手入力がすぐに行えます。
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {onStartFromLiveReport && (
                      <button
                        type="button"
                        disabled={
                          !selectedMatch.hasLiveReport ||
                          isDigitalInitBusy ||
                          isLoadingSavedScorebook ||
                          isAnalyzingStructure
                        }
                        onClick={onStartFromLiveReport}
                        className={`p-2.5 rounded-xl border text-left space-y-1 transition-all flex flex-col justify-between ${
                          selectedMatch.hasLiveReport
                            ? "bg-primary/10 hover:bg-primary/15 border-primary/35 cursor-pointer active:scale-98"
                            : "bg-muted border-border opacity-60 cursor-not-allowed"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="inline-flex items-center gap-1 text-xs font-black text-foreground">
                            {isDigitalInitBusy &&
                            initializingDigitalMode === "from-live" ? (
                              <Loader2 className="w-3.5 h-3.5 text-primary animate-spin shrink-0" />
                            ) : (
                              <Zap className="w-3.5 h-3.5 text-primary shrink-0" />
                            )}
                            <span>LINE試合速報から下書き生成</span>
                          </span>
                          <ArrowRight className="w-3.5 h-3.5 text-primary shrink-0" />
                        </div>
                        <div className="flex items-center justify-between gap-1 text-[10px] font-bold">
                          <span className="text-muted-foreground">
                            {selectedMatch.hasLiveReport
                              ? "速報の全打席・交代・得点を自動展開"
                              : "この試合のLINE速報データはまだありません"}
                          </span>
                          {selectedMatch.hasLiveReport && (
                            <span className="px-1.5 py-0.5 rounded-md bg-primary text-primary-foreground text-[9px] font-black shrink-0">
                              {selectedMatch.liveReportPlayCount || 0}プレー
                            </span>
                          )}
                        </div>
                      </button>
                    )}

                    {onStartManualScorebook && (
                      <button
                        type="button"
                        disabled={
                          isDigitalInitBusy ||
                          isLoadingSavedScorebook ||
                          isAnalyzingStructure
                        }
                        onClick={onStartManualScorebook}
                        className="p-2.5 rounded-xl border border-border bg-muted hover:bg-accent text-left space-y-1 transition-all flex flex-col justify-between cursor-pointer active:scale-98 disabled:opacity-50"
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="inline-flex items-center gap-1 text-xs font-black text-foreground">
                            {isDigitalInitBusy &&
                            initializingDigitalMode === "manual" ? (
                              <Loader2 className="w-3.5 h-3.5 text-primary animate-spin shrink-0" />
                            ) : (
                              <PenLine className="w-3.5 h-3.5 text-primary shrink-0" />
                            )}
                            <span>写真なしで直接デジタル手入力</span>
                          </span>
                          <ArrowRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                        </div>
                        <div className="flex items-center justify-between gap-1 text-[10px] font-bold">
                          <span className="text-muted-foreground">
                            1打席ずつタップで公式スコアを作成
                          </span>
                          <span className="px-1.5 py-0.5 rounded-md bg-card border border-border text-foreground text-[9px] font-black shrink-0">
                            {selectedMatch.hasSavedLineup
                              ? "スタメン登録済"
                              : "空シート作成"}
                          </span>
                        </div>
                      </button>
                    )}
                  </div>
                </div>
              )}

            {/* ダブルヘッダー対応: 他試合で保存されている途中下書き一覧 */}
            {effectiveCanEditDigital &&
              onResumeDraftForMatch &&
              (() => {
                const otherDrafts = savedDraftMetas.filter(
                  (d) => d.selectedMatchId && d.selectedMatchId !== selectedMatchId
                );
                if (otherDrafts.length === 0) return null;
                return (
                  <div className="p-3 rounded-2xl border border-border bg-muted space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-black text-foreground flex items-center gap-1">
                        <RotateCcw className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>他試合の保存済み下書き（ダブルヘッダー分離）</span>
                      </span>
                      <span className="text-[10px] font-black text-muted-foreground">
                        {otherDrafts.length}件
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {otherDrafts.slice(0, 4).map((draftItem) => {
                        const targetMatch = matches.find(
                          (m) => m.id === draftItem.selectedMatchId
                        );
                        if (!targetMatch) return null;
                        const dTime = new Date(draftItem.savedAt);
                        const hhmm = `${String(dTime.getHours()).padStart(
                          2,
                          "0"
                        )}:${String(dTime.getMinutes()).padStart(2, "0")}`;
                        return (
                          <div
                            key={draftItem.selectedMatchId}
                            className="px-2.5 py-2 rounded-xl bg-card border border-border flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="text-[11px] font-black text-foreground truncate">
                                {targetMatch.date} vs {targetMatch.opponent}
                              </p>
                              <p className="text-[10px] font-bold text-muted-foreground">
                                STEP {draftItem.step} で保存（{hhmm}）
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  onResumeDraftForMatch(
                                    draftItem.selectedMatchId
                                  )
                                }
                                className="px-2.5 py-1 rounded-lg bg-primary text-primary-foreground text-[10px] font-black cursor-pointer active:scale-95"
                              >
                                復元
                              </button>
                              {onDiscardDraftForMatch && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onDiscardDraftForMatch(
                                      draftItem.selectedMatchId
                                    )
                                  }
                                  className="p-1.5 rounded-lg bg-muted hover:bg-destructive/10 text-muted-foreground hover:text-destructive cursor-pointer active:scale-95"
                                  aria-label="他試合の下書きを破棄"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
          </div>
        ) : (
          <form
            onSubmit={handleCreateSubmit}
            className="p-3.5 rounded-2xl bg-muted border border-border space-y-3"
          >
            <div className="grid grid-cols-2 gap-2.5">
              <div className="col-span-2 space-y-1">
                <label className="text-[10px] font-black text-muted-foreground">
                  対戦相手チーム名 *
                </label>
                <input
                  type="text"
                  required
                  value={newOpponent}
                  onChange={(e) => setNewOpponent(e.target.value)}
                  placeholder="例: 青葉スターズ"
                  className="w-full h-10 px-3 rounded-xl bg-card border border-border text-xs font-bold text-foreground"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-black text-muted-foreground">
                  試合日
                </label>
                <input
                  type="date"
                  value={newDate}
                  onChange={(e) => setNewDate(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-xl bg-card border border-border text-xs font-bold text-foreground"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-black text-muted-foreground">
                  試合種別
                </label>
                <LiffSelect
                  value={newMatchType}
                  onChange={(val) =>
                    setNewMatchType(
                      val as "official" | "practice" | "exchange"
                    )
                  }
                  title="試合種別を選択"
                  size="md"
                  searchable={false}
                  className="w-full"
                  ariaLabel="試合種別"
                  options={[
                    { value: "practice", label: practiceMatchLabel },
                    { value: "official", label: "公式戦" },
                    { value: "exchange", label: "交流戦" },
                  ]}
                />
              </div>

              {newMatchType !== "practice" && (
                <div className="col-span-2 space-y-1">
                  <label className="text-[10px] font-black text-muted-foreground">
                    大会名
                  </label>
                  <input
                    type="text"
                    value={newTournamentName}
                    onChange={(e) => setNewTournamentName(e.target.value)}
                    placeholder="例: 春季区民大会"
                    className="w-full h-10 px-3 rounded-xl bg-card border border-border text-xs font-bold text-foreground"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label className="text-[10px] font-black text-muted-foreground">
                  自チームの先攻・後攻
                </label>
                <LiffSelect
                  value={newBattingOrder}
                  onChange={(val) =>
                    setNewBattingOrder(val as "first" | "second")
                  }
                  title="自チームの先攻・後攻を選択"
                  size="md"
                  searchable={false}
                  className="w-full"
                  ariaLabel="自チームの先攻・後攻"
                  options={[
                    { value: "first", label: "自チームが先攻（表）" },
                    { value: "second", label: "自チームが後攻（裏）" },
                  ]}
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-black text-muted-foreground">
                  規定イニング
                </label>
                <LiffSelect
                  value={String(newInnings)}
                  onChange={(val) => setNewInnings(Number(val))}
                  title="規定イニングを選択"
                  size="md"
                  searchable={false}
                  className="w-full"
                  ariaLabel="規定イニング"
                  options={[
                    { value: "5", label: "5回制（低学年等）" },
                    { value: "6", label: "6回制（学童等）" },
                    { value: "7", label: "7回制（中学・草野球）" },
                    { value: "9", label: "9回制" },
                  ]}
                />
              </div>
            </div>

            {errorMessage && !isAnalyzingStructure && (
              <div className="p-2.5 rounded-xl bg-card border border-destructive/50 flex items-start gap-2">
                <AlertCircle className="w-3.5 h-3.5 text-destructive shrink-0 mt-0.5" />
                <p className="text-[11px] font-bold text-destructive leading-snug wrap-break-word">
                  {errorMessage}
                </p>
              </div>
            )}

            <button
              type="submit"
              disabled={isCreatingMatch || !newOpponent.trim()}
              className="w-full h-10 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground font-black text-xs flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {isCreatingMatch ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>作成中...</span>
                </>
              ) : (
                <span>この試合枠を作成して選択</span>
              )}
            </button>
          </form>
        )}
      </section>

      {/* ② 取り込み単位の選択（2枚セット / 片面のみ） */}
      <section className="rounded-2xl border border-border bg-card shadow-xs p-4 space-y-3 overflow-hidden">
        <div className="-mx-4 -mt-4 px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] border-primary flex items-center gap-2">
          <span className="w-6 h-6 rounded-full bg-primary/20 text-blue-300 border border-primary/40 text-[11px] font-black flex items-center justify-center">
            2
          </span>
          <h2 className="text-sm font-black text-white">
            取り込むスコアシートの範囲
          </h2>
        </div>

        <div className="grid grid-cols-3 gap-1 bg-muted p-1 rounded-2xl border border-border">
          {(
            [
              { id: "both" as const, label: "先攻＋後攻 (2枚)" },
              { id: "top_only" as const, label: "先攻シートのみ" },
              { id: "bottom_only" as const, label: "後攻シートのみ" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              disabled={!canImport}
              onClick={() => onChangeImportScope(opt.id)}
              className={`py-2 px-1.5 rounded-xl text-[11px] transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                importScope === opt.id
                  ? "bg-card text-foreground shadow-xs border border-border font-black"
                  : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {importScope !== "both" && (
          <p className="text-[11px] font-bold text-primary px-1">
            💡 片面のみ保存モード：反対側のイニング・打席データが既に入っていても消さずにマージ保存します。
          </p>
        )}
      </section>

      {/* ③ シート画像アップロード＆前処理 */}
      <div className="space-y-3">
        {needTop && renderSheetUploader(true)}
        {needBottom && renderSheetUploader(false)}
      </div>

      {/* ④ 記号早見表（スコア設定との自動連携） */}
      <section className="rounded-2xl border border-border bg-card shadow-xs p-4 space-y-3 overflow-hidden">
        <div className="-mx-4 -mt-4 px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] border-primary flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-6 h-6 rounded-lg bg-primary/20 text-blue-300 border border-primary/40 flex items-center justify-center shrink-0">
              <BookOpen className="w-3.5 h-3.5" />
            </span>
            <p className="text-xs font-black text-white truncate">
              スコア記号早見表
            </p>
          </div>

          <Link
            href="/liff/settings/score"
            onClick={() => onNavigateScoreSettings?.()}
            className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-black text-slate-200 hover:text-white flex items-center gap-1.5 shrink-0 active:scale-95 transition-all"
          >
            <span className="w-4 h-4 rounded-md bg-slate-700 text-slate-200 flex items-center justify-center shrink-0">
              <Settings className="w-3 h-3" />
            </span>
            <span>スコア設定</span>
          </Link>
        </div>

        {legendOverrideDataUrl ? (
          <div className="p-2.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src={legendOverrideDataUrl}
                alt="一時指定した早見表"
                className="w-11 h-11 rounded-lg object-cover border border-amber-500/30 bg-neutral-950 shrink-0"
              />
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[10px] font-black shrink-0">
                    一時添付中
                  </span>
                  <p className="text-[11px] font-black text-foreground truncate">
                    この試合のみ一時添付した早見表を適用中
                  </p>
                </div>
                <p className="text-[10px] font-bold text-muted-foreground leading-snug">
                  毎回使う場合は右上の「スコア設定」に登録すると次回から添付不要です
                </p>
              </div>
            </div>

            {canImport && (
              <button
                type="button"
                onClick={() => onSelectLegendOverride(null)}
                className="p-1.5 rounded-xl bg-card border border-border text-muted-foreground hover:text-destructive shrink-0 cursor-pointer"
                title="一時添付を解除"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ) : teamLegendUrl ? (
          <div className="space-y-2">
            <div className="p-2.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src={teamLegendUrl}
                  alt="登録済みの早見表"
                  className="w-11 h-11 rounded-lg object-cover border border-emerald-500/25 bg-neutral-950 shrink-0"
                />
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25 text-[10px] font-black shrink-0">
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>登録済</span>
                    </span>
                    <span className="text-[11px] font-black text-emerald-700 dark:text-emerald-400 truncate">
                      毎回自動適用中
                    </span>
                  </div>
                  <p className="text-[10px] font-bold text-muted-foreground leading-snug">
                    スコア設定の早見表を自動で参照します。毎回の添付は不要です
                  </p>
                </div>
              </div>
            </div>

            {canImport && (
              <div className="flex justify-end">
                {isLegendProcessing || isAnalyzingStructure ? (
                  <span className="py-1 px-2 rounded-lg text-[10px] font-bold text-muted-foreground opacity-50">
                    {isLegendProcessing
                      ? "早見表を読み込み中..."
                      : "この試合だけ別の早見表を一時添付する"}
                  </span>
                ) : (
                  <div className="relative overflow-hidden py-1 px-2 rounded-lg text-[10px] font-bold text-muted-foreground hover:text-foreground underline underline-offset-2">
                    <span className="pointer-events-none">
                      この試合だけ別の早見表を一時添付する
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      aria-label="この試合だけ別の早見表を一時添付する"
                      onChange={(e) => handleNativeFileChange("legend", e)}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="p-3 rounded-2xl bg-muted border border-border space-y-2.5">
            <p className="text-[11px] font-bold text-muted-foreground leading-relaxed">
              現在は一般的な4分割スコア記号ルールで解析します。お使いのスコアブック記載例を
              <strong className="text-foreground font-black">
                「スコア設定」に1度登録しておけば、毎回添付する手間なく自動適用
              </strong>
              できます。
            </p>
            <div className="flex items-center gap-2">
              <Link
                href="/liff/settings/score"
                onClick={() => onNavigateScoreSettings?.()}
                className="flex-1 py-2.5 px-3 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-[11px] font-black flex items-center justify-center gap-1.5 shadow-2xs active:scale-95 transition-all"
              >
                <Settings className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {canImport
                    ? "スコア設定で早見表を登録する"
                    : "スコア設定・早見表を確認する"}
                </span>
              </Link>

              {canImport &&
                (isLegendProcessing || isAnalyzingStructure ? (
                  <span className="py-2.5 px-3 rounded-xl bg-card border border-border text-[10px] font-black text-muted-foreground shrink-0 flex items-center gap-1 opacity-50">
                    {isLegendProcessing && (
                      <Loader2 className="w-3 h-3 animate-spin text-primary" />
                    )}
                    <span>
                      {isLegendProcessing ? "読込中..." : "今回のみ添付"}
                    </span>
                  </span>
                ) : (
                  <div className="relative overflow-hidden py-2.5 px-3 rounded-xl bg-card hover:bg-muted border border-border text-[10px] font-black text-muted-foreground hover:text-foreground shrink-0 flex items-center gap-1">
                    <span className="pointer-events-none">今回のみ添付</span>
                    <input
                      type="file"
                      accept="image/*"
                      aria-label="早見表を今回のみ添付"
                      onChange={(e) => handleNativeFileChange("legend", e)}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                    />
                  </div>
                ))}
            </div>
          </div>
        )}
      </section>

      {/* 進捗表示・エラー表示 ＆ 解析開始ボタン（Step 2と同じくボタン直上に集約） */}
      <div className="space-y-2.5 pt-1">
        <ActionStatusBanner
          isLoading={isAnalyzingStructure || isPreprocessingAny}
          autoScrollOnLoading={isAnalyzingStructure}
          loadingTitle={
            isAnalyzingStructure
              ? "AI骨格スキャンを実行中..."
              : "スコアブック画像の前処理を実行中..."
          }
          loadingDetail={
            isAnalyzingStructure
              ? structureProgressLabel ||
                "AIが打順・守備位置・途中交代・各回得点をスキャンしています..."
              : preprocessingDetail
          }
          startedAtMs={isAnalyzingStructure ? structureStartedAtMs : null}
          activeSubStepLabel={
            isAnalyzingStructure ? structureActiveLabel : null
          }
          activeSubStepStartedAtMs={
            isAnalyzingStructure ? structureActiveStartedAtMs : null
          }
          completedTimings={
            isPreprocessingAny ? [] : structureCompletedTimings
          }
          errorMessage={errorMessage}
          onDismissError={onDismissError}
        />

        <button
          type="button"
          disabled={!canProceed}
          onClick={() => {
            if (canImport) onStartAnalyzeStructure();
          }}
          className="w-full h-14 rounded-2xl bg-primary hover:bg-primary/90 disabled:opacity-45 text-primary-foreground font-black text-sm shadow-xs flex items-center justify-center gap-2 active:scale-98 transition-all cursor-pointer disabled:cursor-not-allowed"
        >
          {isAnalyzingStructure ? (
            <>
              <Loader2 className="w-5 h-5 animate-spin shrink-0" />
              <span>AI骨格スキャン実行中...</span>
            </>
          ) : !canImport ? (
            <span>
              {isDemoMode
                ? "体験デモモードではAI解析対象外です"
                : "閲覧専用のためAI解析を実行できません"}
            </span>
          ) : (
            <>
              <Sparkles className="w-5 h-5 shrink-0" />
              <span>AI骨格スキャンを開始（STEP 2へ）</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}

