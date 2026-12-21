// filepath: src/app/liff/tools/scorebook-import/_components/Step3PinpointReview.tsx
"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  X,
  Save,
  Loader2,
  ZoomIn,
  Maximize2,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  ArrowRightLeft,
  Check,
  Clock,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Sparkles,
  Users,
  Zap,
} from "lucide-react";
import {
  AT_BAT_RESULT_PRESETS,
  LEGACY_PICKOFF_PRESET,
  PITCH_RESULT_PRESETS,
  formatElapsedSeconds,
  formatTotalElapsedSeconds,
  isNonPitchMoundEvent,
  isPickoffPitch,
  type CanonicalAtBatResult,
  type CanonicalPitchResult,
  type ImportScopeMode,
  type NormalizedBox,
  type ScorebookAnalysisTimingSummary,
  type ScorebookRosterPlayer,
  type ScorebookSheetStructure,
  type ScorebookV2Advance,
  type ScorebookV2AtBat,
  type ScorebookValidationIssue,
} from "@/types/scorebook-v2";
import {
  applyAnchorAtBatResultPreservingPaperPitches,
  buildInningAtBatAnchorMatchMap,
} from "@/lib/liff/scorebook-live-hybrid";
import {
  computeCountFromPitches,
  detectExcessOutInnings,
  detectMissingOrderGaps,
  isPinpointCellReconcilableIssue,
  normalizeInningAtBatColumns,
  resolveActiveMatchupFromStructure,
  resolveEffectiveBattingCycleLength,
  validateScorebookSheet,
} from "@/lib/liff/scorebook-validator";
import { classifyDroppedThirdStrikeReach } from "@/lib/liff/baseball-official-rules";
import {
  buildSmartAdvancesForResultChange,
  computeBasesAtInPlayFromAdvances,
  computeDefaultRbiForAtBat,
  computeSyncedStatsFromAdvances,
  createEmptyBaseMap,
  formatBaseJa,
  isForceOutGroundout,
  pruneStaleSheetRunnerAdvances,
  resolveDeferredPersonalRunsMap,
  simulateSheetRunners,
  sortPrecedingRunnersClosestToHomeFirst,
  syncAtBatAdvancesForManualRuns,
  type OccupiedBaseKey,
} from "@/lib/liff/scorebook-runners";
import {
  AERIAL_UNASSISTED_DP_PRESETS,
  DEFENSIVE_POSITIONS,
  DP_RELAY_PRESETS,
  TP_RELAY_PRESETS,
  composeFieldingResult,
  defaultGenericDirection,
  getDefaultDpRelay,
  isBattedFieldableResultCode,
  parseFieldingMeta,
  resolveFieldingOnResultChange,
  type AssistTargetOption,
  type DefensivePosNumber,
  type ErrorStyleOption,
  type FlyStyleOption,
  type HitZoneOption,
  type ParsedFieldingMeta,
} from "@/lib/liff/scorebook-fielding";
import {
  getCellQuadInStructure,
  quadToBoundingBox,
  resolveStructureGridCorners,
  syncStructureBoxesFromCorners,
} from "@/lib/liff/scorebook-grid";
import {
  cropScorebookQuad,
  cropScorebookRegion,
} from "@/lib/liff/scorebook-image";
import { ActionStatusBanner } from "./ActionStatusBanner";
import {
  LiffSelect,
  type LiffSelectOption,
} from "@/components/liff/LiffSelect";
import {
  AtBatCardRunnerStrip,
  AtBatModalRunnerEditor,
  type PrecedingRunnerCellCrop,
} from "./RunnerSituationPanel";
import { ScorebookSingleCellThumbnail } from "@/components/liff/ScorebookCellGuideModal";
import {
  compileScorebookSheetModel,
  findCompiledScorebookCell,
  type CompiledScorebookCell,
} from "@/lib/liff/scorebook-renderer-model";
import {
  DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
  type ScorebookSymbolRules,
} from "@/lib/liff/scorebook-symbol-rules";
import {
  AtBatPlayerSubstitutionPanel,
  Step3QuickSubstitutionModal,
  applyAtBatPinchRunnerChange,
  removeAtBatPinchRunnerChange,
} from "./Step3SubstitutionModals";

const OfficialBaseballRulesGuideModal = dynamic(
  () =>
    import("@/components/liff/OfficialBaseballRulesGuideModal").then(
      (m) => m.OfficialBaseballRulesGuideModal
    ),
  { ssr: false }
);

interface Step3PinpointReviewProps {
  importScope: ImportScopeMode;
  opponentName: string;
  roster?: ScorebookRosterPlayer[];
  topImageDataUrl: string | null;
  bottomImageDataUrl: string | null;
  topStructure: ScorebookSheetStructure | null;
  bottomStructure: ScorebookSheetStructure | null;
  topAtBats: ScorebookV2AtBat[];
  bottomAtBats: ScorebookV2AtBat[];
  onChangeAtBats: (isTop: boolean, updated: ScorebookV2AtBat[]) => void;
  onApplyStructureAndAtBats?: (
    isTop: boolean,
    nextStructure: ScorebookSheetStructure,
    nextAtBats: ScorebookV2AtBat[]
  ) => void;
  onBack: () => void;
  onSave: () => void;
  canSave?: boolean;
  isSaving: boolean;
  onReanalyzeInning?: (isTop: boolean, inning: number) => void;
  reanalyzingInningKey?: string | null;
  onRepairOrderGaps?: () => void;
  isRepairingOrderGaps?: boolean;
  onReanalyzeAtBat?: (isTop: boolean, atBatId: string) => void;
  reanalyzingAtBatId?: string | null;
  topLiveAnchorAtBats?: ScorebookV2AtBat[];
  bottomLiveAnchorAtBats?: ScorebookV2AtBat[];
  confirmedLiveDiffIds?: string[];
  onConfirmLiveDiffId?: (issueId: string) => void;
  timingSummary?: ScorebookAnalysisTimingSummary | null;
  symbolRules?: ScorebookSymbolRules;
  errorMessage?: string | null;
  onDismissError?: () => void;
}

export function Step3PinpointReview({
  importScope,
  opponentName,
  roster = [],
  topImageDataUrl,
  bottomImageDataUrl,
  topStructure,
  bottomStructure,
  topAtBats,
  bottomAtBats,
  onChangeAtBats,
  onApplyStructureAndAtBats,
  onBack,
  onSave,
  canSave = true,
  isSaving,
  onReanalyzeInning,
  reanalyzingInningKey = null,
  onRepairOrderGaps,
  isRepairingOrderGaps = false,
  onReanalyzeAtBat,
  reanalyzingAtBatId = null,
  topLiveAnchorAtBats = [],
  bottomLiveAnchorAtBats = [],
  confirmedLiveDiffIds,
  onConfirmLiveDiffId,
  timingSummary = null,
  symbolRules = DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
  errorMessage,
  onDismissError,
}: Step3PinpointReviewProps) {
  const [mounted, setMounted] = useState(false);
  const [localConfirmedDiffIds, setLocalConfirmedDiffIds] = useState<string[]>(
    []
  );
  const [activeSide, setActiveSide] = useState<"top" | "bottom">(
    importScope === "bottom_only" ? "bottom" : "top"
  );
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [selectedInning, setSelectedInning] = useState<number | "all">("all");
  const [editingAtBatId, setEditingAtBatId] = useState<string | null>(null);
  const [croppedCellUrl, setCroppedCellUrl] = useState<string | null>(null);
  const [precedingRunnerCrops, setPrecedingRunnerCrops] = useState<
    PrecedingRunnerCellCrop[]
  >([]);
  const [focusedModalCellKey, setFocusedModalCellKey] = useState<string | null>(
    null
  );
  const [showFullSheetInModal, setShowFullSheetInModal] = useState(false);
  const [showOrderAdjustPanel, setShowOrderAdjustPanel] = useState(false);
  const [showPlayerSubPanel, setShowPlayerSubPanel] = useState(false);
  const [playerSubInitialTab, setPlayerSubInitialTab] = useState<
    "batter" | "pitcher"
  >("batter");
  const [showQuickSubstitutionModal, setShowQuickSubstitutionModal] =
    useState(false);
  const [showTimingDetails, setShowTimingDetails] = useState(true);
  const [isRulesGuideOpen, setIsRulesGuideOpen] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const isTop = activeSide === "top";
  const currentList = isTop ? topAtBats : bottomAtBats;
  const currentStructure = isTop ? topStructure : bottomStructure;
  const currentSheetImage = isTop ? topImageDataUrl : bottomImageDataUrl;
  const hasAnyLiveAnchor =
    topLiveAnchorAtBats.length > 0 || bottomLiveAnchorAtBats.length > 0;

  const confirmedDiffSet = useMemo(
    () => new Set(confirmedLiveDiffIds ?? localConfirmedDiffIds),
    [confirmedLiveDiffIds, localConfirmedDiffIds]
  );

  const handleConfirmLiveDiff = (issueId: string) => {
    if (onConfirmLiveDiffId) {
      onConfirmLiveDiffId(issueId);
      return;
    }
    setLocalConfirmedDiffIds((prev) =>
      prev.includes(issueId) ? prev : [...prev, issueId]
    );
  };

  const topAnchorPairMap = useMemo(
    () => buildInningAtBatAnchorMatchMap(topAtBats, topLiveAnchorAtBats),
    [topAtBats, topLiveAnchorAtBats]
  );
  const bottomAnchorPairMap = useMemo(
    () => buildInningAtBatAnchorMatchMap(bottomAtBats, bottomLiveAnchorAtBats),
    [bottomAtBats, bottomLiveAnchorAtBats]
  );
  const currentAnchorPairMap = isTop ? topAnchorPairMap : bottomAnchorPairMap;

  const topIssues = useMemo(
    () =>
      importScope === "bottom_only"
        ? []
        : validateScorebookSheet(topAtBats, topStructure, true, {
            anchorAtBats: topLiveAnchorAtBats,
            confirmedLiveDiffIds: confirmedDiffSet,
          }),
    [
      importScope,
      topAtBats,
      topStructure,
      topLiveAnchorAtBats,
      confirmedDiffSet,
    ]
  );

  const bottomIssues = useMemo(
    () =>
      importScope === "top_only"
        ? []
        : validateScorebookSheet(bottomAtBats, bottomStructure, false, {
            anchorAtBats: bottomLiveAnchorAtBats,
            confirmedLiveDiffIds: confirmedDiffSet,
          }),
    [
      importScope,
      bottomAtBats,
      bottomStructure,
      bottomLiveAnchorAtBats,
      confirmedDiffSet,
    ]
  );

  const currentIssues = isTop ? topIssues : bottomIssues;
  const totalIssuesCount = topIssues.length + bottomIssues.length;

  const missingOrderGapsCount = useMemo(() => {
    const topCount =
      importScope === "bottom_only"
        ? 0
        : detectMissingOrderGaps(topAtBats, topStructure).length;
    const bottomCount =
      importScope === "top_only"
        ? 0
        : detectMissingOrderGaps(bottomAtBats, bottomStructure).length;
    return topCount + bottomCount;
  }, [importScope, topAtBats, topStructure, bottomAtBats, bottomStructure]);

  const excessOutInningsCount = useMemo(() => {
    const topCount =
      importScope === "bottom_only"
        ? 0
        : detectExcessOutInnings(topAtBats, topStructure).length;
    const bottomCount =
      importScope === "top_only"
        ? 0
        : detectExcessOutInnings(bottomAtBats, bottomStructure).length;
    const issueCount = [...topIssues, ...bottomIssues].filter(
      (iss) =>
        iss.id.startsWith("outs-over-") || iss.id.startsWith("outs-extra-")
    ).length;
    return Math.max(topCount + bottomCount, issueCount > 0 ? 1 : 0);
  }, [
    importScope,
    topAtBats,
    topStructure,
    bottomAtBats,
    bottomStructure,
    topIssues,
    bottomIssues,
  ]);

  const pinpointCellIssuesCount = useMemo(() => {
    const ids = new Set<string>();
    for (const iss of [...topIssues, ...bottomIssues]) {
      if (isPinpointCellReconcilableIssue(iss)) {
        ids.add(
          iss.atBatId ? `${iss.isTop ? "T" : "B"}:${iss.atBatId}` : iss.id
        );
      }
    }
    return ids.size;
  }, [topIssues, bottomIssues]);

  const issuesByAtBatId = useMemo(() => {
    const map = new Map<string, ScorebookValidationIssue[]>();
    for (const iss of currentIssues) {
      if (!iss.atBatId) continue;
      const arr = map.get(iss.atBatId) || [];
      arr.push(iss);
      map.set(iss.atBatId, arr);
    }
    return map;
  }, [currentIssues]);

  const availableInnings = useMemo(() => {
    const set = new Set<number>();
    currentStructure?.innings.forEach((m) => set.add(m.inning));
    currentList.forEach((ab) => set.add(ab.inning));
    if (set.size === 0) set.add(1);
    return Array.from(set).sort((a, b) => a - b);
  }, [currentList, currentStructure]);

  const selectableTargetInnings = useMemo(() => {
    const maxInn = Math.max(
      9,
      availableInnings[availableInnings.length - 1] || 7
    );
    const limit = Math.min(15, maxInn + 1);
    return Array.from({ length: limit }, (_, idx) => idx + 1);
  }, [availableInnings]);

  const maxBattingOrder = useMemo(() => {
    return resolveEffectiveBattingCycleLength(currentStructure, currentList);
  }, [currentStructure, currentList]);

  const visibleList = useMemo(() => {
    return currentList.filter((ab) => {
      if (selectedInning !== "all" && ab.inning !== selectedInning) {
        return false;
      }
      if (onlyFlagged) {
        return (
          issuesByAtBatId.has(ab.id) || ab.confidence === "low"
        );
      }
      return true;
    });
  }, [currentList, selectedInning, onlyFlagged, issuesByAtBatId]);

  const runnerSnapshotsByAtBatId = useMemo(
    () => simulateSheetRunners(currentList, currentStructure),
    [currentList, currentStructure]
  );

  const deferredPersonalRunsByAtBatId = useMemo(
    () =>
      resolveDeferredPersonalRunsMap(currentList, runnerSnapshotsByAtBatId),
    [currentList, runnerSnapshotsByAtBatId]
  );

  const editingIndex = editingAtBatId
    ? currentList.findIndex((ab) => ab.id === editingAtBatId)
    : -1;
  const editingAtBat = editingIndex >= 0 ? currentList[editingIndex] : null;
  const editingRunnerSnapshot = editingAtBat
    ? runnerSnapshotsByAtBatId.get(editingAtBat.id)
    : undefined;
  const editingDeferredRunInfo = editingAtBat
    ? deferredPersonalRunsByAtBatId.get(editingAtBat.id)
    : undefined;

  const editingInningPeers = useMemo(() => {
    if (!editingAtBat) return [];
    return currentList.filter((a) => a.inning === editingAtBat.inning);
  }, [currentList, editingAtBat]);

  const editingIndexWithinInning = useMemo(() => {
    if (!editingAtBat) return -1;
    return editingInningPeers.findIndex((a) => a.id === editingAtBat.id);
  }, [editingInningPeers, editingAtBat]);

  // 塁上にいる先行走者（ホームに近い順: 3塁➔2塁➔1塁）の元打席マス仕様を解決
  const precedingRunnerCellSpecs = useMemo(() => {
    if (!editingAtBat || !editingRunnerSnapshot) return [];
    const prs = sortPrecedingRunnersClosestToHomeFirst(
      editingRunnerSnapshot.precedingRunners
    );
    if (prs.length === 0) return [];

    const priorPeers =
      editingIndexWithinInning > 0
        ? editingInningPeers.slice(0, editingIndexWithinInning)
        : [];

    return prs.map((pr) => {
      let matchedPeer: ScorebookV2AtBat | undefined;
      for (let i = priorPeers.length - 1; i >= 0; i--) {
        const peer = priorPeers[i];
        if (
          pr.runner.battingOrder > 0 &&
          peer.battingOrder === pr.runner.battingOrder
        ) {
          matchedPeer = peer;
          break;
        }
        if (
          pr.runner.battingOrder <= 0 &&
          pr.runner.name &&
          peer.batterName === pr.runner.name
        ) {
          matchedPeer = peer;
          break;
        }
      }
      return {
        startBase: pr.startBase,
        currentBase: pr.baseAtInPlay ?? pr.startBase,
        battingOrder: matchedPeer?.battingOrder || pr.runner.battingOrder,
        runnerName: pr.runner.name || matchedPeer?.batterName || "走者",
        atBatId: matchedPeer?.id ?? null,
        inning: matchedPeer?.inning ?? editingAtBat.inning,
        columnIndex: matchedPeer?.columnIndex || 1,
        cellBox: matchedPeer?.cellBox,
      };
    });
  }, [
    editingAtBat,
    editingRunnerSnapshot,
    editingInningPeers,
    editingIndexWithinInning,
  ]);

  const precedingRunnerSpecsKey = useMemo(
    () =>
      precedingRunnerCellSpecs
        .map(
          (s) =>
            `${s.startBase}:${s.currentBase}:${s.atBatId || "tb"}:${s.inning}:${
              s.columnIndex
            }:${s.battingOrder}:${s.runnerName}`
        )
        .join("|"),
    [precedingRunnerCellSpecs]
  );

  const runnerCellCropMap = useMemo(() => {
    const map: Partial<Record<OccupiedBaseKey, PrecedingRunnerCellCrop>> = {};
    for (const rc of precedingRunnerCrops) {
      map[rc.startBase] = rc;
    }
    return map;
  }, [precedingRunnerCrops]);

  // モーダル表示中のみ現在シートを軽量コンパイルし、原本マス横に本番同一の清書1マスをリアルタイム連動表示する
  const liveCompiledSheetModel = useMemo(() => {
    if (!editingAtBat || !currentStructure) return null;
    const isTopSide = activeSide === "top";
    const oppStructure = isTopSide ? bottomStructure : topStructure;
    const oppAtBats = isTopSide ? bottomAtBats : topAtBats;
    return compileScorebookSheetModel(
      currentStructure,
      currentList,
      {
        matchId: "step3-preview",
        date: "",
        matchTypeLabel: "",
        topTeamName: isTopSide
          ? currentStructure.isMyTeamBatting
            ? "自チーム"
            : opponentName || "対戦相手"
          : opponentName || "対戦相手",
        bottomTeamName: !isTopSide
          ? currentStructure.isMyTeamBatting
            ? "自チーム"
            : opponentName || "対戦相手"
          : opponentName || "対戦相手",
        scheduledInnings: Math.max(7, currentStructure.innings.length || 7),
        topInningScores: [],
        bottomInningScores: [],
        topTotalRuns: 0,
        bottomTotalRuns: 0,
        topTotalHits: 0,
        bottomTotalHits: 0,
        topTotalErrors: 0,
        bottomTotalErrors: 0,
      },
      oppAtBats.length > 0
        ? { opponentAtBats: oppAtBats, opponentStructure: oppStructure }
        : undefined
    );
  }, [
    editingAtBat,
    currentStructure,
    currentList,
    activeSide,
    opponentName,
    topStructure,
    bottomStructure,
    topAtBats,
    bottomAtBats,
  ]);

  const editingCompiledCell = useMemo(() => {
    if (!editingAtBat || !liveCompiledSheetModel) return null;
    return findCompiledScorebookCell(liveCompiledSheetModel, {
      atBatId: editingAtBat.id,
      inning: editingAtBat.inning,
      battingOrder: editingAtBat.battingOrder,
      columnIndex: editingAtBat.columnIndex || 1,
    });
  }, [liveCompiledSheetModel, editingAtBat]);

  const runnerCompiledCellMap = useMemo(() => {
    const map: Partial<Record<OccupiedBaseKey, CompiledScorebookCell>> = {};
    if (!liveCompiledSheetModel) return map;
    for (const spec of precedingRunnerCellSpecs) {
      const found = findCompiledScorebookCell(liveCompiledSheetModel, {
        atBatId: spec.atBatId,
        inning: spec.inning,
        battingOrder: spec.battingOrder,
        columnIndex: spec.columnIndex,
      });
      if (found) {
        map[spec.startBase] = found;
      }
    }
    return map;
  }, [liveCompiledSheetModel, precedingRunnerCellSpecs]);

  // 打席ごとに直近で指定されていたインプレー野手情報（1〜9）を保持し、四死球・三振へ一旦切り替えて戻した際にも守備位置が空白化しないようにする
  const lastFielderByAtBatIdRef = useRef<Record<string, ParsedFieldingMeta>>(
    {}
  );

  useEffect(() => {
    if (!editingAtBat) return;
    if (!isBattedFieldableResultCode(editingAtBat.resultCode)) return;
    const parsed = parseFieldingMeta(
      editingAtBat.resultCode,
      editingAtBat.battedDirection,
      editingAtBat.resultLabel
    );
    if (parsed.primaryPos) {
      lastFielderByAtBatIdRef.current[editingAtBat.id] = parsed;
    }
  }, [editingAtBat]);

  useEffect(() => {
    setShowFullSheetInModal(false);
    setShowOrderAdjustPanel(false);
    setFocusedModalCellKey(null);
  }, [editingAtBat?.id]);

  // 編集中マスの切り抜きズーム画像を生成（4隅歪み補正ホモグラフィ＆複数列サブ列分割を最優先し、隣接マス映り込みゼロで水平展開）
  useEffect(() => {
    let cancelled = false;

    if (!editingAtBat || !currentSheetImage) {
      setCroppedCellUrl(null);
      return;
    }

    if (currentStructure) {
      const quad = getCellQuadInStructure(
        currentStructure,
        editingAtBat.inning,
        editingAtBat.columnIndex || 1,
        editingAtBat.battingOrder,
        0
      );
      if (quad) {
        cropScorebookQuad(currentSheetImage, quad, 0.04, 480)
          .then((url) => {
            if (!cancelled) setCroppedCellUrl(url);
          })
          .catch(() => {
            if (!cancelled) setCroppedCellUrl(currentSheetImage);
          });
        return () => {
          cancelled = true;
        };
      }
    }

    const resolvedBox: NormalizedBox | undefined = editingAtBat.cellBox;
    if (!resolvedBox) {
      setCroppedCellUrl(currentSheetImage);
      return;
    }

    cropScorebookRegion(currentSheetImage, resolvedBox, 0.04)
      .then((url) => {
        if (!cancelled) setCroppedCellUrl(url);
      })
      .catch(() => {
        if (!cancelled) setCroppedCellUrl(currentSheetImage);
      });

    return () => {
      cancelled = true;
    };
  }, [
    editingAtBat?.id,
    editingAtBat?.inning,
    editingAtBat?.columnIndex,
    editingAtBat?.battingOrder,
    editingAtBat?.cellBox,
    currentStructure,
    currentSheetImage,
  ]);

  // 塁上に走者がいる場合、各先行走者の手書き原本マスも同時に切り抜いて表示する
  useEffect(() => {
    let cancelled = false;
    if (
      !editingAtBat ||
      !currentSheetImage ||
      precedingRunnerCellSpecs.length === 0
    ) {
      setPrecedingRunnerCrops([]);
      return;
    }

    const cropSingleSpec = async (
      spec: (typeof precedingRunnerCellSpecs)[number]
    ): Promise<PrecedingRunnerCellCrop | null> => {
      try {
        if (currentStructure && spec.battingOrder >= 1) {
          const quad = getCellQuadInStructure(
            currentStructure,
            spec.inning,
            spec.columnIndex,
            spec.battingOrder,
            0
          );
          if (quad) {
            const url = await cropScorebookQuad(
              currentSheetImage,
              quad,
              0.04,
              480
            );
            return {
              startBase: spec.startBase,
              currentBase: spec.currentBase,
              battingOrder: spec.battingOrder,
              runnerName: spec.runnerName,
              atBatId: spec.atBatId,
              columnIndex: spec.columnIndex,
              cropUrl: url,
            };
          }
        }
        if (spec.cellBox) {
          const url = await cropScorebookRegion(
            currentSheetImage,
            spec.cellBox,
            0.04
          );
          return {
            startBase: spec.startBase,
            currentBase: spec.currentBase,
            battingOrder: spec.battingOrder,
            runnerName: spec.runnerName,
            atBatId: spec.atBatId,
            columnIndex: spec.columnIndex,
            cropUrl: url,
          };
        }
        return null;
      } catch {
        return null;
      }
    };

    Promise.all(precedingRunnerCellSpecs.map((sp) => cropSingleSpec(sp))).then(
      (results) => {
        if (cancelled) return;
        setPrecedingRunnerCrops(
          results.filter((r): r is PrecedingRunnerCellCrop => r !== null)
        );
      }
    );

    return () => {
      cancelled = true;
    };
  }, [
    editingAtBat?.id,
    precedingRunnerSpecsKey,
    currentStructure,
    currentSheetImage,
  ]);

  /**
   * イニング昇順に整列しつつ、サブ列番号(columnIndex)とcellBoxを同期し、
   * すでに生還・アウト退場した走者の古い進塁行を後続打席から除去して endingOuts（累積アウト）を再計算する
   */
  const recomputeSheetList = (
    items: ScorebookV2AtBat[],
    structOverride?: ScorebookSheetStructure | null
  ): ScorebookV2AtBat[] => {
    const activeStruct =
      structOverride !== undefined ? structOverride : currentStructure;
    const byInning = new Map<number, ScorebookV2AtBat[]>();
    for (const item of items) {
      const inn = Math.max(1, item.inning || 1);
      const arr = byInning.get(inn) || [];
      arr.push({ ...item, inning: inn });
      byInning.set(inn, arr);
    }

    const sortedInns = Array.from(byInning.keys()).sort((a, b) => a - b);
    const ordered: ScorebookV2AtBat[] = [];
    for (const inn of sortedInns) {
      const innItems = byInning.get(inn) || [];
      const colNormalized = normalizeInningAtBatColumns(
        innItems,
        inn,
        activeStruct,
        false
      ).atBats;
      ordered.push(...colNormalized);
    }

    const pruned = pruneStaleSheetRunnerAdvances(
      ordered,
      activeStruct
    ).atBats;

    const result: ScorebookV2AtBat[] = [];
    let activeInn = -1;
    let cumOuts = 0;
    for (const ab of pruned) {
      if (ab.inning !== activeInn) {
        activeInn = ab.inning;
        cumOuts = Math.max(0, Math.min(2, ab.tiebreakInitialOuts || 0));
      }
      cumOuts = Math.min(3, cumOuts + Math.max(0, ab.outsInPlay));
      result.push({
        ...ab,
        endingOuts: cumOuts,
      });
    }
    return result;
  };

  /**
   * 2列目・3列目が次のイニングとして誤認されていたケースで「-1回シフト」や「前イニングへ移動」を行った際、
   * 複数列になったイニングの columnCount を引き上げつつ末尾の空イニング列を相殺してシート全体の物理列位置を正確に保つ
   */
  const syncStructureColumnsAfterInningShift = (
    baseStruct: ScorebookSheetStructure,
    nextAtBats: ScorebookV2AtBat[]
  ): ScorebookSheetStructure | null => {
    const maxColByInning = new Map<number, number>();
    const countByInning = new Map<number, number>();
    for (const ab of nextAtBats) {
      const curMax = maxColByInning.get(ab.inning) || 1;
      if ((ab.columnIndex || 1) > curMax) {
        maxColByInning.set(ab.inning, ab.columnIndex || 1);
      }
      countByInning.set(ab.inning, (countByInning.get(ab.inning) || 0) + 1);
    }

    let addedCols = 0;
    const nextInnings = baseStruct.innings.map((m) => {
      const curCols = Math.max(1, m.columnCount || 1);
      const neededCols = Math.max(curCols, maxColByInning.get(m.inning) || 1);
      if (neededCols > curCols) {
        addedCols += neededCols - curCols;
        return { ...m, columnCount: neededCols };
      }
      return { ...m };
    });

    if (addedCols === 0) return null;

    let trimmedCols = 0;
    while (trimmedCols < addedCols && nextInnings.length > 1) {
      const tail = nextInnings[nextInnings.length - 1];
      const tailAtBatCount = countByInning.get(tail.inning) || 0;
      if (tailAtBatCount > 0) break;
      const tailCols = Math.max(1, tail.columnCount || 1);
      const remain = addedCols - trimmedCols;
      if (tailCols <= remain) {
        trimmedCols += tailCols;
        nextInnings.pop();
      } else {
        tail.columnCount = tailCols - remain;
        trimmedCols += remain;
      }
    }

    if (trimmedCols === 0) return null;

    const corners = resolveStructureGridCorners(baseStruct);
    return syncStructureBoxesFromCorners(
      {
        ...baseStruct,
        innings: nextInnings,
      },
      corners
    );
  };

  const updateSingleAtBat = (
    targetId: string,
    updater: (prev: ScorebookV2AtBat) => ScorebookV2AtBat
  ) => {
    const updated = recomputeSheetList(
      currentList.map((item) => (item.id === targetId ? updater(item) : item))
    );
    onChangeAtBats(isTop, updated);
  };

  const handleAdoptLiveAnchorForAtBat = (
    sideIsTop: boolean,
    targetId: string
  ) => {
    const sidePairMap = sideIsTop ? topAnchorPairMap : bottomAnchorPairMap;
    const anchorAb = sidePairMap.get(targetId);
    if (!anchorAb) return;
    const sideList = sideIsTop ? topAtBats : bottomAtBats;
    const sideStruct = sideIsTop ? topStructure : bottomStructure;
    const updated = recomputeSheetList(
      sideList.map((item) =>
        item.id === targetId
          ? applyAnchorAtBatResultPreservingPaperPitches(item, anchorAb)
          : item
      ),
      sideStruct
    );
    onChangeAtBats(sideIsTop, updated);
    handleConfirmLiveDiff(`live-diff-${sideIsTop ? "t" : "b"}-${targetId}`);
  };

  const handleApplyStructureAndAtBats = (
    nextStructure: ScorebookSheetStructure,
    nextAtBats: ScorebookV2AtBat[]
  ) => {
    if (onApplyStructureAndAtBats) {
      onApplyStructureAndAtBats(isTop, nextStructure, nextAtBats);
    } else {
      onChangeAtBats(isTop, nextAtBats);
    }
  };

  /**
   * 同一イニング内で編集中打席のサブ列番号（1列目・2列目・3列目...）を切り替え、
   * 前後の打席のサブ列単調性と cellBox 座標も一貫して同期する
   */
  const handleSelectSubColumn = (targetId: string, rawCol: number) => {
    const targetCol = Math.max(1, Math.round(rawCol || 1));
    const target = currentList.find((a) => a.id === targetId);
    if (!target) return;

    const peers = currentList.filter((a) => a.inning === target.inning);
    const editIdx = peers.findIndex((a) => a.id === targetId);
    if (editIdx < 0) return;

    const oldCol = Math.max(1, target.columnIndex || 1);
    const updatedPeers = peers.map((peer, idx) => {
      const peerCol = Math.max(1, peer.columnIndex || 1);
      let assigned = peerCol;
      if (idx < editIdx) {
        assigned = Math.min(peerCol, targetCol);
      } else if (idx === editIdx) {
        assigned = targetCol;
      } else {
        if (targetCol > oldCol) {
          assigned = Math.max(peerCol, targetCol);
        } else if (targetCol < oldCol && peerCol <= oldCol) {
          assigned = targetCol;
        }
      }
      return {
        ...peer,
        columnIndex: assigned,
      };
    });

    const before = currentList.filter((a) => a.inning < target.inning);
    const after = currentList.filter((a) => a.inning > target.inning);
    const updated = recomputeSheetList([...before, ...updatedPeers, ...after]);
    onChangeAtBats(isTop, updated);
  };

  /**
   * 指定打席を別イニングへ移動する
   * - 前のイニングへ戻す場合（例: 2回 ➔ 1回）: 移動先イニングの「末尾」へ自動配置
   * - 後のイニングへ送る場合（例: 1回 ➔ 2回）: 移動先イニングの「先頭」へ自動配置
   */
  const handleMoveAtBatToInning = (targetId: string, rawNextInning: number) => {
    const nextInning = Math.max(1, Math.min(15, rawNextInning));
    const target = currentList.find((a) => a.id === targetId);
    if (!target || target.inning === nextInning) return;

    const movingEarlier = nextInning < target.inning;
    const resolved = currentStructure
      ? resolveActiveMatchupFromStructure(
          currentStructure,
          nextInning,
          target.battingOrder
        )
      : null;

    const movedItem: ScorebookV2AtBat = {
      ...target,
      inning: nextInning,
      batterName: resolved?.batterName || target.batterName,
      batterPlayerId: resolved ? resolved.batterPlayerId : target.batterPlayerId,
      pitcherName: resolved?.pitcherName || target.pitcherName,
      pitcherPlayerId: resolved
        ? resolved.pitcherPlayerId
        : target.pitcherPlayerId,
    };

    const others = currentList.filter((a) => a.id !== targetId);
    const beforeTarget = others.filter((a) => a.inning < nextInning);
    const inTarget = others.filter((a) => a.inning === nextInning);
    const afterTarget = others.filter((a) => a.inning > nextInning);

    const mergedTarget = movingEarlier
      ? [...inTarget, movedItem]
      : [movedItem, ...inTarget];

    let updated = recomputeSheetList([
      ...beforeTarget,
      ...mergedTarget,
      ...afterTarget,
    ]);
    if (movingEarlier && currentStructure) {
      const syncedStruct = syncStructureColumnsAfterInningShift(
        currentStructure,
        updated
      );
      if (syncedStruct) {
        updated = recomputeSheetList(updated, syncedStruct);
        handleApplyStructureAndAtBats(syncedStruct, updated);
        if (selectedInning !== "all" && editingAtBatId === targetId) {
          setSelectedInning(nextInning);
        }
        return;
      }
    }
    onChangeAtBats(isTop, updated);

    if (selectedInning !== "all" && editingAtBatId === targetId) {
      setSelectedInning(nextInning);
    }
  };

  /**
   * 同一イニング内で打席の順序を1つ上(前) / 1つ下(後)へ入れ替える
   */
  const handleReorderWithinInning = (
    targetId: string,
    direction: "up" | "down"
  ) => {
    const target = currentList.find((a) => a.id === targetId);
    if (!target) return;

    const peers = currentList.filter((a) => a.inning === target.inning);
    const idx = peers.findIndex((a) => a.id === targetId);
    if (idx < 0) return;
    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= peers.length) return;

    const nextPeers = [...peers];
    [nextPeers[idx], nextPeers[swapIdx]] = [nextPeers[swapIdx], nextPeers[idx]];

    const before = currentList.filter((a) => a.inning < target.inning);
    const after = currentList.filter((a) => a.inning > target.inning);
    const updated = recomputeSheetList([...before, ...nextPeers, ...after]);
    onChangeAtBats(isTop, updated);
  };

  /**
   * 1イニング9人一巡などで先頭打者の位置がズレている場合に、選択中の打者をこのイニングの先頭打者になるよう循環回転する
   */
  const handleRotateInningLeadOffToAtBat = (targetId: string) => {
    const target = currentList.find((a) => a.id === targetId);
    if (!target) return;

    const peers = currentList.filter((a) => a.inning === target.inning);
    const idx = peers.findIndex((a) => a.id === targetId);
    if (idx <= 0) return;

    const rotatedPeers = normalizeInningAtBatColumns(
      [...peers.slice(idx), ...peers.slice(0, idx)],
      target.inning,
      currentStructure,
      true
    ).atBats;

    const before = currentList.filter((a) => a.inning < target.inning);
    const after = currentList.filter((a) => a.inning > target.inning);
    const updated = recomputeSheetList([...before, ...rotatedPeers, ...after]);
    onChangeAtBats(isTop, updated);
  };

  /**
   * 打者一巡の列折り返し等でこの打席以降のイニングが丸ごとズレている場合に一括シフト（-1回 / +1回）する
   */
  const handleShiftSubsequentInnings = (
    fromAtBatId: string,
    delta: -1 | 1
  ) => {
    const startIdx = currentList.findIndex((a) => a.id === fromAtBatId);
    if (startIdx < 0) return;

    const shifted = currentList.map((item, idx) => {
      if (idx < startIdx) return item;
      const nextInn = Math.max(1, Math.min(15, item.inning + delta));
      const resolved = currentStructure
        ? resolveActiveMatchupFromStructure(
            currentStructure,
            nextInn,
            item.battingOrder
          )
        : null;
      return {
        ...item,
        inning: nextInn,
        batterName: resolved?.batterName || item.batterName,
        batterPlayerId: resolved ? resolved.batterPlayerId : item.batterPlayerId,
        pitcherName: resolved?.pitcherName || item.pitcherName,
        pitcherPlayerId: resolved
          ? resolved.pitcherPlayerId
          : item.pitcherPlayerId,
      };
    });

    let updated = recomputeSheetList(shifted);
    if (delta === -1 && currentStructure) {
      const syncedStruct = syncStructureColumnsAfterInningShift(
        currentStructure,
        updated
      );
      if (syncedStruct) {
        updated = recomputeSheetList(updated, syncedStruct);
        handleApplyStructureAndAtBats(syncedStruct, updated);
        if (selectedInning !== "all") {
          const movedSelf = updated.find((a) => a.id === fromAtBatId);
          if (movedSelf) {
            setSelectedInning(movedSelf.inning);
          }
        }
        return;
      }
    }
    onChangeAtBats(isTop, updated);

    if (selectedInning !== "all") {
      const movedSelf = updated.find((a) => a.id === fromAtBatId);
      if (movedSelf) {
        setSelectedInning(movedSelf.inning);
      }
    }
  };

  /**
   * 打順番号を変更し、骨格情報から該当打者名を自動解決する
   */
  const handleChangeBattingOrder = (targetId: string, nextOrder: number) => {
    updateSingleAtBat(targetId, (prev) => {
      const resolved = currentStructure
        ? resolveActiveMatchupFromStructure(
            currentStructure,
            prev.inning,
            nextOrder
          )
        : null;
      return {
        ...prev,
        battingOrder: nextOrder,
        batterName: resolved?.batterName || prev.batterName,
        batterPlayerId: resolved ? resolved.batterPlayerId : prev.batterPlayerId,
      };
    });
  };

  const handleAddAtBatInInning = (inning: number) => {
    const inInning = currentList.filter((a) => a.inning === inning);
    const lastInInning = inInning[inInning.length - 1];
    const priorInnings = currentList.filter((a) => a.inning < inning);
    const lastPrior = priorInnings[priorInnings.length - 1];
    const nextOrder = lastInInning
      ? (lastInInning.battingOrder % maxBattingOrder) + 1
      : lastPrior
      ? (lastPrior.battingOrder % maxBattingOrder) + 1
      : 1;
    const resolved = currentStructure
      ? resolveActiveMatchupFromStructure(currentStructure, inning, nextOrder)
      : null;

    const newItem: ScorebookV2AtBat = {
      id: crypto.randomUUID(),
      inning,
      isTop,
      columnIndex: lastInInning?.columnIndex || 1,
      battingOrder: nextOrder,
      batterName: resolved?.batterName || "",
      batterPlayerId: resolved?.batterPlayerId || null,
      pitcherName: resolved?.pitcherName || "",
      pitcherPlayerId: resolved?.pitcherPlayerId || null,
      resultCode: "groundout",
      resultLabel: "内ゴロ",
      battedDirection: "",
      rbi: 0,
      outsInPlay: 1,
      endingOuts: Math.min(3, (lastInInning?.endingOuts || 0) + 1),
      runsInPlay: 0,
      balls: 0,
      strikes: 0,
      pitches: ["in_play"],
      advances: [],
      confidence: "high",
    };

    const nextList = recomputeSheetList([...currentList, newItem]);
    onChangeAtBats(isTop, nextList);
    setEditingAtBatId(newItem.id);
  };

  const handleDeleteAtBat = (targetId: string) => {
    const nextList = recomputeSheetList(
      currentList.filter((a) => a.id !== targetId)
    );
    onChangeAtBats(isTop, nextList);
    setEditingAtBatId(null);
  };

  const getPitchMeta = (code: CanonicalPitchResult) => {
    if (code === "pickoff") return LEGACY_PICKOFF_PRESET;
    return (
      PITCH_RESULT_PRESETS.find((p) => p.code === code) ||
      PITCH_RESULT_PRESETS[0]
    );
  };

  /**
   * STEP 1（投球・牽制・ボーク順序）の更新を STEP 2（打撃結果）・STEP 3（走者・進塁）へ時系列連動させる
   */
  const applyPitchSequenceChange = (
    prev: ScorebookV2AtBat,
    nextPitches: CanonicalPitchResult[],
    addedCode?: CanonicalPitchResult
  ): ScorebookV2AtBat => {
    const cnt = computeCountFromPitches(nextPitches);
    const outsBefore = editingRunnerSnapshot?.outsBefore ?? 0;
    const basesBefore = editingRunnerSnapshot?.basesBefore ?? {
      "1B": null,
      "2B": null,
      "3B": null,
    };

    let nextResultCode = prev.resultCode;
    let nextResultLabel = prev.resultLabel;
    let nextDirection = prev.battedDirection;
    let nextAdvances = [...prev.advances];
    let nextOutsInPlay = prev.outsInPlay;
    let nextRunsInPlay = prev.runsInPlay;
    let nextRbi = prev.rbi;

    // ボーク追加時、その時点の塁上走者全員（タイブレーク・直前盗塁反映済）に1つずつ安全進塁を自動付与（公認野球規則 6.02(a)）
    const basesAtBalk =
      addedCode === "balk"
        ? computeBasesAtInPlayFromAdvances(basesBefore, nextAdvances)
        : basesBefore;
    if (
      addedCode === "balk" &&
      (basesAtBalk["3B"] || basesAtBalk["2B"] || basesAtBalk["1B"])
    ) {
      const realPitchCountBeforeBalk = nextPitches
        .slice(0, -1)
        .filter((p) => !isNonPitchMoundEvent(p)).length;
      const pitchNumber =
        realPitchCountBeforeBalk > 0 ? realPitchCountBeforeBalk : undefined;
      const balkEntries: ScorebookV2Advance[] = [];
      if (basesAtBalk["3B"]) {
        balkEntries.push({
          id: `${prev.id}-bk-3b-${Date.now()}`,
          runnerName: basesAtBalk["3B"].name,
          from: "3B",
          to: "HP",
          method: "balk",
          isOut: false,
          pitchNumber,
        });
      }
      if (basesAtBalk["2B"]) {
        balkEntries.push({
          id: `${prev.id}-bk-2b-${Date.now()}`,
          runnerName: basesAtBalk["2B"].name,
          from: "2B",
          to: "3B",
          method: "balk",
          isOut: false,
          pitchNumber,
        });
      }
      if (basesAtBalk["1B"]) {
        balkEntries.push({
          id: `${prev.id}-bk-1b-${Date.now()}`,
          runnerName: basesAtBalk["1B"].name,
          from: "1B",
          to: "2B",
          method: "balk",
          isOut: false,
          pitchNumber,
        });
      }
      nextAdvances = [...nextAdvances, ...balkEntries];
      const syncedBk = computeSyncedStatsFromAdvances(
        prev,
        nextAdvances,
        outsBefore,
        basesBefore
      );
      nextOutsInPlay = syncedBk.outsInPlay;
      nextRunsInPlay = syncedBk.runsInPlay;
      nextRbi = syncedBk.rbi;
    }

    const batterPitches = nextPitches.filter((p) => !isNonPitchMoundEvent(p));
    const lastBatterPitch =
      batterPitches.length > 0
        ? batterPitches[batterPitches.length - 1]
        : undefined;
    const hasInPlayOrHit = batterPitches.some(
      (p) => p === "in_play" || p === "hit"
    );

    // 2ストライク後のバントファウル（スリーバント失敗）判定
    let runningStrikes = 0;
    let endedWithThreeBuntFoul = false;
    for (const p of batterPitches) {
      if (p === "bunt_foul" && runningStrikes >= 2) {
        endedWithThreeBuntFoul = true;
      }
      if (
        p === "strike" ||
        p === "swinging_strike" ||
        p === "bunt_swinging" ||
        p === "bunt_foul"
      ) {
        runningStrikes = Math.min(3, runningStrikes + 1);
      } else if (p === "foul" && runningStrikes < 2) {
        runningStrikes += 1;
      }
    }

    const syncToResult = (
      targetCode: CanonicalAtBatResult,
      targetLabel: string,
      targetDir: string,
      defaultOuts: number
    ) => {
      nextResultCode = targetCode;
      nextResultLabel = targetLabel;
      nextDirection = targetDir;
      const smartSync = buildSmartAdvancesForResultChange({
        prevAb: {
          ...prev,
          advances: nextAdvances,
          outsInPlay: nextOutsInPlay,
          runsInPlay: nextRunsInPlay,
          rbi: nextRbi,
        },
        nextResultCode: targetCode,
        nextBattedDirection: targetDir,
        nextResultLabel: targetLabel,
        defaultPresetOuts: defaultOuts,
        outsBefore,
        basesBefore,
      });
      nextAdvances = smartSync.advances;
      nextOutsInPlay = smartSync.outsInPlay;
      nextRunsInPlay = smartSync.runsInPlay;
      nextRbi = smartSync.rbi;
    };

    if (isBattedFieldableResultCode(prev.resultCode)) {
      const curFielding = parseFieldingMeta(
        prev.resultCode,
        prev.battedDirection,
        prev.resultLabel
      );
      if (curFielding.primaryPos) {
        lastFielderByAtBatIdRef.current[prev.id] = curFielding;
      }
    }

    if (lastBatterPitch === "hbp") {
      if (
        prev.resultCode !== "hit_by_pitch" ||
        !prev.battedDirection
      ) {
        syncToResult(
          "hit_by_pitch",
          "死球",
          defaultGenericDirection("hit_by_pitch"),
          0
        );
      }
    } else if (lastBatterPitch === "hit") {
      const isAlreadyHit =
        prev.resultCode === "single" ||
        prev.resultCode === "double" ||
        prev.resultCode === "triple" ||
        prev.resultCode === "home_run";
      if (!isAlreadyHit) {
        const resolved = resolveFieldingOnResultChange({
          prevResultCode: prev.resultCode,
          prevBattedDirection: prev.battedDirection,
          prevResultLabel: prev.resultLabel,
          nextResultCode: "single",
          presetDefaultLabel: "安打",
          rememberedFielding: lastFielderByAtBatIdRef.current[prev.id],
        });
        syncToResult(
          "single",
          resolved.resultLabel,
          resolved.battedDirection,
          0
        );
      }
    } else if (lastBatterPitch === "in_play") {
      const isAlreadyInPlayNonHit =
        prev.resultCode === "groundout" ||
        prev.resultCode === "flyout" ||
        prev.resultCode === "infield_fly" ||
        prev.resultCode === "sac_bunt" ||
        prev.resultCode === "sac_fly" ||
        prev.resultCode === "double_play" ||
        prev.resultCode === "triple_play" ||
        prev.resultCode === "interference_out" ||
        prev.resultCode === "error" ||
        prev.resultCode === "fc" ||
        prev.resultCode === "interference";
      if (!isAlreadyInPlayNonHit) {
        const resolved = resolveFieldingOnResultChange({
          prevResultCode: prev.resultCode,
          prevBattedDirection: prev.battedDirection,
          prevResultLabel: prev.resultLabel,
          nextResultCode: "groundout",
          presetDefaultLabel: "内ゴロ",
          rememberedFielding: lastFielderByAtBatIdRef.current[prev.id],
        });
        syncToResult(
          "groundout",
          resolved.resultLabel,
          resolved.battedDirection,
          1
        );
      }
    } else if (
      !hasInPlayOrHit &&
      cnt.balls >= 4 &&
      lastBatterPitch === "ball"
    ) {
      if (
        (prev.resultCode !== "walk" &&
          prev.resultCode !== "intentional_walk") ||
        !prev.battedDirection
      ) {
        const nextWalkCode =
          prev.resultCode === "intentional_walk" ? "intentional_walk" : "walk";
        syncToResult(
          nextWalkCode,
          nextWalkCode === "intentional_walk" ? "申告敬遠" : "四球",
          defaultGenericDirection(nextWalkCode),
          0
        );
      }
    } else if (
      !hasInPlayOrHit &&
      (cnt.strikes >= 3 || endedWithThreeBuntFoul)
    ) {
      if (
        endedWithThreeBuntFoul ||
        (prev.resultCode !== "dropped_third_strike" &&
          prev.resultCode !== "dropped_third_strike_out")
      ) {
        const soLabel =
          endedWithThreeBuntFoul || lastBatterPitch === "bunt_foul"
            ? "スリーバント失敗"
            : lastBatterPitch === "strike"
            ? "見逃し三振"
            : "空振り三振";
        const soDir = defaultGenericDirection("strikeout", {
          resultLabel: soLabel,
        });
        if (
          prev.resultCode !== "strikeout" ||
          prev.resultLabel !== soLabel ||
          prev.battedDirection !== soDir
        ) {
          syncToResult("strikeout", soLabel, soDir, 1);
        }
      }
    }

    return {
      ...prev,
      pitches: nextPitches,
      balls: cnt.balls,
      strikes: cnt.strikes,
      resultCode: nextResultCode,
      resultLabel: nextResultLabel,
      battedDirection: nextDirection,
      advances: nextAdvances,
      outsInPlay: nextOutsInPlay,
      runsInPlay: nextRunsInPlay,
      rbi: nextRbi,
      confidence: "high",
    };
  };

  const batterPitchPresets = useMemo(
    () => PITCH_RESULT_PRESETS.filter((p) => !isNonPitchMoundEvent(p.code)),
    []
  );
  const moundActionPresets = useMemo(
    () => PITCH_RESULT_PRESETS.filter((p) => isNonPitchMoundEvent(p.code)),
    []
  );

  const topTimingEntries = useMemo(
    () => (timingSummary ? timingSummary.inningEntries.filter((e) => e.isTop) : []),
    [timingSummary]
  );
  const bottomTimingEntries = useMemo(
    () => (timingSummary ? timingSummary.inningEntries.filter((e) => !e.isTop) : []),
    [timingSummary]
  );
  const topTimingSumMs = useMemo(
    () => topTimingEntries.reduce((sum, e) => sum + e.durationMs, 0),
    [topTimingEntries]
  );
  const bottomTimingSumMs = useMemo(
    () => bottomTimingEntries.reduce((sum, e) => sum + e.durationMs, 0),
    [bottomTimingEntries]
  );

  return (
    <div className="space-y-4">
      {/* AI解析タイム計測サマリー（トータル秒数＋イニング別秒数） */}
      {timingSummary && timingSummary.inningEntries.length > 0 && (
        <section className="rounded-2xl border border-border bg-card shadow-xs p-4 space-y-2.5 overflow-hidden">
          <div className="-mx-4 -mt-4 px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] border-primary flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <span className="w-6 h-6 rounded-lg bg-primary/20 text-blue-300 border border-primary/40 flex items-center justify-center shrink-0">
                <Clock className="w-3.5 h-3.5" />
              </span>
              <h2 className="text-xs font-black text-white">
                AI解析タイム計測
              </h2>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[11px] font-black tabular-nums">
                合計 {formatTotalElapsedSeconds(timingSummary.deepTotalMs)}
              </span>
              <button
                type="button"
                onClick={() => setShowTimingDetails((prev) => !prev)}
                className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] font-black text-slate-200 hover:text-white inline-flex items-center gap-0.5 cursor-pointer transition-colors"
              >
                <span>{showTimingDetails ? "内訳を隠す" : "イニング別を表示"}</span>
                {showTimingDetails ? (
                  <ChevronUp className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
              </button>
            </div>
          </div>

          {typeof timingSummary.structureTotalMs === "number" &&
            timingSummary.structureTotalMs > 0 && (
              <p className="text-[10px] font-bold text-muted-foreground tabular-nums">
                全工程トータル:{" "}
                <span className="font-black text-foreground">
                  {formatTotalElapsedSeconds(
                    timingSummary.structureTotalMs + timingSummary.deepTotalMs
                  )}
                </span>
                （骨格スキャン {formatElapsedSeconds(timingSummary.structureTotalMs)} ＋ 全イニング解析{" "}
                {formatElapsedSeconds(timingSummary.deepTotalMs)}）
              </p>
            )}

          {showTimingDetails && (
            <div className="space-y-2 pt-0.5">
              {topTimingEntries.length > 0 && (
                <div className="p-2.5 rounded-2xl bg-muted border border-border space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-black text-foreground">
                      先攻（表）イニング別秒数
                    </span>
                    <span className="text-[10px] font-black text-primary tabular-nums">
                      小計 {formatElapsedSeconds(topTimingSumMs)}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {topTimingEntries.map((entry) => {
                      const isEntryError = entry.status === "error";
                      const isSelected =
                        activeSide === "top" &&
                        entry.innings.length === 1 &&
                        selectedInning === entry.innings[0];
                      return (
                        <button
                          key={entry.key}
                          type="button"
                          onClick={() => {
                            setActiveSide("top");
                            if (entry.innings.length === 1) {
                              setSelectedInning(entry.innings[0]);
                            } else {
                              setSelectedInning("all");
                            }
                          }}
                          className={`px-2 py-1 rounded-lg text-[10px] tabular-nums inline-flex items-center gap-1 transition-all cursor-pointer ${
                            isSelected
                              ? "bg-primary/12 text-primary border border-primary/35 font-black shadow-2xs"
                              : isEntryError
                              ? "bg-card border border-destructive/60 text-destructive font-black"
                              : "bg-card text-muted-foreground border border-border hover:text-foreground hover:bg-muted font-bold"
                          }`}
                        >
                          <span>{entry.label}</span>
                          <span
                            className={
                              isEntryError ? "text-destructive" : "text-primary"
                            }
                          >
                            {isEntryError
                              ? "未取得(要再解析)"
                              : entry.fromCache
                              ? "保持済"
                              : formatElapsedSeconds(entry.durationMs)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {bottomTimingEntries.length > 0 && (
                <div className="p-2.5 rounded-2xl bg-muted border border-border space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-black text-foreground">
                      後攻（裏）イニング別秒数
                    </span>
                    <span className="text-[10px] font-black text-primary tabular-nums">
                      小計 {formatElapsedSeconds(bottomTimingSumMs)}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {bottomTimingEntries.map((entry) => {
                      const isEntryError = entry.status === "error";
                      const isSelected =
                        activeSide === "bottom" &&
                        entry.innings.length === 1 &&
                        selectedInning === entry.innings[0];
                      return (
                        <button
                          key={entry.key}
                          type="button"
                          onClick={() => {
                            setActiveSide("bottom");
                            if (entry.innings.length === 1) {
                              setSelectedInning(entry.innings[0]);
                            } else {
                              setSelectedInning("all");
                            }
                          }}
                          className={`px-2 py-1 rounded-lg text-[10px] tabular-nums inline-flex items-center gap-1 transition-all cursor-pointer ${
                            isSelected
                              ? "bg-primary/12 text-primary border border-primary/35 font-black shadow-2xs"
                              : isEntryError
                              ? "bg-card border border-destructive/60 text-destructive font-black"
                              : "bg-card text-muted-foreground border border-border hover:text-foreground hover:bg-muted font-bold"
                          }`}
                        >
                          <span>{entry.label}</span>
                          <span
                            className={
                              isEntryError ? "text-destructive" : "text-primary"
                            }
                          >
                            {isEntryError
                              ? "未取得(要再解析)"
                              : entry.fromCache
                              ? "保持済"
                              : formatElapsedSeconds(entry.durationMs)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* 総合整合性サマリーバナー */}
      {totalIssuesCount === 0 ? (
        <section className="rounded-2xl border border-border border-l-4 border-l-emerald-500 bg-card shadow-xs p-4 flex items-start gap-3">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <h2 className="text-xs font-black text-emerald-700 dark:text-emerald-400">
              全イニングの整合性チェックをクリアしました！
            </h2>
            <p className="text-[11px] font-bold text-muted-foreground">
              アウト数・イニング得点・打順連続性・1球履歴カウント
              {hasAnyLiveAnchor ? "・LINE速報との打席結果照合" : ""}
              すべて整合しています。各打席をタップして詳細確認・微調整もできます。
            </p>
          </div>
        </section>
      ) : (
        <section className="rounded-2xl border border-border border-l-4 border-l-amber-500 bg-card shadow-xs p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <h2 className="text-xs font-black text-foreground">
                確認おすすめの箇所が {totalIssuesCount} 件あります
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setOnlyFlagged((prev) => !prev)}
              className={`px-2.5 py-1 rounded-full text-[10px] transition-all cursor-pointer ${
                onlyFlagged
                  ? "bg-primary/12 text-primary border border-primary/35 font-black shadow-2xs"
                  : "bg-card text-muted-foreground border border-border hover:text-foreground hover:bg-muted font-bold"
              }`}
            >
              {onlyFlagged ? "すべて表示に戻す" : "要確認のみ絞込"}
            </button>
          </div>

          {onRepairOrderGaps &&
            (missingOrderGapsCount > 0 ||
              excessOutInningsCount > 0 ||
              pinpointCellIssuesCount > 0 ||
              isRepairingOrderGaps) && (
              <div className="p-2.5 rounded-2xl bg-muted border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <p className="text-[11px] font-bold text-foreground leading-snug">
                  {missingOrderGapsCount > 0 || excessOutInningsCount > 0 ? (
                    <>
                      野球規則整合チェックで{" "}
                      <strong className="text-amber-700 dark:text-amber-300">
                        {[
                          missingOrderGapsCount > 0
                            ? `打順抜け${missingOrderGapsCount}件`
                            : "",
                          excessOutInningsCount > 0
                            ? `3アウト超過${excessOutInningsCount}回`
                            : "",
                          pinpointCellIssuesCount > 0
                            ? `要確認マス${pinpointCellIssuesCount}箇所`
                            : "",
                        ]
                          .filter(Boolean)
                          .join("・") || "補正対象"}
                      </strong>{" "}
                      を検出しました。他の確定打席はそのままに、該当箇所だけを超拡大照合してAI再解析できます。
                    </>
                  ) : (
                    <>
                      確認おすすめの{" "}
                      <strong className="text-amber-700 dark:text-amber-300">
                        {pinpointCellIssuesCount || totalIssuesCount}箇所
                      </strong>{" "}
                      だけを{" "}
                      <strong className="text-foreground">
                        約2.5倍の超拡大＋先行走者マス参照
                      </strong>{" "}
                      で他の確定済み打席を壊さずピンポイントAI再解析できます。
                    </>
                  )}
                </p>
                <button
                  type="button"
                  disabled={
                    isRepairingOrderGaps ||
                    Boolean(reanalyzingInningKey) ||
                    Boolean(reanalyzingAtBatId)
                  }
                  onClick={onRepairOrderGaps}
                  className="h-9 px-3 rounded-xl bg-primary hover:bg-primary/90 disabled:opacity-60 text-primary-foreground text-[11px] font-black flex items-center justify-center gap-1.5 shrink-0 cursor-pointer active:scale-95 transition-all"
                >
                  {isRepairingOrderGaps ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>該当マスを超拡大照合・再解析中...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>要確認の箇所をピンポイントAI再解析</span>
                    </>
                  )}
                </button>
              </div>
            )}

          <div className="max-h-48 overflow-y-auto space-y-1.5">
            {currentIssues.map((iss) => {
              const hasSideImage = iss.isTop
                ? Boolean(topImageDataUrl)
                : Boolean(bottomImageDataUrl);
              const isLiveDiff = iss.id.startsWith("live-diff-");
              const matchedAnchorAb =
                isLiveDiff && iss.atBatId
                  ? (iss.isTop ? topAnchorPairMap : bottomAnchorPairMap).get(
                      iss.atBatId
                    )
                  : undefined;
              const canSingleCellReanalyze = Boolean(
                iss.atBatId &&
                  onReanalyzeAtBat &&
                  hasSideImage &&
                  !iss.id.startsWith("empty-inning-")
              );
              const canEmptyInningReanalyze = Boolean(
                iss.id.startsWith("empty-inning-") &&
                  onReanalyzeInning &&
                  hasSideImage
              );
              const isThisCellRunning =
                Boolean(iss.atBatId) && reanalyzingAtBatId === iss.atBatId;
              const inningKey = `${iss.isTop ? "top" : "bottom"}-${iss.inning}`;
              const isThisInningRunning = reanalyzingInningKey === inningKey;

              return (
                <div
                  key={iss.id}
                  className="w-full p-2 rounded-xl bg-muted hover:bg-accent/70 border border-border flex flex-col gap-1.5 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (iss.atBatId) {
                          setEditingAtBatId(iss.atBatId);
                        } else {
                          setSelectedInning(iss.inning);
                        }
                      }}
                      className="flex-1 min-w-0 text-left flex items-start justify-between gap-1.5 cursor-pointer"
                    >
                      <span className="text-[11px] font-bold text-foreground leading-snug">
                        <strong
                          className={
                            iss.severity === "error"
                              ? "text-destructive mr-1"
                              : "text-amber-700 dark:text-amber-300 mr-1"
                          }
                        >
                          [{iss.inning}回{iss.isTop ? "表" : "裏"}
                          {iss.battingOrder ? ` ${iss.battingOrder}番` : ""}]
                        </strong>
                        {iss.message}
                      </span>
                      <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                    </button>

                    {!isLiveDiff &&
                      canSingleCellReanalyze &&
                      iss.atBatId &&
                      onReanalyzeAtBat && (
                        <button
                          type="button"
                          disabled={
                            isRepairingOrderGaps ||
                            Boolean(reanalyzingInningKey) ||
                            Boolean(reanalyzingAtBatId)
                          }
                          onClick={() =>
                            onReanalyzeAtBat(iss.isTop, iss.atBatId!)
                          }
                          className="h-7 px-2 rounded-lg bg-primary/12 hover:bg-primary/20 disabled:opacity-50 border border-primary/30 text-primary text-[10px] font-black inline-flex items-center gap-1 shrink-0 cursor-pointer active:scale-95 transition-all"
                        >
                          {isThisCellRunning ? (
                            <>
                              <Loader2 className="w-3 h-3 animate-spin" />
                              <span>再読取中</span>
                            </>
                          ) : (
                            <>
                              <Sparkles className="w-3 h-3" />
                              <span>AI再読取</span>
                            </>
                          )}
                        </button>
                      )}

                    {canEmptyInningReanalyze && onReanalyzeInning && (
                      <button
                        type="button"
                        disabled={
                          isRepairingOrderGaps ||
                          Boolean(reanalyzingInningKey) ||
                          Boolean(reanalyzingAtBatId)
                        }
                        onClick={() => onReanalyzeInning(iss.isTop, iss.inning)}
                        className="h-7 px-2 rounded-lg bg-primary/12 hover:bg-primary/20 disabled:opacity-50 border border-primary/30 text-primary text-[10px] font-black inline-flex items-center gap-1 shrink-0 cursor-pointer active:scale-95 transition-all"
                      >
                        {isThisInningRunning ? (
                          <>
                            <Loader2 className="w-3 h-3 animate-spin" />
                            <span>再解析中</span>
                          </>
                        ) : (
                          <>
                            <RotateCcw className="w-3 h-3" />
                            <span>回を再解析</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  {isLiveDiff && iss.atBatId && (
                    <div className="flex items-center justify-end gap-1.5 flex-wrap pt-0.5">
                      {matchedAnchorAb && (
                        <button
                          type="button"
                          onClick={() =>
                            handleAdoptLiveAnchorForAtBat(
                              iss.isTop,
                              iss.atBatId!
                            )
                          }
                          className="h-7 px-2.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-[10px] font-black inline-flex items-center gap-1 cursor-pointer active:scale-95 transition-all"
                        >
                          <Zap className="w-3 h-3" />
                          <span>
                            速報「{matchedAnchorAb.resultLabel}」を採用
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleConfirmLiveDiff(iss.id)}
                        className="h-7 px-2.5 rounded-lg bg-card hover:bg-muted border border-border text-foreground text-[10px] font-black inline-flex items-center gap-1 cursor-pointer active:scale-95 transition-all"
                      >
                        <Check className="w-3 h-3 text-emerald-600" />
                        <span>紙面読取で確定</span>
                      </button>
                      {canSingleCellReanalyze && onReanalyzeAtBat && (
                        <button
                          type="button"
                          disabled={
                            isRepairingOrderGaps ||
                            Boolean(reanalyzingInningKey) ||
                            Boolean(reanalyzingAtBatId)
                          }
                          onClick={() =>
                            onReanalyzeAtBat(iss.isTop, iss.atBatId!)
                          }
                          className="h-7 px-2 rounded-lg bg-primary/12 hover:bg-primary/20 disabled:opacity-50 border border-primary/30 text-primary text-[10px] font-black inline-flex items-center gap-1 cursor-pointer active:scale-95 transition-all"
                        >
                          {isThisCellRunning ? (
                            <>
                              <Loader2 className="w-3 h-3 animate-spin" />
                              <span>再読取中</span>
                            </>
                          ) : (
                            <>
                              <Sparkles className="w-3 h-3" />
                              <span>AI再読取</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 先攻 / 後攻 タブ切替 */}
      {importScope === "both" && (
        <div className="grid grid-cols-2 gap-1 bg-muted p-1 rounded-2xl border border-border">
          <button
            type="button"
            onClick={() => {
              setActiveSide("top");
              setSelectedInning("all");
            }}
            className={`py-2.5 px-2 rounded-xl text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
              activeSide === "top"
                ? "bg-card text-foreground shadow-xs border border-border font-black"
                : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
            }`}
          >
            <span>
              先攻（{topStructure?.isMyTeamBatting ? "自チーム" : opponentName}）
            </span>
            {topIssues.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[9px] font-black bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                {topIssues.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveSide("bottom");
              setSelectedInning("all");
            }}
            className={`py-2.5 px-2 rounded-xl text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
              activeSide === "bottom"
                ? "bg-card text-foreground shadow-xs border border-border font-black"
                : "text-muted-foreground hover:text-foreground font-bold border border-transparent"
            }`}
          >
            <span>
              後攻（{bottomStructure?.isMyTeamBatting ? "自チーム" : opponentName}）
            </span>
            {bottomIssues.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[9px] font-black bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                {bottomIssues.length}
              </span>
            )}
          </button>
        </div>
      )}

      {/* 後から選手交代・継投クイック編集 ＆ 野球規則ガイドバー */}
      {currentStructure ? (
        <div className="p-3 rounded-2xl border border-border bg-card shadow-xs flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-xl bg-primary/12 text-primary flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <span className="text-xs font-black text-foreground block">
                選手交代・継投（後から追加・修正OK）
              </span>
              <span className="text-[10px] font-bold text-muted-foreground block">
                途中交代{" "}
                {currentStructure.batters.reduce(
                  (sum, b) => sum + b.substitutions.length,
                  0
                )}
                件 ・ 登板投手 {Math.max(1, currentStructure.pitchers.length)}人
                （各打席モーダルから回途中の代打・代走・継投も可能）
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() => setIsRulesGuideOpen(true)}
              className="h-9 px-3 rounded-xl bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/35 text-amber-800 dark:text-amber-300 text-xs font-black inline-flex items-center gap-1.5 shrink-0 cursor-pointer active:scale-95 transition-all"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>野球規則ガイド</span>
            </button>

            <button
              type="button"
              onClick={() => setShowQuickSubstitutionModal(true)}
              className="h-9 px-3 rounded-xl bg-primary/12 hover:bg-primary/18 border border-primary/30 text-primary text-xs font-black inline-flex items-center gap-1.5 shrink-0 cursor-pointer active:scale-95 transition-all"
            >
              <Users className="w-3.5 h-3.5" />
              <span>選手交代・継投を編集</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setIsRulesGuideOpen(true)}
            className="h-8 px-3 rounded-xl bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/35 text-amber-800 dark:text-amber-300 text-[11px] font-black inline-flex items-center gap-1.5 shrink-0 cursor-pointer active:scale-95 transition-all"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>野球規則ガイド（安打/野選・自責点）</span>
          </button>
        </div>
      )}

      {/* イニング絞り込みピルバー */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 -mx-4 px-4 scrollbar-none">
        <button
          type="button"
          onClick={() => setSelectedInning("all")}
          className={`px-3 py-1.5 rounded-xl text-xs shrink-0 cursor-pointer transition-colors ${
            selectedInning === "all"
              ? "bg-primary/12 text-primary border border-primary/35 font-black shadow-2xs"
              : "bg-card text-muted-foreground border border-border hover:text-foreground hover:bg-muted font-bold"
          }`}
        >
          全回 ({currentList.length}打席)
        </button>
        {availableInnings.map((inn) => (
          <button
            key={inn}
            type="button"
            onClick={() => setSelectedInning(inn)}
            className={`px-3 py-1.5 rounded-xl text-xs shrink-0 cursor-pointer transition-colors ${
              selectedInning === inn
                ? "bg-primary/12 text-primary border border-primary/35 font-black shadow-2xs"
                : "bg-card text-muted-foreground border border-border hover:text-foreground hover:bg-muted font-bold"
            }`}
          >
            {inn}回{isTop ? "表" : "裏"}
          </button>
        ))}
      </div>

      {/* イニング別 打席カード一覧 */}
      <div className="space-y-4">
        {(selectedInning === "all" ? availableInnings : [selectedInning]).map(
          (inn) => {
            const innItems = visibleList.filter((a) => a.inning === inn);
            const hasInningLevelIssue = currentIssues.some(
              (iss) => iss.inning === inn && !iss.atBatId
            );
            if (innItems.length === 0 && onlyFlagged && !hasInningLevelIssue) {
              return null;
            }

            const innAllAtBats = currentList.filter((a) => a.inning === inn);
            const innRuns = innAllAtBats.reduce(
              (s, a) => s + a.runsInPlay,
              0
            );
            const innOuts =
              (innAllAtBats[0]?.tiebreakInitialOuts || 0) +
              innAllAtBats.reduce((s, a) => {
                const snap = runnerSnapshotsByAtBatId.get(a.id);
                const snapDelta = snap
                  ? Math.max(0, snap.outsAfter - snap.outsBefore)
                  : 0;
                return s + Math.max(Math.max(0, a.outsInPlay), snapDelta);
              }, 0);
            const currentInningKey = `${isTop ? "top" : "bottom"}-${inn}`;
            const isReanalyzingThisInning =
              reanalyzingInningKey === currentInningKey;
            const isAnyReanalyzing = Boolean(reanalyzingInningKey);

            return (
              <section
                key={inn}
                className={`rounded-2xl border bg-card shadow-xs p-3.5 space-y-2.5 overflow-hidden ${
                  hasInningLevelIssue
                    ? "border-destructive/60"
                    : "border-border"
                }`}
              >
                <div className="-mx-3.5 -mt-3.5 px-3.5 py-2.5 bg-[#0f172a] text-slate-50 border-b-[3px] border-primary flex items-center justify-between gap-1.5 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-lg bg-primary/20 text-blue-300 border border-primary/40 text-xs font-black">
                      {inn}回{isTop ? "表" : "裏"}
                    </span>
                    <span className="text-[11px] font-bold text-slate-300">
                      得点 {innRuns} / アウト計 {innOuts}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {onReanalyzeInning && (
                      <button
                        type="button"
                        disabled={isAnyReanalyzing || isSaving}
                        onClick={() => onReanalyzeInning(isTop, inn)}
                        className="px-2 py-1 rounded-lg bg-primary/20 hover:bg-primary/30 border border-primary/40 text-[10px] font-black text-blue-200 hover:text-white flex items-center gap-1 cursor-pointer disabled:opacity-50 transition-colors"
                      >
                        {isReanalyzingThisInning ? (
                          <>
                            <Loader2 className="w-3 h-3 animate-spin" />
                            <span>再解析中...</span>
                          </>
                        ) : (
                          <>
                            <RotateCcw className="w-3 h-3" />
                            <span>AI再解析</span>
                          </>
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleAddAtBatInInning(inn)}
                      className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] font-black text-slate-200 hover:text-white flex items-center gap-0.5 cursor-pointer transition-colors"
                    >
                      <Plus className="w-3 h-3" />
                      <span>打席追加</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  {innItems.length === 0 ? (
                    <div
                      className={`py-3.5 px-3 rounded-2xl border border-dashed text-center space-y-2.5 ${
                        hasInningLevelIssue
                          ? "bg-destructive/5 border-destructive/45"
                          : "bg-card border-border shadow-xs"
                      }`}
                    >
                      <p className="text-[11px] font-bold text-foreground">
                        {onReanalyzeInning
                          ? "このイニングの打席が0件です（AI再解析または手動で打席追加できます）"
                          : "このイニングの打席はまだ入力されていません"}
                      </p>
                      {onReanalyzeInning ? (
                        <button
                          type="button"
                          disabled={isAnyReanalyzing || isSaving}
                          onClick={() => onReanalyzeInning(isTop, inn)}
                          className="mx-auto px-3.5 py-2 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer disabled:opacity-50"
                        >
                          {isReanalyzingThisInning ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>{inn}回{isTop ? "表" : "裏"}を再解析中...</span>
                            </>
                          ) : (
                            <>
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>この回だけAI再解析する</span>
                            </>
                          )}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => handleAddAtBatInInning(inn)}
                          className="mx-auto px-3.5 py-2 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer disabled:opacity-50"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>
                            {inn}回{isTop ? "表" : "裏"}の先頭打席を追加する
                          </span>
                        </button>
                      )}
                    </div>
                  ) : (
                    innItems.map((ab) => {
                      const rowIssues = issuesByAtBatId.get(ab.id) || [];
                      const hasError = rowIssues.some(
                        (i) => i.severity === "error"
                      );
                      const hasWarning =
                        rowIssues.length > 0 || ab.confidence === "low";
                      const isHit =
                        ab.resultCode === "single" ||
                        ab.resultCode === "double" ||
                        ab.resultCode === "triple" ||
                        ab.resultCode === "home_run";

                      const sameInningAll = currentList.filter(
                        (x) => x.inning === ab.inning
                      );
                      const posInInning = sameInningAll.findIndex(
                        (x) => x.id === ab.id
                      );

                      return (
                        <div
                          key={ab.id}
                          className={`w-full rounded-2xl border transition-all overflow-hidden ${
                            hasError
                              ? "bg-destructive/5 border-destructive/45"
                              : hasWarning
                              ? "bg-amber-500/[0.06] border-amber-500/35"
                              : "bg-muted border-border"
                          }`}
                        >
                          {/* メイン領域タップで詳細・1球編集モーダルを開く */}
                          <button
                            type="button"
                            onClick={() => setEditingAtBatId(ab.id)}
                            className="w-full text-left p-3 space-y-2 hover:bg-accent active:scale-99 transition-all cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="w-6 h-6 rounded-lg bg-primary/12 text-primary border border-primary/30 text-[11px] font-black flex items-center justify-center shrink-0">
                                  {ab.battingOrder}
                                </span>
                                <span className="text-xs font-black text-foreground truncate">
                                  {ab.batterName || "未設定"}
                                </span>
                                {(ab.columnIndex || 1) >= 2 && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-amber-500/12 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[9px] font-black shrink-0">
                                    {ab.columnIndex}列目
                                  </span>
                                )}
                                <span className="text-[10px] font-bold text-muted-foreground truncate">
                                  vs {ab.pitcherName || "投手"}
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                {ab.runsInPlay > 0 ? (
                                  <>
                                    <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-black">
                                      +{ab.runsInPlay}得点
                                    </span>
                                    <span
                                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                                        ab.rbi > 0
                                          ? "bg-primary/12 text-primary border border-primary/30"
                                          : "bg-card border border-border text-muted-foreground"
                                      }`}
                                    >
                                      打点{ab.rbi}
                                    </span>
                                  </>
                                ) : (
                                  deferredPersonalRunsByAtBatId.has(ab.id) && (
                                    <span className="px-1.5 py-0.5 rounded-full bg-primary/10 border border-primary/25 text-primary text-[10px] font-black">
                                      ●個人得点1
                                    </span>
                                  )
                                )}
                                {(() => {
                                  const cardSnap =
                                    runnerSnapshotsByAtBatId.get(ab.id);
                                  const snapDelta = cardSnap
                                    ? Math.max(
                                        0,
                                        cardSnap.outsAfter - cardSnap.outsBefore
                                      )
                                    : 0;
                                  const displayOutsInPlay = Math.max(
                                    Math.max(0, ab.outsInPlay),
                                    snapDelta
                                  );
                                  return displayOutsInPlay > 0 ? (
                                    <span className="px-2 py-0.5 rounded-full bg-card border border-border text-foreground text-[10px] font-black">
                                      {displayOutsInPlay}死
                                    </span>
                                  ) : null;
                                })()}
                                {ab.battedDirection &&
                                  !ab.resultLabel.includes(
                                    ab.battedDirection
                                  ) && (
                                    <span className="px-1.5 py-0.5 rounded-md bg-primary/10 border border-primary/25 text-primary text-[10px] font-black">
                                      守備:{ab.battedDirection}
                                    </span>
                                  )}
                                <span
                                  className={`px-2.5 py-0.5 rounded-lg text-xs font-black ${
                                    isHit
                                      ? "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                                      : "bg-card border border-border text-foreground"
                                  }`}
                                >
                                  {ab.resultLabel}
                                </span>
                              </div>
                            </div>

                            {/* 1球ごとの投球・牽制・ボーク順序ピル表示 */}
                            <div className="flex items-center flex-wrap gap-1">
                              {(() => {
                                const pickoffCnt = ab.pitches.filter((p) =>
                                  isPickoffPitch(p)
                                ).length;
                                const balkCnt = ab.pitches.filter(
                                  (p) => p === "balk"
                                ).length;
                                const realCnt =
                                  ab.pitches.length - pickoffCnt - balkCnt;
                                let realSeq = 0;
                                return (
                                  <>
                                    <span className="text-[10px] font-black text-muted-foreground mr-0.5">
                                      {realCnt}球
                                      {pickoffCnt > 0
                                        ? ` (+牽制${pickoffCnt})`
                                        : ""}
                                      {balkCnt > 0 ? ` (+BK${balkCnt})` : ""}:
                                    </span>
                                    {ab.pitches.map((p, pIdx) => {
                                      const meta = getPitchMeta(p);
                                      const isMound = isNonPitchMoundEvent(p);
                                      if (!isMound) realSeq += 1;
                                      return (
                                        <span
                                          key={`${ab.id}-p-${pIdx}`}
                                          className={`px-1.5 py-0.5 rounded-md border text-[9px] font-black ${meta.toneClass}`}
                                        >
                                          {isMound
                                            ? meta.shortLabel
                                            : `${realSeq}.${meta.shortLabel}`}
                                        </span>
                                      );
                                    })}
                                  </>
                                );
                              })()}
                            </div>

                            {/* 走者・アウト状況（打席前➔打席後）＆ 先行走者進塁バー */}
                            <AtBatCardRunnerStrip
                              atBat={ab}
                              snapshot={runnerSnapshotsByAtBatId.get(ab.id)}
                              deferredPersonalRun={deferredPersonalRunsByAtBatId.get(
                                ab.id
                              )}
                            />

                            {rowIssues.length > 0 && (
                              <p
                                className={`text-[10px] font-black flex items-center gap-1 ${
                                  hasError
                                    ? "text-destructive"
                                    : "text-amber-700 dark:text-amber-300"
                                }`}
                              >
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                <span className="truncate">
                                  {rowIssues[0].message}
                                </span>
                              </p>
                            )}
                          </button>

                          {/* クイック操作バー: 同回内の順序入替 ＆ ワンタップイニング移動 */}
                          <div className="px-2.5 py-1.5 bg-card border-t border-border flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={posInInning <= 0}
                                onClick={() =>
                                  handleReorderWithinInning(ab.id, "up")
                                }
                                className="h-6 px-1.5 rounded-md bg-muted hover:bg-accent border border-border text-[10px] font-black text-foreground flex items-center gap-0.5 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                                aria-label="1つ上の打席順へ"
                              >
                                <ArrowUp className="w-3 h-3" />
                                <span>上へ</span>
                              </button>
                              <button
                                type="button"
                                disabled={
                                  posInInning < 0 ||
                                  posInInning >= sameInningAll.length - 1
                                }
                                onClick={() =>
                                  handleReorderWithinInning(ab.id, "down")
                                }
                                className="h-6 px-1.5 rounded-md bg-muted hover:bg-accent border border-border text-[10px] font-black text-foreground flex items-center gap-0.5 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                                aria-label="1つ下の打席順へ"
                              >
                                <ArrowDown className="w-3 h-3" />
                                <span>下へ</span>
                              </button>
                            </div>

                            <div className="flex items-center gap-1">
                              {ab.inning > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleMoveAtBatToInning(
                                      ab.id,
                                      ab.inning - 1
                                    )
                                  }
                                  className="h-6 px-2 rounded-md bg-primary/10 hover:bg-primary/15 border border-primary/25 text-primary text-[10px] font-black flex items-center gap-0.5 active:scale-95 transition-all cursor-pointer"
                                >
                                  <ChevronLeft className="w-3 h-3" />
                                  <span>{ab.inning - 1}回へ</span>
                                </button>
                              )}

                              <LiffSelect
                                value={String(ab.inning)}
                                onChange={(val) =>
                                  handleMoveAtBatToInning(ab.id, Number(val))
                                }
                                title="イニング移動先を選択"
                                subtitle={`${ab.battingOrder}番 ${
                                  ab.batterName || ""
                                } の打席を指定イニングへ移動します`}
                                size="xs"
                                searchable={false}
                                ariaLabel="イニング移動先を選択"
                                options={selectableTargetInnings.map(
                                  (targetInn): LiffSelectOption => ({
                                    value: String(targetInn),
                                    label: `${targetInn}回${
                                      isTop ? "表" : "裏"
                                    }${
                                      targetInn === ab.inning
                                        ? "（現在）"
                                        : "へ移動"
                                    }`,
                                  })
                                )}
                              />

                              {ab.inning < 15 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleMoveAtBatToInning(
                                      ab.id,
                                      ab.inning + 1
                                    )
                                  }
                                  className="h-6 px-2 rounded-md bg-primary/10 hover:bg-primary/15 border border-primary/25 text-primary text-[10px] font-black flex items-center gap-0.5 active:scale-95 transition-all cursor-pointer"
                                >
                                  <span>{ab.inning + 1}回へ</span>
                                  <ChevronRight className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            );
          }
        )}
      </div>

      {/* 進捗表示・エラー表示 ＆ 下部保存アクション */}
      <div className="space-y-2.5 pt-2">
        <ActionStatusBanner
          isLoading={isSaving}
          loadingTitle="試合データ・個人成績を保存中..."
          loadingDetail="プレイログ・打撃成績・投手成績を集計してデータベースへ反映しています..."
          errorMessage={errorMessage}
          onDismissError={onDismissError}
        />

        <div className="flex gap-2.5">
          <button
            type="button"
            disabled={isSaving}
            onClick={onBack}
            className="h-13 px-4 rounded-2xl bg-card border border-border hover:bg-muted text-xs font-black text-foreground flex items-center gap-1 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>骨格確認へ</span>
          </button>

          <button
            type="button"
            disabled={!canSave || isSaving}
            onClick={() => {
              if (canSave) onSave();
            }}
            className="flex-1 h-13 px-4 rounded-2xl bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-black shadow-md flex items-center justify-center gap-2 active:scale-98 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isSaving ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>試合データ・成績を保存中...</span>
              </>
            ) : !canSave ? (
              <span>権限がないため保存できません</span>
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>試合データ・個人成績に保存する</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          🔍 Portal z-[9999] マス拡大＆1球履歴ディープ編集モーダル
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {mounted &&
        editingAtBat &&
        createPortal(
          <div className="fixed inset-0 z-[9999] flex justify-center items-end sm:items-center bg-slate-950/60 p-0 sm:p-4 animate-in fade-in duration-150">
            <div
              className="absolute inset-0"
              onClick={() => setEditingAtBatId(null)}
            />

            <div className="relative z-10 w-full max-w-lg max-h-[88dvh] sm:max-h-[92dvh] rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl flex flex-col overflow-hidden">
              {/* モーダルヘッダー（A-3 Dark Solid Header Cap ＋ 前後打席送り付き） */}
              <div className="px-4 py-3 bg-[#0f172a] text-slate-50 border-b-[3px] border-primary flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={editingIndex <= 0}
                    onClick={() =>
                      editingIndex > 0 &&
                      setEditingAtBatId(currentList[editingIndex - 1].id)
                    }
                    className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 hover:text-white disabled:opacity-35 cursor-pointer transition-colors"
                    aria-label="前の打席"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>

                  <div>
                    <p className="text-xs font-black text-white">
                      {editingAtBat.inning}回{editingAtBat.isTop ? "表" : "裏"} ・{" "}
                      {editingAtBat.battingOrder}番 {editingAtBat.batterName}
                    </p>
                    <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                      <span className="text-[10px] font-bold text-slate-300">
                        打席 {editingIndex + 1} / {currentList.length}（投手:{" "}
                        {editingAtBat.pitcherName || "未設定"}）
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setPlayerSubInitialTab("batter");
                          setShowPlayerSubPanel(true);
                        }}
                        className="px-1.5 py-0.2 rounded-md bg-primary/20 hover:bg-primary/30 border border-primary/40 text-blue-300 hover:text-white text-[9px] font-black cursor-pointer transition-colors"
                      >
                        打者交代
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPlayerSubInitialTab("pitcher");
                          setShowPlayerSubPanel(true);
                        }}
                        className="px-1.5 py-0.2 rounded-md bg-primary/20 hover:bg-primary/30 border border-primary/40 text-blue-300 hover:text-white text-[9px] font-black cursor-pointer transition-colors"
                      >
                        投手交代
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsRulesGuideOpen(true)}
                        className="px-1.5 py-0.2 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/45 text-amber-300 hover:text-white text-[9px] font-black inline-flex items-center gap-0.5 cursor-pointer transition-colors"
                      >
                        <BookOpen className="w-2.5 h-2.5 shrink-0" />
                        <span>規則ガイド</span>
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={editingIndex >= currentList.length - 1}
                    onClick={() =>
                      editingIndex < currentList.length - 1 &&
                      setEditingAtBatId(currentList[editingIndex + 1].id)
                    }
                    className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 hover:text-white disabled:opacity-35 cursor-pointer transition-colors"
                    aria-label="次の打席"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setEditingAtBatId(null)}
                  className="p-1.5 rounded-full bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white cursor-pointer transition-colors"
                  aria-label="閉じる"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* スクロール編集ボディ */}
              <div className="p-4 space-y-4 overflow-y-auto flex-1">
                {/* 1. 元スコアブック画像 該当マス拡大プレビュー ＋ リアルタイム清書プレビュー（走者がいる場合は前の走者のマスも同時並列表示） */}
                {currentSheetImage ? (
                  <div className="rounded-2xl bg-neutral-950 border border-border overflow-hidden">
                    <div className="px-3 py-1.5 bg-[#0f172a] border-b border-slate-800 flex items-center justify-between gap-2 text-white">
                      <span className="text-[10px] font-black flex items-center gap-1 min-w-0 truncate">
                        <ZoomIn className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                        <span className="truncate">
                          {showFullSheetInModal
                            ? "シート全体画像"
                            : precedingRunnerCrops.length > 0
                            ? `原本マス ＆ 清書比較（先行走者${precedingRunnerCrops.length}人 ＋ 今回の打者）`
                            : `原本マス ＆ 清書プレビュー${
                                (editingAtBat.columnIndex || 1) >= 2
                                  ? `（${editingAtBat.columnIndex}列目）`
                                  : ""
                              }`}
                        </span>
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {!showFullSheetInModal &&
                          precedingRunnerCrops.length > 0 &&
                          focusedModalCellKey !== null && (
                            <button
                              type="button"
                              onClick={() => setFocusedModalCellKey(null)}
                              className="px-2 py-0.5 rounded-md bg-primary text-primary-foreground text-[10px] font-black cursor-pointer"
                            >
                              並べて表示
                            </button>
                          )}
                        {(() => {
                          const editInnMeta = currentStructure?.innings.find(
                            (m) => m.inning === editingAtBat.inning
                          );
                          const lineupSize = resolveEffectiveBattingCycleLength(
                            currentStructure,
                            currentList
                          );
                          const hasOrderWrapInInning = editingInningPeers.some(
                            (p, idx) =>
                              idx > 0 &&
                              p.battingOrder <
                                editingInningPeers[idx - 1].battingOrder
                          );
                          const maxPeerCol = editingInningPeers.reduce(
                            (acc, p) => Math.max(acc, p.columnIndex || 1),
                            1
                          );
                          const totalSubCols = Math.max(
                            editInnMeta?.columnCount ?? 1,
                            editingAtBat.columnIndex || 1,
                            maxPeerCol,
                            Math.ceil(editingInningPeers.length / lineupSize),
                            hasOrderWrapInInning ? 2 : 1
                          );
                          if (totalSubCols < 2 || showFullSheetInModal) {
                            return null;
                          }
                          return Array.from(
                            { length: totalSubCols },
                            (_, idx) => idx + 1
                          ).map((colNo) => (
                            <button
                              key={colNo}
                              type="button"
                              onClick={() =>
                                handleSelectSubColumn(editingAtBat.id, colNo)
                              }
                              className={`px-1.5 py-0.5 rounded-md text-[9px] font-black cursor-pointer transition-colors ${
                                (editingAtBat.columnIndex || 1) === colNo
                                  ? "bg-primary text-primary-foreground"
                                  : "bg-slate-800 text-slate-200 hover:bg-slate-700 border border-slate-700"
                              }`}
                            >
                              {colNo}列目
                            </button>
                          ));
                        })()}
                        {onReanalyzeAtBat && (
                          <button
                            type="button"
                            disabled={
                              isRepairingOrderGaps ||
                              Boolean(reanalyzingInningKey) ||
                              Boolean(reanalyzingAtBatId)
                            }
                            onClick={() =>
                              onReanalyzeAtBat(
                                editingAtBat.isTop,
                                editingAtBat.id
                              )
                            }
                            className="px-2 py-0.5 rounded-md bg-primary hover:bg-primary/90 disabled:opacity-50 text-primary-foreground text-[10px] font-black flex items-center gap-1 cursor-pointer active:scale-95 transition-all"
                          >
                            {reanalyzingAtBatId === editingAtBat.id ? (
                              <>
                                <Loader2 className="w-3 h-3 animate-spin" />
                                <span>再読取中...</span>
                              </>
                            ) : (
                              <>
                                <Sparkles className="w-3 h-3" />
                                <span>この1マスをAI再読取</span>
                              </>
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setShowFullSheetInModal((prev) => !prev)
                          }
                          className="px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 hover:text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <Maximize2 className="w-3 h-3" />
                          <span>
                            {showFullSheetInModal
                              ? "マス拡大に戻す"
                              : "全体を見る"}
                          </span>
                        </button>
                      </div>
                    </div>

                    {showFullSheetInModal ? (
                      <div className="max-h-56 overflow-auto flex items-center justify-center p-2">
                        <img
                          src={currentSheetImage}
                          alt="Scorebook full sheet preview"
                          className="max-h-52 object-contain rounded-lg"
                        />
                      </div>
                    ) : precedingRunnerCrops.length === 0 ? (
                      <div className="p-2 grid grid-cols-2 gap-2">
                        <div className="rounded-xl bg-neutral-900 border border-slate-800 overflow-hidden flex flex-col">
                          <div className="px-2 py-1 bg-slate-900 border-b border-slate-800 text-[9px] font-black text-slate-200">
                            原本マス（手書き）
                          </div>
                          <div className="p-1.5 flex-1 flex items-center justify-center bg-neutral-950">
                            <img
                              src={croppedCellUrl || currentSheetImage}
                              alt="Scorebook cell preview"
                              className="h-32 sm:h-36 w-full object-contain rounded"
                            />
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#fffefb] border border-slate-300 overflow-hidden flex flex-col">
                          <div className="px-2 py-1 bg-[#0f172a] border-b border-slate-800 flex items-center justify-between gap-1 text-white">
                            <span className="text-[9px] font-black truncate">
                              清書プレビュー
                            </span>
                            <span className="px-1.5 py-0.2 rounded bg-emerald-600 text-white text-[8px] font-black shrink-0">
                              LIVE
                            </span>
                          </div>
                          <div className="p-1.5 flex-1 flex items-center justify-center bg-[#fffefb]">
                            {editingCompiledCell ? (
                              <ScorebookSingleCellThumbnail
                                cell={editingCompiledCell}
                                rules={symbolRules}
                                showLeftOutsideSub
                                className="h-32 sm:h-36 w-auto max-w-full"
                              />
                            ) : (
                              <span className="text-[10px] font-bold text-slate-400">
                                プレビュー準備中
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    ) : focusedModalCellKey !== null ? (
                      (() => {
                        const focusedRunner =
                          focusedModalCellKey === "BAT"
                            ? null
                            : precedingRunnerCrops.find(
                                (rc) => rc.startBase === focusedModalCellKey
                              ) || null;
                        const activeUrl = focusedRunner
                          ? focusedRunner.cropUrl
                          : croppedCellUrl || currentSheetImage;
                        const focusedCompiledCell =
                          focusedModalCellKey === "BAT"
                            ? editingCompiledCell
                            : focusedRunner
                            ? runnerCompiledCellMap[focusedRunner.startBase] ??
                              null
                            : null;
                        const activeBadge = focusedRunner
                          ? `【${formatBaseJa(focusedRunner.startBase)}走者】${
                              focusedRunner.battingOrder > 0
                                ? `${focusedRunner.battingOrder}番 `
                                : ""
                            }${focusedRunner.runnerName || "走者"}${
                              (focusedRunner.columnIndex || 1) >= 2
                                ? `（${focusedRunner.columnIndex}列目）`
                                : ""
                            }`
                          : `【今回の打者】${editingAtBat.battingOrder}番 ${
                              editingAtBat.batterName || "打者"
                            }${
                              (editingAtBat.columnIndex || 1) >= 2
                                ? `（${editingAtBat.columnIndex}列目）`
                                : ""
                            }`;
                        return (
                          <div className="p-2 space-y-1.5">
                            <div className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-[#0f172a] border border-slate-800">
                              <span className="text-[10px] font-black text-white">
                                {activeBadge}（タップで並べて表示へ戻る）
                              </span>
                              {focusedRunner?.atBatId && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingAtBatId(focusedRunner.atBatId)
                                  }
                                  className="px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 hover:text-white text-[9px] font-black cursor-pointer transition-colors"
                                >
                                  この走者の打席へ
                                </button>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => setFocusedModalCellKey(null)}
                              className="w-full grid grid-cols-2 gap-2 text-left cursor-pointer"
                            >
                              <div className="rounded-xl bg-neutral-900 border border-slate-800 overflow-hidden flex flex-col">
                                <div className="px-2 py-1 bg-slate-900 border-b border-slate-800 text-[9px] font-black text-slate-200">
                                  原本マス（手書き）
                                </div>
                                <div className="p-1.5 flex-1 flex items-center justify-center bg-neutral-950">
                                  <img
                                    src={activeUrl}
                                    alt={activeBadge}
                                    className="max-h-40 w-full object-contain rounded"
                                  />
                                </div>
                              </div>
                              <div className="rounded-xl bg-[#fffefb] border border-slate-300 overflow-hidden flex flex-col">
                                <div className="px-2 py-1 bg-[#0f172a] border-b border-slate-800 flex items-center justify-between gap-1 text-white">
                                  <span className="text-[9px] font-black truncate">
                                    清書プレビュー
                                  </span>
                                  <span className="px-1.5 py-0.2 rounded bg-emerald-600 text-white text-[8px] font-black shrink-0">
                                    LIVE
                                  </span>
                                </div>
                                <div className="p-1.5 flex-1 flex items-center justify-center bg-[#fffefb]">
                                  {focusedCompiledCell ? (
                                    <ScorebookSingleCellThumbnail
                                      cell={focusedCompiledCell}
                                      rules={symbolRules}
                                      showLeftOutsideSub
                                      className="h-36 sm:h-40 w-auto max-w-full"
                                    />
                                  ) : (
                                    <span className="text-[10px] font-bold text-slate-400">
                                      プレビューなし
                                    </span>
                                  )}
                                </div>
                              </div>
                            </button>
                          </div>
                        );
                      })()
                    ) : (
                      <div className="p-2 space-y-1.5 max-h-72 overflow-y-auto">
                        <div className="grid grid-cols-2 gap-1.5">
                          {precedingRunnerCrops.map((rc, rcIdx) => {
                            const circled =
                              rcIdx === 0 ? "① " : rcIdx === 1 ? "② " : "③ ";
                            const dispBase =
                              rc.currentBase && rc.currentBase !== "HP"
                                ? rc.currentBase
                                : rc.startBase;
                            return (
                              <div
                                key={`top-rc-${rc.startBase}`}
                                className="rounded-xl bg-neutral-900 border border-border overflow-hidden flex flex-col"
                              >
                                <div className="px-2 py-1 bg-muted text-foreground flex items-center justify-between gap-1">
                                  <span className="text-[10px] font-black truncate">
                                    {precedingRunnerCrops.length >= 2
                                      ? circled
                                      : ""}
                                    {formatBaseJa(dispBase)}走者:{" "}
                                    {rc.battingOrder > 0
                                      ? `${rc.battingOrder}番 `
                                      : ""}
                                    {rc.runnerName || "走者"}
                                    {(rc.columnIndex || 1) >= 2
                                      ? `（${rc.columnIndex}列目）`
                                      : ""}
                                  </span>
                                  {rc.atBatId && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setEditingAtBatId(rc.atBatId)
                                      }
                                      className="px-1.5 py-0.5 rounded bg-card hover:bg-accent border border-border text-foreground text-[9px] font-black shrink-0 cursor-pointer"
                                    >
                                      打席へ
                                    </button>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setFocusedModalCellKey(rc.startBase)
                                  }
                                  title="タップしてこの走者の原本｜清書を拡大比較"
                                  className="p-1 flex-1 flex items-center justify-center bg-neutral-950 cursor-pointer"
                                >
                                  <img
                                    src={rc.cropUrl}
                                    alt={`${formatBaseJa(dispBase)}走者マス`}
                                    className="h-24 w-full object-contain rounded"
                                  />
                                </button>
                              </div>
                            );
                          })}

                          <div className="col-span-2 rounded-xl bg-neutral-900 border border-primary overflow-hidden flex flex-col">
                            <div className="px-2 py-1 bg-primary text-primary-foreground flex items-center justify-between gap-1">
                              <span className="text-[10px] font-black truncate">
                                今回の打者: {editingAtBat.battingOrder}番{" "}
                                {editingAtBat.batterName || "打者"}
                                {(editingAtBat.columnIndex || 1) >= 2
                                  ? `（${editingAtBat.columnIndex}列目）`
                                  : ""}
                              </span>
                              <span className="text-[9px] font-bold text-primary-foreground/90 shrink-0">
                                タップで拡大
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setFocusedModalCellKey("BAT")}
                              title="タップして今回の打者の原本｜清書を拡大比較"
                              className="p-1.5 grid grid-cols-2 gap-1.5 bg-neutral-950 text-left cursor-pointer"
                            >
                              <div className="rounded-lg border border-slate-800 bg-neutral-900 overflow-hidden flex flex-col">
                                <div className="px-2 py-0.5 bg-slate-900 border-b border-slate-800 text-[9px] font-black text-slate-200">
                                  原本（手書き）
                                </div>
                                <div className="p-1 flex-1 flex items-center justify-center bg-neutral-950">
                                  <img
                                    src={croppedCellUrl || currentSheetImage}
                                    alt="今回の打者マス"
                                    className="h-28 w-full object-contain rounded"
                                  />
                                </div>
                              </div>
                              <div className="rounded-lg border border-slate-300 bg-[#fffefb] overflow-hidden flex flex-col">
                                <div className="px-2 py-0.5 bg-[#0f172a] border-b border-slate-800 flex items-center justify-between gap-1 text-white">
                                  <span className="text-[9px] font-black truncate">
                                    清書プレビュー
                                  </span>
                                  <span className="px-1 py-0 rounded bg-emerald-600 text-white text-[8px] font-black shrink-0">
                                    LIVE
                                  </span>
                                </div>
                                <div className="p-1 flex-1 flex items-center justify-center bg-[#fffefb]">
                                  {editingCompiledCell ? (
                                    <ScorebookSingleCellThumbnail
                                      cell={editingCompiledCell}
                                      rules={symbolRules}
                                      showLeftOutsideSub
                                      className="h-28 w-auto max-w-full"
                                    />
                                  ) : (
                                    <span className="text-[10px] font-bold text-slate-400">
                                      プレビュー準備中
                                    </span>
                                  )}
                                </div>
                              </div>
                            </button>
                          </div>
                        </div>
                        <p className="text-[10px] font-bold text-slate-300 text-center">
                          ※各マスのタップで「原本｜清書」を横並び拡大比較できます（走者カードの清書も操作に即連動）
                        </p>
                      </div>
                    )}
                  </div>
                ) : editingCompiledCell ? (
                  <div className="rounded-2xl bg-[#fffefb] border border-border overflow-hidden">
                    <div className="px-3 py-1.5 bg-[#0f172a] border-b-[3px] border-primary flex items-center justify-between gap-2 text-white">
                      <span className="text-[10px] font-black truncate">
                        清書プレビュー（1マス確認）
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[8px] font-black shrink-0">
                        LIVE
                      </span>
                    </div>
                    <div className="p-2 flex items-center justify-center bg-[#fffefb]">
                      <ScorebookSingleCellThumbnail
                        cell={editingCompiledCell}
                        rules={symbolRules}
                        showLeftOutsideSub
                        className="h-32 w-auto max-w-full"
                      />
                    </div>
                  </div>
                ) : null}

                {/* 1.5 イニング移動・打順・並び順の調整（初期折りたたみアコーディオン） */}
                {(() => {
                  const hasOrderIssueOnCurrent = (
                    issuesByAtBatId.get(editingAtBat.id) || []
                  ).some((iss) => iss.category === "order");

                  return (
                    <div className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden transition-colors">
                      <button
                        type="button"
                        onClick={() =>
                          setShowOrderAdjustPanel((prev) => !prev)
                        }
                        aria-expanded={showOrderAdjustPanel}
                        className={`w-full flex items-center justify-between gap-2 text-left cursor-pointer transition-colors ${
                          showOrderAdjustPanel
                            ? "px-3 py-2.5 bg-[#0f172a] text-slate-50 border-b-[3px] border-primary"
                            : "px-3 py-2.5 rounded-2xl hover:bg-muted"
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          <ArrowRightLeft
                            className={`w-3.5 h-3.5 shrink-0 ${
                              showOrderAdjustPanel
                                ? "text-blue-400"
                                : "text-primary"
                            }`}
                          />
                          <span
                            className={`text-xs font-black ${
                              showOrderAdjustPanel
                                ? "text-white"
                                : "text-foreground"
                            }`}
                          >
                            イニング・打順・並び順の調整
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded-md border text-[10px] font-black ${
                              showOrderAdjustPanel
                                ? "bg-slate-800 border-slate-700 text-slate-300"
                                : "bg-muted border-border text-muted-foreground"
                            }`}
                          >
                            {editingAtBat.inning}回
                            {editingAtBat.isTop ? "表" : "裏"}・
                            {editingAtBat.battingOrder}番（回内
                            {editingIndexWithinInning + 1}/
                            {editingInningPeers.length}）
                          </span>
                          {hasOrderIssueOnCurrent && (
                            <span
                              className={`px-1.5 py-0.5 rounded-full border text-[9px] font-black ${
                                showOrderAdjustPanel
                                  ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                                  : "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30"
                              }`}
                            >
                              打順要確認
                            </span>
                          )}
                        </div>
                        <span
                          className={`text-[10px] font-black flex items-center gap-0.5 shrink-0 ${
                            showOrderAdjustPanel
                              ? "text-blue-300"
                              : "text-primary"
                          }`}
                        >
                          <span>{showOrderAdjustPanel ? "閉じる" : "展開"}</span>
                          {showOrderAdjustPanel ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </span>
                      </button>

                      {showOrderAdjustPanel && (
                        <div className="p-3 space-y-2.5">
                          {/* イニング変更（前後ワンタップ＋選択式） */}
                          <div className="grid grid-cols-12 gap-1.5 items-center">
                            <button
                              type="button"
                              disabled={editingAtBat.inning <= 1}
                              onClick={() =>
                                handleMoveAtBatToInning(
                                  editingAtBat.id,
                                  editingAtBat.inning - 1
                                )
                              }
                              className="col-span-4 h-9 px-2 rounded-xl bg-card border border-border hover:bg-muted text-xs font-black text-foreground flex items-center justify-center gap-1 disabled:opacity-35 active:scale-95 transition-all cursor-pointer disabled:cursor-not-allowed"
                            >
                              <ChevronLeft className="w-3.5 h-3.5 text-primary shrink-0" />
                              <span>
                                {Math.max(1, editingAtBat.inning - 1)}回へ移動
                              </span>
                            </button>

                            <LiffSelect
                              value={String(editingAtBat.inning)}
                              onChange={(val) =>
                                handleMoveAtBatToInning(
                                  editingAtBat.id,
                                  Number(val)
                                )
                              }
                              title="この打席のイニングを変更"
                              size="sm"
                              searchable={false}
                              className="col-span-4 w-full border-primary/35"
                              ariaLabel="この打席のイニング"
                              options={selectableTargetInnings.map(
                                (innOpt): LiffSelectOption => ({
                                  value: String(innOpt),
                                  label: `${innOpt}回${
                                    editingAtBat.isTop ? "表" : "裏"
                                  }`,
                                })
                              )}
                            />

                            <button
                              type="button"
                              disabled={editingAtBat.inning >= 15}
                              onClick={() =>
                                handleMoveAtBatToInning(
                                  editingAtBat.id,
                                  editingAtBat.inning + 1
                                )
                              }
                              className="col-span-4 h-9 px-2 rounded-xl bg-card border border-border hover:bg-muted text-xs font-black text-foreground flex items-center justify-center gap-1 disabled:opacity-35 active:scale-95 transition-all cursor-pointer disabled:cursor-not-allowed"
                            >
                              <span>{editingAtBat.inning + 1}回へ移動</span>
                              <ChevronRight className="w-3.5 h-3.5 text-primary shrink-0" />
                            </button>
                          </div>

                          {/* 打順選択 ＆ 同一イニング内の前後入替 */}
                          <div className="grid grid-cols-12 gap-1.5 items-center">
                            <div className="col-span-6">
                              <LiffSelect
                                value={String(editingAtBat.battingOrder)}
                                onChange={(val) =>
                                  handleChangeBattingOrder(
                                    editingAtBat.id,
                                    Number(val)
                                  )
                                }
                                title="打順を変更"
                                size="sm"
                                searchable={false}
                                className="w-full"
                                ariaLabel="打順を変更"
                                options={Array.from(
                                  { length: maxBattingOrder },
                                  (_, i) => i + 1
                                ).map((ord): LiffSelectOption => {
                                  const slot = currentStructure?.batters.find(
                                    (b) => b.battingOrder === ord
                                  );
                                  return {
                                    value: String(ord),
                                    label: `${ord}番${
                                      slot?.name ? `: ${slot.name}` : ""
                                    }`,
                                  };
                                })}
                              />
                            </div>

                            <button
                              type="button"
                              disabled={editingIndexWithinInning <= 0}
                              onClick={() =>
                                handleReorderWithinInning(editingAtBat.id, "up")
                              }
                              className="col-span-3 h-8 px-2 rounded-xl bg-card border border-border hover:bg-muted text-[11px] font-black text-foreground flex items-center justify-center gap-1 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                            >
                              <ArrowUp className="w-3 h-3" />
                              <span>順を上へ</span>
                            </button>

                            <button
                              type="button"
                              disabled={
                                editingIndexWithinInning < 0 ||
                                editingIndexWithinInning >=
                                  editingInningPeers.length - 1
                              }
                              onClick={() =>
                                handleReorderWithinInning(
                                  editingAtBat.id,
                                  "down"
                                )
                              }
                              className="col-span-3 h-8 px-2 rounded-xl bg-card border border-border hover:bg-muted text-[11px] font-black text-foreground flex items-center justify-center gap-1 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                            >
                              <ArrowDown className="w-3 h-3" />
                              <span>順を下へ</span>
                            </button>
                          </div>

                          {/* 1イニング9人一巡などで先頭打者がズレていた場合のワンタップ打順回転 */}
                          {editingInningPeers.length >= 2 &&
                            editingIndexWithinInning > 0 && (
                              <div className="pt-1 border-t border-border flex items-center justify-between gap-2 flex-wrap">
                                <span className="text-[10px] font-bold text-muted-foreground">
                                  打者一巡などでこの回の先頭位置がズレている場合:
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleRotateInningLeadOffToAtBat(
                                      editingAtBat.id
                                    )
                                  }
                                  className="h-7 px-2.5 rounded-lg bg-primary/10 hover:bg-primary/15 border border-primary/25 text-primary text-[10px] font-black flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>
                                    この打者（{editingAtBat.battingOrder}番）を
                                    {editingAtBat.inning}回の先頭にする（打順回転）
                                  </span>
                                </button>
                              </div>
                            )}

                          {/* 打者一巡などの列ズレ一括シフト */}
                          <div className="pt-1 border-t border-border flex items-center justify-between gap-1.5 flex-wrap">
                            <span className="text-[10px] font-bold text-muted-foreground">
                              以降の打席も丸ごと列ズレしている場合:
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={editingAtBat.inning <= 1}
                                onClick={() =>
                                  handleShiftSubsequentInnings(
                                    editingAtBat.id,
                                    -1
                                  )
                                }
                                className="h-7 px-2.5 rounded-lg bg-primary hover:bg-primary/90 disabled:opacity-35 text-primary-foreground text-[10px] font-black active:scale-95 transition-all cursor-pointer disabled:cursor-not-allowed"
                              >
                                この打席以降すべて -1回
                              </button>
                              <button
                                type="button"
                                disabled={editingAtBat.inning >= 15}
                                onClick={() =>
                                  handleShiftSubsequentInnings(
                                    editingAtBat.id,
                                    1
                                  )
                                }
                                className="h-7 px-2.5 rounded-lg bg-card border border-border hover:bg-muted text-foreground text-[10px] font-black active:scale-95 transition-all cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                              >
                                以降すべて +1回
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* 1.55 LINE速報との差異ワンタップ比較バー（差異がある打席のみ表示） */}
                {(() => {
                  const modalLiveDiffId = `live-diff-${
                    editingAtBat.isTop ? "t" : "b"
                  }-${editingAtBat.id}`;
                  const hasActiveLiveDiff = (
                    issuesByAtBatId.get(editingAtBat.id) || []
                  ).some((x) => x.id === modalLiveDiffId);
                  const modalAnchorAb = currentAnchorPairMap.get(
                    editingAtBat.id
                  );
                  if (!hasActiveLiveDiff || !modalAnchorAb) return null;
                  return (
                    <div className="p-3 rounded-2xl border border-border border-l-4 border-l-teal-500 bg-card shadow-xs space-y-2">
                      <div className="flex items-start gap-1.5">
                        <Zap className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
                        <p className="text-[11px] font-bold text-foreground leading-snug">
                          当日のLINE速報では{" "}
                          <strong className="text-teal-700 dark:text-teal-300">
                            「{modalAnchorAb.resultLabel}
                            {modalAnchorAb.battedDirection
                              ? ` (${modalAnchorAb.battedDirection})`
                              : ""}
                            {modalAnchorAb.runsInPlay > 0
                              ? `・${modalAnchorAb.runsInPlay}点`
                              : ""}
                            」
                          </strong>{" "}
                          と記録されています（上の原本画像を確認してワンタップ選択できます）。
                        </p>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() =>
                            handleAdoptLiveAnchorForAtBat(
                              editingAtBat.isTop,
                              editingAtBat.id
                            )
                          }
                          className="flex-1 h-8 px-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-[11px] font-black inline-flex items-center justify-center gap-1 cursor-pointer active:scale-98 transition-all"
                        >
                          <Zap className="w-3.5 h-3.5" />
                          <span>
                            速報「{modalAnchorAb.resultLabel}」を採用（球順保持）
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleConfirmLiveDiff(modalLiveDiffId)}
                          className="h-8 px-3 rounded-xl bg-muted hover:bg-accent border border-border text-foreground text-[11px] font-black inline-flex items-center justify-center gap-1 cursor-pointer active:scale-98 transition-all"
                        >
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span>紙面読取で確定</span>
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {/* 1.6 選手交代・打者/投手変更（代打・守備交代・スタメン修正・回途中継投） */}
                <AtBatPlayerSubstitutionPanel
                  atBat={editingAtBat}
                  structure={currentStructure}
                  atBats={currentList}
                  roster={roster}
                  isOpen={showPlayerSubPanel}
                  initialTab={playerSubInitialTab}
                  onToggleOpen={(open, tab) => {
                    if (tab) setPlayerSubInitialTab(tab);
                    setShowPlayerSubPanel(open);
                  }}
                  onApply={(nextStruct, nextAtBats) =>
                    handleApplyStructureAndAtBats(nextStruct, nextAtBats)
                  }
                />

                {/* STEP 1: 1球ごとの投球・牽制・ボーク順序エディタ（実際の試合・スコアラー記入順の先頭！） */}
                <div className="p-3 rounded-2xl border border-border bg-card shadow-xs space-y-2.5 overflow-hidden">
                  {(() => {
                    const modalPickoffCnt = editingAtBat.pitches.filter((p) =>
                      isPickoffPitch(p)
                    ).length;
                    const modalBalkCnt = editingAtBat.pitches.filter(
                      (p) => p === "balk"
                    ).length;
                    const modalRealCnt =
                      editingAtBat.pitches.length -
                      modalPickoffCnt -
                      modalBalkCnt;
                    return (
                      <div className="-mx-3 -mt-3 px-3 py-2.5 bg-[#0f172a] text-slate-50 border-b-[3px] border-primary flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-xs font-black text-white flex items-center gap-1.5">
                          <span className="px-1.5 py-0.5 rounded-md bg-primary/20 text-blue-300 border border-primary/40 text-[10px] font-black">
                            STEP 1
                          </span>
                          <span>
                            1球ごとの投球・牽制・ボーク順序（{modalRealCnt}球
                            {modalPickoffCnt > 0
                              ? ` / 牽制${modalPickoffCnt}`
                              : ""}
                            {modalBalkCnt > 0 ? ` / BK${modalBalkCnt}` : ""}）
                          </span>
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-[11px] font-black text-blue-300">
                          B:{editingAtBat.balls} - S:{editingAtBat.strikes}
                        </span>
                      </div>
                    );
                  })()}

                  {/* 登録済み球順リスト */}
                  <div className="space-y-1.5">
                    {editingAtBat.pitches.length === 0 ? (
                      <div className="px-3 py-2 rounded-xl bg-muted border border-dashed border-border text-[11px] font-bold text-muted-foreground text-center">
                        まだ投球が登録されていません。下のボタンから1球ずつ追加してください。
                      </div>
                    ) : (
                      (() => {
                        let editRealSeq = 0;
                        return editingAtBat.pitches.map((pCode, pIdx) => {
                          const meta = getPitchMeta(pCode);
                          const isMound = isNonPitchMoundEvent(pCode);
                          if (!isMound) editRealSeq += 1;
                          const moundBadge =
                            pCode === "pickoff_1b"
                              ? "牽1"
                              : pCode === "pickoff_2b"
                              ? "牽2"
                              : pCode === "pickoff_3b"
                              ? "牽3"
                              : pCode === "balk"
                              ? "BK"
                              : "牽";
                          return (
                            <div
                              key={`${editingAtBat.id}-edit-p-${pIdx}`}
                              className="flex items-center justify-between gap-1.5 p-1.5 rounded-xl bg-muted border border-border"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`min-w-5 h-5 px-1 rounded-full text-[10px] font-black flex items-center justify-center shrink-0 ${
                                    isMound
                                      ? "bg-primary/10 text-primary"
                                      : "bg-card border border-border text-foreground"
                                  }`}
                                >
                                  {isMound ? moundBadge : editRealSeq}
                                </span>
                                <LiffSelect
                                  value={pCode}
                                  onChange={(val) => {
                                    const nextCode = val as CanonicalPitchResult;
                                    updateSingleAtBat(editingAtBat.id, (prev) => {
                                      const nextPitches = [...prev.pitches];
                                      nextPitches[pIdx] = nextCode;
                                      return applyPitchSequenceChange(
                                        prev,
                                        nextPitches,
                                        nextCode === "balk" ? "balk" : undefined
                                      );
                                    });
                                  }}
                                  title={`${
                                    isMound ? moundBadge : `${editRealSeq}球目`
                                  }の判定を変更`}
                                  size="xs"
                                  searchable={false}
                                  className={meta.toneClass}
                                  triggerTextClassName="text-current"
                                  ariaLabel={`${
                                    isMound ? moundBadge : `${editRealSeq}球目`
                                  }の投球判定`}
                                  options={[
                                    ...(pCode === "pickoff"
                                      ? [
                                          {
                                            value: "pickoff",
                                            label:
                                              LEGACY_PICKOFF_PRESET.badgeLabel,
                                          },
                                        ]
                                      : []),
                                    ...PITCH_RESULT_PRESETS.map(
                                      (opt): LiffSelectOption => ({
                                        value: opt.code,
                                        label: opt.badgeLabel,
                                      })
                                    ),
                                  ]}
                                />
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  disabled={pIdx === 0}
                                  onClick={() =>
                                    updateSingleAtBat(editingAtBat.id, (prev) => {
                                      const next = [...prev.pitches];
                                      [next[pIdx - 1], next[pIdx]] = [
                                        next[pIdx],
                                        next[pIdx - 1],
                                      ];
                                      return applyPitchSequenceChange(prev, next);
                                    })
                                  }
                                  className="p-1 rounded-md bg-card border border-border disabled:opacity-30 cursor-pointer"
                                >
                                  <ArrowLeft className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={
                                    pIdx === editingAtBat.pitches.length - 1
                                  }
                                  onClick={() =>
                                    updateSingleAtBat(editingAtBat.id, (prev) => {
                                      const next = [...prev.pitches];
                                      [next[pIdx], next[pIdx + 1]] = [
                                        next[pIdx + 1],
                                        next[pIdx],
                                      ];
                                      return applyPitchSequenceChange(prev, next);
                                    })
                                  }
                                  className="p-1 rounded-md bg-card border border-border disabled:opacity-30 cursor-pointer"
                                >
                                  <ArrowRight className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateSingleAtBat(editingAtBat.id, (prev) => {
                                      const next = prev.pitches.filter(
                                        (_, i) => i !== pIdx
                                      );
                                      return applyPitchSequenceChange(prev, next);
                                    })
                                  }
                                  className="p-1 text-destructive cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        });
                      })()
                    )}
                  </div>

                  {/* 末尾に1球・牽制・ボークをワンタップ追加 */}
                  <div className="pt-1 space-y-1.5">
                    <span className="text-[10px] font-bold text-muted-foreground block">
                      ＋ 末尾に投球を追加（4球ボールで四球、3ストライクで三振、インプレー/安打球でSTEP 2へ自動連動）
                    </span>
                    <div className="grid grid-cols-3 gap-1">
                      {batterPitchPresets.map((opt) => (
                        <button
                          key={opt.code}
                          type="button"
                          onClick={() =>
                            updateSingleAtBat(editingAtBat.id, (prev) => {
                              const next = [...prev.pitches, opt.code];
                              return applyPitchSequenceChange(
                                prev,
                                next,
                                opt.code
                              );
                            })
                          }
                          className={`py-1.5 px-1 rounded-lg border text-[10px] font-black active:scale-95 cursor-pointer ${opt.toneClass}`}
                        >
                          +{opt.shortLabel}
                        </button>
                      ))}
                    </div>
                    <span className="text-[10px] font-bold text-muted-foreground block pt-0.5">
                      ＋ 牽制球・ボークを追加（投球数・BSカウント外）
                    </span>
                    <div className="grid grid-cols-4 gap-1">
                      {moundActionPresets.map((opt) => (
                        <button
                          key={opt.code}
                          type="button"
                          onClick={() =>
                            updateSingleAtBat(editingAtBat.id, (prev) => {
                              const next = [...prev.pitches, opt.code];
                              return applyPitchSequenceChange(
                                prev,
                                next,
                                opt.code
                              );
                            })
                          }
                          className={`py-1.5 px-1 rounded-lg border text-[10px] font-black active:scale-95 cursor-pointer ${opt.toneClass}`}
                        >
                          +{opt.shortLabel}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* STEP 1 -> STEP 2 接続ナビゲーションバー */}
                  {(() => {
                    const batterOnly = editingAtBat.pitches.filter(
                      (p) => !isNonPitchMoundEvent(p)
                    );
                    const lastBP =
                      batterOnly.length > 0
                        ? batterOnly[batterOnly.length - 1]
                        : undefined;
                    const isNoInPlayResult =
                      editingAtBat.resultCode === "walk" ||
                      editingAtBat.resultCode === "intentional_walk" ||
                      editingAtBat.resultCode === "hit_by_pitch" ||
                      editingAtBat.resultCode === "strikeout";

                    return (
                      <div className="px-2.5 py-1.5 rounded-xl bg-muted border border-border flex items-center justify-between gap-2 text-[10px] font-black">
                        {lastBP === "hit" ? (
                          <span className="text-primary">
                            最終球: 安打球 ➔ 下の STEP 2 で安打種別・打球方向を選択
                          </span>
                        ) : lastBP === "in_play" ? (
                          <span className="text-primary">
                            最終球: インプレー ➔ 下の STEP 2 で打球結果・守備位置を選択
                          </span>
                        ) : isNoInPlayResult ? (
                          <span className="text-primary">
                            投球確定: {editingAtBat.resultLabel}（インプレーなし） ➔ STEP 3 で走者状況を確認
                          </span>
                        ) : (
                          <span className="text-muted-foreground">
                            打球が発生した場合は「+インプレー」または「+安打球」を追加して STEP 2 へ
                          </span>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* STEP 2: 打撃結果・守備位置ワンタップ選択 */}
                <div className="p-3 rounded-2xl border border-border bg-card shadow-xs space-y-2.5 overflow-hidden">
                  <div className="-mx-3 -mt-3 px-3 py-2.5 bg-[#0f172a] text-slate-50 border-b-[3px] border-primary flex items-center justify-between gap-2 flex-wrap">
                    <label className="text-xs font-black text-white flex items-center gap-1.5">
                      <span className="px-1.5 py-0.5 rounded-md bg-primary/20 text-blue-300 border border-primary/40 text-[10px] font-black">
                        STEP 2
                      </span>
                      <span>打撃結果・守備位置（インプレー内容／確定結果）</span>
                    </label>
                    {editingAtBat.confidence === "low" && (
                      <button
                        type="button"
                        onClick={() =>
                          updateSingleAtBat(editingAtBat.id, (prev) => ({
                            ...prev,
                            confidence: "high",
                            confidenceReason: undefined,
                          }))
                        }
                        className="px-2.5 py-1 rounded-full bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 hover:text-white border border-emerald-500/40 text-[10px] font-black flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <Check className="w-3 h-3" />
                        <span>確認済みにする</span>
                      </button>
                    )}
                  </div>

                  <div className="space-y-2">
                    {(() => {
                      const editingPresetMeta = parseFieldingMeta(
                        editingAtBat.resultCode,
                        editingAtBat.battedDirection,
                        editingAtBat.resultLabel
                      );
                      return (
                        [
                          { group: "hit", title: "安打" },
                          {
                            group: "walk_sac",
                            title: "四死球・敬遠・打撃妨害・犠打飛",
                          },
                          {
                            group: "out",
                            title: "アウト・三振・振逃アウト・インフィールドF・妨害",
                          },
                          {
                            group: "reach",
                            title: "振逃セーフ・失策・野選・途中断",
                          },
                        ] as const
                      ).map((cat) => {
                        const items = AT_BAT_RESULT_PRESETS.filter(
                          (p) => p.group === cat.group
                        );
                        return (
                          <div key={cat.group} className="space-y-1">
                            <span className="text-[10px] font-bold text-muted-foreground block">
                              {cat.title}
                            </span>
                            <div className="grid grid-cols-4 gap-1">
                              {items.map((preset) => {
                                const sameCodeCount =
                                  AT_BAT_RESULT_PRESETS.filter(
                                    (x) => x.code === preset.code
                                  ).length;
                                const isLinerLabel =
                                  editingAtBat.resultLabel.includes("直") ||
                                  editingAtBat.resultLabel.includes("ライナー");
                                const active =
                                  editingAtBat.resultCode === preset.code &&
                                  (sameCodeCount === 1 ||
                                    (preset.id === "single" &&
                                      !editingPresetMeta.isBunt) ||
                                    (preset.id === "bunt_single" &&
                                      editingPresetMeta.isBunt) ||
                                    (preset.id === "groundout" &&
                                      !editingPresetMeta.isBunt) ||
                                    (preset.id === "bunt_groundout" &&
                                      editingPresetMeta.isBunt) ||
                                    (preset.id === "lineout" && isLinerLabel) ||
                                    (preset.id === "bunt_flyout" &&
                                      editingPresetMeta.isBunt &&
                                      !isLinerLabel) ||
                                    (preset.id === "flyout" &&
                                      !editingPresetMeta.isBunt &&
                                      !isLinerLabel) ||
                                    (preset.code === "strikeout" &&
                                      (editingAtBat.resultLabel ===
                                        preset.defaultLabel ||
                                        (preset.id === "so_look" &&
                                          editingAtBat.resultLabel === "三振" &&
                                          editingAtBat.battedDirection.toUpperCase() ===
                                            "K") ||
                                        (preset.id === "so_swing" &&
                                          editingAtBat.resultLabel !==
                                            "見逃し三振" &&
                                          editingAtBat.resultLabel !==
                                            "スリーバント失敗" &&
                                          !(
                                            editingAtBat.resultLabel ===
                                              "三振" &&
                                            editingAtBat.battedDirection.toUpperCase() ===
                                              "K"
                                          )))));
                              return (
                                <button
                                  key={preset.id}
                                  type="button"
                                  onClick={() =>
                                    updateSingleAtBat(
                                      editingAtBat.id,
                                      (prev) => {
                                        const nextCode =
                                          preset.code as CanonicalAtBatResult;
                                        const nonFieldedCodes =
                                          nextCode === "walk" ||
                                          nextCode === "intentional_walk" ||
                                          nextCode === "hit_by_pitch" ||
                                          nextCode === "strikeout" ||
                                          nextCode === "other";

                                        if (
                                          isBattedFieldableResultCode(
                                            prev.resultCode
                                          )
                                        ) {
                                          const curFielding = parseFieldingMeta(
                                            prev.resultCode,
                                            prev.battedDirection,
                                            prev.resultLabel
                                          );
                                          if (curFielding.primaryPos) {
                                            lastFielderByAtBatIdRef.current[
                                              prev.id
                                            ] = curFielding;
                                          }
                                        }

                                        const resolvedFielding =
                                          resolveFieldingOnResultChange({
                                            prevResultCode: prev.resultCode,
                                            prevBattedDirection:
                                              prev.battedDirection,
                                            prevResultLabel: prev.resultLabel,
                                            nextResultCode: nextCode,
                                            presetId: preset.id,
                                            presetDefaultLabel:
                                              preset.defaultLabel,
                                            rememberedFielding:
                                              lastFielderByAtBatIdRef.current[
                                                prev.id
                                              ],
                                          });
                                        const nextDir =
                                          resolvedFielding.battedDirection;
                                        const nextLabel =
                                          resolvedFielding.resultLabel;

                                        // STEP 2 の選択に合わせて STEP 1 の最終打者球（インプレー / 安打球 / 死球 / 四球 / 三振）も双方向同期
                                        let nextPitches = [...prev.pitches];
                                        let lastBatterPitchIdx = -1;
                                        for (
                                          let i = nextPitches.length - 1;
                                          i >= 0;
                                          i--
                                        ) {
                                          if (
                                            !isNonPitchMoundEvent(
                                              nextPitches[i]
                                            )
                                          ) {
                                            lastBatterPitchIdx = i;
                                            break;
                                          }
                                        }

                                        const isNextHit =
                                          nextCode === "single" ||
                                          nextCode === "double" ||
                                          nextCode === "triple" ||
                                          nextCode === "home_run";

                                        if (isNextHit) {
                                          if (
                                            lastBatterPitchIdx >= 0 &&
                                            (nextPitches[lastBatterPitchIdx] ===
                                              "in_play" ||
                                              nextPitches[
                                                lastBatterPitchIdx
                                              ] === "hbp")
                                          ) {
                                            nextPitches[lastBatterPitchIdx] =
                                              "hit";
                                          } else if (nextPitches.length === 0) {
                                            nextPitches = ["hit"];
                                          }
                                        } else if (
                                          nextCode === "hit_by_pitch"
                                        ) {
                                          if (
                                            lastBatterPitchIdx >= 0 &&
                                            (nextPitches[lastBatterPitchIdx] ===
                                              "in_play" ||
                                              nextPitches[
                                                lastBatterPitchIdx
                                              ] === "hit")
                                          ) {
                                            nextPitches[lastBatterPitchIdx] =
                                              "hbp";
                                          } else if (nextPitches.length === 0) {
                                            nextPitches = ["hbp"];
                                          }
                                        } else if (
                                          !nonFieldedCodes &&
                                          nextCode !== "dropped_third_strike" &&
                                          nextCode !==
                                            "dropped_third_strike_out"
                                        ) {
                                          if (
                                            lastBatterPitchIdx >= 0 &&
                                            (nextPitches[lastBatterPitchIdx] ===
                                              "hit" ||
                                              nextPitches[
                                                lastBatterPitchIdx
                                              ] === "hbp")
                                          ) {
                                            nextPitches[lastBatterPitchIdx] =
                                              "in_play";
                                          } else if (nextPitches.length === 0) {
                                            nextPitches = ["in_play"];
                                          }
                                        } else if (
                                          nextCode === "walk" ||
                                          nextCode === "intentional_walk" ||
                                          nextCode === "strikeout" ||
                                          nextCode === "dropped_third_strike" ||
                                          nextCode ===
                                            "dropped_third_strike_out"
                                        ) {
                                          if (
                                            lastBatterPitchIdx >= 0 &&
                                            (nextPitches[lastBatterPitchIdx] ===
                                              "in_play" ||
                                              nextPitches[
                                                lastBatterPitchIdx
                                              ] === "hit" ||
                                              nextPitches[
                                                lastBatterPitchIdx
                                              ] === "hbp")
                                          ) {
                                            nextPitches = nextPitches.filter(
                                              (_, idx) =>
                                                idx !== lastBatterPitchIdx
                                            );
                                          }

                                          const realRemaining =
                                            nextPitches.filter(
                                              (p) => !isNonPitchMoundEvent(p)
                                            );
                                          if (
                                            nextCode === "walk" &&
                                            realRemaining.length === 0
                                          ) {
                                            nextPitches = [
                                              ...nextPitches,
                                              "ball",
                                              "ball",
                                              "ball",
                                              "ball",
                                            ];
                                          } else if (
                                            nextCode === "strikeout" ||
                                            nextCode ===
                                              "dropped_third_strike" ||
                                            nextCode ===
                                              "dropped_third_strike_out"
                                          ) {
                                            const desiredFinalStrike: CanonicalPitchResult =
                                              preset.id === "so_look"
                                                ? "strike"
                                                : preset.id === "so_3bunt"
                                                ? "bunt_foul"
                                                : "swinging_strike";
                                            if (realRemaining.length === 0) {
                                              nextPitches = [
                                                ...nextPitches,
                                                "strike",
                                                "strike",
                                                desiredFinalStrike,
                                              ];
                                            } else {
                                              let preCnt =
                                                computeCountFromPitches(
                                                  nextPitches
                                                );
                                              while (preCnt.strikes < 3) {
                                                nextPitches.push(
                                                  preCnt.strikes === 2
                                                    ? desiredFinalStrike
                                                    : "strike"
                                                );
                                                preCnt =
                                                  computeCountFromPitches(
                                                    nextPitches
                                                  );
                                              }
                                              for (
                                                let k =
                                                  nextPitches.length - 1;
                                                k >= 0;
                                                k--
                                              ) {
                                                if (
                                                  !isNonPitchMoundEvent(
                                                    nextPitches[k]
                                                  )
                                                ) {
                                                  nextPitches[k] =
                                                    desiredFinalStrike;
                                                  break;
                                                }
                                              }
                                            }
                                          }
                                        }

                                        const syncedCnt =
                                          computeCountFromPitches(nextPitches);

                                        const smartRunnerSync =
                                          buildSmartAdvancesForResultChange({
                                            prevAb: prev,
                                            nextResultCode: nextCode,
                                            nextBattedDirection: nextDir,
                                            nextResultLabel: nextLabel,
                                            defaultPresetOuts:
                                              preset.defaultOuts,
                                            outsBefore:
                                              editingRunnerSnapshot?.outsBefore ??
                                              0,
                                            basesBefore:
                                              editingRunnerSnapshot?.basesBefore ?? {
                                                "1B": null,
                                                "2B": null,
                                                "3B": null,
                                              },
                                          });

                                        return {
                                          ...prev,
                                          resultCode: nextCode,
                                          resultLabel: nextLabel,
                                          battedDirection: nextDir,
                                          pitches: nextPitches,
                                          balls: syncedCnt.balls,
                                          strikes: syncedCnt.strikes,
                                          advances: smartRunnerSync.advances,
                                          outsInPlay: smartRunnerSync.outsInPlay,
                                          runsInPlay: smartRunnerSync.runsInPlay,
                                          rbi: smartRunnerSync.rbi,
                                          confidence: "high",
                                        };
                                      }
                                    )
                                  }
                                  className={`py-1.5 px-1 rounded-xl text-[10px] border transition-all cursor-pointer ${
                                    active
                                      ? "bg-primary text-primary-foreground border-primary font-black shadow-2xs"
                                      : "bg-card border-border text-foreground font-bold hover:bg-muted"
                                  }`}
                                >
                                  {preset.shortLabel}
                                </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>

                  {/* 2-B. 守備位置・打球方向・送球ルート ワンタップ指定パネル */}
                  {(() => {
                    const fMeta = parseFieldingMeta(
                      editingAtBat.resultCode,
                      editingAtBat.battedDirection,
                      editingAtBat.resultLabel
                    );
                    const rc = editingAtBat.resultCode;
                    const isHitCode =
                      rc === "single" ||
                      rc === "double" ||
                      rc === "triple" ||
                      rc === "home_run";
                    const isThrowOutCode =
                      rc === "groundout" ||
                      rc === "sac_bunt" ||
                      rc === "dropped_third_strike_out";
                    const isDpCode =
                      rc === "double_play" || rc === "triple_play";
                    const isFlyCode = rc === "flyout" || rc === "sac_fly";
                    const isErrorCode = rc === "error";
                    const isFcCode = rc === "fc";
                    const isNonFielded =
                      rc === "walk" ||
                      rc === "intentional_walk" ||
                      rc === "hit_by_pitch" ||
                      rc === "strikeout";

                    const outfieldPositions = DEFENSIVE_POSITIONS.filter(
                      (p) => p.isOutfield
                    );
                    const infieldPositions = DEFENSIVE_POSITIONS.filter(
                      (p) => !p.isOutfield
                    );

                    const applyPositionSelection = (
                      nextPos: DefensivePosNumber,
                      overrides?: {
                        assistTargetPos?: AssistTargetOption | "";
                        dpRelay?: string;
                        hitZone?: HitZoneOption;
                        flyStyle?: FlyStyleOption;
                        errorStyle?: ErrorStyleOption;
                        isBunt?: boolean;
                        isRunningHr?: boolean;
                        isGroundRuleDouble?: boolean;
                      }
                    ) => {
                      updateSingleAtBat(editingAtBat.id, (prev) => {
                        const cur = parseFieldingMeta(
                          prev.resultCode,
                          prev.battedDirection,
                          prev.resultLabel
                        );
                        // 四死球・三振のまま守備位置をタップした場合は自動でゴロまたは単打に切り替えず、もし三振なら振逃アウト以外ではそのまま記号保持、それ以外は自動ラベル合成
                        const effectiveCode =
                          prev.resultCode === "strikeout"
                            ? prev.resultCode
                            : prev.resultCode;

                        if (
                          effectiveCode === "walk" ||
                          effectiveCode === "intentional_walk" ||
                          effectiveCode === "hit_by_pitch" ||
                          effectiveCode === "strikeout"
                        ) {
                          return {
                            ...prev,
                            battedDirection: nextPos,
                            confidence: "high",
                          };
                        }

                        const nextZone: HitZoneOption =
                          overrides?.hitZone ??
                          (Number(nextPos) <= 6 && effectiveCode === "single"
                            ? "infield"
                            : cur.hitZone === "gap_lc" ||
                              cur.hitZone === "gap_rc" ||
                              cur.hitZone === "infield"
                            ? effectiveCode === "single"
                              ? "front"
                              : "over"
                            : cur.hitZone);

                        const nextDpRelay =
                          overrides?.dpRelay !== undefined
                            ? overrides.dpRelay
                            : nextPos !== cur.primaryPos
                            ? getDefaultDpRelay(nextPos)
                            : cur.dpRelay;

                        const nextErrorStyle: ErrorStyleOption =
                          overrides?.errorStyle ?? cur.errorStyle;

                        const curBasesBefore =
                          editingRunnerSnapshot?.basesBefore ?? {
                            "1B": null,
                            "2B": null,
                            "3B": null,
                          };
                        const smartDefaultFcTarget: AssistTargetOption =
                          curBasesBefore["3B"] && nextPos !== "2"
                            ? "2"
                            : curBasesBefore["2B"] && nextPos !== "5"
                            ? "5"
                            : curBasesBefore["1B"]
                            ? nextPos === "4"
                              ? "6"
                              : "4"
                            : "unassisted";

                        const isSingleInfieldHit =
                          effectiveCode === "single" &&
                          ((Number(nextPos) <= 6 &&
                            nextZone !== "line" &&
                            nextZone !== "over") ||
                            nextZone === "infield");

                        const nextAssist: AssistTargetOption | "" =
                          overrides?.assistTargetPos !== undefined
                            ? overrides.assistTargetPos
                            : effectiveCode === "single"
                            ? isSingleInfieldHit
                              ? cur.assistTargetPos &&
                                cur.assistTargetPos !== nextPos
                                ? cur.assistTargetPos
                                : "unassisted"
                              : ""
                            : effectiveCode === "fc"
                            ? cur.assistTargetPos &&
                              cur.assistTargetPos !== nextPos
                              ? cur.assistTargetPos
                              : smartDefaultFcTarget
                            : effectiveCode === "error"
                            ? nextErrorStyle === "receiving"
                              ? cur.assistTargetPos &&
                                cur.assistTargetPos !== "unassisted" &&
                                cur.assistTargetPos !== nextPos
                                ? cur.assistTargetPos
                                : nextPos === "3"
                                ? "1"
                                : "3"
                              : nextErrorStyle === "throwing"
                              ? cur.assistTargetPos &&
                                cur.assistTargetPos !== "unassisted" &&
                                cur.assistTargetPos !== nextPos
                                ? cur.assistTargetPos
                                : overrides?.errorStyle === "throwing" &&
                                  cur.errorStyle !== "throwing"
                                ? nextPos === "3"
                                  ? "unassisted"
                                  : "3"
                                : cur.assistTargetPos === "unassisted"
                                ? "unassisted"
                                : nextPos === "3"
                                ? "unassisted"
                                : "3"
                              : cur.assistTargetPos
                            : nextPos === "3" && effectiveCode === "groundout"
                            ? cur.primaryPos === "3" &&
                              cur.assistTargetPos &&
                              cur.assistTargetPos !== "3"
                              ? cur.assistTargetPos
                              : "base_a"
                            : (cur.assistTargetPos === "unassisted" ||
                                cur.assistTargetPos === "base_a") &&
                              nextPos !== "3"
                            ? "3"
                            : cur.assistTargetPos;

                        const composed = composeFieldingResult({
                          resultCode: effectiveCode,
                          primaryPos: nextPos,
                          assistTargetPos: nextAssist,
                          dpRelay: nextDpRelay,
                          hitZone: nextZone,
                          flyStyle: overrides?.flyStyle ?? cur.flyStyle,
                          errorStyle: nextErrorStyle,
                          isBunt: overrides?.isBunt ?? cur.isBunt,
                          isRunningHr:
                            overrides?.isRunningHr ?? cur.isRunningHr,
                          isGroundRuleDouble:
                            overrides?.isGroundRuleDouble ??
                            cur.isGroundRuleDouble,
                          fallbackLabel: prev.resultLabel,
                        });

                        if (isBattedFieldableResultCode(effectiveCode)) {
                          lastFielderByAtBatIdRef.current[prev.id] =
                            parseFieldingMeta(
                              effectiveCode,
                              composed.battedDirection,
                              composed.resultLabel
                            );
                        }

                        const wasForceGroundout = isForceOutGroundout(
                          prev.resultCode,
                          prev.battedDirection,
                          prev.resultLabel
                        );
                        const willBeForceGroundout = isForceOutGroundout(
                          effectiveCode,
                          composed.battedDirection,
                          composed.resultLabel
                        );
                        const didFcThrowTargetChange =
                          effectiveCode === "fc" &&
                          cur.assistTargetPos !== nextAssist;

                        if (
                          wasForceGroundout !== willBeForceGroundout ||
                          didFcThrowTargetChange
                        ) {
                          const syncedForce =
                            buildSmartAdvancesForResultChange({
                              prevAb: prev,
                              nextResultCode: effectiveCode,
                              nextBattedDirection: composed.battedDirection,
                              nextResultLabel: composed.resultLabel,
                              defaultPresetOuts:
                                effectiveCode === "fc" ? prev.outsInPlay : 1,
                              outsBefore:
                                editingRunnerSnapshot?.outsBefore ?? 0,
                              basesBefore: curBasesBefore,
                            });
                          return {
                            ...prev,
                            battedDirection: composed.battedDirection,
                            resultLabel: composed.resultLabel,
                            advances: syncedForce.advances,
                            outsInPlay: syncedForce.outsInPlay,
                            runsInPlay: syncedForce.runsInPlay,
                            rbi: syncedForce.rbi,
                            confidence: "high",
                          };
                        }

                        return {
                          ...prev,
                          battedDirection: composed.battedDirection,
                          resultLabel: composed.resultLabel,
                          confidence: "high",
                        };
                      });
                    };

                    return (
                      <div className="p-3 rounded-2xl bg-muted border border-border space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-black text-foreground">
                              守備位置・打球方向を指定
                            </span>
                            {editingAtBat.battedDirection ? (
                              <span className="px-2 py-0.5 rounded-full bg-primary text-primary-foreground text-[10px] font-black">
                                {editingAtBat.battedDirection}
                              </span>
                            ) : rc === "infield_fly" ? (
                              <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-300 text-amber-900 text-[10px] font-black">
                                指定なし（IF）
                              </span>
                            ) : !isNonFielded && rc !== "other" ? (
                              <span className="px-2 py-0.5 rounded-full bg-primary/10 border border-primary/25 text-primary text-[10px] font-black">
                                1〜9を選択してください
                              </span>
                            ) : null}
                          </div>
                          {!isNonFielded &&
                            rc !== "other" &&
                            Boolean(fMeta.primaryPos) && (
                              <button
                                type="button"
                                onClick={() => {
                                  delete lastFielderByAtBatIdRef.current[
                                    editingAtBat.id
                                  ];
                                  updateSingleAtBat(editingAtBat.id, (prev) => {
                                    const prevMeta = parseFieldingMeta(
                                      prev.resultCode,
                                      prev.battedDirection,
                                      prev.resultLabel
                                    );
                                    const genericPreset =
                                      AT_BAT_RESULT_PRESETS.find(
                                        (p) => p.code === prev.resultCode
                                      );
                                    const clearedDir =
                                      prevMeta.isBunt &&
                                      prev.resultCode === "single"
                                        ? "BH"
                                        : defaultGenericDirection(
                                            prev.resultCode,
                                            {
                                              flyStyle: prevMeta.flyStyle,
                                              clearPos: true,
                                            }
                                          );
                                    const clearedLabel =
                                      prevMeta.isBunt &&
                                      prev.resultCode === "single"
                                        ? "バント安打"
                                        : prevMeta.isBunt &&
                                          prev.resultCode === "groundout"
                                        ? "バントゴロ"
                                        : prevMeta.isBunt &&
                                          prev.resultCode === "flyout"
                                        ? prevMeta.flyStyle === "foul_fly"
                                          ? "バント邪飛"
                                          : "バント飛"
                                        : prev.resultCode === "flyout" &&
                                          prevMeta.flyStyle === "liner"
                                        ? "直（ライナー）"
                                        : genericPreset?.defaultLabel ||
                                          prev.resultLabel;
                                    return {
                                      ...prev,
                                      battedDirection: clearedDir,
                                      resultLabel: clearedLabel,
                                    };
                                  });
                                }}
                                className="px-2 py-0.5 rounded-lg bg-card border border-border hover:bg-accent text-[10px] font-black text-muted-foreground hover:text-foreground cursor-pointer"
                              >
                                位置クリア
                              </button>
                            )}
                        </div>

                        {isNonFielded ? (
                          <p className="text-[10px] font-bold text-muted-foreground">
                            ※四死球・三振のため守備位置の指定は不要です（ゴロ・フライ・安打・失策等を選ぶとワンタップで1投〜9右を指定できます）
                          </p>
                        ) : rc === "dropped_third_strike" ? (
                          <div className="space-y-1.5">
                            <span className="text-[10px] font-bold text-muted-foreground block">
                              振り逃げ出塁の内訳（公認野球規則 9.12(f) / 9.13）:
                            </span>
                            <div className="grid grid-cols-2 gap-1.5">
                              {(
                                [
                                  {
                                    id: "wp",
                                    dir: "K WP",
                                    label: "振り逃げ出塁 (暴投)",
                                    chip: "暴投 (K WP・標準)",
                                    kind: "wp" as const,
                                  },
                                  {
                                    id: "pb",
                                    dir: "K PB",
                                    label: "振り逃げ出塁 (捕逸)",
                                    chip: "捕逸 (K PB・非自責)",
                                    kind: "pb" as const,
                                  },
                                  {
                                    id: "throw_error",
                                    dir: "K 2E-3",
                                    label: "振り逃げ出塁 (捕悪送球)",
                                    chip: "捕手悪送球 (K 2E-3)",
                                    kind: "throw_error" as const,
                                  },
                                  {
                                    id: "catch_error",
                                    dir: "K 2-3E",
                                    label: "振り逃げ出塁 (一落球)",
                                    chip: "一塁手落球 (K 2-3E)",
                                    kind: "catch_error" as const,
                                  },
                                ] as const
                              ).map((opt) => {
                                const curDts = classifyDroppedThirdStrikeReach(
                                  editingAtBat.battedDirection,
                                  editingAtBat.resultLabel
                                );
                                const isActive = curDts.kind === opt.kind;
                                return (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() =>
                                      updateSingleAtBat(
                                        editingAtBat.id,
                                        (prev) => {
                                          const curBasesBefore =
                                            editingRunnerSnapshot?.basesBefore ??
                                            createEmptyBaseMap();
                                          const syncedDts =
                                            buildSmartAdvancesForResultChange({
                                              prevAb: prev,
                                              nextResultCode:
                                                "dropped_third_strike",
                                              nextBattedDirection: opt.dir,
                                              nextResultLabel: opt.label,
                                              defaultPresetOuts: 0,
                                              outsBefore:
                                                editingRunnerSnapshot?.outsBefore ??
                                                0,
                                              basesBefore: curBasesBefore,
                                            });
                                          return {
                                            ...prev,
                                            battedDirection: opt.dir,
                                            resultLabel: opt.label,
                                            advances: syncedDts.advances,
                                            outsInPlay: syncedDts.outsInPlay,
                                            runsInPlay: syncedDts.runsInPlay,
                                            rbi: syncedDts.rbi,
                                            confidence: "high",
                                          };
                                        }
                                      )
                                    }
                                    className={`py-1.5 px-2 rounded-xl text-[10px] border transition-all cursor-pointer ${
                                      isActive
                                        ? "bg-primary text-primary-foreground border-primary font-black shadow-2xs"
                                        : "bg-card border-border text-foreground font-bold hover:bg-accent"
                                    }`}
                                  >
                                    {opt.chip}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ) : (
                          <>
                            {rc === "infield_fly" ? (
                              <p className="text-[10px] font-bold text-muted-foreground">
                                ※インフィールドフライは内野（1投〜6遊）を選択するか、守備位置指定なし（IF）のまま記録できます（外野7〜9は対象外）
                              </p>
                            ) : (
                              /* 外野 7左・8中・9右（グラウンド視点の上段3列） */
                              <div className="grid grid-cols-3 gap-1">
                                {outfieldPositions.map((pos) => {
                                  const isSelected =
                                    fMeta.primaryPos === pos.code &&
                                    fMeta.hitZone !== "gap_lc" &&
                                    fMeta.hitZone !== "gap_rc";
                                  return (
                                    <button
                                      key={pos.code}
                                      type="button"
                                      onClick={() =>
                                        applyPositionSelection(pos.code)
                                      }
                                      className={`py-1.5 px-2 rounded-xl text-[11px] border transition-all cursor-pointer ${
                                        isSelected
                                          ? "bg-primary text-primary-foreground border-primary font-black shadow-2xs"
                                          : "bg-card border-border text-foreground font-black hover:bg-accent"
                                      }`}
                                    >
                                      {pos.code} {pos.shortJa}（{pos.fullJa}）
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            {/* 内野・バッテリー 1投〜6遊（下段6列） */}
                            <div className="grid grid-cols-6 gap-1">
                              {infieldPositions.map((pos) => {
                                const isSelected =
                                  fMeta.primaryPos === pos.code;
                                return (
                                  <button
                                    key={pos.code}
                                    type="button"
                                    onClick={() =>
                                      applyPositionSelection(pos.code)
                                    }
                                    className={`py-1.5 px-1 rounded-xl text-[11px] border transition-all cursor-pointer ${
                                      isSelected
                                        ? "bg-primary text-primary-foreground border-primary font-black shadow-2xs"
                                        : "bg-card border-border text-foreground font-black hover:bg-accent"
                                    }`}
                                  >
                                    {pos.badgeLabel}
                                  </button>
                                );
                              })}
                            </div>

                            {/* 安打時の打球性質・左中間/右中間チップ（バント安打時は非表示） */}
                            {isHitCode && !fMeta.isBunt && (
                              <div className="pt-1 space-y-1.5">
                                <span className="text-[10px] font-bold text-muted-foreground block">
                                  打球ゾーン・性質:
                                </span>
                                <div className="grid grid-cols-3 gap-1">
                                  {(
                                    rc === "home_run"
                                      ? ([
                                          { id: "over", label: "越（柵越）" },
                                          { id: "line", label: "線（ライン際）" },
                                          { id: "gap_lc", label: "左中間 (7-8)" },
                                          { id: "gap_rc", label: "右中間 (8-9)" },
                                        ] as const)
                                      : ([
                                          { id: "front", label: "前（左前・中前等）" },
                                          { id: "over", label: "越（オーバー）" },
                                          { id: "line", label: "線（ライン際）" },
                                          { id: "gap_lc", label: "左中間 (7-8)" },
                                          { id: "gap_rc", label: "右中間 (8-9)" },
                                          {
                                            id: "infield",
                                            label: "内野安打/強襲",
                                          },
                                        ] as const)
                                  ).map((z) => {
                                    const activeZone = fMeta.hitZone === z.id;
                                    return (
                                      <button
                                        key={z.id}
                                        type="button"
                                        onClick={() => {
                                          const basePos: DefensivePosNumber =
                                            z.id === "gap_lc"
                                              ? "7"
                                              : z.id === "gap_rc"
                                              ? "9"
                                              : z.id === "infield" &&
                                                rc === "single"
                                              ? fMeta.primaryPos &&
                                                Number(fMeta.primaryPos) <= 6
                                                ? fMeta.primaryPos
                                                : "6"
                                              : fMeta.primaryPos || "8";
                                          applyPositionSelection(basePos, {
                                            hitZone: z.id,
                                          });
                                        }}
                                        className={`py-1 px-1.5 rounded-lg text-[10px] border transition-all cursor-pointer ${
                                          activeZone &&
                                          (fMeta.primaryPos !== "" ||
                                            z.id === "gap_lc" ||
                                            z.id === "gap_rc")
                                            ? "bg-primary text-primary-foreground border-primary font-black"
                                            : "bg-card border-border text-foreground font-bold hover:bg-accent"
                                        }`}
                                      >
                                        {z.label}
                                      </button>
                                    );
                                  })}
                                </div>

                                {rc !== "home_run" && (
                                  <div className="flex flex-wrap gap-1 pt-0.5">
                                    {(
                                      [
                                        { id: "bloop", label: "ポテン (T)" },
                                        { id: "ground_hit", label: "ゴロ安打" },
                                        {
                                          id: "liner_hit",
                                          label: "ライナー安打",
                                        },
                                        { id: "fly_hit", label: "フライ安打" },
                                      ] as const
                                    ).map((traj) => {
                                      const activeTraj =
                                        fMeta.hitZone === traj.id;
                                      return (
                                        <button
                                          key={traj.id}
                                          type="button"
                                          onClick={() =>
                                            applyPositionSelection(
                                              fMeta.primaryPos || "8",
                                              {
                                                hitZone: activeTraj
                                                  ? "front"
                                                  : traj.id,
                                              }
                                            )
                                          }
                                          className={`py-1 px-2 rounded-lg text-[10px] border transition-all cursor-pointer ${
                                            activeTraj
                                              ? "bg-primary text-primary-foreground border-primary font-black"
                                              : "bg-card border-border text-foreground font-bold hover:bg-accent"
                                          }`}
                                        >
                                          {traj.label}
                                        </button>
                                      );
                                    })}
                                    {rc === "double" && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          applyPositionSelection(
                                            fMeta.primaryPos || "8",
                                            {
                                              isGroundRuleDouble:
                                                !fMeta.isGroundRuleDouble,
                                            }
                                          )
                                        }
                                        className={`py-1 px-2 rounded-lg text-[10px] border transition-all cursor-pointer ${
                                          fMeta.isGroundRuleDouble
                                            ? "bg-primary text-primary-foreground border-primary font-black"
                                            : "bg-card border-border text-foreground font-bold hover:bg-accent"
                                        }`}
                                      >
                                        エンタイトル二塁打
                                      </button>
                                    )}
                                  </div>
                                )}

                                {rc === "home_run" && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      applyPositionSelection(
                                        fMeta.primaryPos || "8",
                                        {
                                          isRunningHr: !fMeta.isRunningHr,
                                        }
                                      )
                                    }
                                    className={`py-1 px-2.5 rounded-lg text-[10px] border transition-all cursor-pointer ${
                                      fMeta.isRunningHr
                                        ? "bg-primary text-primary-foreground border-primary font-black"
                                        : "bg-card border-border text-foreground font-bold hover:bg-accent"
                                    }`}
                                  >
                                    {fMeta.isRunningHr
                                      ? "✓ ランニングHR（方向と併用可）"
                                      : "＋ ランニングHRにする（方向と併用可）"}
                                  </button>
                                )}
                              </div>
                            )}

                            {/* 内野安打時の送球先セレクター（6-3 / 5-3 / 4-3 / 3-1 / 6のみ 等） */}
                            {rc === "single" &&
                              fMeta.primaryPos &&
                              ((Number(fMeta.primaryPos) <= 6 &&
                                fMeta.hitZone !== "line" &&
                                fMeta.hitZone !== "over") ||
                                fMeta.hitZone === "infield") && (
                                <div className="pt-1">
                                  <div className="p-2 rounded-xl bg-card border border-border space-y-1">
                                    <span className="text-[10px] font-black text-foreground block">
                                      内野安打の送球先を指定（例:{" "}
                                      {fMeta.primaryPos === "3"
                                        ? "3-1 / 3のみ"
                                        : `${fMeta.primaryPos}-3 / ${fMeta.primaryPos}のみ`}
                                      ）:
                                    </span>
                                    <div className="grid grid-cols-3 gap-1">
                                      {(
                                        [
                                          {
                                            id: "3",
                                            label: `一塁送球 (${fMeta.primaryPos}-3)`,
                                          },
                                          {
                                            id: "1",
                                            label: `一塁カバー投 (${fMeta.primaryPos}-1)`,
                                          },
                                          {
                                            id: "4",
                                            label: `二塁送球 (${fMeta.primaryPos}-4)`,
                                          },
                                          {
                                            id: "6",
                                            label: `二塁遊撃 (${fMeta.primaryPos}-6)`,
                                          },
                                          {
                                            id: "5",
                                            label: `三塁送球 (${fMeta.primaryPos}-5)`,
                                          },
                                          {
                                            id: "2",
                                            label: `本塁送球 (${fMeta.primaryPos}-2)`,
                                          },
                                          {
                                            id: "unassisted",
                                            label: `送球なし (${fMeta.primaryPos}のみ)`,
                                          },
                                        ] as const
                                      )
                                        .filter(
                                          (tgt) => tgt.id !== fMeta.primaryPos
                                        )
                                        .map((tgt) => {
                                          const effectiveInfieldHitTarget =
                                            fMeta.assistTargetPos ||
                                            "unassisted";
                                          const isTgtActive =
                                            effectiveInfieldHitTarget ===
                                            tgt.id;
                                          return (
                                            <button
                                              key={tgt.id}
                                              type="button"
                                              onClick={() =>
                                                fMeta.primaryPos &&
                                                applyPositionSelection(
                                                  fMeta.primaryPos,
                                                  {
                                                    hitZone: "infield",
                                                    assistTargetPos: tgt.id,
                                                  }
                                                )
                                              }
                                              className={`py-1.5 px-1 rounded-lg text-[10px] border transition-all cursor-pointer ${
                                                isTgtActive
                                                  ? "bg-primary text-primary-foreground border-primary font-black"
                                                  : "bg-muted border-border text-foreground font-bold hover:bg-accent"
                                              }`}
                                            >
                                              {tgt.label}
                                            </button>
                                          );
                                        })}
                                    </div>
                                  </div>
                                </div>
                              )}

                            {/* ゴロ・犠打・振逃アウト時の送球先（刺殺野手・ベース踏み封殺）セレクター */}
                            {isThrowOutCode && fMeta.primaryPos && (
                              <div className="pt-1 space-y-1">
                                <span className="text-[10px] font-bold text-muted-foreground block">
                                  送球先・アウト形態（ベース踏み / 送球 / タッチ）:
                                </span>
                                <div className="grid grid-cols-3 gap-1">
                                  {(rc === "groundout"
                                    ? [
                                        {
                                          id: "base_a" as const,
                                          label: `一塁踏み (${fMeta.primaryPos}A)`,
                                        },
                                        ...(fMeta.primaryPos !== "3"
                                          ? [
                                              {
                                                id: "3" as const,
                                                label: `一塁送球 (${fMeta.primaryPos}-3)`,
                                              },
                                            ]
                                          : []),
                                        ...(fMeta.primaryPos !== "1"
                                          ? [
                                              {
                                                id: "1" as const,
                                                label: `一塁カバー投 (${fMeta.primaryPos}-1)`,
                                              },
                                            ]
                                          : []),
                                        ...(fMeta.primaryPos !== "4"
                                          ? [
                                              {
                                                id: "4" as const,
                                                label:
                                                  fMeta.primaryPos === "3"
                                                    ? `一塁カバー二 (${fMeta.primaryPos}-4)`
                                                    : `二封・二塁手 (${fMeta.primaryPos}-4)`,
                                              },
                                            ]
                                          : []),
                                        ...(fMeta.primaryPos !== "6"
                                          ? [
                                              {
                                                id: "6" as const,
                                                label: `二封・遊撃手 (${fMeta.primaryPos}-6)`,
                                              },
                                            ]
                                          : []),
                                        {
                                          id: "base_b" as const,
                                          label: `二塁踏み二封 (${fMeta.primaryPos}B)`,
                                        },
                                        ...(fMeta.primaryPos !== "5"
                                          ? [
                                              {
                                                id: "5" as const,
                                                label: `三塁封殺 (${fMeta.primaryPos}-5)`,
                                              },
                                            ]
                                          : []),
                                        {
                                          id: "base_c" as const,
                                          label: `三塁踏み三封 (${fMeta.primaryPos}C)`,
                                        },
                                        ...(fMeta.primaryPos !== "2"
                                          ? [
                                              {
                                                id: "2" as const,
                                                label: `本塁封殺 (${fMeta.primaryPos}-2)`,
                                              },
                                            ]
                                          : []),
                                        {
                                          id: "base_h" as const,
                                          label: `本塁踏み本封 (${fMeta.primaryPos}H)`,
                                        },
                                        {
                                          id: "touch_out" as const,
                                          label: `タッチアウト (${fMeta.primaryPos}TO)`,
                                        },
                                        {
                                          id: "unassisted" as const,
                                          label: `単独・記号なし (${fMeta.primaryPos})`,
                                        },
                                      ]
                                    : [
                                        {
                                          id: "base_a" as const,
                                          label: `一塁踏み (${fMeta.primaryPos}A)`,
                                        },
                                        ...(fMeta.primaryPos !== "3"
                                          ? [
                                              {
                                                id: "3" as const,
                                                label: `一塁送球 (${fMeta.primaryPos}-3)`,
                                              },
                                            ]
                                          : []),
                                        ...(fMeta.primaryPos !== "4"
                                          ? [
                                              {
                                                id: "4" as const,
                                                label: `一塁カバー二塁手 (${fMeta.primaryPos}-4)`,
                                              },
                                            ]
                                          : []),
                                        ...(fMeta.primaryPos !== "1"
                                          ? [
                                              {
                                                id: "1" as const,
                                                label: `一塁カバー投 (${fMeta.primaryPos}-1)`,
                                              },
                                            ]
                                          : []),
                                        {
                                          id: "touch_out" as const,
                                          label: `タッチアウト (${fMeta.primaryPos}TO)`,
                                        },
                                        {
                                          id: "unassisted" as const,
                                          label: `単独・記号なし (${fMeta.primaryPos})`,
                                        },
                                      ]
                                  ).map((tgt) => {
                                    const effectiveCurTarget =
                                      fMeta.assistTargetPos ||
                                      (fMeta.primaryPos === "3" &&
                                      rc === "groundout"
                                        ? "base_a"
                                        : fMeta.primaryPos === "3" &&
                                          rc === "sac_bunt"
                                        ? "4"
                                        : fMeta.primaryPos === "3"
                                        ? "base_a"
                                        : "3");
                                    const isTgtActive =
                                      effectiveCurTarget === tgt.id;
                                    return (
                                      <button
                                        key={tgt.id}
                                        type="button"
                                        onClick={() =>
                                          fMeta.primaryPos &&
                                          applyPositionSelection(
                                            fMeta.primaryPos,
                                            { assistTargetPos: tgt.id }
                                          )
                                        }
                                        className={`py-1 px-1.5 rounded-lg text-[10px] border transition-all cursor-pointer ${
                                          isTgtActive
                                            ? "bg-primary text-primary-foreground border-primary font-black"
                                            : "bg-card border-border text-foreground font-bold hover:bg-accent"
                                        }`}
                                      >
                                        {tgt.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* 併殺打・三重殺の種類・中継ルートプリセット */}
                            {isDpCode && (
                              <div className="pt-1 space-y-1.5">
                                <div className="flex flex-wrap gap-1">
                                  {(
                                    [
                                      {
                                        key: "ground",
                                        label:
                                          rc === "triple_play"
                                            ? "ゴロ三重殺"
                                            : "ゴロ併殺",
                                        active:
                                          fMeta.flyStyle === "fly" &&
                                          !fMeta.isBunt &&
                                          Number(fMeta.primaryPos || "6") <= 6,
                                        onClick: () =>
                                          applyPositionSelection(
                                            fMeta.primaryPos || "6",
                                            { flyStyle: "fly", isBunt: false }
                                          ),
                                      },
                                      {
                                        key: "fly",
                                        label:
                                          rc === "triple_play"
                                            ? "飛三重殺"
                                            : "フライ併殺",
                                        active:
                                          fMeta.flyStyle === "fly" &&
                                          !fMeta.isBunt &&
                                          Number(fMeta.primaryPos || "6") >= 7,
                                        onClick: () =>
                                          applyPositionSelection(
                                            Number(fMeta.primaryPos || "0") >= 7
                                              ? fMeta.primaryPos || "8"
                                              : "8",
                                            {
                                              flyStyle: "fly",
                                              isBunt: false,
                                              dpRelay: "8-6-2",
                                            }
                                          ),
                                      },
                                      {
                                        key: "liner",
                                        label:
                                          rc === "triple_play"
                                            ? "直三重殺"
                                            : "ライナー併殺",
                                        active: fMeta.flyStyle === "liner",
                                        onClick: () =>
                                          applyPositionSelection(
                                            fMeta.primaryPos || "6",
                                            {
                                              flyStyle: "liner",
                                              isBunt: false,
                                              dpRelay: `${fMeta.primaryPos || "6"}L-3`,
                                            }
                                          ),
                                      },
                                      {
                                        key: "bunt",
                                        label:
                                          rc === "triple_play"
                                            ? "バント三重殺"
                                            : "バント併殺",
                                        active: fMeta.isBunt,
                                        onClick: () =>
                                          applyPositionSelection(
                                            fMeta.primaryPos || "1",
                                            { flyStyle: "fly", isBunt: true }
                                          ),
                                      },
                                    ] as const
                                  ).map((tp) => (
                                    <button
                                      key={tp.key}
                                      type="button"
                                      onClick={tp.onClick}
                                      className={`py-1 px-2 rounded-lg text-[10px] border transition-all cursor-pointer ${
                                        tp.active
                                          ? "bg-primary text-primary-foreground border-primary font-black"
                                          : "bg-card border-border text-foreground font-bold hover:bg-accent"
                                      }`}
                                    >
                                      {tp.label}
                                    </button>
                                  ))}
                                </div>
                                <span className="text-[10px] font-bold text-muted-foreground block">
                                  {rc === "triple_play"
                                    ? "三重殺送球ルート（ワンタップ選択）:"
                                    : "併殺送球ルート（ワンタップ選択）:"}
                                </span>
                                <div className="flex flex-wrap gap-1">
                                  {(rc === "triple_play"
                                    ? TP_RELAY_PRESETS
                                    : [
                                        ...DP_RELAY_PRESETS,
                                        ...AERIAL_UNASSISTED_DP_PRESETS,
                                      ]
                                  ).map((relay) => {
                                    const isRelayActive =
                                      editingAtBat.battedDirection === relay ||
                                      fMeta.dpRelay === relay;
                                    return (
                                      <button
                                        key={relay}
                                        type="button"
                                        onClick={() => {
                                          const firstPos =
                                            relay[0] as DefensivePosNumber;
                                          const isAerialPreset =
                                            Number(firstPos) >= 7;
                                          applyPositionSelection(firstPos, {
                                            dpRelay: relay,
                                            ...(isAerialPreset
                                              ? { flyStyle: "fly" }
                                              : {}),
                                          });
                                        }}
                                        className={`py-1 px-2 rounded-lg text-[10px] border transition-all cursor-pointer ${
                                          isRelayActive
                                            ? "bg-primary text-primary-foreground border-primary font-black"
                                            : "bg-card border-border text-foreground font-bold hover:bg-accent"
                                        }`}
                                      >
                                        {relay}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* フライ・邪飛・ライナー種別切替 */}
                            {isFlyCode && fMeta.primaryPos && (
                              <div className="pt-1 space-y-1">
                                <span className="text-[10px] font-bold text-muted-foreground block">
                                  飛球・ライナー種別:
                                </span>
                                <div className="grid grid-cols-3 gap-1">
                                  {(rc === "sac_fly"
                                    ? ([
                                        { id: "fly", label: "犠飛（フェア）" },
                                        {
                                          id: "foul_fly",
                                          label: "邪犠飛（ファウル）",
                                        },
                                      ] as const)
                                    : ([
                                        { id: "fly", label: "フライ (飛)" },
                                        {
                                          id: "foul_fly",
                                          label: "ファウルフライ (邪飛)",
                                        },
                                        {
                                          id: "liner",
                                          label: "ライナー (直)",
                                        },
                                      ] as const)
                                  ).map((st) => (
                                    <button
                                      key={st.id}
                                      type="button"
                                      onClick={() =>
                                        fMeta.primaryPos &&
                                        applyPositionSelection(
                                          fMeta.primaryPos,
                                          { flyStyle: st.id }
                                        )
                                      }
                                      className={`py-1 px-1.5 rounded-lg text-[10px] border transition-all cursor-pointer ${
                                        fMeta.flyStyle === st.id
                                          ? "bg-primary text-primary-foreground border-primary font-black"
                                          : "bg-card border-border text-foreground font-bold hover:bg-accent"
                                      }`}
                                    >
                                      {st.label}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* 失策の捕球失策 / 悪送球 / 送球先落球切替 ＋ 送球先指定 */}
                            {isErrorCode && fMeta.primaryPos && (
                              <div className="pt-1 space-y-1.5">
                                <div className="grid grid-cols-3 gap-1">
                                  {(
                                    [
                                      {
                                        id: "fielding",
                                        label: `捕球失策 (E${fMeta.primaryPos})`,
                                      },
                                      {
                                        id: "throwing",
                                        label: `悪送球 (${fMeta.primaryPos}E-3)`,
                                      },
                                      {
                                        id: "receiving",
                                        label: `送球先落球 (${fMeta.primaryPos}-E3)`,
                                      },
                                    ] as const
                                  ).map((es) => (
                                    <button
                                      key={es.id}
                                      type="button"
                                      onClick={() =>
                                        fMeta.primaryPos &&
                                        applyPositionSelection(
                                          fMeta.primaryPos,
                                          {
                                            errorStyle: es.id,
                                          }
                                        )
                                      }
                                      className={`py-1.5 px-1.5 rounded-lg text-[10px] border transition-all cursor-pointer ${
                                        fMeta.errorStyle === es.id
                                          ? "bg-primary text-primary-foreground border-primary font-black"
                                          : "bg-card border-border text-foreground font-bold hover:bg-accent"
                                      }`}
                                    >
                                      {es.label}
                                    </button>
                                  ))}
                                </div>

                                <button
                                  type="button"
                                  onClick={() =>
                                    fMeta.primaryPos &&
                                    applyPositionSelection(fMeta.primaryPos, {
                                      isBunt: !fMeta.isBunt,
                                    })
                                  }
                                  className={`py-1 px-2 rounded-lg text-[10px] border transition-all cursor-pointer ${
                                    fMeta.isBunt
                                      ? "bg-primary text-primary-foreground border-primary font-black"
                                      : "bg-card border-border text-foreground font-bold hover:bg-accent"
                                  }`}
                                >
                                  {fMeta.isBunt ? "✓ バント失策" : "＋ バント失策"}
                                </button>

                                {fMeta.errorStyle === "receiving" && (
                                  <div className="p-2 rounded-xl bg-card border border-border space-y-1">
                                    <span className="text-[10px] font-black text-foreground block">
                                      送球先の捕球ミス野手を指定（捕殺:{fMeta.primaryPos}・失策:送球先）:
                                    </span>
                                    <div className="grid grid-cols-3 gap-1">
                                      {(
                                        [
                                          {
                                            id: "3",
                                            label: `一塁落球 (${fMeta.primaryPos}-E3)`,
                                          },
                                          {
                                            id: "1",
                                            label: `一塁カバー投 (${fMeta.primaryPos}-E1)`,
                                          },
                                          {
                                            id: "4",
                                            label: `二塁落球 (${fMeta.primaryPos}-E4)`,
                                          },
                                          {
                                            id: "6",
                                            label: `遊撃落球 (${fMeta.primaryPos}-E6)`,
                                          },
                                          {
                                            id: "5",
                                            label: `三塁落球 (${fMeta.primaryPos}-E5)`,
                                          },
                                          {
                                            id: "2",
                                            label: `本塁落球 (${fMeta.primaryPos}-E2)`,
                                          },
                                        ] as const
                                      )
                                        .filter(
                                          (tgt) => tgt.id !== fMeta.primaryPos
                                        )
                                        .map((tgt) => {
                                          const effectiveRecvTarget =
                                            fMeta.assistTargetPos &&
                                            fMeta.assistTargetPos !== "unassisted"
                                              ? fMeta.assistTargetPos
                                              : fMeta.primaryPos === "3"
                                              ? "1"
                                              : "3";
                                          const isTgtActive =
                                            effectiveRecvTarget === tgt.id;
                                          return (
                                            <button
                                              key={tgt.id}
                                              type="button"
                                              onClick={() =>
                                                fMeta.primaryPos &&
                                                applyPositionSelection(
                                                  fMeta.primaryPos,
                                                  {
                                                    errorStyle: "receiving",
                                                    assistTargetPos: tgt.id,
                                                  }
                                                )
                                              }
                                              className={`py-1.5 px-1 rounded-lg text-[10px] border transition-all cursor-pointer ${
                                                isTgtActive
                                                  ? "bg-primary text-primary-foreground border-primary font-black"
                                                  : "bg-muted border-border text-foreground font-bold hover:bg-accent"
                                              }`}
                                            >
                                              {tgt.label}
                                            </button>
                                          );
                                        })}
                                    </div>
                                  </div>
                                )}

                                {fMeta.errorStyle === "throwing" && (
                                  <div className="p-2 rounded-xl bg-card border border-border space-y-1">
                                    <span className="text-[10px] font-black text-foreground block">
                                      悪送球の送球先を指定（例:{" "}
                                      {fMeta.primaryPos === "3"
                                        ? "3E-1 / 3E-6"
                                        : `${fMeta.primaryPos}E-3`}
                                      ）:
                                    </span>
                                    <div className="grid grid-cols-3 gap-1">
                                      {(
                                        [
                                          {
                                            id: "3",
                                            label: `一塁送球 (${fMeta.primaryPos}E-3)`,
                                          },
                                          {
                                            id: "1",
                                            label: `一塁カバー投 (${fMeta.primaryPos}E-1)`,
                                          },
                                          {
                                            id: "4",
                                            label: `二塁送球 (${fMeta.primaryPos}E-4)`,
                                          },
                                          {
                                            id: "6",
                                            label: `二塁遊撃 (${fMeta.primaryPos}E-6)`,
                                          },
                                          {
                                            id: "5",
                                            label: `三塁送球 (${fMeta.primaryPos}E-5)`,
                                          },
                                          {
                                            id: "2",
                                            label: `本塁送球 (${fMeta.primaryPos}E-2)`,
                                          },
                                          {
                                            id: "unassisted",
                                            label: `送球先なし (${fMeta.primaryPos}Eのみ)`,
                                          },
                                        ] as const
                                      )
                                        .filter(
                                          (tgt) => tgt.id !== fMeta.primaryPos
                                        )
                                        .map((tgt) => {
                                          const effectiveThrowTarget =
                                            fMeta.assistTargetPos ||
                                            (fMeta.primaryPos === "3"
                                              ? "unassisted"
                                              : "3");
                                          const isTgtActive =
                                            effectiveThrowTarget === tgt.id;
                                          return (
                                            <button
                                              key={tgt.id}
                                              type="button"
                                              onClick={() =>
                                                fMeta.primaryPos &&
                                                applyPositionSelection(
                                                  fMeta.primaryPos,
                                                  {
                                                    errorStyle: "throwing",
                                                    assistTargetPos: tgt.id,
                                                  }
                                                )
                                              }
                                              className={`py-1.5 px-1 rounded-lg text-[10px] border transition-all cursor-pointer ${
                                                isTgtActive
                                                  ? "bg-primary text-primary-foreground border-primary font-black"
                                                  : "bg-muted border-border text-foreground font-bold hover:bg-accent"
                                              }`}
                                            >
                                              {tgt.label}
                                            </button>
                                          );
                                        })}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}

                            {/* 野選（FC）時の送球先セレクター（FC6-2 / FC5-2 / FC4-6 / FC6 等） */}
                            {isFcCode && fMeta.primaryPos && (
                              <div className="pt-1 space-y-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    fMeta.primaryPos &&
                                    applyPositionSelection(fMeta.primaryPos, {
                                      isBunt: !fMeta.isBunt,
                                    })
                                  }
                                  className={`py-1 px-2 rounded-lg text-[10px] border transition-all cursor-pointer ${
                                    fMeta.isBunt
                                      ? "bg-primary text-primary-foreground border-primary font-black"
                                      : "bg-card border-border text-foreground font-bold hover:bg-accent"
                                  }`}
                                >
                                  {fMeta.isBunt ? "✓ バント野選" : "＋ バント野選"}
                                </button>
                                <div className="p-2 rounded-xl bg-card border border-border space-y-1">
                                  <span className="text-[10px] font-black text-foreground block">
                                    野選の送球先を指定（例: FC{fMeta.primaryPos}
                                    -2 / FC{fMeta.primaryPos}-
                                    {fMeta.primaryPos === "4" ? "6" : "4"} / FC
                                    {fMeta.primaryPos}）:
                                  </span>
                                  <div className="grid grid-cols-3 gap-1">
                                    {(
                                      [
                                        {
                                          id: "2",
                                          label: `本塁送球 (FC${fMeta.primaryPos}-2)`,
                                        },
                                        {
                                          id: "5",
                                          label: `三塁送球 (FC${fMeta.primaryPos}-5)`,
                                        },
                                        {
                                          id: "4",
                                          label: `二塁送球 (FC${fMeta.primaryPos}-4)`,
                                        },
                                        {
                                          id: "6",
                                          label: `二塁遊撃 (FC${fMeta.primaryPos}-6)`,
                                        },
                                        {
                                          id: "3",
                                          label: `一塁送球 (FC${fMeta.primaryPos}-3)`,
                                        },
                                        {
                                          id: "1",
                                          label: `一塁カバー投 (FC${fMeta.primaryPos}-1)`,
                                        },
                                        {
                                          id: "unassisted",
                                          label: `送球先なし (FC${fMeta.primaryPos}のみ)`,
                                        },
                                      ] as const
                                    )
                                      .filter(
                                        (tgt) => tgt.id !== fMeta.primaryPos
                                      )
                                      .map((tgt) => {
                                        const effectiveFcTarget =
                                          fMeta.assistTargetPos || "unassisted";
                                        const isTgtActive =
                                          effectiveFcTarget === tgt.id;
                                        return (
                                          <button
                                            key={tgt.id}
                                            type="button"
                                            onClick={() =>
                                              fMeta.primaryPos &&
                                              applyPositionSelection(
                                                fMeta.primaryPos,
                                                {
                                                  assistTargetPos: tgt.id,
                                                }
                                              )
                                            }
                                            className={`py-1.5 px-1 rounded-lg text-[10px] border transition-all cursor-pointer ${
                                              isTgtActive
                                                ? "bg-primary text-primary-foreground border-primary font-black"
                                                : "bg-muted border-border text-foreground font-bold hover:bg-accent"
                                            }`}
                                          >
                                            {tgt.label}
                                          </button>
                                        );
                                      })}
                                  </div>
                                </div>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })()}

                  <div className="grid grid-cols-12 gap-1.5 pt-1">
                    <div className="col-span-4 space-y-1">
                      <span className="text-[10px] font-bold text-muted-foreground">
                        詳細表記
                      </span>
                      <input
                        type="text"
                        value={editingAtBat.resultLabel}
                        onChange={(e) =>
                          updateSingleAtBat(editingAtBat.id, (prev) => ({
                            ...prev,
                            resultLabel: e.target.value,
                          }))
                        }
                        className="w-full h-9 px-2 rounded-xl bg-card border border-border text-xs font-black text-foreground"
                      />
                    </div>

                    <div className="col-span-2 space-y-1">
                      <span className="text-[10px] font-bold text-muted-foreground">
                        守備記号
                      </span>
                      <input
                        type="text"
                        value={editingAtBat.battedDirection}
                        onChange={(e) =>
                          updateSingleAtBat(editingAtBat.id, (prev) => ({
                            ...prev,
                            battedDirection: e.target.value,
                          }))
                        }
                        placeholder="6-3 / 8"
                        className="w-full h-9 px-1.5 rounded-xl bg-card border border-border text-xs font-black text-foreground"
                      />
                    </div>

                    <div className="col-span-2 space-y-1">
                      <span className="text-[10px] font-bold text-muted-foreground">
                        アウト
                      </span>
                      <LiffSelect
                        value={String(editingAtBat.outsInPlay)}
                        ariaLabel="打席アウト数"
                        title="この打席で増えたアウト数"
                        size="sm"
                        searchable={false}
                        className="w-full px-1.5 gap-1"
                        onChange={(val) =>
                          updateSingleAtBat(editingAtBat.id, (prev) => ({
                            ...prev,
                            outsInPlay: Number(val),
                          }))
                        }
                        options={[
                          { value: "0", label: "0死" },
                          { value: "1", label: "1死" },
                          { value: "2", label: "2死" },
                          { value: "3", label: "3死" },
                        ]}
                      />
                    </div>

                    <div className="col-span-2 space-y-1">
                      <span className="text-[10px] font-bold text-muted-foreground">
                        打席得点
                      </span>
                      <LiffSelect
                        value={String(editingAtBat.runsInPlay)}
                        ariaLabel="この打席で入った得点"
                        title="この打席で入った得点"
                        size="sm"
                        searchable={false}
                        className="w-full px-1.5 gap-1"
                        onChange={(val) => {
                          const nextRuns = Number(val);
                          updateSingleAtBat(editingAtBat.id, (prev) => {
                            const syncedManual =
                              syncAtBatAdvancesForManualRuns(
                                prev,
                                nextRuns,
                                editingRunnerSnapshot
                              );
                            return {
                              ...prev,
                              advances: syncedManual.advances,
                              runsInPlay: syncedManual.runsInPlay,
                              rbi: syncedManual.rbi,
                            };
                          });
                        }}
                        options={[0, 1, 2, 3, 4].map((r) => ({
                          value: String(r),
                          label: `${r}点`,
                        }))}
                      />
                    </div>

                    <div className="col-span-2 space-y-1">
                      <span className="text-[10px] font-bold text-muted-foreground">
                        打点
                      </span>
                      <LiffSelect
                        value={String(editingAtBat.rbi)}
                        ariaLabel="打者の打点"
                        title="打者の打点を選択"
                        size="sm"
                        searchable={false}
                        className="w-full px-1.5 gap-1"
                        onChange={(val) => {
                          const nextRbi = Number(val);
                          updateSingleAtBat(editingAtBat.id, (prev) => {
                            const targetRuns = Math.max(
                              prev.runsInPlay,
                              nextRbi
                            );
                            const syncedManual =
                              targetRuns !== prev.runsInPlay
                                ? syncAtBatAdvancesForManualRuns(
                                    prev,
                                    targetRuns,
                                    editingRunnerSnapshot
                                  )
                                : null;
                            return {
                              ...prev,
                              advances: syncedManual
                                ? syncedManual.advances
                                : prev.advances,
                              rbi: nextRbi,
                              runsInPlay: targetRuns,
                            };
                          });
                        }}
                        options={[0, 1, 2, 3, 4].map((r) => ({
                          value: String(r),
                          label: `打点${r}`,
                        }))}
                      />
                    </div>
                  </div>

                  {editingDeferredRunInfo && (
                    <div className="mt-1.5 rounded-xl bg-primary/10 border border-primary/25 px-2.5 py-2 flex items-center justify-between gap-2">
                      <p className="text-[11px] font-black text-foreground leading-snug">
                        ● 原本マス中央の得点丸印は、後続の
                        {editingDeferredRunInfo.scorerBattingOrder}番{" "}
                        {editingDeferredRunInfo.scorerName}（
                        {editingDeferredRunInfo.scorerResultLabel}
                        ）の打席での生還として本人の個人成績「得点+1」に自動反映されます。
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingAtBatId(
                            editingDeferredRunInfo.scorerAtBatId
                          )
                        }
                        className="px-2 py-1 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground text-[10px] font-black shrink-0 cursor-pointer"
                      >
                        生還打席へ
                      </button>
                    </div>
                  )}
                </div>

                {/* STEP 3: 塁上の走者状況（打席前➔打席後）＆ 前の走者の進塁・生還ワンタップエディタ */}
                <AtBatModalRunnerEditor
                  atBat={editingAtBat}
                  snapshot={editingRunnerSnapshot}
                  batters={currentStructure?.batters || []}
                  isMyTeamBatting={Boolean(currentStructure?.isMyTeamBatting)}
                  isLeadOffOfHalfInning={editingIndexWithinInning === 0}
                  roster={roster}
                  runnerCellCrops={runnerCellCropMap}
                  runnerCompiledCells={runnerCompiledCellMap}
                  symbolRules={symbolRules}
                  onJumpToRunnerAtBat={(runnerAbId) =>
                    setEditingAtBatId(runnerAbId)
                  }
                  onApplyPinchRunner={(runnerParams) => {
                    if (!currentStructure) return;
                    const res = applyAtBatPinchRunnerChange({
                      atBats: currentList,
                      structure: currentStructure,
                      targetAtBatId: editingAtBat.id,
                      runnerParams,
                    });
                    handleApplyStructureAndAtBats(res.structure, res.atBats);
                  }}
                  onRemovePinchRunner={(startBase, battingOrder) => {
                    if (!currentStructure) return;
                    const res = removeAtBatPinchRunnerChange({
                      atBats: currentList,
                      structure: currentStructure,
                      targetAtBatId: editingAtBat.id,
                      startBase,
                      battingOrder,
                    });
                    handleApplyStructureAndAtBats(res.structure, res.atBats);
                  }}
                  onUpdateAtBat={(updater) =>
                    updateSingleAtBat(editingAtBat.id, updater)
                  }
                />

                {/* 打席削除 */}
                <div className="flex justify-between items-center pt-1 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-1">
                  <button
                    type="button"
                    onClick={() => handleDeleteAtBat(editingAtBat.id)}
                    className="px-3 py-2 rounded-xl text-xs font-black text-destructive hover:bg-destructive/10 flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>この打席を削除</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setEditingAtBatId(null)}
                    className="px-5 py-2.5 rounded-xl bg-primary text-primary-foreground text-xs font-black cursor-pointer"
                  >
                    完了して閉じる
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      <Step3QuickSubstitutionModal
        isOpen={showQuickSubstitutionModal}
        onClose={() => setShowQuickSubstitutionModal(false)}
        opponentName={opponentName}
        structure={currentStructure}
        atBats={currentList}
        roster={roster}
        onApply={(nextStruct, nextAtBats) =>
          handleApplyStructureAndAtBats(nextStruct, nextAtBats)
        }
      />

      {isRulesGuideOpen && (
        <OfficialBaseballRulesGuideModal
          isOpen={isRulesGuideOpen}
          onClose={() => setIsRulesGuideOpen(false)}
          initialTab="chapter9"
        />
      )}
    </div>
  );
}

