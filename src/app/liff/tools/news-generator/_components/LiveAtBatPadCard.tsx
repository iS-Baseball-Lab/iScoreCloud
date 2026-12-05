// filepath: src/app/liff/tools/news-generator/_components/LiveAtBatPadCard.tsx
"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Plus,
  Undo2,
  UserPlus,
  Users,
  Flag,
  SlidersHorizontal,
  Trash2,
  X,
  Footprints,
  MessageCircle,
  Copy,
  Check,
  Share2,
  FileText,
  Clock,
  RotateCcw,
  Pencil,
  Eye,
  ArrowRightLeft,
  Zap,
  Table2,
  Minimize2,
  Maximize2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { LiffSelect, type LiffSelectBadgeTone } from "@/components/liff/LiffSelect";
import { normalizePlayerConditionStatus } from "@/lib/liff/player-condition";
import {
  FlickPadButton,
  type FlickSubOption,
} from "./FlickPadButton";
import {
  POSITION_OPTIONS,
  applyFinalStateToPlayEntry,
  buildAttachedPitchesForAtBat,
  buildBattedPlayCandidates,
  buildReactionTraySuggestions,
  computeHalfInningSituation,
  computeLiveReportBallStrikeCount,
  computeScoreboardSummary,
  computeSituationBeforeEntry,
  countOfficialLiveReportPitches,
  DEFAULT_LIVE_REPORT_REACTION_PRESETS,
  evaluateLiveReportReentry,
  extractEditablePendingPitches,
  findActiveDefenderByDirection,
  formatPlayerReportName,
  formatRunnersLabel,
  formatSinglePlayEntryLine,
  formatUndoEntryBriefLabel,
  getCurrentHmText,
  getEffectiveEntryFinalState,
  getLiveReportPitchDisplayLabel,
  getLiveReportPitchShortLabel,
  inferPadSelectionFromPlayEntry,
  isLiveReportPickoffEvent,
  isMyTeamBattingHalf,
  normalizeReportPositionCode,
  normalizeRunnersList,
  reconcileHalfInningManualRuns,
  replaceHalfInningPlayEntry,
  resolveActiveDefenderSurnamesByPosition,
  resolveActiveLineupAtInning,
  resolveDisplayedLiveReportText,
  resolveSmartSingleButtonPreview,
  restoreUndoneEntryInDoc,
  sameRunnersList,
  simulateDirectOutcome,
  simulateQuickBaserunningPlay,
  sumHalfInningEntryRuns,
  undoLastEntryInActiveHalf,
  validatePendingPitchReplacement,
  type BattedOutcomeCode,
  type BattedPlayVariant,
  type DirectOutcomeCode,
  type DirectPlayVariant,
  type LiveReportPitcherCountSummary,
  type QuickBaserunningCode,
  type SimulatedPlayCandidate,
} from "@/lib/liff/live-report-v2";
import type {
  PitchAlertEvaluation,
  PitchAlertLevel,
  PitchLimitSpec,
} from "@/lib/liff/pitch-workload";
import type { LiveScorebookPendingInput } from "@/lib/liff/scorebook-live-converter";
import {
  DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
  type ScorebookSymbolRules,
} from "@/lib/liff/scorebook-symbol-rules";
import type {
  LiveReportBaseNum,
  LiveReportChainedPlay,
  LiveReportHalfInning,
  LiveReportOutputMode,
  LiveReportPitchType,
  LiveReportPlayEntry,
  LiveReportReactionPresets,
  LiveReportRosterPlayer,
  LiveReportSubType,
  LiveReportV2Document,
} from "@/types/live-report-v2";
import { LiveScorebookMonitorPane } from "./LiveScorebookMonitorPane";

function getPitchAlertBannerClasses(level: PitchAlertLevel): string {
  if (level === "limit") {
    return "bg-red-600 border-red-700 text-white";
  }
  if (level === "prepare") {
    return "bg-orange-50 border-orange-400 text-orange-950";
  }
  if (level === "caution") {
    return "bg-amber-50 border-amber-300 text-amber-900";
  }
  return "";
}

function getPitchAlertChipClasses(level: PitchAlertLevel): string {
  if (level === "limit") {
    return "bg-red-600 text-white border-red-700";
  }
  if (level === "prepare") {
    return "bg-orange-500 text-white border-orange-600";
  }
  if (level === "caution") {
    return "bg-amber-200 text-amber-950 border-amber-400";
  }
  return "bg-card text-foreground border-border";
}

interface LiveAtBatPadCardProps {
  doc: LiveReportV2Document;
  onChangeDoc: (
    updater: (prev: LiveReportV2Document) => LiveReportV2Document
  ) => void;
  rosterPlayers: ReadonlyArray<LiveReportRosterPlayer>;
  activeContextKey: string;
  pendingPitches: ReadonlyArray<LiveReportPitchType>;
  onChangePendingPitches: React.Dispatch<
    React.SetStateAction<LiveReportPitchType[]>
  >;
  pitchSummary: LiveReportPitcherCountSummary;
  pitchSpec: PitchLimitSpec;
  pitchAlert: PitchAlertEvaluation;
  viewerPitchAlerts?: ReadonlyArray<PitchAlertEvaluation>;
  outputMode?: LiveReportOutputMode;
  onChangeOutputMode?: (mode: LiveReportOutputMode) => void;
  onCopyText?: () => void;
  onShareLine?: () => void;
  copied?: boolean;
  onOpenFullPreview?: () => void;
  onOpenLineupEditor?: () => void;
  /** 担当外メンバーの閲覧モード（入力パッド非表示・ドキュメント変更0） */
  readOnly?: boolean;
  editorDisplayName?: string | null;
  viewerHalfOverride?: { inning: number; isBottom: boolean } | null;
  onChangeViewerHalfOverride?: (
    override: { inning: number; isBottom: boolean } | null
  ) => void;
  onRequestTakeover?: () => void;
  onOpenScorebookImport?: () => void;
  /** タブ切替時もパッド状態を維持しつつ非表示時はモーダルを安全クローズするためのフラグ */
  isActiveTab?: boolean;
  /** 経過タブなど外部から特定の記録行をパッド再入力モードで開くリクエスト */
  externalPadEditRequest?: {
    inning: number;
    isBottom: boolean;
    entryId: string;
    signal: number;
  } | null;
  onConsumeExternalPadEditRequest?: () => void;
  reactionPresets?: LiveReportReactionPresets;
  onOpenReactionPresetSetup?: (side?: "attack" | "defense") => void;
  myTeamDisplayName?: string;
  teamSymbolRules?: ScorebookSymbolRules | null;
}

type DirectionZone = "outfield" | "infield" | "battery";

interface DirectionPadItem {
  dir: string;
  posNumber?: string;
  zone: DirectionZone;
  popupTitle: string;
  colClassName?: string;
}

const OUTFIELD_DIRECTION_ROW: ReadonlyArray<DirectionPadItem> = [
  {
    dir: "左",
    posNumber: "7",
    zone: "outfield",
    popupTitle: "外野方向「左」の詳細（手前・ライン際・越え）",
  },
  {
    dir: "左中",
    zone: "outfield",
    popupTitle: "外野方向「左中」の詳細（破る・浅め・深め）",
  },
  {
    dir: "中",
    posNumber: "8",
    zone: "outfield",
    popupTitle: "外野方向「中」の詳細（手前・越え・浅め）",
  },
  {
    dir: "右中",
    zone: "outfield",
    popupTitle: "外野方向「右中」の詳細（破る・浅め・深め）",
  },
  {
    dir: "右",
    posNumber: "9",
    zone: "outfield",
    popupTitle: "外野方向「右」の詳細（手前・ライン際・越え）",
  },
];

const INFIELD_UPPER_DIRECTION_ROW: ReadonlyArray<DirectionPadItem> = [
  {
    dir: "遊",
    posNumber: "6",
    zone: "infield",
    popupTitle: "打球方向「遊」の詳細（三遊間・二遊間・強襲）",
    colClassName: "col-start-2 col-span-3",
  },
  {
    dir: "投",
    posNumber: "1",
    zone: "battery",
    popupTitle: "打球方向「投」の詳細（強襲・前・一/三塁側）",
    colClassName: "col-start-5 col-span-4",
  },
  {
    dir: "二",
    posNumber: "4",
    zone: "infield",
    popupTitle: "打球方向「二」の詳細（一二間・二遊間・強襲）",
    colClassName: "col-start-9 col-span-3",
  },
];

const INFIELD_LOWER_DIRECTION_ROW: ReadonlyArray<DirectionPadItem> = [
  {
    dir: "三",
    posNumber: "5",
    zone: "infield",
    popupTitle: "打球方向「三」の詳細（三線・三遊間・前・強襲）",
    colClassName: "col-start-1 col-span-3",
  },
  {
    dir: "捕",
    posNumber: "2",
    zone: "battery",
    popupTitle: "打球方向「捕」の詳細（捕前・捕邪）",
    colClassName: "col-start-5 col-span-4",
  },
  {
    dir: "一",
    posNumber: "3",
    zone: "infield",
    popupTitle: "打球方向「一」の詳細（一線・一二間・強襲）",
    colClassName: "col-start-10 col-span-3",
  },
];

function getDirectionPadToneClass(
  zone: DirectionZone,
  isSelected: boolean
): string {
  switch (zone) {
    case "outfield":
      return isSelected
        ? "bg-emerald-600 text-white border-emerald-800 shadow-2xs ring-2 ring-emerald-300 dark:ring-emerald-400/70"
        : "bg-emerald-200/75 dark:bg-emerald-900/75 text-emerald-950 dark:text-emerald-100 border-emerald-500/70 hover:bg-emerald-200 dark:hover:bg-emerald-800/80";
    case "infield":
      return isSelected
        ? "bg-amber-600 text-white border-amber-800 shadow-2xs ring-2 ring-amber-300 dark:ring-amber-400/70"
        : "bg-amber-200/75 dark:bg-amber-900/75 text-amber-950 dark:text-amber-100 border-amber-500/70 hover:bg-amber-200 dark:hover:bg-amber-800/80";
    case "battery":
      return isSelected
        ? "bg-sky-600 text-white border-sky-800 shadow-2xs ring-2 ring-sky-300 dark:ring-sky-400/70"
        : "bg-sky-200/75 dark:bg-sky-900/75 text-sky-950 dark:text-sky-100 border-sky-500/70 hover:bg-sky-200 dark:hover:bg-sky-800/80";
  }
}

function getDirectionHintDotClass(
  zone: DirectionZone,
  isSelected: boolean
): string {
  if (isSelected) return "text-white/85";
  switch (zone) {
    case "outfield":
      return "text-emerald-800/80 dark:text-emerald-200/80";
    case "infield":
      return "text-amber-800/80 dark:text-amber-200/80";
    case "battery":
      return "text-sky-800/80 dark:text-sky-200/80";
  }
}

const DIRECTION_FLICK_OPTIONS: Record<
  string,
  ReadonlyArray<FlickSubOption<string>>
> = {
  投: [
    { id: "p_std", label: "投（通常）", value: "投" },
    { id: "p_hard", label: "投強襲", sublabel: "ピッチャー強襲", value: "投強襲" },
    { id: "p_front", label: "投前", sublabel: "ピッチャー前", value: "投前" },
    { id: "p_1b", label: "一塁側", sublabel: "投手一塁側", value: "投一側" },
    { id: "p_3b", label: "三塁側", sublabel: "投手三塁側", value: "投三側" },
  ],
  捕: [
    { id: "c_std", label: "捕（通常）", value: "捕" },
    { id: "c_front", label: "捕前", sublabel: "ホーム前", value: "捕前" },
    { id: "c_foul", label: "捕邪", sublabel: "キャッチャーファウル", value: "捕邪" },
  ],
  一: [
    { id: "1b_std", label: "一（通常）", value: "一" },
    { id: "1b_line", label: "一線（ライン際）", sublabel: "一塁線", value: "一線" },
    { id: "1b_12", label: "一二間", sublabel: "一二塁間", value: "一二間" },
    { id: "1b_hard", label: "一強襲", sublabel: "ファースト強襲", value: "一強襲" },
    { id: "1b_foul", label: "一邪", sublabel: "一塁ファウル側", value: "一邪" },
  ],
  二: [
    { id: "2b_std", label: "二（通常）", value: "二" },
    { id: "2b_12", label: "一二間", sublabel: "一二塁間", value: "一二間" },
    { id: "2b_26", label: "二遊間", sublabel: "センター抜け方向", value: "二遊間" },
    { id: "2b_back", label: "二後方", sublabel: "セカンド後方", value: "二後方" },
    { id: "2b_hard", label: "二強襲", sublabel: "セカンド強襲", value: "二強襲" },
  ],
  三: [
    { id: "3b_std", label: "三（通常）", value: "三" },
    { id: "3b_line", label: "三線（ライン際）", sublabel: "三塁線", value: "三線" },
    { id: "3b_56", label: "三遊間", sublabel: "三遊間方向", value: "三遊間" },
    { id: "3b_front", label: "三前", sublabel: "サード前", value: "三前" },
    { id: "3b_hard", label: "三強襲", sublabel: "サード強襲", value: "三強襲" },
    { id: "3b_foul", label: "三邪", sublabel: "三塁ファウル側", value: "三邪" },
  ],
  遊: [
    { id: "ss_std", label: "遊（通常）", value: "遊" },
    { id: "ss_56", label: "三遊間", sublabel: "三遊間方向", value: "三遊間" },
    { id: "ss_26", label: "二遊間", sublabel: "二遊間方向", value: "二遊間" },
    { id: "ss_back", label: "遊後方", sublabel: "ショート後方", value: "遊後方" },
    { id: "ss_hard", label: "遊強襲", sublabel: "ショート強襲", value: "遊強襲" },
  ],
  左: [
    { id: "lf_front", label: "左前（手前）", sublabel: "レフト前", value: "左前" },
    { id: "lf_line", label: "左線（ライン際）", sublabel: "レフト線", value: "左線" },
    { id: "lf_over", label: "左越（オーバー）", sublabel: "レフト越え", value: "左越" },
    { id: "lf_shallow", label: "左浅（浅め）", sublabel: "ポテン・浅飛球", value: "左浅" },
    { id: "lf_deep", label: "左深（後方）", sublabel: "深い当たり", value: "左深" },
    { id: "lf_std", label: "左（通常）", value: "左" },
  ],
  左中: [
    { id: "lcf_std", label: "左中間（通常）", value: "左中" },
    { id: "lcf_break", label: "左中間破る", sublabel: "長打コース", value: "左中間破る" },
    { id: "lcf_shallow", label: "左中間浅め", value: "左中浅" },
    { id: "lcf_deep", label: "左中間深め", value: "左中深" },
  ],
  中: [
    { id: "cf_front", label: "中前（手前）", sublabel: "センター前", value: "中前" },
    { id: "cf_over", label: "中越（オーバー）", sublabel: "センター越え", value: "中越" },
    { id: "cf_shallow", label: "中浅（浅め）", sublabel: "ポテン・浅飛球", value: "中浅" },
    { id: "cf_deep", label: "中深（後方）", sublabel: "バックスクリーン方向", value: "中深" },
    { id: "cf_std", label: "中（通常）", value: "中" },
  ],
  右中: [
    { id: "rcf_std", label: "右中間（通常）", value: "右中" },
    { id: "rcf_break", label: "右中間破る", sublabel: "長打コース", value: "右中間破る" },
    { id: "rcf_shallow", label: "右中間浅め", value: "右中浅" },
    { id: "rcf_deep", label: "右中間深め", value: "右中深" },
  ],
  右: [
    { id: "rf_front", label: "右前（手前）", sublabel: "ライト前", value: "右前" },
    { id: "rf_line", label: "右線（ライン際）", sublabel: "ライト線", value: "右線" },
    { id: "rf_over", label: "右越（オーバー）", sublabel: "ライト越え", value: "右越" },
    { id: "rf_shallow", label: "右浅（浅め）", sublabel: "ポテン・浅飛球", value: "右浅" },
    { id: "rf_deep", label: "右深（後方）", sublabel: "深い当たり", value: "右深" },
    { id: "rf_std", label: "右（通常）", value: "右" },
  ],
};

interface BattedFlickPayload {
  code: BattedOutcomeCode;
  variant: BattedPlayVariant | null;
  activeChip?: string;
}

const BATTED_FLICK_OPTIONS: Partial<
  Record<BattedOutcomeCode, ReadonlyArray<FlickSubOption<BattedFlickPayload>>>
> = {
  groundout: [
    {
      id: "go_std",
      label: "通常ゴロ",
      value: { code: "groundout", variant: null },
    },
    {
      id: "go_hard",
      label: "強襲ゴロ",
      shortActiveLabel: "強襲ゴロ",
      value: { code: "hard_groundout", variant: null, activeChip: "強襲ゴロ" },
    },
    {
      id: "go_bote",
      label: "ボテボテゴロ",
      shortActiveLabel: "ボテゴロ",
      value: { code: "groundout", variant: "ground_botebote", activeChip: "ボテゴロ" },
    },
    {
      id: "go_high",
      label: "高いバウンド",
      shortActiveLabel: "高バウンド",
      value: { code: "groundout", variant: "ground_high_bound", activeChip: "高バウンド" },
    },
    {
      id: "go_fc2",
      label: "二塁封殺",
      shortActiveLabel: "二封ゴロ",
      value: { code: "groundout", variant: "ground_force_2b", activeChip: "二封ゴロ" },
    },
    {
      id: "go_fch",
      label: "本塁封殺",
      shortActiveLabel: "本封ゴロ",
      value: { code: "groundout", variant: "ground_force_home", activeChip: "本封ゴロ" },
    },
    {
      id: "go_tag",
      label: "タッチアウト",
      shortActiveLabel: "タッチ死",
      value: { code: "groundout", variant: "ground_tag_out", activeChip: "タッチ死" },
    },
  ],
  flyout: [
    {
      id: "fly_std",
      label: "通常フライ",
      value: { code: "flyout", variant: null },
    },
    {
      id: "fly_foul",
      label: "邪飛（ファウルフライ）",
      shortActiveLabel: "邪飛",
      value: { code: "foul_fly", variant: null, activeChip: "邪飛" },
    },
    {
      id: "fly_sf",
      label: "犠飛（タッチアップ）",
      badge: "+1点",
      shortActiveLabel: "犠飛",
      value: { code: "sac_fly", variant: null, activeChip: "犠飛" },
    },
    {
      id: "fly_shallow",
      label: "浅いフライ",
      shortActiveLabel: "浅フライ",
      value: { code: "flyout", variant: "fly_shallow", activeChip: "浅フライ" },
    },
    {
      id: "fly_deep",
      label: "深い大飛球",
      shortActiveLabel: "深フライ",
      value: { code: "flyout", variant: "fly_deep", activeChip: "深フライ" },
    },
    {
      id: "fly_iff",
      label: "インフィールド飛",
      shortActiveLabel: "IFフライ",
      value: { code: "flyout", variant: "infield_fly", activeChip: "IFフライ" },
    },
  ],
  liner: [
    {
      id: "ln_std",
      label: "ライナー（通常）",
      value: { code: "liner", variant: null },
    },
    {
      id: "ln_dp",
      label: "ライナー併殺",
      shortActiveLabel: "直併殺",
      value: { code: "double_play", variant: "dp_liner", activeChip: "直併殺" },
    },
  ],
  double_play: [
    {
      id: "dp_ground",
      label: "ゴロ併殺",
      value: { code: "double_play", variant: null },
    },
    {
      id: "dp_liner",
      label: "ライナー併殺",
      shortActiveLabel: "直併殺",
      value: { code: "double_play", variant: "dp_liner", activeChip: "直併殺" },
    },
    {
      id: "dp_fly",
      label: "フライ併殺",
      shortActiveLabel: "飛併殺",
      value: { code: "double_play", variant: "dp_fly_tag", activeChip: "飛併殺" },
    },
    {
      id: "dp_k_cs",
      label: "三振＋盗塁死併殺",
      shortActiveLabel: "三振併殺",
      value: { code: "double_play", variant: "dp_strikeout_cs", activeChip: "三振併殺" },
    },
  ],
  hit: [
    {
      id: "h_auto",
      label: "自動判定単打",
      sublabel: "外野→前H / 内野→内野安打",
      value: { code: "hit", variant: null },
    },
    {
      id: "h_front",
      label: "前ヒット（手前）",
      sublabel: "左前・中前・右前",
      shortActiveLabel: "前ヒット",
      value: { code: "front_hit", variant: "hit_front", activeChip: "前ヒット" },
    },
    {
      id: "h_infield",
      label: "内野安打",
      sublabel: "内野ゴロ安打",
      shortActiveLabel: "内野安打",
      value: { code: "infield_hit", variant: null, activeChip: "内野安打" },
    },
    {
      id: "h_poten",
      label: "ポテンヒット",
      sublabel: "浅い位置に落ちる安打",
      shortActiveLabel: "ポテンH",
      value: { code: "hit", variant: "hit_poten", activeChip: "ポテンH" },
    },
    {
      id: "h_bunt",
      label: "バント安打",
      sublabel: "ドラッグ/送り安打",
      shortActiveLabel: "バント安",
      value: { code: "infield_hit", variant: "bunt_hit", activeChip: "バント安" },
    },
    {
      id: "h_safety",
      label: "セーフティ安打",
      sublabel: "セーフティバント",
      shortActiveLabel: "セーフティ",
      value: { code: "infield_hit", variant: "safety_bunt_hit", activeChip: "セーフティ" },
    },
    {
      id: "h_line",
      label: "ライン際ヒット",
      sublabel: "左線・右線・一線・三線",
      shortActiveLabel: "線ヒット",
      value: { code: "hit", variant: "hit_line", activeChip: "線ヒット" },
    },
    {
      id: "h_hard",
      label: "強襲ヒット",
      sublabel: "野手強襲安打",
      shortActiveLabel: "強襲H",
      value: { code: "hit", variant: "hit_hard", activeChip: "強襲H" },
    },
  ],
  double: [
    {
      id: "2b_over",
      label: "越え（オーバー）",
      sublabel: "左越・中越・右越",
      shortActiveLabel: "越二塁打",
      value: { code: "double", variant: "hit_over", activeChip: "越二塁打" },
    },
    {
      id: "2b_line",
      label: "ライン際（線二塁打）",
      sublabel: "左線・右線・三線・一線",
      shortActiveLabel: "線二塁打",
      value: { code: "double", variant: "hit_line", activeChip: "線二塁打" },
    },
    {
      id: "2b_gap",
      label: "間破る二塁打",
      sublabel: "左中間・右中間破る",
      shortActiveLabel: "間二塁打",
      value: { code: "double", variant: "hit_gap", activeChip: "間二塁打" },
    },
    {
      id: "2b_poten",
      label: "手前ポテン二塁打",
      shortActiveLabel: "ポテン二",
      value: { code: "double", variant: "hit_poten", activeChip: "ポテン二" },
    },
    {
      id: "2b_entitle",
      label: "エンタイトル二塁打",
      shortActiveLabel: "エンタイトル",
      value: { code: "double", variant: "entitle_double", activeChip: "エンタイトル" },
    },
  ],
  triple: [
    {
      id: "3b_over",
      label: "越え三塁打",
      value: { code: "triple", variant: null },
    },
    {
      id: "3b_line",
      label: "ライン際三塁打",
      shortActiveLabel: "線三塁打",
      value: { code: "triple", variant: "hit_line", activeChip: "線三塁打" },
    },
    {
      id: "3b_gap",
      label: "間破る三塁打",
      shortActiveLabel: "間三塁打",
      value: { code: "triple", variant: "hit_gap", activeChip: "間三塁打" },
    },
  ],
  homerun: [
    {
      id: "hr_over",
      label: "柵越え本塁打",
      value: { code: "homerun", variant: null },
    },
    {
      id: "hr_line",
      label: "ポール・ライン際",
      shortActiveLabel: "線本塁打",
      value: { code: "homerun", variant: "hit_line", activeChip: "線本塁打" },
    },
    {
      id: "hr_inside",
      label: "ランニング本塁打",
      shortActiveLabel: "走本塁打",
      value: { code: "homerun", variant: "inside_park_hr", activeChip: "走本塁打" },
    },
  ],
  sac_bunt: [
    {
      id: "sb_std",
      label: "送りバント成功",
      value: { code: "sac_bunt", variant: null },
    },
    {
      id: "sb_sq",
      label: "スクイズ成功",
      badge: "+1点",
      shortActiveLabel: "スクイズ",
      value: { code: "sac_bunt", variant: "squeeze_score", activeChip: "スクイズ" },
    },
    {
      id: "sb_ssq",
      label: "セーフティスクイズ",
      badge: "+1点",
      shortActiveLabel: "Sスクイズ",
      value: { code: "sac_bunt", variant: "safety_squeeze", activeChip: "Sスクイズ" },
    },
    {
      id: "sb_fc",
      label: "バント失敗（封殺）",
      shortActiveLabel: "バント封殺",
      value: { code: "sac_bunt", variant: "bunt_fc_out", activeChip: "バント封殺" },
    },
    {
      id: "sb_pop",
      label: "バント小飛球死",
      shortActiveLabel: "バント飛",
      value: { code: "sac_bunt", variant: "bunt_popup_out", activeChip: "バント飛" },
    },
    {
      id: "sb_sq_fail",
      label: "スクイズ失敗",
      shortActiveLabel: "スクイズ死",
      value: { code: "sac_bunt", variant: "squeeze_fail_out", activeChip: "スクイズ死" },
    },
  ],
  error: [
    {
      id: "err_std",
      label: "エラー（通常）",
      value: { code: "error", variant: null },
    },
    {
      id: "err_catch",
      label: "捕球エラー",
      shortActiveLabel: "捕球E",
      value: { code: "error", variant: "error_catch", activeChip: "捕球E" },
    },
    {
      id: "err_throw",
      label: "悪送球エラー",
      shortActiveLabel: "悪送球E",
      value: { code: "error", variant: "error_throw", activeChip: "悪送球E" },
    },
    {
      id: "err_drop",
      label: "落球エラー",
      shortActiveLabel: "落球E",
      value: { code: "error", variant: "error_drop", activeChip: "落球E" },
    },
    {
      id: "err_pass2",
      label: "後逸エラー（2塁へ）",
      shortActiveLabel: "後逸2塁",
      value: { code: "error", variant: "error_pass_2b", activeChip: "後逸2塁" },
    },
    {
      id: "err_fc",
      label: "野選（オールセーフ）",
      badge: "FC",
      shortActiveLabel: "野選",
      value: { code: "fc", variant: null, activeChip: "野選" },
    },
    {
      id: "err_fc_home",
      label: "本塁野選",
      badge: "FC",
      shortActiveLabel: "本塁野選",
      value: { code: "fc", variant: "fc_home_safe", activeChip: "本塁野選" },
    },
    {
      id: "err_fc_bunt",
      label: "バント野選",
      badge: "FC",
      shortActiveLabel: "バント野選",
      value: { code: "fc", variant: "fc_bunt_safe", activeChip: "バント野選" },
    },
  ],
};

interface DirectFlickPayload {
  code: DirectOutcomeCode;
  variant: DirectPlayVariant | null;
  activeChip?: string;
}

const KEYPAD_COMPACT_STORAGE_KEY = "iscore:news-generator:keypad-compact";

const BALL_FLICK_OPTIONS: ReadonlyArray<FlickSubOption<DirectFlickPayload>> = [
  {
    id: "ball_walk",
    label: "四球（通常）",
    badge: "出塁",
    value: { code: "walk", variant: null },
  },
  {
    id: "ball_hbp",
    label: "死球",
    badge: "出塁",
    value: { code: "hbp", variant: null },
  },
  {
    id: "ball_ibb",
    label: "敬遠（申告敬遠）",
    badge: "敬遠",
    shortActiveLabel: "敬遠",
    value: { code: "ibb", variant: null, activeChip: "敬遠" },
  },
  {
    id: "ball_walk_wp2",
    label: "四球＋暴投二進",
    shortActiveLabel: "四球二進",
    value: { code: "walk", variant: "walk_wp_2b", activeChip: "四球二進" },
  },
];

const WALK_FLICK_OPTIONS: ReadonlyArray<FlickSubOption<DirectFlickPayload>> = [
  {
    id: "bb_std",
    label: "四球（通常）",
    value: { code: "walk", variant: null },
  },
  {
    id: "bb_ibb",
    label: "敬遠（申告敬遠）",
    badge: "敬遠",
    shortActiveLabel: "敬遠",
    value: { code: "ibb", variant: null, activeChip: "敬遠" },
  },
  {
    id: "bb_4p",
    label: "ストレート四球",
    shortActiveLabel: "スト四球",
    value: { code: "walk", variant: "walk_four_pitch", activeChip: "スト四球" },
  },
  {
    id: "bb_full",
    label: "粘って四球",
    shortActiveLabel: "粘り四球",
    value: { code: "walk", variant: "walk_full_count", activeChip: "粘り四球" },
  },
  {
    id: "bb_wp2",
    label: "四球＋暴投二進",
    shortActiveLabel: "四球二進",
    value: { code: "walk", variant: "walk_wp_2b", activeChip: "四球二進" },
  },
];

const QUICK_BASERUNNING_OPTIONS: ReadonlyArray<
  FlickSubOption<QuickBaserunningCode>
> = [
  {
    id: "br_double_steal",
    label: "ダブルスチール（重盗）",
    badge: "重盗",
    sublabel: "1・2塁➔2・3塁 / 1・3塁➔+1点",
    value: "double_steal",
  },
  {
    id: "br_steal_2b",
    label: "二盗成功",
    sublabel: "1塁走者 ➔ 2塁へ",
    value: "steal_2b",
  },
  {
    id: "br_steal_3b",
    label: "三盗成功",
    sublabel: "2塁走者 ➔ 3塁へ",
    value: "steal_3b",
  },
  {
    id: "br_home_steal",
    label: "本盗（ホームスチール）",
    badge: "+1点",
    sublabel: "3塁走者 ➔ 本塁生還",
    value: "home_steal",
  },
  {
    id: "br_wp",
    label: "暴投進塁",
    sublabel: "ワイルドピッチ",
    value: "wp_advance",
  },
  {
    id: "br_pb",
    label: "捕逸進塁",
    sublabel: "パスボール",
    value: "pb_advance",
  },
  {
    id: "br_delayed",
    label: "ディレードスチール",
    value: "delayed_steal",
  },
  {
    id: "br_balk",
    label: "ボーク進塁",
    value: "balk_advance",
  },
  {
    id: "br_cs",
    label: "盗塁死",
    badge: "+1死",
    value: "caught_stealing",
  },
  {
    id: "br_pickoff",
    label: "牽制死",
    badge: "+1死",
    value: "pickoff_out",
  },
  {
    id: "br_rundown",
    label: "飛び出し挟殺アウト",
    badge: "+1死",
    value: "rundown_out",
  },
];

const DIRECT_PAD_OUTCOMES: ReadonlyArray<{
  code: DirectOutcomeCode;
  label: string;
  tone: "out" | "reach";
}> = [
  { code: "strikeout_swing", label: "空三振", tone: "out" },
  { code: "strikeout_look", label: "見三振", tone: "out" },
  { code: "walk", label: "四球", tone: "reach" },
  { code: "hbp", label: "死球", tone: "reach" },
];

const BATTED_OUT_BUNT_ROW: ReadonlyArray<{
  code: BattedOutcomeCode;
  label: string;
  group: "out" | "sac";
}> = [
  { code: "groundout", label: "ゴロ", group: "out" },
  { code: "flyout", label: "フライ", group: "out" },
  { code: "liner", label: "ライナー", group: "out" },
  { code: "double_play", label: "併殺", group: "out" },
  { code: "sac_bunt", label: "バント", group: "sac" },
];

const BATTED_SAFE_ERROR_ROW: ReadonlyArray<{
  code: BattedOutcomeCode;
  label: string;
  group: "hit" | "err";
}> = [
  { code: "hit", label: "ヒット", group: "hit" },
  { code: "double", label: "二塁打", group: "hit" },
  { code: "triple", label: "三塁打", group: "hit" },
  { code: "homerun", label: "本塁打", group: "hit" },
  { code: "error", label: "エラー", group: "err" },
];

export function LiveAtBatPadCard({
  doc,
  onChangeDoc,
  rosterPlayers,
  activeContextKey,
  pendingPitches,
  onChangePendingPitches,
  pitchSummary,
  pitchSpec,
  pitchAlert,
  viewerPitchAlerts,
  outputMode = "full",
  onChangeOutputMode,
  onCopyText,
  onShareLine,
  copied = false,
  onOpenFullPreview,
  onOpenLineupEditor,
  readOnly = false,
  editorDisplayName,
  viewerHalfOverride = null,
  onChangeViewerHalfOverride,
  onRequestTakeover,
  onOpenScorebookImport,
  isActiveTab = true,
  externalPadEditRequest = null,
  onConsumeExternalPadEditRequest,
  reactionPresets = DEFAULT_LIVE_REPORT_REACTION_PRESETS,
  onOpenReactionPresetSetup,
  myTeamDisplayName,
  teamSymbolRules = DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
}: LiveAtBatPadCardProps) {
  const [mounted, setMounted] = useState(false);
  const [monitorMode, setMonitorMode] = useState<
    "inning" | "full" | "scorebook"
  >("inning");
  const [isCompactKeypad, setIsCompactKeypad] = useState(false);
  const monitorScrollRef = useRef<HTMLDivElement | null>(null);
  const [quickBrFeedback, setQuickBrFeedback] = useState<string | null>(null);

  // 記録済み打席行の「入力パッド再入力・修正モード」ステート
  const [padEditingEntryId, setPadEditingEntryId] = useState<string | null>(
    null
  );
  const [padEditOrder, setPadEditOrder] = useState<number>(1);
  const [padEditBatterName, setPadEditBatterName] = useState<string>("");
  const [padEditBatterPlayerId, setPadEditBatterPlayerId] = useState<
    string | null
  >(null);
  const [padEditSituOuts, setPadEditSituOuts] = useState<number | null>(null);
  const [padEditSituRunners, setPadEditSituRunners] = useState<
    LiveReportBaseNum[] | null
  >(null);
  const [padEditChainedPlays, setPadEditChainedPlays] = useState<
    LiveReportChainedPlay[]
  >([]);
  const [padEditChainsBase, setPadEditChainsBase] = useState<{
    outs: number;
    runners: LiveReportBaseNum[];
  }>({ outs: 0, runners: [] });

  // 打席選択状態（通常タップ＋長押しフリック詳細バリエーション）
  const [selectedDirect, setSelectedDirect] =
    useState<DirectOutcomeCode | null>(null);
  const [selectedDirectVariant, setSelectedDirectVariant] =
    useState<DirectPlayVariant | null>(null);
  const [selectedDirectActiveChip, setSelectedDirectActiveChip] = useState<
    string | null
  >(null);
  const [selectedDirection, setSelectedDirection] = useState<string>("");
  const [selectedDirectionAnchor, setSelectedDirectionAnchor] =
    useState<string>("");
  const [selectedBatted, setSelectedBatted] =
    useState<BattedOutcomeCode | null>(null);
  const [selectedBattedVariant, setSelectedBattedVariant] =
    useState<BattedPlayVariant | null>(null);
  const [selectedBattedActiveChip, setSelectedBattedActiveChip] = useState<
    string | null
  >(null);
  const [selectedCandidateIdx, setSelectedCandidateIdx] = useState<number>(0);
  const [reactionText, setReactionText] = useState<string>("");
  // 記録確定バー内の「一言」トレイ（必要な時だけ展開してキーパッド縦幅を節約）
  const [showReactionTray, setShowReactionTray] = useState(false);
  const [reactionSideOverride, setReactionSideOverride] = useState<
    "attack" | "defense" | null
  >(null);
  // 「戻す」ボタンの誤タップ防止2段階確認 ＋ 復元トースト管理
  const [isUndoArmed, setIsUndoArmed] = useState(false);
  const latestDocRef = useRef(doc);
  const activeContextKeyRef = useRef(activeContextKey);
  const readOnlyRef = useRef(readOnly);
  const lastUndoToastIdRef = useRef<string | number | null>(null);

  // 詳細手動微調整モーダル（① 記録済み行の修正 / ② 今回の打席記録 / ③ 現在のアウト・走者・イニング得点調整）
  const [showCustomOverride, setShowCustomOverride] = useState(false);
  const [fineTuneTab, setFineTuneTab] = useState<
    "edit_recorded" | "new_atbat" | "situation"
  >("new_atbat");
  const [customPlayText, setCustomPlayText] = useState<string | null>(null);
  const [customOutsAfter, setCustomOutsAfter] = useState<number | null>(null);
  const [customRunnersAfter, setCustomRunnersAfter] = useState<
    LiveReportBaseNum[] | null
  >(null);
  const [customRunsScored, setCustomRunsScored] = useState<number | null>(null);

  const [editingRecordedEntry, setEditingRecordedEntry] =
    useState<LiveReportPlayEntry | null>(null);
  const [clearManualRunsOnEditSave, setClearManualRunsOnEditSave] =
    useState<boolean>(false);
  const [editingPendingPitchIdx, setEditingPendingPitchIdx] = useState<
    number | null
  >(null);
  const [editingModalPitchIdx, setEditingModalPitchIdx] = useState<
    number | null
  >(null);

  const [situDraftOuts, setSituDraftOuts] = useState<number>(0);
  const [situDraftRunners, setSituDraftRunners] = useState<LiveReportBaseNum[]>(
    []
  );
  const [situDraftRuns, setSituDraftRuns] = useState<number>(0);
  const [situClearManualRuns, setSituClearManualRuns] =
    useState<boolean>(false);

  // 選手交代・イベントモーダル
  const [isSubModalOpen, setIsSubModalOpen] = useState(false);
  const [subType, setSubType] = useState<LiveReportSubType | "NOTE">("P");
  const [subSlotOrder, setSubSlotOrder] = useState<number>(1);
  const [subPlayerId, setSubPlayerId] = useState<string>("");
  const [subNewName, setSubNewName] = useState<string>("");
  const [subNewPos, setSubNewPos] = useState<string>("1");
  const [subRunnerBase, setSubRunnerBase] = useState<LiveReportBaseNum>(1);
  const [subCustomNote, setSubCustomNote] = useState<string>("");

  // 直前走塁追記モーダル
  const [isFollowUpModalOpen, setIsFollowUpModalOpen] = useState(false);
  const [followUpMode, setFollowUpMode] = useState<"inline" | "chained">(
    "chained"
  );
  const [followUpText, setFollowUpText] = useState<string>("");
  const [followUpOuts, setFollowUpOuts] = useState<number>(0);
  const [followUpRunners, setFollowUpRunners] = useState<LiveReportBaseNum[]>(
    []
  );
  const [followUpAddRuns, setFollowUpAddRuns] = useState<number>(0);

  // ゲームセット設定モーダル
  const [isGameSetPanelOpen, setIsGameSetPanelOpen] = useState(false);

  // 現在打者のクイック設定モーダル（ボトム固定ドックの高さを崩さず、iOSズームも防ぐ）
  const [isBatterQuickModalOpen, setIsBatterQuickModalOpen] = useState(false);
  const [quickBatterPlayerId, setQuickBatterPlayerId] = useState<string>("");
  const [quickBatterName, setQuickBatterName] = useState<string>("");
  const [quickBatterPos, setQuickBatterPos] = useState<string>("打");

  useEffect(() => {
    setMounted(true);
    try {
      setIsCompactKeypad(
        localStorage.getItem(KEYPAD_COMPACT_STORAGE_KEY) === "1"
      );
    } catch {
      // localStorage 不可環境では既定（標準）のまま
    }
  }, []);

  const toggleCompactKeypad = () => {
    setIsCompactKeypad((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(KEYPAD_COMPACT_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // 保存失敗は無視（表示切替のみ反映）
      }
      toast.info(
        next
          ? "省スペースパッドに切替（三振・四死球はボール／ストライクから入力）"
          : "標準パッドに切替（三振・四死球バーを表示）"
      );
      return next;
    });
  };

  useEffect(() => {
    latestDocRef.current = doc;
    activeContextKeyRef.current = activeContextKey;
    readOnlyRef.current = readOnly;
  }, [doc, activeContextKey, readOnly]);

  useEffect(() => {
    return () => {
      if (lastUndoToastIdRef.current !== null) {
        toast.dismiss(lastUndoToastIdRef.current);
        lastUndoToastIdRef.current = null;
      }
    };
  }, []);

  const resetPadSelection = () => {
    setSelectedDirect(null);
    setSelectedDirectVariant(null);
    setSelectedDirectActiveChip(null);
    setSelectedDirection("");
    setSelectedDirectionAnchor("");
    setSelectedBatted(null);
    setSelectedBattedVariant(null);
    setSelectedBattedActiveChip(null);
    setSelectedCandidateIdx(0);
    setReactionText("");
    setShowReactionTray(false);
    setReactionSideOverride(null);
    setCustomPlayText(null);
    setCustomOutsAfter(null);
    setCustomRunnersAfter(null);
    setCustomRunsScored(null);
  };

  // SKILL.md 規約5: 対象試合やイニング切替時にオーバーレイと一時状態を安全にリセット
  useEffect(() => {
    setIsSubModalOpen(false);
    setIsFollowUpModalOpen(false);
    setShowCustomOverride(false);
    setEditingRecordedEntry(null);
    setIsGameSetPanelOpen(false);
    setIsBatterQuickModalOpen(false);
    setQuickBrFeedback(null);
    setPadEditingEntryId(null);
    setPadEditSituOuts(null);
    setPadEditSituRunners(null);
    setPadEditChainedPlays([]);
    setPadEditChainsBase({ outs: 0, runners: [] });
    setIsUndoArmed(false);
    if (lastUndoToastIdRef.current !== null) {
      toast.dismiss(lastUndoToastIdRef.current);
      lastUndoToastIdRef.current = null;
    }
    resetPadSelection();
  }, [activeContextKey, doc.activeInning, doc.activeIsBottom, readOnly]);

  useEffect(() => {
    setReactionSideOverride(null);
  }, [activeContextKey, doc.activeInning, doc.activeIsBottom, doc.battingOrder]);

  // タブ非表示時は開いていたモーダルのみ安全クローズし、選択中のパッド状態は保持する
  useEffect(() => {
    if (!isActiveTab) {
      setIsSubModalOpen(false);
      setIsFollowUpModalOpen(false);
      setShowCustomOverride(false);
      setIsGameSetPanelOpen(false);
      setIsBatterQuickModalOpen(false);
      setIsUndoArmed(false);
      if (lastUndoToastIdRef.current !== null) {
        toast.dismiss(lastUndoToastIdRef.current);
        lastUndoToastIdRef.current = null;
      }
    }
  }, [isActiveTab]);

  const viewedInning =
    readOnly && viewerHalfOverride ? viewerHalfOverride.inning : doc.activeInning;
  const viewedIsBottom =
    readOnly && viewerHalfOverride
      ? viewerHalfOverride.isBottom
      : doc.activeIsBottom;

  const currentHalf = useMemo(
    () =>
      doc.halfInnings.find(
        (h) => h.inning === viewedInning && h.isBottom === viewedIsBottom
      ),
    [doc.halfInnings, viewedInning, viewedIsBottom]
  );

  const padEditingEntry = useMemo(
    () =>
      !readOnly && padEditingEntryId
        ? currentHalf?.entries.find(
            (e) => e.id === padEditingEntryId && e.entryType === "batter"
          ) ?? null
        : null,
    [readOnly, padEditingEntryId, currentHalf]
  );

  const isPadEditMode = padEditingEntry !== null;

  useEffect(() => {
    if (padEditingEntryId !== null && !padEditingEntry) {
      setPadEditingEntryId(null);
      setPadEditSituOuts(null);
      setPadEditSituRunners(null);
      setPadEditChainedPlays([]);
      setPadEditChainsBase({ outs: 0, runners: [] });
    }
  }, [padEditingEntryId, padEditingEntry]);

  const autoSituation = useMemo(
    () => computeHalfInningSituation(currentHalf),
    [currentHalf]
  );

  const preEntryAutoSituation = useMemo(
    () =>
      padEditingEntry
        ? computeSituationBeforeEntry(currentHalf, padEditingEntry.id)
        : { outs: 0, runners: [] as LiveReportBaseNum[], runs: 0, runnerNames: {} },
    [currentHalf, padEditingEntry]
  );

  const effectiveOutsBefore = isPadEditMode
    ? padEditSituOuts !== null
      ? padEditSituOuts
      : preEntryAutoSituation.outs
    : autoSituation.outs;

  const effectiveRunnersBefore = isPadEditMode
    ? effectiveOutsBefore >= 3
      ? []
      : padEditSituRunners !== null
      ? padEditSituRunners
      : preEntryAutoSituation.runners
    : autoSituation.runners;

  const updateCurrentHalfSituation = (patch: {
    outs?: number | null;
    runners?: LiveReportBaseNum[] | null;
    manualRunsOverride?: number | null;
  }) => {
    if (readOnly) return;
    onChangeDoc((prev) => {
      const halves = [...prev.halfInnings];
      const idx = halves.findIndex(
        (h) =>
          h.inning === prev.activeInning && h.isBottom === prev.activeIsBottom
      );
      const baseHalf: LiveReportHalfInning =
        idx >= 0
          ? halves[idx]!
          : {
              inning: prev.activeInning,
              isBottom: prev.activeIsBottom,
              entries: [],
              manualRunsOverride: null,
            };

      const nextOutsOverride =
        patch.outs !== undefined
          ? patch.outs === null
            ? null
            : Math.max(0, Math.min(3, Math.round(patch.outs)))
          : baseHalf.manualOutsOverride ?? null;
      const nextRunnersOverride =
        nextOutsOverride !== null && nextOutsOverride >= 3
          ? []
          : patch.runners !== undefined
          ? patch.runners === null
            ? null
            : normalizeRunnersList(patch.runners)
          : baseHalf.manualRunnersOverride ?? null;
      const nextManualRuns =
        patch.manualRunsOverride !== undefined
          ? patch.manualRunsOverride
          : baseHalf.manualRunsOverride;

      const updatedHalf: LiveReportHalfInning = {
        ...baseHalf,
        manualRunsOverride: nextManualRuns,
        manualOutsOverride: nextOutsOverride,
        manualRunnersOverride: nextRunnersOverride,
      };

      if (idx >= 0) {
        halves[idx] = updatedHalf;
      } else {
        halves.push(updatedHalf);
      }
      return { ...prev, halfInnings: halves };
    });
  };

  const isMyAttack = isMyTeamBattingHalf(doc.battingOrder, viewedIsBottom);
  const activeReactionSide: "attack" | "defense" =
    reactionSideOverride ?? (isMyAttack ? "attack" : "defense");
  const activeLineup = useMemo(
    () =>
      resolveActiveLineupAtInning(doc.lineup, viewedInning, viewedIsBottom),
    [doc.lineup, viewedInning, viewedIsBottom]
  );

  const currentOrder = isMyAttack ? doc.nextMyOrder : doc.nextOpponentOrder;
  const activeBatterSlot = isMyAttack
    ? activeLineup.find((s) => s.order === currentOrder) || activeLineup[0]
    : null;

  const displayedOrder = isPadEditMode ? padEditOrder : currentOrder;
  const displayedBatterSlot = isMyAttack
    ? activeLineup.find((s) => s.order === displayedOrder) || activeLineup[0]
    : null;
  const displayedBatterName = isPadEditMode
    ? padEditBatterName
    : isMyAttack
    ? activeBatterSlot?.playerName || ""
    : "";

  const activeDefenderSurname = useMemo(() => {
    if (isMyAttack || !selectedDirection) return "";
    return findActiveDefenderByDirection(
      doc.lineup,
      doc.activeInning,
      doc.activeIsBottom,
      selectedDirection,
      doc.showSurnameOnly
    );
  }, [
    isMyAttack,
    selectedDirection,
    doc.lineup,
    doc.activeInning,
    doc.activeIsBottom,
    doc.showSurnameOnly,
  ]);

  const defenderSurnamesByPos = useMemo(
    () =>
      resolveActiveDefenderSurnamesByPosition(
        doc,
        viewedInning,
        viewedIsBottom
      ),
    [doc, viewedInning, viewedIsBottom]
  );
  const hasAnyDefenderSurname = useMemo(
    () => Object.keys(defenderSurnamesByPos).length > 0,
    [defenderSurnamesByPos]
  );

  const candidates: SimulatedPlayCandidate[] = useMemo(() => {
    const startOuts = effectiveOutsBefore >= 3 ? 0 : effectiveOutsBefore;
    if (selectedDirect) {
      return [
        simulateDirectOutcome(
          selectedDirect,
          startOuts,
          effectiveRunnersBefore,
          selectedDirectVariant
        ),
      ];
    }
    if (selectedBatted) {
      return buildBattedPlayCandidates(
        selectedDirection,
        selectedBatted,
        startOuts,
        effectiveRunnersBefore,
        selectedBattedVariant
      );
    }
    return [];
  }, [
    selectedDirect,
    selectedDirectVariant,
    selectedDirection,
    selectedBatted,
    selectedBattedVariant,
    effectiveOutsBefore,
    effectiveRunnersBefore,
  ]);

  const activeCandidate =
    candidates[
      Math.min(selectedCandidateIdx, Math.max(0, candidates.length - 1))
    ] || null;

  const hasCustomOverride =
    (customPlayText !== null && customPlayText.trim().length > 0) ||
    customOutsAfter !== null ||
    customRunnersAfter !== null ||
    customRunsScored !== null;

  const resolvedCustomInputText =
    customPlayText !== null ? customPlayText : activeCandidate?.playText || "";
  const finalPlayText =
    customPlayText !== null
      ? customPlayText.trim()
      : activeCandidate?.playText || "";
  const finalOutsAfter =
    customOutsAfter !== null
      ? customOutsAfter
      : activeCandidate?.outsAfter ?? Math.min(3, effectiveOutsBefore);
  const finalRunnersAfter =
    finalOutsAfter >= 3
      ? []
      : customRunnersAfter !== null
      ? customRunnersAfter
      : activeCandidate?.runnersAfter ?? effectiveRunnersBefore;
  const finalRunsScored =
    customRunsScored !== null
      ? customRunsScored
      : activeCandidate?.runsScored ?? 0;

  const effectiveEditChains: LiveReportChainedPlay[] = useMemo(() => {
    if (!isPadEditMode || padEditChainedPlays.length === 0) return [];
    if (finalOutsAfter >= 3 || finalRunnersAfter.length === 0) return [];
    if (!sameRunnersList(padEditChainsBase.runners, finalRunnersAfter)) {
      return [];
    }
    const outDelta = finalOutsAfter - padEditChainsBase.outs;
    const adjusted: LiveReportChainedPlay[] = [];
    for (const cp of padEditChainedPlays) {
      const cpOuts = Math.max(0, Math.min(3, cp.outsAfter + outDelta));
      adjusted.push({
        ...cp,
        outsAfter: cpOuts,
        runnersAfter:
          cpOuts >= 3 ? [] : normalizeRunnersList(cp.runnersAfter),
      });
      if (cpOuts >= 3) break;
    }
    return adjusted;
  }, [
    isPadEditMode,
    padEditChainedPlays,
    padEditChainsBase,
    finalOutsAfter,
    finalRunnersAfter,
  ]);

  const chainedEditRunsSum = useMemo(
    () => effectiveEditChains.reduce((s, cp) => s + (cp.runsScored || 0), 0),
    [effectiveEditChains]
  );
  const totalPreviewRunsScored = finalRunsScored + chainedEditRunsSum;

  const previewEntry: LiveReportPlayEntry | null =
    !readOnly && finalPlayText
      ? {
          id: "preview",
          entryType: "batter",
          battingOrder: displayedOrder,
          batterName: isMyAttack ? displayedBatterName : "",
          playText: finalPlayText,
          reactionText,
          outsAfter: finalOutsAfter,
          runnersAfter: finalRunnersAfter,
          runsScored: totalPreviewRunsScored,
          chainedPlays: effectiveEditChains,
          eventText: "",
        }
      : null;

  const previewLine = previewEntry
    ? formatSinglePlayEntryLine(previewEntry, isMyAttack, doc.showSurnameOnly)
    : "";

  const scoreboardSummary = useMemo(() => computeScoreboardSummary(doc), [doc]);

  const cloneEntryForEdit = (
    entry: LiveReportPlayEntry
  ): LiveReportPlayEntry => ({
    ...entry,
    runnersAfter: [...entry.runnersAfter],
    chainedPlays: entry.chainedPlays.map((cp) => ({
      ...cp,
      runnersAfter: [...cp.runnersAfter],
    })),
    ...(Array.isArray(entry.pitches) ? { pitches: [...entry.pitches] } : {}),
  });

  const cancelPadEditEntry = () => {
    setPadEditingEntryId(null);
    setPadEditSituOuts(null);
    setPadEditSituRunners(null);
    setPadEditChainedPlays([]);
    setPadEditChainsBase({ outs: 0, runners: [] });
    setEditingPendingPitchIdx(null);
    onChangePendingPitches([]);
    resetPadSelection();
  };

  const openFineTuneModal = (targetEntryId?: string) => {
    if (readOnly) return;
    const resolvedTargetId = targetEntryId ?? padEditingEntry?.id;
    const halfEntries = currentHalf?.entries ?? [];
    const matchedEntry = resolvedTargetId
      ? halfEntries.find((e) => e.id === resolvedTargetId) || null
      : halfEntries.length > 0
      ? halfEntries[halfEntries.length - 1] || null
      : null;

    setEditingRecordedEntry(
      matchedEntry ? cloneEntryForEdit(matchedEntry) : null
    );
    setEditingModalPitchIdx(null);
    setClearManualRunsOnEditSave(false);
    setSituDraftOuts(autoSituation.outs);
    setSituDraftRunners([...autoSituation.runners]);
    setSituDraftRuns(autoSituation.runs);
    setSituClearManualRuns(false);

    if (resolvedTargetId && matchedEntry) {
      setFineTuneTab("edit_recorded");
    } else if (
      selectedDirect !== null ||
      selectedBatted !== null ||
      hasCustomOverride
    ) {
      setFineTuneTab("new_atbat");
    } else if (matchedEntry) {
      setFineTuneTab("edit_recorded");
    } else {
      setFineTuneTab("situation");
    }
    setShowCustomOverride(true);
  };

  const startPadEditEntry = (targetEntryId: string) => {
    if (readOnly) return;
    const target = currentHalf?.entries.find((e) => e.id === targetEntryId);
    if (!target) return;

    // 交代・メモ行はテキスト編集モーダルで開く
    if (target.entryType !== "batter") {
      openFineTuneModal(target.id);
      return;
    }

    const preSitu = computeSituationBeforeEntry(currentHalf, target.id);
    const inferred = inferPadSelectionFromPlayEntry(
      target,
      preSitu.outs,
      preSitu.runners
    );

    setPadEditingEntryId(target.id);
    setPadEditOrder(target.battingOrder || 1);
    setPadEditBatterName(target.batterName || "");
    setPadEditBatterPlayerId(target.batterPlayerId ?? null);
    setPadEditSituOuts(null);
    setPadEditSituRunners(null);
    setPadEditChainedPlays(
      target.chainedPlays.map((cp) => ({
        ...cp,
        runnersAfter: [...cp.runnersAfter],
      }))
    );
    setPadEditChainsBase({
      outs: target.outsAfter,
      runners: [...target.runnersAfter],
    });

    setSelectedDirection(inferred.direction);
    setSelectedDirectionAnchor(inferred.directionAnchor);
    setSelectedDirect(inferred.directCode);
    setSelectedDirectVariant(inferred.directVariant);
    setSelectedDirectActiveChip(inferred.directActiveChip);
    setSelectedBatted(inferred.battedCode);
    setSelectedBattedVariant(inferred.battedVariant);
    setSelectedBattedActiveChip(inferred.battedActiveChip);
    setSelectedCandidateIdx(inferred.candidateIdx);
    setReactionText(target.reactionText || "");
    setShowReactionTray(Boolean((target.reactionText || "").trim()));
    setCustomPlayText(inferred.customPlayText);
    setCustomOutsAfter(inferred.customOutsAfter);
    setCustomRunnersAfter(inferred.customRunnersAfter);
    setCustomRunsScored(inferred.customRunsScored);

    setEditingPendingPitchIdx(null);
    onChangePendingPitches(extractEditablePendingPitches(target));
    setMonitorMode("inning");
    setShowCustomOverride(false);
  };

  // 経過タブなど外部からのパッド再入力リクエストをアクティブ回一致時に起動
  useEffect(() => {
    if (!externalPadEditRequest || readOnly) return;
    if (
      doc.activeInning === externalPadEditRequest.inning &&
      doc.activeIsBottom === externalPadEditRequest.isBottom
    ) {
      startPadEditEntry(externalPadEditRequest.entryId);
      onConsumeExternalPadEditRequest?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    externalPadEditRequest,
    doc.activeInning,
    doc.activeIsBottom,
    readOnly,
  ]);

  const handleSaveFineTunedRecordedEntry = () => {
    if (readOnly || !editingRecordedEntry) return;
    const targetEntry = editingRecordedEntry;
    const shouldClearRunsOverride = clearManualRunsOnEditSave;

    onChangeDoc((prev) => ({
      ...prev,
      halfInnings: prev.halfInnings.map((h) => {
        if (
          h.inning !== prev.activeInning ||
          h.isBottom !== prev.activeIsBottom
        ) {
          return h;
        }
        return replaceHalfInningPlayEntry(h, targetEntry.id, targetEntry, {
          clearManualRuns: shouldClearRunsOverride,
          cascadeSubsequent: true,
        });
      }),
    }));

    if (padEditingEntryId === targetEntry.id) {
      cancelPadEditEntry();
    }
    setShowCustomOverride(false);
    setEditingRecordedEntry(null);
    toast.success("記録の微調整を反映しました");
  };

  const handleDeleteRecordedEntryById = (targetId: string) => {
    if (readOnly) return;
    const targetEntry = currentHalf?.entries.find((e) => e.id === targetId);
    if (!targetEntry) return;
    const wasLastBatter =
      currentHalf &&
      currentHalf.entries.length > 0 &&
      currentHalf.entries[currentHalf.entries.length - 1]?.id === targetId &&
      targetEntry.entryType === "batter";
    const restoreOrder = targetEntry.battingOrder;

    onChangeDoc((prev) => ({
      ...prev,
      halfInnings: prev.halfInnings
        .map((h) => {
          if (
            h.inning !== prev.activeInning ||
            h.isBottom !== prev.activeIsBottom
          ) {
            return h;
          }
          const nextEntries = h.entries.filter((e) => e.id !== targetId);
          return {
            ...h,
            entries: nextEntries,
            manualRunsOverride: reconcileHalfInningManualRuns(
              h,
              nextEntries,
              "append_or_remove"
            ),
            manualOutsOverride: null,
            manualRunnersOverride: null,
          };
        })
        .filter((h) => h.entries.length > 0 || h.manualRunsOverride !== null),
      ...(wasLastBatter
        ? {
            nextMyOrder: isMyAttack ? restoreOrder : prev.nextMyOrder,
            nextOpponentOrder: !isMyAttack
              ? restoreOrder
              : prev.nextOpponentOrder,
          }
        : {}),
    }));

    if (padEditingEntryId === targetId) {
      cancelPadEditEntry();
    }
    setShowCustomOverride(false);
    setEditingRecordedEntry(null);
    toast.success("記録行を削除しました");
  };

  const handleDeleteFineTunedRecordedEntry = () => {
    if (readOnly || !editingRecordedEntry) return;
    handleDeleteRecordedEntryById(editingRecordedEntry.id);
  };

  const handleApplySituationFineTune = () => {
    if (readOnly) return;
    const entryRunsSum = sumHalfInningEntryRuns(currentHalf?.entries ?? []);
    const hasEntries = (currentHalf?.entries.length ?? 0) > 0;
    const resolvedManualRuns = situClearManualRuns
      ? null
      : hasEntries && situDraftRuns === entryRunsSum
      ? null
      : !hasEntries && situDraftRuns === 0 && currentHalf?.manualRunsOverride == null
      ? null
      : Math.max(0, Math.round(situDraftRuns));

    updateCurrentHalfSituation({
      outs: situDraftOuts,
      runners: situDraftOuts >= 3 ? [] : situDraftRunners,
      manualRunsOverride: resolvedManualRuns,
    });
    setShowCustomOverride(false);
    toast.success("状況・得点の微調整を反映しました");
  };

  const handleStepHalfInning = (delta: -1 | 1) => {
    if (readOnly) {
      if (!onChangeViewerHalfOverride) return;
      if (delta === 1) {
        const next = !viewedIsBottom
          ? { inning: viewedInning, isBottom: true }
          : { inning: viewedInning + 1, isBottom: false };
        if (
          next.inning === doc.activeInning &&
          next.isBottom === doc.activeIsBottom
        ) {
          onChangeViewerHalfOverride(null);
        } else {
          onChangeViewerHalfOverride(next);
        }
        return;
      }
      if (viewedIsBottom) {
        const prev = { inning: viewedInning, isBottom: false };
        onChangeViewerHalfOverride(
          prev.inning === doc.activeInning &&
            prev.isBottom === doc.activeIsBottom
            ? null
            : prev
        );
      } else if (viewedInning > 1) {
        const prev = { inning: viewedInning - 1, isBottom: true };
        onChangeViewerHalfOverride(
          prev.inning === doc.activeInning &&
            prev.isBottom === doc.activeIsBottom
            ? null
            : prev
        );
      }
      return;
    }

    onChangeDoc((prev) => {
      if (delta === 1) {
        if (!prev.activeIsBottom) {
          return { ...prev, activeIsBottom: true };
        }
        return {
          ...prev,
          activeInning: prev.activeInning + 1,
          activeIsBottom: false,
        };
      }
      if (prev.activeIsBottom) {
        return { ...prev, activeIsBottom: false };
      }
      if (prev.activeInning > 1) {
        return {
          ...prev,
          activeInning: prev.activeInning - 1,
          activeIsBottom: true,
        };
      }
      return prev;
    });
  };

  const handleShiftOrder = (delta: -1 | 1) => {
    if (readOnly) return;
    if (isPadEditMode) {
      const limit = isMyAttack
        ? Math.max(9, doc.lineup.length)
        : Math.max(9, doc.opponentBatterCount || 9);
      const nextOrder = ((padEditOrder - 1 + delta + limit) % limit) + 1;
      if (isMyAttack) {
        const prevSlot = activeLineup.find((s) => s.order === padEditOrder);
        const nextSlot = activeLineup.find((s) => s.order === nextOrder);
        if (
          !padEditBatterName.trim() ||
          padEditBatterName === (prevSlot?.playerName || "")
        ) {
          setPadEditBatterName(nextSlot?.playerName || "");
          setPadEditBatterPlayerId(nextSlot?.playerId || null);
        }
      }
      setPadEditOrder(nextOrder);
      return;
    }

    onChangeDoc((prev) => {
      if (isMyAttack) {
        const limit = Math.max(9, prev.lineup.length);
        const next = ((prev.nextMyOrder - 1 + delta + limit) % limit) + 1;
        return { ...prev, nextMyOrder: next };
      }
      const oppLimit = Math.max(9, prev.opponentBatterCount || 9);
      const next =
        ((prev.nextOpponentOrder - 1 + delta + oppLimit) % oppLimit) + 1;
      return { ...prev, nextOpponentOrder: next };
    });
  };

  const pendingBallStrikeCount = useMemo(
    () => computeLiveReportBallStrikeCount(pendingPitches),
    [pendingPitches]
  );

  const hasExistingPitchesExcludingEdit = useMemo(
    () =>
      doc.halfInnings.some((h) =>
        h.entries.some(
          (e) =>
            e.id !== padEditingEntry?.id &&
            ((Array.isArray(e.pitches) && e.pitches.length > 0) ||
              (typeof e.pitchCount === "number" && e.pitchCount > 0))
        )
      ) ||
      Object.values(doc.pitcherPitchAdjustments || {}).some(
        (v) => typeof v === "number" && v !== 0
      ),
    [doc.halfInnings, doc.pitcherPitchAdjustments, padEditingEntry?.id]
  );

  const editingEntryRecordedPitches = padEditingEntry
    ? typeof padEditingEntry.pitchCount === "number" &&
      padEditingEntry.pitchCount > 0
      ? padEditingEntry.pitchCount
      : countOfficialLiveReportPitches(padEditingEntry.pitches)
    : 0;

  const isPitchPreviewTracking =
    pendingPitches.length > 0 ||
    (isPadEditMode && editingEntryRecordedPitches > 0) ||
    hasExistingPitchesExcludingEdit;

  const projectedAttachedPitches = useMemo<LiveReportPitchType[] | null>(() => {
    if (!finalPlayText || !isPitchPreviewTracking) return null;
    return (
      buildAttachedPitchesForAtBat({
        pendingPitches,
        isPitchTrackingActive: true,
        selectedDirect,
        selectedBatted,
        selectedBattedVariant,
        selectedDirectVariant,
        finalPlayText,
      }) ?? null
    );
  }, [
    finalPlayText,
    isPitchPreviewTracking,
    pendingPitches,
    selectedDirect,
    selectedBatted,
    selectedBattedVariant,
    selectedDirectVariant,
  ]);

  const projectedTerminalPitch: LiveReportPitchType | null =
    projectedAttachedPitches &&
    projectedAttachedPitches.length > pendingPitches.length
      ? projectedAttachedPitches[projectedAttachedPitches.length - 1] ?? null
      : null;

  const numberedPendingPitches = useMemo(() => {
    let num = 0;
    return pendingPitches.map((pitch, idx) => {
      const isPickoff = isLiveReportPickoffEvent(pitch);
      if (!isPickoff) num += 1;
      return {
        pitch,
        idx,
        pitchNum: isPickoff ? null : num,
        isPickoff,
      };
    });
  }, [pendingPitches]);

  const hasPadPitchEdits = useMemo(() => {
    if (!isPadEditMode || !padEditingEntry) return false;
    const orig = padEditingEntry.pitches || [];
    if (orig.length === 0) {
      return pendingPitches.length > 0;
    }
    const next = projectedAttachedPitches ?? pendingPitches;
    if (orig.length !== next.length) return true;
    for (let i = 0; i < orig.length; i += 1) {
      if (orig[i] !== next[i]) return true;
    }
    return false;
  }, [isPadEditMode, padEditingEntry, pendingPitches, projectedAttachedPitches]);

  const projectedEditPitchCount = useMemo(() => {
    if (!isPadEditMode) return 0;
    const isTracking =
      pendingPitches.length > 0 ||
      editingEntryRecordedPitches > 0 ||
      hasExistingPitchesExcludingEdit;
    if (!isTracking) return 0;
    if (!finalPlayText) return pendingBallStrikeCount.officialPitchCount;
    return projectedAttachedPitches
      ? countOfficialLiveReportPitches(projectedAttachedPitches)
      : pendingBallStrikeCount.officialPitchCount;
  }, [
    isPadEditMode,
    pendingPitches.length,
    pendingBallStrikeCount.officialPitchCount,
    editingEntryRecordedPitches,
    hasExistingPitchesExcludingEdit,
    finalPlayText,
    projectedAttachedPitches,
  ]);

  const editPitchDelta = isPadEditMode
    ? projectedEditPitchCount - editingEntryRecordedPitches
    : 0;

  const liveMyPitcherTotal = isPadEditMode
    ? Math.max(
        0,
        pitchSummary.activeMyPitcherPitches + (!isMyAttack ? editPitchDelta : 0)
      )
    : pitchSummary.activeMyPitcherPitches +
      (!isMyAttack ? pendingBallStrikeCount.officialPitchCount : 0);
  const liveOpponentPitchTotal = isPadEditMode
    ? Math.max(
        0,
        pitchSummary.opponentTotalPitches + (isMyAttack ? editPitchDelta : 0)
      )
    : pitchSummary.opponentTotalPitches +
      (isMyAttack ? pendingBallStrikeCount.officialPitchCount : 0);

  // 野球規則に準拠した投球カウント上限（誤入力防止）
  // - 打席中に保持できるのは最大 B3・S2 まで（4球目ボール＝四球、3ストライク目＝三振は「結果」側で確定する）
  // - 2ストライク後の通常ファウルはカウント不変で何球でも追加可能
  // - 2ストライク後のバントファウルは公認野球規則 5.09(a)(4) によりスリーバント失敗（三振）を自動選択する
  // - 牽制球は該当塁に走者がいる場合のみ入力可能で、正式球数・B/S カウントには加算しない
  const isBallCountFull = pendingBallStrikeCount.balls >= 3;
  const isStrikeCountFull = pendingBallStrikeCount.strikes >= 2;

  const handleAppendPendingPitch = (
    pitchType:
      | "ball"
      | "strike"
      | "swinging_strike"
      | "bunt_swinging"
      | "foul"
      | "bunt_foul"
      | "pickoff_1b"
      | "pickoff_2b"
      | "pickoff_3b",
    fromExplicitFlick = false
  ) => {
    if (readOnly) return;
    if (pitchType === "ball") {
      if (isBallCountFull) {
        // 3ボールからの4球目は四球。結果ボタンを自動選択し、終端の1球は確定時に自動付与される
        selectDirectOutcome("walk", null, null, true);
        toast.info("4球目のボール → 「四球」を選択しました");
        return;
      }
      onChangePendingPitches((prev) => [...prev, "ball"]);
      return;
    }

    if (
      pitchType === "strike" ||
      pitchType === "swinging_strike" ||
      pitchType === "bunt_swinging"
    ) {
      if (isStrikeCountFull) {
        if (!fromExplicitFlick) {
          toast.info(
            "2ストライクです。3球目のストライクは「空三振・見逃三振・振逃」または長押しから選んでください"
          );
          return;
        }
        if (pitchType === "strike") {
          selectDirectOutcome("strikeout_look", null, null, true);
          toast.info("3球目の見逃し → 「見三振」を選択しました");
        } else {
          selectDirectOutcome("strikeout_swing", null, null, true);
          toast.info(
            pitchType === "bunt_swinging"
              ? "2ストライク後のバント空振り → 「空三振」を選択しました"
              : "3球目の空振り → 「空三振」を選択しました"
          );
        }
        return;
      }
      onChangePendingPitches((prev) => [...prev, pitchType]);
      return;
    }

    if (pitchType === "foul") {
      onChangePendingPitches((prev) => [...prev, "foul"]);
      return;
    }

    if (pitchType === "bunt_foul") {
      if (isStrikeCountFull) {
        selectDirectOutcome("strikeout_swing", "so_three_bunt", "3バント", true);
        toast.info(
          "2ストライク後のバントファウル → 「スリーバント失敗」を選択しました"
        );
        return;
      }
      onChangePendingPitches((prev) => [...prev, "bunt_foul"]);
      return;
    }

    const targetBase: LiveReportBaseNum =
      pitchType === "pickoff_1b" ? 1 : pitchType === "pickoff_2b" ? 2 : 3;
    if (!effectiveRunnersBefore.includes(targetBase)) {
      toast.info(`${targetBase}塁に走者がいないため牽制を記録できません`);
      return;
    }
    onChangePendingPitches((prev) => [...prev, pitchType]);
  };

  const handleReplacePendingPitch = (
    idx: number,
    nextType: LiveReportPitchType
  ) => {
    if (readOnly) return;
    const res = validatePendingPitchReplacement(
      pendingPitches,
      idx,
      nextType,
      effectiveRunnersBefore
    );
    if (!res.ok) {
      toast.info(res.reason);
      return;
    }
    onChangePendingPitches(res.nextPitches);
    setEditingPendingPitchIdx(null);
  };

  const handleDeletePendingPitch = (idx: number) => {
    if (readOnly) return;
    onChangePendingPitches((prev) => prev.filter((_, i) => i !== idx));
    setEditingPendingPitchIdx(null);
  };

  const handleClearPendingPitches = () => {
    if (readOnly) return;
    onChangePendingPitches([]);
    setEditingPendingPitchIdx(null);
  };

  const handleQuickSwitchPitchRule = (target: 70 | 100 | "none") => {
    if (readOnly) return;
    onChangeDoc((prev) => ({
      ...prev,
      pitchLimitOverride: prev.pitchLimitOverride === target ? null : target,
    }));
  };

  const handleRecordAtBat = () => {
    if (readOnly || !finalPlayText) return;

    // 確定の手応え（画面を見なくても入力できたと分かる軽い振動。得点・3アウト時は2回）
    try {
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate(
          totalPreviewRunsScored > 0 || finalOutsAfter >= 3 ? [18, 60, 18] : 15
        );
      }
    } catch {
      // Vibration API 非対応・ブロック時は無視
    }

    const isPitchTrackingActive =
      pendingPitches.length > 0 ||
      editingEntryRecordedPitches > 0 ||
      hasExistingPitchesExcludingEdit;

    const attachedPitches = buildAttachedPitchesForAtBat({
      pendingPitches,
      isPitchTrackingActive,
      selectedDirect,
      selectedBatted,
      selectedBattedVariant,
      selectedDirectVariant,
      finalPlayText,
    });

    // ① 記録済み行のパッド再入力・修正モード確定
    if (isPadEditMode && padEditingEntry) {
      const targetId = padEditingEntry.id;
      const updatedEntry: LiveReportPlayEntry = {
        ...padEditingEntry,
        entryType: "batter",
        battingOrder: padEditOrder,
        batterName: isMyAttack ? padEditBatterName.trim() : "",
        batterPlayerId: isMyAttack ? padEditBatterPlayerId : null,
        resultCode: selectedDirect || selectedBatted || undefined,
        battedDirection: selectedDirection || undefined,
        rbi: finalRunsScored > 0 ? finalRunsScored : undefined,
        playText: finalPlayText,
        reactionText: reactionText.trim(),
        outsAfter: finalOutsAfter,
        runnersAfter: finalRunnersAfter,
        runsScored: totalPreviewRunsScored,
        chainedPlays: effectiveEditChains,
        eventText: "",
        ...(attachedPitches !== undefined
          ? {
              pitches: attachedPitches,
              pitchCount: countOfficialLiveReportPitches(attachedPitches),
              ...(!isMyAttack
                ? {
                    pitcherPlayerId:
                      padEditingEntry.pitcherPlayerId !== undefined
                        ? padEditingEntry.pitcherPlayerId
                        : pitchSummary.activeMyPitcherId,
                    pitcherName:
                      padEditingEntry.pitcherName ||
                      pitchSummary.activeMyPitcherName,
                  }
                : {}),
            }
          : {
              pitches: undefined,
              pitchCount: undefined,
            }),
      };

      onChangeDoc((prev) => ({
        ...prev,
        halfInnings: prev.halfInnings.map((h) => {
          if (
            h.inning !== prev.activeInning ||
            h.isBottom !== prev.activeIsBottom
          ) {
            return h;
          }
          return replaceHalfInningPlayEntry(h, targetId, updatedEntry, {
            cascadeSubsequent: true,
          });
        }),
      }));

      setShowCustomOverride(false);
      cancelPadEditEntry();
      toast.success("記録行を更新しました");
      return;
    }

    // ② 新規打席の記録確定
    const newEntry: LiveReportPlayEntry = {
      id: `ab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      entryType: "batter",
      battingOrder: currentOrder,
      batterName: isMyAttack ? activeBatterSlot?.playerName || "" : "",
      batterPlayerId: isMyAttack ? activeBatterSlot?.playerId || null : null,
      resultCode: selectedDirect || selectedBatted || undefined,
      battedDirection: selectedDirection || undefined,
      rbi: finalRunsScored > 0 ? finalRunsScored : undefined,
      playText: finalPlayText,
      reactionText: reactionText.trim(),
      outsAfter: finalOutsAfter,
      runnersAfter: finalRunnersAfter,
      runsScored: finalRunsScored,
      chainedPlays: [],
      eventText: "",
      ...(attachedPitches !== undefined
        ? {
            pitches: attachedPitches,
            pitchCount: countOfficialLiveReportPitches(attachedPitches),
            ...(!isMyAttack
              ? {
                  pitcherPlayerId: pitchSummary.activeMyPitcherId,
                  pitcherName: pitchSummary.activeMyPitcherName,
                }
              : {}),
          }
        : {}),
    };

    onChangeDoc((prev) => {
      const halves = [...prev.halfInnings];
      const idx = halves.findIndex(
        (h) =>
          h.inning === prev.activeInning && h.isBottom === prev.activeIsBottom
      );
      if (idx >= 0) {
        const prevHalf = halves[idx]!;
        const nextEntries = [...prevHalf.entries, newEntry];
        halves[idx] = {
          ...prevHalf,
          entries: nextEntries,
          manualRunsOverride: reconcileHalfInningManualRuns(
            prevHalf,
            nextEntries,
            "append_or_remove"
          ),
          manualOutsOverride: null,
          manualRunnersOverride: null,
        };
      } else {
        const created: LiveReportHalfInning = {
          inning: prev.activeInning,
          isBottom: prev.activeIsBottom,
          entries: [newEntry],
          manualRunsOverride: null,
        };
        halves.push(created);
      }

      const limitMy = Math.max(9, prev.lineup.length);
      const limitOpp = Math.max(9, prev.opponentBatterCount || 9);
      return {
        ...prev,
        halfInnings: halves,
        nextMyOrder: isMyAttack
          ? (prev.nextMyOrder % limitMy) + 1
          : prev.nextMyOrder,
        nextOpponentOrder: !isMyAttack
          ? (prev.nextOpponentOrder % limitOpp) + 1
          : prev.nextOpponentOrder,
      };
    });

    setIsUndoArmed(false);
    if (lastUndoToastIdRef.current !== null) {
      toast.dismiss(lastUndoToastIdRef.current);
      lastUndoToastIdRef.current = null;
    }
    setEditingPendingPitchIdx(null);
    onChangePendingPitches([]);
    setShowCustomOverride(false);
    resetPadSelection();
  };

  const handleUndoLastEntry = () => {
    if (readOnly || !currentHalf || currentHalf.entries.length === 0) return;

    if (!isUndoArmed) {
      setIsUndoArmed(true);
      if (
        typeof navigator !== "undefined" &&
        typeof navigator.vibrate === "function"
      ) {
        try {
          navigator.vibrate(10);
        } catch {
          // ignore vibrate errors
        }
      }
      return;
    }

    setIsUndoArmed(false);
    const undoResult = undoLastEntryInActiveHalf(doc);
    if (!undoResult) return;

    const { snapshot } = undoResult;
    const summary = formatUndoEntryBriefLabel(
      snapshot.removedEntry,
      isMyAttack,
      doc.showSurnameOnly
    );

    onChangeDoc((prev) => {
      const applied = undoLastEntryInActiveHalf(prev);
      if (
        !applied ||
        applied.snapshot.removedEntry.id !== snapshot.removedEntry.id
      ) {
        return prev;
      }
      return applied.nextDoc;
    });

    if (
      typeof navigator !== "undefined" &&
      typeof navigator.vibrate === "function"
    ) {
      try {
        navigator.vibrate([16, 28, 16]);
      } catch {
        // ignore vibrate errors
      }
    }

    if (lastUndoToastIdRef.current !== null) {
      toast.dismiss(lastUndoToastIdRef.current);
      lastUndoToastIdRef.current = null;
    }

    const undoContextKey = activeContextKey;
    let restoredOnce = false;

    const toastId = toast(`「${summary}」を取り消しました`, {
      duration: 6000,
      action: {
        label: "復元",
        onClick: () => {
          if (restoredOnce) return;
          if (
            readOnlyRef.current ||
            activeContextKeyRef.current !== undoContextKey
          ) {
            toast.info("画面が切り替わったため復元できませんでした");
            return;
          }
          const restoredCheck = restoreUndoneEntryInDoc(
            latestDocRef.current,
            snapshot
          );
          if (!restoredCheck) {
            toast.info("他の変更が行われたため復元できませんでした");
            return;
          }
          restoredOnce = true;
          onChangeDoc((prev) => restoreUndoneEntryInDoc(prev, snapshot) ?? prev);
          if (lastUndoToastIdRef.current === toastId) {
            lastUndoToastIdRef.current = null;
          }
          toast.success(`「${summary}」を復元しました`);
        },
      },
    });
    lastUndoToastIdRef.current = toastId;
  };

  // 現在打者のクイック設定モーダルを開く
  const openBatterQuickModal = () => {
    if (readOnly || !isMyAttack) return;
    if (isPadEditMode) {
      setQuickBatterPlayerId(padEditBatterPlayerId || "");
      setQuickBatterName(padEditBatterName);
      setQuickBatterPos(
        normalizeReportPositionCode(displayedBatterSlot?.position || "打")
      );
      setIsBatterQuickModalOpen(true);
      return;
    }
    setQuickBatterPlayerId(activeBatterSlot?.playerId || "");
    setQuickBatterName(activeBatterSlot?.playerName || "");
    setQuickBatterPos(
      normalizeReportPositionCode(activeBatterSlot?.position || "打")
    );
    setIsBatterQuickModalOpen(true);
  };

  const handleSaveQuickBatter = () => {
    if (readOnly) return;
    const trimmedName = quickBatterName.trim();
    const normPos = normalizeReportPositionCode(quickBatterPos || "打");
    const matchedRoster = quickBatterPlayerId
      ? rosterPlayers.find((rp) => rp.id === quickBatterPlayerId)
      : undefined;

    if (isPadEditMode) {
      setPadEditBatterName(trimmedName);
      setPadEditBatterPlayerId(quickBatterPlayerId || null);
      // 該当打順枠が未設定のときのみラインナップ枠にも初期補完する（設定済みスタメンの意図せぬ上書きを防止）
      onChangeDoc((prev) => {
        const targetSlot = prev.lineup.find((s) => s.order === padEditOrder);
        if (
          !targetSlot ||
          targetSlot.playerId ||
          targetSlot.playerName.trim() ||
          targetSlot.substitutions.length > 0
        ) {
          return prev;
        }
        return {
          ...prev,
          lineup: prev.lineup.map((s) =>
            s.order === padEditOrder
              ? {
                  ...s,
                  playerName: trimmedName,
                  position: normPos,
                  playerId: quickBatterPlayerId || null,
                  ...(matchedRoster?.uniformNumber
                    ? { uniformNumber: matchedRoster.uniformNumber }
                    : {}),
                }
              : s
          ),
        };
      });
      setIsBatterQuickModalOpen(false);
      return;
    }

    onChangeDoc((prev) => ({
      ...prev,
      lineup: prev.lineup.map((s) => {
        if (s.order !== currentOrder) return s;
        if (s.substitutions.length > 0) {
          const nextSubs = [...s.substitutions];
          const lastIdx = nextSubs.length - 1;
          nextSubs[lastIdx] = {
            ...nextSubs[lastIdx],
            newName: trimmedName,
            newPosition: normPos,
            playerId: quickBatterPlayerId || null,
          };
          return { ...s, substitutions: nextSubs };
        }
        return {
          ...s,
          playerName: trimmedName,
          position: normPos,
          playerId: quickBatterPlayerId || null,
          ...(matchedRoster?.uniformNumber
            ? { uniformNumber: matchedRoster.uniformNumber }
            : !quickBatterPlayerId
            ? { uniformNumber: undefined }
            : {}),
        };
      }),
    }));
    setIsBatterQuickModalOpen(false);
  };

  // 直前打席への走塁追記モーダルを開く
  const lastBatterEntry = useMemo(() => {
    if (!currentHalf) return null;
    for (let i = currentHalf.entries.length - 1; i >= 0; i--) {
      if (currentHalf.entries[i].entryType === "batter") {
        return currentHalf.entries[i];
      }
    }
    return null;
  }, [currentHalf]);

  const padStartOuts = effectiveOutsBefore >= 3 ? 0 : effectiveOutsBefore;
  const padHas1 = effectiveRunnersBefore.includes(1);
  const padHas2 = effectiveRunnersBefore.includes(2);
  const padHas3 = effectiveRunnersBefore.includes(3);
  const padRunnerCount = effectiveRunnersBefore.length;

  const isBattedOutcomeDisabled = (code: BattedOutcomeCode): boolean => {
    if (code === "double_play") {
      return padStartOuts >= 2 || padRunnerCount === 0;
    }
    if (code === "sac_bunt") {
      return padStartOuts >= 2 || padRunnerCount === 0;
    }
    if (code === "sac_fly") {
      return padStartOuts >= 2 || !padHas3;
    }
    if (code === "fc") {
      return padRunnerCount === 0;
    }
    return false;
  };

  const isDropped3rdDisabled = padStartOuts < 2 && padHas1;

  const isDirectOutcomeDisabled = (code: DirectOutcomeCode): boolean => {
    // 野球規則 5.05(a)(2): 無死または一死で一塁走者ありのときは振り逃げ不可（自動的に三振アウト）
    if (code === "dropped_3rd_out" || code === "dropped_3rd_safe") {
      return isDropped3rdDisabled;
    }
    return false;
  };

  const getDirectFlickOptionsForSituation = (
    code: DirectOutcomeCode
  ): ReadonlyArray<FlickSubOption<DirectFlickPayload>> => {
    if (code === "strikeout_swing") {
      return [
        {
          id: "so_std",
          label: "空振り三振",
          value: { code: "strikeout_swing", variant: null },
        },
        {
          id: "so_dts_safe",
          label: "振逃セーフ",
          badge: "振逃",
          sublabel: isDropped3rdDisabled
            ? "無死/1死1塁は不可 (規則5.05)"
            : "第3S後逸で1塁へ出塁",
          shortActiveLabel: "振逃生",
          disabled: isDropped3rdDisabled,
          value: { code: "dropped_3rd_safe", variant: null, activeChip: "振逃生" },
        },
        {
          id: "so_dts_out",
          label: "振逃アウト",
          badge: "振逃死",
          sublabel: isDropped3rdDisabled
            ? "無死/1死1塁は不可 (規則5.05)"
            : "第3S後逸→送球アウト",
          shortActiveLabel: "振逃死",
          disabled: isDropped3rdDisabled,
          value: { code: "dropped_3rd_out", variant: null, activeChip: "振逃死" },
        },
        {
          id: "so_dts_wp",
          label: "暴投振逃セーフ",
          badge: "暴投",
          shortActiveLabel: "暴投振逃",
          disabled: isDropped3rdDisabled,
          value: {
            code: "dropped_3rd_safe",
            variant: "dts_wp_safe",
            activeChip: "暴投振逃",
          },
        },
        {
          id: "so_3bunt",
          label: "スリーバント失敗",
          sublabel: "2ストライク後のバントファウル（三振）",
          shortActiveLabel: "3バント",
          value: {
            code: "strikeout_swing",
            variant: "so_three_bunt",
            activeChip: "3バント",
          },
        },
        {
          id: "so_tip",
          label: "ファウルチップ三振",
          shortActiveLabel: "チップ三振",
          value: {
            code: "strikeout_swing",
            variant: "so_foul_tip",
            activeChip: "チップ三振",
          },
        },
      ];
    }
    if (code === "strikeout_look") {
      return [
        {
          id: "kl_std",
          label: "見逃し三振",
          value: { code: "strikeout_look", variant: null },
        },
        {
          id: "kl_dts_safe",
          label: "見逃し振逃セーフ",
          badge: "振逃",
          sublabel: isDropped3rdDisabled
            ? "無死/1死1塁は不可 (規則5.05)"
            : "第3S後逸で1塁へ出塁",
          shortActiveLabel: "振逃生",
          disabled: isDropped3rdDisabled,
          value: { code: "dropped_3rd_safe", variant: null, activeChip: "振逃生" },
        },
        {
          id: "kl_dts_out",
          label: "見逃し振逃アウト",
          badge: "振逃死",
          sublabel: isDropped3rdDisabled
            ? "無死/1死1塁は不可 (規則5.05)"
            : "第3S後逸→送球アウト",
          shortActiveLabel: "振逃死",
          disabled: isDropped3rdDisabled,
          value: { code: "dropped_3rd_out", variant: null, activeChip: "振逃死" },
        },
      ];
    }
    if (code === "walk") {
      return WALK_FLICK_OPTIONS;
    }
    return [];
  };

  const getBattedFlickOptionsForSituation = (
    code: BattedOutcomeCode
  ): ReadonlyArray<FlickSubOption<BattedFlickPayload>> => {
    const raw = BATTED_FLICK_OPTIONS[code] || [];
    if (raw.length === 0) return raw;
    return raw.map((opt) => {
      const optCode = opt.value.code;
      const v = opt.value.variant;
      let optDisabled = Boolean(opt.disabled);
      if (v === "ground_force_2b" && !padHas1) optDisabled = true;
      if (v === "ground_force_home" && !padHas3) optDisabled = true;
      if (v === "infield_fly" && (padStartOuts >= 2 || !(padHas1 && padHas2))) {
        optDisabled = true;
      }
      if (optCode === "sac_fly" && (padStartOuts >= 2 || !padHas3)) {
        optDisabled = true;
      }
      if (
        optCode === "double_play" &&
        (padStartOuts >= 2 || padRunnerCount === 0)
      ) {
        optDisabled = true;
      }
      if (optCode === "fc" && padRunnerCount === 0) {
        optDisabled = true;
      }
      if (
        (v === "squeeze_score" ||
          v === "safety_squeeze" ||
          v === "squeeze_fail_out") &&
        !padHas3
      ) {
        optDisabled = true;
      }
      if (v === "fc_home_safe" && !padHas3) optDisabled = true;
      return optDisabled === Boolean(opt.disabled)
        ? opt
        : { ...opt, disabled: optDisabled };
    });
  };

  const editPostPlayState = useMemo(() => {
    if (!isPadEditMode) {
      return {
        outs: effectiveOutsBefore,
        runners: effectiveRunnersBefore,
      };
    }
    if (effectiveEditChains.length > 0) {
      const lastCp = effectiveEditChains[effectiveEditChains.length - 1]!;
      return {
        outs: lastCp.outsAfter,
        runners: lastCp.runnersAfter,
      };
    }
    return {
      outs: finalOutsAfter,
      runners: finalRunnersAfter,
    };
  }, [
    isPadEditMode,
    effectiveOutsBefore,
    effectiveRunnersBefore,
    effectiveEditChains,
    finalOutsAfter,
    finalRunnersAfter,
  ]);

  const brOutsBefore = isPadEditMode
    ? editPostPlayState.outs
    : effectiveOutsBefore;
  const brRunnersBefore = isPadEditMode
    ? editPostPlayState.runners
    : effectiveRunnersBefore;

  const quickBaserunningOptions = useMemo<
    ReadonlyArray<FlickSubOption<QuickBaserunningCode>>
  >(() => {
    const bHas1 = brRunnersBefore.includes(1);
    const bHas2 = brRunnersBefore.includes(2);
    const bHas3 = brRunnersBefore.includes(3);
    const bCount = brRunnersBefore.length;
    const noRunnersOrThreeOuts = brOutsBefore >= 3 || bCount === 0;
    return QUICK_BASERUNNING_OPTIONS.map((opt) => {
      let optDisabled = noRunnersOrThreeOuts;
      if (opt.value === "double_steal" && bCount < 2) {
        optDisabled = true;
      } else if (opt.value === "steal_2b" && (!bHas1 || bHas2)) {
        optDisabled = true;
      } else if (opt.value === "steal_3b" && (!bHas2 || bHas3)) {
        optDisabled = true;
      } else if (opt.value === "home_steal" && !bHas3) {
        optDisabled = true;
      }
      return optDisabled ? { ...opt, disabled: true } : opt;
    });
  }, [brOutsBefore, brRunnersBefore]);

  useEffect(() => {
    if (selectedBatted && isBattedOutcomeDisabled(selectedBatted)) {
      setSelectedBatted(null);
      setSelectedBattedVariant(null);
      setSelectedBattedActiveChip(null);
    } else if (
      selectedBatted === "flyout" &&
      selectedBattedVariant === "infield_fly" &&
      (padStartOuts >= 2 || !(padHas1 && padHas2))
    ) {
      setSelectedBattedVariant(null);
      setSelectedBattedActiveChip(null);
    }
    if (selectedDirect && isDirectOutcomeDisabled(selectedDirect)) {
      setSelectedDirect(null);
      setSelectedDirectVariant(null);
      setSelectedDirectActiveChip(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [padStartOuts, padRunnerCount, padHas1, padHas2, padHas3]);

  const handleQuickBaserunningFlick = (code: QuickBaserunningCode) => {
    if (readOnly) return;
    if (brOutsBefore >= 3 || brRunnersBefore.length === 0) return;
    const sim = simulateQuickBaserunningPlay(
      code,
      brOutsBefore,
      brRunnersBefore
    );
    if (!sim.playText) return;

    if (isPadEditMode) {
      const nextChains: LiveReportChainedPlay[] = [
        ...effectiveEditChains,
        {
          id: `cp-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          playText: sim.playText,
          outsAfter: sim.outsAfter,
          runnersAfter: sim.outsAfter >= 3 ? [] : sim.runnersAfter,
          runsScored: sim.runsScored,
        },
      ];
      setPadEditChainsBase({
        outs: finalOutsAfter,
        runners: [...finalRunnersAfter],
      });
      setPadEditChainedPlays(nextChains);
      setQuickBrFeedback(`🏃‍♂️「${sim.playText}」を修正行へ追加しました`);
      setTimeout(() => {
        setQuickBrFeedback((cur) =>
          cur === `🏃‍♂️「${sim.playText}」を修正行へ追加しました` ? null : cur
        );
      }, 2200);
      return;
    }

    if (lastBatterEntry) {
      onChangeDoc((prev) => {
        const halves = prev.halfInnings.map((h) => {
          if (
            h.inning !== prev.activeInning ||
            h.isBottom !== prev.activeIsBottom
          ) {
            return h;
          }
          const entries = h.entries.map((e) => {
            if (e.id !== lastBatterEntry.id) return e;
            return {
              ...e,
              runsScored: e.runsScored + sim.runsScored,
              chainedPlays: [
                ...e.chainedPlays,
                {
                  id: `cp-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                  playText: sim.playText,
                  outsAfter: sim.outsAfter,
                  runnersAfter: sim.outsAfter >= 3 ? [] : sim.runnersAfter,
                  runsScored: sim.runsScored,
                },
              ],
            };
          });
          return {
            ...h,
            entries,
            manualRunsOverride: reconcileHalfInningManualRuns(
              h,
              entries,
              "append_or_remove"
            ),
            manualOutsOverride: null,
            manualRunnersOverride: null,
          };
        });
        return { ...prev, halfInnings: halves };
      });
    } else {
      // タイブレーク開始直後などイニング初球前に走塁が起きた場合
      const situStr = formatRunnersLabel(sim.runnersAfter, sim.outsAfter);
      const noteText = situStr
        ? `${sim.playText}　${situStr}`
        : sim.playText;
      const noteEntry: LiveReportPlayEntry = {
        id: `br-${Date.now()}`,
        entryType: "note",
        battingOrder: 0,
        batterName: "",
        playText: "",
        reactionText: "",
        outsAfter: sim.outsAfter,
        runnersAfter: sim.outsAfter >= 3 ? [] : sim.runnersAfter,
        runsScored: sim.runsScored,
        chainedPlays: [],
        eventText: noteText,
      };
      onChangeDoc((prev) => {
        const halves = [...prev.halfInnings];
        const idx = halves.findIndex(
          (h) =>
            h.inning === prev.activeInning && h.isBottom === prev.activeIsBottom
        );
        if (idx >= 0) {
          const prevHalf = halves[idx]!;
          const nextEntries = [...prevHalf.entries, noteEntry];
          halves[idx] = {
            ...prevHalf,
            entries: nextEntries,
            manualRunsOverride: reconcileHalfInningManualRuns(
              prevHalf,
              nextEntries,
              "append_or_remove"
            ),
            manualOutsOverride: null,
            manualRunnersOverride: null,
          };
        } else {
          halves.push({
            inning: prev.activeInning,
            isBottom: prev.activeIsBottom,
            entries: [noteEntry],
            manualRunsOverride: null,
          });
        }
        return { ...prev, halfInnings: halves };
      });
    }

    setQuickBrFeedback(`🏃‍♂️「${sim.playText}」を記録しました`);
    setTimeout(() => {
      setQuickBrFeedback((cur) =>
        cur === `🏃‍♂️「${sim.playText}」を記録しました` ? null : cur
      );
    }, 2200);
  };

  const targetFollowUpEntry = isPadEditMode ? padEditingEntry : lastBatterEntry;

  const followUpBaseState = useMemo(() => {
    if (isPadEditMode) {
      return editPostPlayState;
    }
    if (!lastBatterEntry) {
      return { outs: 0, runners: [] as LiveReportBaseNum[] };
    }
    const lastChain =
      lastBatterEntry.chainedPlays[lastBatterEntry.chainedPlays.length - 1];
    return {
      outs: lastChain ? lastChain.outsAfter : lastBatterEntry.outsAfter,
      runners: lastChain
        ? lastChain.runnersAfter
        : lastBatterEntry.runnersAfter,
    };
  }, [isPadEditMode, editPostPlayState, lastBatterEntry]);

  const openFollowUpModal = () => {
    if (readOnly || !targetFollowUpEntry) return;
    setFollowUpMode("chained");
    setFollowUpText("");
    setFollowUpOuts(followUpBaseState.outs);
    setFollowUpRunners(followUpBaseState.runners);
    setFollowUpAddRuns(0);
    setIsFollowUpModalOpen(true);
  };

  const applyFollowUpPreset = (preset: {
    mode: "inline" | "chained";
    text: string;
    outDelta: number;
    kind:
      | "double_steal"
      | "steal_2b"
      | "steal_3b"
      | "home_steal"
      | "advance_all"
      | "out_1b"
      | "out_2b"
      | "out_3b"
      | "out_auto";
  }) => {
    if (!targetFollowUpEntry) return;
    const baseOuts = followUpBaseState.outs;
    const baseRunners = followUpBaseState.runners;

    setFollowUpMode(preset.mode);

    const nextOuts = Math.min(3, baseOuts + preset.outDelta);
    setFollowUpOuts(nextOuts);

    if (nextOuts >= 3) {
      setFollowUpText(preset.text);
      setFollowUpRunners([]);
      setFollowUpAddRuns(0);
      return;
    }

    if (preset.kind === "steal_2b") {
      const nextR = normalizeRunnersList(
        baseRunners.map((r) => (r === 1 ? 2 : r)) as LiveReportBaseNum[]
      );
      setFollowUpText(preset.text);
      setFollowUpRunners(nextR);
      setFollowUpAddRuns(0);
      return;
    }

    if (preset.kind === "steal_3b") {
      const nextR = normalizeRunnersList(
        baseRunners.map((r) => (r === 2 ? 3 : r)) as LiveReportBaseNum[]
      );
      setFollowUpText(preset.text);
      setFollowUpRunners(nextR);
      setFollowUpAddRuns(0);
      return;
    }

    if (preset.kind === "home_steal") {
      const scored = baseRunners.includes(3) ? 1 : 0;
      setFollowUpText(scored > 0 ? "本盗1点" : preset.text);
      setFollowUpRunners(baseRunners.filter((r) => r !== 3));
      setFollowUpAddRuns(scored);
      return;
    }

    if (preset.kind === "double_steal" || preset.kind === "advance_all") {
      const nextR: LiveReportBaseNum[] = [];
      let scored = 0;
      for (const r of baseRunners) {
        if (r === 3) scored += 1;
        else nextR.push((r + 1) as LiveReportBaseNum);
      }
      const textWithRuns =
        scored > 0 && preset.kind === "double_steal"
          ? `重盗${scored}点`
          : preset.text;
      setFollowUpText(textWithRuns);
      setFollowUpRunners(normalizeRunnersList(nextR));
      setFollowUpAddRuns(scored);
      return;
    }

    const targetOutBase: LiveReportBaseNum =
      preset.kind === "out_1b"
        ? 1
        : preset.kind === "out_2b"
        ? 2
        : preset.kind === "out_3b"
        ? 3
        : baseRunners.includes(1)
        ? 1
        : baseRunners.includes(2)
        ? 2
        : 3;

    setFollowUpText(preset.text);
    setFollowUpRunners(baseRunners.filter((r) => r !== targetOutBase));
    setFollowUpAddRuns(0);
  };

  const handleCommitFollowUp = () => {
    if (readOnly || !targetFollowUpEntry || !followUpText.trim()) return;
    const cleanText = followUpText.trim();

    if (isPadEditMode) {
      if (followUpMode === "inline") {
        setCustomPlayText(`${finalPlayText}${cleanText}`);
        setCustomOutsAfter(followUpOuts);
        setCustomRunnersAfter(followUpOuts >= 3 ? [] : followUpRunners);
        setCustomRunsScored(finalRunsScored + followUpAddRuns);
      } else {
        setPadEditChainsBase({
          outs: finalOutsAfter,
          runners: [...finalRunnersAfter],
        });
        setPadEditChainedPlays([
          ...effectiveEditChains,
          {
            id: `cp-${Date.now()}`,
            playText: cleanText,
            outsAfter: followUpOuts,
            runnersAfter: followUpOuts >= 3 ? [] : followUpRunners,
            runsScored: followUpAddRuns,
          },
        ]);
      }
      setIsFollowUpModalOpen(false);
      return;
    }

    onChangeDoc((prev) => {
      const halves = prev.halfInnings.map((h) => {
        if (
          h.inning !== prev.activeInning ||
          h.isBottom !== prev.activeIsBottom
        ) {
          return h;
        }
        const entries = h.entries.map((e) => {
          if (e.id !== targetFollowUpEntry.id) return e;
          if (followUpMode === "inline") {
            return {
              ...e,
              playText: `${e.playText}${cleanText}`,
              outsAfter: followUpOuts,
              runnersAfter: followUpOuts >= 3 ? [] : followUpRunners,
              runsScored: e.runsScored + followUpAddRuns,
            };
          }
          return {
            ...e,
            runsScored: e.runsScored + followUpAddRuns,
            chainedPlays: [
              ...e.chainedPlays,
              {
                id: `cp-${Date.now()}`,
                playText: cleanText,
                outsAfter: followUpOuts,
                runnersAfter: followUpOuts >= 3 ? [] : followUpRunners,
                runsScored: followUpAddRuns,
              },
            ],
          };
        });
        return {
          ...h,
          entries,
          manualRunsOverride: reconcileHalfInningManualRuns(
            h,
            entries,
            "append_or_remove"
          ),
          manualOutsOverride: null,
          manualRunnersOverride: null,
        };
      });
      return { ...prev, halfInnings: halves };
    });

    setIsFollowUpModalOpen(false);
  };

  // 選手交代モーダルを開く
  const openSubstitutionModal = () => {
    if (readOnly) return;
    const defaultRunnerBase: LiveReportBaseNum =
      autoSituation.runners[0] || 1;
    setSubRunnerBase(defaultRunnerBase);
    if (isMyAttack) {
      setSubType("PH");
      setSubSlotOrder(currentOrder);
      const slot = activeLineup.find((s) => s.order === currentOrder);
      setSubNewPos(slot?.position || "打");
    } else {
      setSubType("P");
      const pitcherSlot =
        activeLineup.find(
          (s) => normalizeReportPositionCode(s.position) === "1"
        ) || activeLineup[0];
      setSubSlotOrder(pitcherSlot?.order || 1);
      setSubNewPos("1");
    }
    setSubPlayerId("");
    setSubNewName("");
    setSubCustomNote("");
    setIsSubModalOpen(true);
  };

  const handleCommitSubstitution = () => {
    if (readOnly) return;
    if (subType === "NOTE") {
      if (!subCustomNote.trim()) return;
      const noteEntry: LiveReportPlayEntry = {
        id: `note-${Date.now()}`,
        entryType: "note",
        battingOrder: 0,
        batterName: "",
        playText: "",
        reactionText: "",
        outsAfter: 0,
        runnersAfter: [],
        runsScored: 0,
        chainedPlays: [],
        eventText: subCustomNote.trim(),
      };
      onChangeDoc((prev) => {
        const halves = [...prev.halfInnings];
        const idx = halves.findIndex(
          (h) =>
            h.inning === prev.activeInning && h.isBottom === prev.activeIsBottom
        );
        if (idx >= 0) {
          halves[idx] = {
            ...halves[idx],
            entries: [...halves[idx].entries, noteEntry],
          };
        } else {
          halves.push({
            inning: prev.activeInning,
            isBottom: prev.activeIsBottom,
            entries: [noteEntry],
            manualRunsOverride: null,
          });
        }
        return { ...prev, halfInnings: halves };
      });
      setIsSubModalOpen(false);
      return;
    }

    if (!subNewName.trim()) return;
    // 試合ルールのリエントリー判定（手入力の選手名にも適用。臨時代走は対象外）
    if (subType !== "TR") {
      const reentryCheck = evaluateLiveReportReentry(
        doc,
        { playerId: subPlayerId || null, name: subNewName },
        subSlotOrder
      );
      if (!reentryCheck.allowed) {
        toast.error(reentryCheck.reason || "この選手は再出場できません");
        return;
      }
    }
    const targetActiveSlot = activeLineup.find((s) => s.order === subSlotOrder);
    const runnerOnSelectedBase =
      subType === "PR" || subType === "TR"
        ? autoSituation.runnerNames?.[subRunnerBase] || ""
        : "";
    const replacedRawName =
      runnerOnSelectedBase || targetActiveSlot?.playerName || "";
    const oldDisplay = formatPlayerReportName(
      replacedRawName,
      doc.showSurnameOnly
    );
    const newDisplay = formatPlayerReportName(subNewName, doc.showSurnameOnly);

    const typeLabel =
      subType === "P"
        ? "投手交代"
        : subType === "PH"
        ? "代打"
        : subType === "PR"
        ? "代走"
        : subType === "TR"
        ? "臨時代走"
        : "守備交代";
    const basePrefix =
      (subType === "PR" || subType === "TR") &&
      autoSituation.runners.length > 1
        ? `(${subRunnerBase}塁)`
        : "";
    const eventText = oldDisplay
      ? `${typeLabel}${basePrefix} ${oldDisplay}→${newDisplay}`
      : `${typeLabel}${basePrefix} ${newDisplay}`;

    const resolvedNewPos =
      subType === "TR"
        ? normalizeReportPositionCode(targetActiveSlot?.position || "打")
        : normalizeReportPositionCode(
            subType === "P"
              ? "1"
              : subNewPos || targetActiveSlot?.position || "打"
          );

    const subEntry: LiveReportPlayEntry = {
      id: `sub-${Date.now()}`,
      entryType: "substitution",
      battingOrder: 0,
      batterName: "",
      playText: "",
      reactionText: "",
      outsAfter: 0,
      runnersAfter: [],
      runsScored: 0,
      chainedPlays: [],
      eventText,
      subMeta: {
        subType,
        slotOrder: subSlotOrder,
        oldName: replacedRawName,
        newName: subNewName.trim(),
        newPosition: resolvedNewPos,
        playerId: subPlayerId || null,
        runnerBase:
          subType === "PR" || subType === "TR" ? subRunnerBase : null,
      },
    };

    onChangeDoc((prev) => {
      // 臨時代走（TR）は塁上の走者のみ一時交代し、元の打順枠・守備位置は維持する
      const nextLineup =
        subType === "TR"
          ? prev.lineup
          : prev.lineup.map((slot) => {
              if (slot.order !== subSlotOrder) return slot;
              return {
                ...slot,
                substitutions: [
                  ...slot.substitutions,
                  {
                    id: `lsub-${Date.now()}`,
                    inning: prev.activeInning,
                    isBottom: prev.activeIsBottom,
                    subType,
                    oldName:
                      replacedRawName ||
                      targetActiveSlot?.playerName ||
                      slot.playerName,
                    newName: subNewName.trim(),
                    newPosition: normalizeReportPositionCode(
                      subType === "P" ? "1" : subNewPos || slot.position
                    ),
                    playerId: subPlayerId || null,
                  },
                ],
              };
            });

      const halves = [...prev.halfInnings];
      const idx = halves.findIndex(
        (h) =>
          h.inning === prev.activeInning && h.isBottom === prev.activeIsBottom
      );
      if (idx >= 0) {
        halves[idx] = {
          ...halves[idx],
          entries: [...halves[idx].entries, subEntry],
        };
      } else {
        halves.push({
          inning: prev.activeInning,
          isBottom: prev.activeIsBottom,
          entries: [subEntry],
          manualRunsOverride: null,
        });
      }

      return {
        ...prev,
        lineup: nextLineup,
        halfInnings: halves,
      };
    });

    setIsSubModalOpen(false);
  };

  const nextHalfLabel = doc.activeIsBottom
    ? `${doc.activeInning + 1}回表`
    : `${doc.activeInning}回裏`;

  const currentInningLines = useMemo(() => {
    if (!currentHalf || currentHalf.entries.length === 0) return [];
    return currentHalf.entries
      .map((e) => ({
        id: e.id,
        entryType: e.entryType,
        text: formatSinglePlayEntryLine(e, isMyAttack, doc.showSurnameOnly),
      }))
      .filter((item) => item.text.length > 0);
  }, [currentHalf, isMyAttack, doc.showSurnameOnly]);

  const fullFormattedText = useMemo(
    () => resolveDisplayedLiveReportText(doc, outputMode),
    [doc, outputMode]
  );

  const pendingScoreDelta =
    !readOnly && previewLine
      ? isPadEditMode && padEditingEntry
        ? totalPreviewRunsScored - padEditingEntry.runsScored
        : finalRunsScored
      : 0;
  const liveFirstTotal =
    scoreboardSummary.firstTotal +
    (!doc.activeIsBottom ? pendingScoreDelta : 0);
  const liveSecondTotal =
    scoreboardSummary.secondTotal +
    (doc.activeIsBottom ? pendingScoreDelta : 0);

  useEffect(() => {
    if (
      isActiveTab &&
      monitorMode === "inning" &&
      !isPadEditMode &&
      monitorScrollRef.current
    ) {
      monitorScrollRef.current.scrollTop =
        monitorScrollRef.current.scrollHeight;
    }
  }, [
    isActiveTab,
    monitorMode,
    isPadEditMode,
    currentInningLines.length,
    previewLine,
    pendingPitches.length,
    viewedInning,
    viewedIsBottom,
  ]);

  const selectDirection = (anchorDir: string, exactDir?: string) => {
    const targetDir = exactDir ?? anchorDir;
    if (!exactDir && selectedDirection === targetDir) {
      setSelectedDirection("");
      setSelectedDirectionAnchor("");
    } else {
      setSelectedDirection(targetDir);
      setSelectedDirectionAnchor(anchorDir);
    }
    setSelectedDirect(null);
    setSelectedDirectVariant(null);
    setSelectedDirectActiveChip(null);
    setSelectedCandidateIdx(0);
    if (hasCustomOverride) {
      setCustomPlayText(null);
      setCustomOutsAfter(null);
      setCustomRunnersAfter(null);
      setCustomRunsScored(null);
    }
  };

  const selectBattedOutcome = (
    code: BattedOutcomeCode,
    variant: BattedPlayVariant | null = null,
    activeChip: string | null = null,
    forceSelect = false
  ) => {
    const hadPriorOutcome = Boolean(
      selectedBatted || selectedDirect || hasCustomOverride
    );
    if (
      !forceSelect &&
      selectedBatted === code &&
      selectedBattedVariant === null &&
      variant === null &&
      !hasCustomOverride
    ) {
      setSelectedBatted(null);
      setSelectedBattedVariant(null);
      setSelectedBattedActiveChip(null);
    } else {
      setSelectedBatted(code);
      setSelectedBattedVariant(variant);
      setSelectedBattedActiveChip(activeChip);
    }
    setSelectedDirect(null);
    setSelectedDirectVariant(null);
    setSelectedDirectActiveChip(null);
    setSelectedCandidateIdx(0);
    if (hadPriorOutcome) {
      setCustomPlayText(null);
      setCustomOutsAfter(null);
      setCustomRunnersAfter(null);
      setCustomRunsScored(null);
    } else if (customPlayText !== null && customPlayText.trim().length === 0) {
      setCustomPlayText(null);
    }
  };

  const selectDirectOutcome = (
    code: DirectOutcomeCode,
    variant: DirectPlayVariant | null = null,
    activeChip: string | null = null,
    forceSelect = false
  ) => {
    const hadPriorOutcome = Boolean(
      selectedBatted || selectedDirect || hasCustomOverride
    );
    if (
      !forceSelect &&
      selectedDirect === code &&
      selectedDirectVariant === null &&
      variant === null &&
      !hasCustomOverride
    ) {
      setSelectedDirect(null);
      setSelectedDirectVariant(null);
      setSelectedDirectActiveChip(null);
    } else {
      setSelectedDirect(code);
      setSelectedDirectVariant(variant);
      setSelectedDirectActiveChip(activeChip);
    }
    setSelectedBatted(null);
    setSelectedBattedVariant(null);
    setSelectedBattedActiveChip(null);
    setSelectedCandidateIdx(0);
    if (hadPriorOutcome) {
      setCustomPlayText(null);
      setCustomOutsAfter(null);
      setCustomRunnersAfter(null);
      setCustomRunsScored(null);
    } else if (customPlayText !== null && customPlayText.trim().length === 0) {
      setCustomPlayText(null);
    }
  };

  const padContextKey = `${activeContextKey}-${doc.activeInning}-${
    doc.activeIsBottom ? "b" : "t"
  }-${padEditingEntryId || "new"}`;

  const hasRunner1B = effectiveRunnersBefore.includes(1);
  const hasRunner2B = effectiveRunnersBefore.includes(2);
  const hasRunner3B = effectiveRunnersBefore.includes(3);

  const activePickoffBases = useMemo<LiveReportBaseNum[]>(() => {
    const list: LiveReportBaseNum[] = [];
    if (hasRunner1B) list.push(1);
    if (hasRunner2B) list.push(2);
    if (hasRunner3B) list.push(3);
    return list;
  }, [hasRunner1B, hasRunner2B, hasRunner3B]);

  type StrikeFlickPayload =
    | { kind: "pitch"; pitch: "strike" | "swinging_strike" | "bunt_swinging" }
    | {
        kind: "direct";
        code: DirectOutcomeCode;
        variant: DirectPlayVariant | null;
        activeChip?: string;
      };

  const strikeFlickOptions = useMemo<
    ReadonlyArray<FlickSubOption<StrikeFlickPayload>>
  >(() => {
    const directStrikeouts: FlickSubOption<StrikeFlickPayload>[] = [
      {
        id: "st_k_swing",
        label: "空振り三振",
        sublabel: "結果「空三振」を選択",
        badge: "三振",
        value: { kind: "direct", code: "strikeout_swing", variant: null },
      },
      {
        id: "st_k_look",
        label: "見逃し三振",
        sublabel: "結果「見三振」を選択",
        badge: "三振",
        value: { kind: "direct", code: "strikeout_look", variant: null },
      },
      {
        id: "st_k_dts_safe",
        label: "振逃セーフ",
        sublabel: isDropped3rdDisabled
          ? "無死/1死1塁は不可 (規則5.05)"
          : "第3S後逸で1塁へ出塁",
        badge: "振逃",
        disabled: isDropped3rdDisabled,
        value: {
          kind: "direct",
          code: "dropped_3rd_safe",
          variant: null,
          activeChip: "振逃生",
        },
      },
      {
        id: "st_k_dts_out",
        label: "振逃アウト",
        sublabel: isDropped3rdDisabled
          ? "無死/1死1塁は不可 (規則5.05)"
          : "第3S後逸→送球アウト",
        badge: "振逃死",
        disabled: isDropped3rdDisabled,
        value: {
          kind: "direct",
          code: "dropped_3rd_out",
          variant: null,
          activeChip: "振逃死",
        },
      },
      {
        id: "st_k_3bunt",
        label: "スリーバント失敗",
        sublabel: "2ストライク後のバントファウル",
        badge: "3バント",
        value: {
          kind: "direct",
          code: "strikeout_swing",
          variant: "so_three_bunt",
          activeChip: "3バント",
        },
      },
    ];

    if (isStrikeCountFull) {
      return [
        ...directStrikeouts,
        {
          id: "st_k_tip",
          label: "ファウルチップ三振",
          badge: "三振",
          value: {
            kind: "direct",
            code: "strikeout_swing",
            variant: "so_foul_tip",
            activeChip: "チップ三振",
          },
        },
      ];
    }

    const pitchEntries: FlickSubOption<StrikeFlickPayload>[] = [
      {
        id: "st_looking",
        label: "見逃しストライク",
        sublabel: "ストライク (+1)",
        badge: "S+1",
        value: { kind: "pitch", pitch: "strike" },
      },
      {
        id: "st_swinging",
        label: "空振りストライク",
        sublabel: "空振り (+1)",
        badge: "S+1",
        value: { kind: "pitch", pitch: "swinging_strike" },
      },
      {
        id: "st_bunt",
        label: "バントストライク",
        sublabel: "バント構え・空振り (+1)",
        badge: "S+1",
        value: { kind: "pitch", pitch: "bunt_swinging" },
      },
    ];

    return isCompactKeypad ? [...pitchEntries, ...directStrikeouts] : pitchEntries;
  }, [isStrikeCountFull, isDropped3rdDisabled, isCompactKeypad]);

  const foulFlickOptions = useMemo<
    ReadonlyArray<FlickSubOption<"foul" | "bunt_foul">>
  >(
    () => [
      {
        id: "fl_normal",
        label: "ファウル（通常）",
        sublabel: isStrikeCountFull
          ? "2ストライク後はカウント不変・球数のみ +1"
          : "カウント増 (+1) ＆ 球数 +1",
        badge: isStrikeCountFull ? "粘り" : "S+1",
        value: "foul",
      },
      {
        id: "fl_bunt",
        label: isStrikeCountFull
          ? "バントファウル（3バント失敗）"
          : "バントファウル",
        sublabel: isStrikeCountFull
          ? "規則5.09(a)(4): 2S後は即スリーバント失敗三振"
          : "2S未満：ストライク (+1) ＆ 球数 +1",
        badge: isStrikeCountFull ? "三振!" : "S+1",
        value: "bunt_foul",
      },
    ],
    [isStrikeCountFull]
  );

  const pickoffFlickOptions = useMemo<
    ReadonlyArray<FlickSubOption<"pickoff_1b" | "pickoff_2b" | "pickoff_3b">>
  >(
    () => [
      {
        id: "po_1b",
        label: "1塁牽制",
        sublabel: hasRunner1B
          ? "1塁走者へ牽制（球数・カウント対象外）"
          : "1塁走者なし",
        badge: "牽制",
        value: "pickoff_1b",
        disabled: !hasRunner1B,
      },
      {
        id: "po_2b",
        label: "2塁牽制",
        sublabel: hasRunner2B
          ? "2塁走者へ牽制（球数・カウント対象外）"
          : "2塁走者なし",
        badge: "牽制",
        value: "pickoff_2b",
        disabled: !hasRunner2B,
      },
      {
        id: "po_3b",
        label: "3塁牽制",
        sublabel: hasRunner3B
          ? "3塁走者へ牽制（球数・カウント対象外）"
          : "3塁走者なし",
        badge: "牽制",
        value: "pickoff_3b",
        disabled: !hasRunner3B,
      },
    ],
    [hasRunner1B, hasRunner2B, hasRunner3B]
  );

  const lastSpecialPitchTag = useMemo(() => {
    if (pendingPitches.length === 0) return null;
    const last = pendingPitches[pendingPitches.length - 1]!;
    if (
      last === "ball" ||
      last === "strike" ||
      last === "foul" ||
      last === "in_play"
    ) {
      return null;
    }
    return getLiveReportPitchShortLabel(last);
  }, [pendingPitches]);

  useEffect(() => {
    setEditingPendingPitchIdx(null);
  }, [padContextKey]);

  useEffect(() => {
    setEditingModalPitchIdx(null);
  }, [editingRecordedEntry?.id]);

  useEffect(() => {
    if (!isUndoArmed) return;
    const timer = window.setTimeout(() => {
      setIsUndoArmed(false);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [isUndoArmed]);

  useEffect(() => {
    setIsUndoArmed(false);
  }, [
    activeContextKey,
    doc.activeInning,
    doc.activeIsBottom,
    readOnly,
    isActiveTab,
    isPadEditMode,
    currentHalf?.entries.length,
    selectedDirection,
    selectedBatted,
    selectedDirect,
    pendingPitches.length,
  ]);

  const liveScorebookPendingInput =
    useMemo<LiveScorebookPendingInput | null>(() => {
      if (monitorMode !== "scorebook" || readOnly) return null;
      if (!isPadEditMode && !finalPlayText && pendingPitches.length === 0) {
        return null;
      }

      const resolvedPitches = finalPlayText
        ? projectedAttachedPitches ?? pendingPitches
        : pendingPitches;

      const hasEditedCustomPlayText =
        customPlayText !== null &&
        customPlayText.trim() !== (activeCandidate?.playText || "").trim();
      const padSelectedCode = !hasEditedCustomPlayText
        ? selectedDirect || selectedBatted || undefined
        : undefined;
      const keepPadOriginalClassification = Boolean(
        isPadEditMode &&
          padEditingEntry &&
          finalPlayText === padEditingEntry.playText
      );

      const resolvedResultCode =
        padSelectedCode ??
        (keepPadOriginalClassification
          ? padEditingEntry?.resultCode
          : undefined);
      const resolvedDirection =
        (!hasEditedCustomPlayText ? selectedDirection : "") ||
        (keepPadOriginalClassification
          ? padEditingEntry?.battedDirection
          : undefined) ||
        undefined;
      const resolvedRbi =
        finalRunsScored > 0
          ? finalRunsScored
          : keepPadOriginalClassification
          ? padEditingEntry?.rbi
          : undefined;

      const targetBatterPlayerId = isPadEditMode
        ? isMyAttack
          ? padEditBatterPlayerId
          : null
        : isMyAttack
        ? activeBatterSlot?.playerId ?? null
        : null;

      const resolvedPitcherId =
        !isMyAttack && resolvedPitches.length > 0
          ? isPadEditMode && padEditingEntry?.pitcherPlayerId !== undefined
            ? padEditingEntry.pitcherPlayerId
            : pitchSummary.activeMyPitcherId
          : undefined;
      const resolvedPitcherName =
        !isMyAttack && resolvedPitches.length > 0
          ? isPadEditMode && padEditingEntry?.pitcherName
            ? padEditingEntry.pitcherName
            : pitchSummary.activeMyPitcherName
          : undefined;

      return {
        inning: viewedInning,
        isBottom: viewedIsBottom,
        battingOrder: displayedOrder,
        batterName: isMyAttack ? displayedBatterName : "",
        batterPlayerId: targetBatterPlayerId,
        editingEntryId: padEditingEntry?.id ?? null,
        playText: finalPlayText,
        outsBefore: effectiveOutsBefore,
        outsAfter: finalOutsAfter,
        runnersAfter: finalRunnersAfter,
        runsScored: isPadEditMode ? totalPreviewRunsScored : finalRunsScored,
        reactionText,
        ...(isPadEditMode ? { chainedPlays: effectiveEditChains } : {}),
        resultCode: resolvedResultCode,
        battedDirection: resolvedDirection,
        rbi: resolvedRbi,
        pitches: resolvedPitches,
        ...(resolvedPitcherId !== undefined
          ? { pitcherPlayerId: resolvedPitcherId }
          : {}),
        ...(resolvedPitcherName ? { pitcherName: resolvedPitcherName } : {}),
      };
    }, [
      monitorMode,
      readOnly,
      isPadEditMode,
      padEditingEntry,
      finalPlayText,
      pendingPitches,
      projectedAttachedPitches,
      customPlayText,
      activeCandidate?.playText,
      selectedDirect,
      selectedBatted,
      selectedDirection,
      finalRunsScored,
      totalPreviewRunsScored,
      isMyAttack,
      padEditBatterPlayerId,
      activeBatterSlot?.playerId,
      pitchSummary.activeMyPitcherId,
      pitchSummary.activeMyPitcherName,
      viewedInning,
      viewedIsBottom,
      displayedOrder,
      displayedBatterName,
      effectiveOutsBefore,
      finalOutsAfter,
      finalRunnersAfter,
      reactionText,
      effectiveEditChains,
    ]);

  // ════════════════════════════════════════════════════════════════
  // 👀 閲覧モード（担当以外のメンバー向けライブ速報ビューア — 入力パッド完全非表示・書き込み0）
  // ════════════════════════════════════════════════════════════════
  if (readOnly) {
    const isFollowingLive = viewerHalfOverride === null;
    const reporterLabel =
      editorDisplayName?.trim() || doc.reporterNames.trim() || "速報担当";

    return (
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        <div className="flex-1 min-h-0 flex flex-col bg-slate-900 text-slate-100 overflow-hidden">
          {/* 閲覧モニター上部バー */}
          <div className="shrink-0 px-2.5 py-1.5 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1 min-w-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <button
                type="button"
                onClick={() => handleStepHalfInning(-1)}
                disabled={viewedInning === 1 && !viewedIsBottom}
                className="w-6 h-6 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 text-slate-200 flex items-center justify-center shrink-0 cursor-pointer"
                title="前のイニングを見る"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setMonitorMode("inning")}
                className={cn(
                  "px-2 py-0.5 rounded-md text-[11px] font-black transition-all cursor-pointer shrink-0",
                  monitorMode === "inning"
                    ? "bg-primary text-white"
                    : "bg-slate-800 text-slate-300 hover:text-white"
                )}
              >
                {viewedInning}回{viewedIsBottom ? "裏" : "表"}
              </button>
              <button
                type="button"
                onClick={() => handleStepHalfInning(1)}
                className="w-6 h-6 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center shrink-0 cursor-pointer"
                title="次のイニングを見る"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => setMonitorMode("full")}
                className={cn(
                  "px-2 py-0.5 rounded-md text-[11px] font-black transition-all cursor-pointer shrink-0",
                  monitorMode === "full"
                    ? "bg-primary text-white"
                    : "bg-slate-800 text-slate-300 hover:text-white"
                )}
              >
                全文表示
              </button>
              <button
                type="button"
                onClick={() => setMonitorMode("scorebook")}
                className={cn(
                  "px-2 py-0.5 rounded-md text-[11px] font-black transition-all cursor-pointer shrink-0 flex items-center gap-1",
                  monitorMode === "scorebook"
                    ? "bg-primary text-white"
                    : "bg-slate-800 text-slate-300 hover:text-white"
                )}
              >
                <Table2 className="w-3 h-3" />
                <span>スコア</span>
              </button>

              {!isFollowingLive && onChangeViewerHalfOverride && (
                <button
                  type="button"
                  onClick={() => {
                    onChangeViewerHalfOverride(null);
                    setMonitorMode("inning");
                  }}
                  className="px-2 py-0.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-black shrink-0 cursor-pointer"
                >
                  最新({doc.activeInning}回{doc.activeIsBottom ? "裏" : "表"})へ
                </button>
              )}

              {monitorMode === "full" && onChangeOutputMode && (
                <div className="flex items-center gap-0.5 ml-0.5 bg-slate-900 rounded-md p-0.5 border border-slate-800 shrink-0">
                  {(
                    [
                      { id: "full", label: "全文" },
                      { id: "latest_inning", label: "直近" },
                      { id: "lineup", label: "スタメン" },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onChangeOutputMode(m.id)}
                      className={cn(
                        "px-1.5 py-0.5 rounded text-[9.5px] font-black cursor-pointer",
                        outputMode === m.id
                          ? "bg-amber-400 text-slate-950"
                          : "text-slate-400 hover:text-white"
                      )}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {onOpenFullPreview && (
                <button
                  type="button"
                  onClick={onOpenFullPreview}
                  title="出力形式を選択して確認"
                  className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
                >
                  <FileText className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {/* ライブ状況サマリー帯（アウト・走者・現在打席・投手球数） */}
          <div className="shrink-0 px-3 py-1.5 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 font-black text-slate-100 shrink-0">
                <span>
                  {autoSituation.outs >= 3
                    ? "3死チェンジ"
                    : `${autoSituation.outs}死`}
                </span>
                <span className="text-amber-300">
                  {autoSituation.outs >= 3
                    ? ""
                    : autoSituation.runners.length > 0
                    ? `${autoSituation.runners.join("・")}塁`
                    : "走者なし"}
                </span>
              </span>

              {isFollowingLive && autoSituation.outs < 3 && (
                <span className="font-bold text-slate-300 truncate">
                  {isMyAttack ? (
                    <>
                      打席: {currentOrder}番{" "}
                      {activeBatterSlot?.playerName
                        ? formatPlayerReportName(
                            activeBatterSlot.playerName,
                            doc.showSurnameOnly
                          )
                        : ""}
                    </>
                  ) : (
                    <>相手攻撃: {currentOrder}番</>
                  )}
                </span>
              )}

              <span
                className={cn(
                  "inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-black text-[10px] tabular-nums shrink-0",
                  pitchAlert.level !== "none"
                    ? getPitchAlertChipClasses(pitchAlert.level)
                    : "bg-slate-800 border-slate-700 text-slate-200"
                )}
              >
                <span>
                  ⚾{" "}
                  {formatPlayerReportName(
                    pitchSummary.activeMyPitcherName,
                    doc.showSurnameOnly
                  )}
                  : {pitchSummary.activeMyPitcherPitches}球
                  {pitchSpec.limit ? `/${pitchSpec.limit}` : ""}
                </span>
                {pitchAlert.badgeText && <span>({pitchAlert.badgeText})</span>}
              </span>
            </div>

            <span className="text-[10.5px] font-bold text-sky-300 shrink-0">
              入力担当: {reporterLabel}
            </span>
          </div>

          {(() => {
            const effectiveViewerAlerts =
              viewerPitchAlerts && viewerPitchAlerts.length > 0
                ? viewerPitchAlerts
                : pitchAlert.level !== "none"
                ? [pitchAlert]
                : [];
            if (effectiveViewerAlerts.length === 0) return null;
            return (
              <div className="shrink-0 px-2.5 py-1.5 bg-slate-950 border-b border-slate-800 space-y-1">
                {effectiveViewerAlerts.map((alertItem, idx) => (
                  <div
                    key={`viewer-pitch-alert-${idx}`}
                    className={cn(
                      "px-2.5 py-1.5 rounded-lg border flex items-start gap-1.5",
                      getPitchAlertBannerClasses(alertItem.level)
                    )}
                  >
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1 leading-tight">
                      <p className="text-[11px] font-black">
                        {alertItem.bannerTitle}
                      </p>
                      <p className="text-[10px] font-bold opacity-95 mt-0.5">
                        {alertItem.bannerDetail}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}

          {/* 速報本文（画面いっぱいにゆったり表示） */}
          {monitorMode === "scorebook" ? (
            <LiveScorebookMonitorPane
              doc={doc}
              myTeamDisplayName={myTeamDisplayName}
              rosterPlayers={rosterPlayers}
              teamSymbolRules={teamSymbolRules}
              viewedInning={viewedInning}
              viewedIsBottom={viewedIsBottom}
              pendingInput={null}
              activeContextKey={activeContextKey}
              isActiveTab={isActiveTab}
            />
          ) : (
            <div
              ref={monitorScrollRef}
              className="flex-1 min-h-0 overflow-y-auto px-3.5 py-2.5"
            >
              {monitorMode === "inning" ? (
              <div className="space-y-1 font-sans text-xs leading-relaxed">
                <div className="flex items-center justify-between gap-2 text-[11px] font-black text-slate-400 pb-1 border-b border-slate-800/80">
                  <span>
                    {viewedInning}回{viewedIsBottom ? "裏" : "表"}（
                    {isMyAttack ? "自チーム攻撃" : "相手攻撃"}）｜ この回{" "}
                    {autoSituation.runs}点
                  </span>
                  {doc.isGameFinished && (
                    <span className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-black">
                      試合終了
                    </span>
                  )}
                </div>

                {currentInningLines.length === 0 ? (
                  <div className="py-6 text-center space-y-2">
                    <p className="text-xs font-black text-slate-300">
                      このイニングの速報はまだ入力されていません
                    </p>
                    <p className="text-[11px] font-bold text-slate-400">
                      担当者が入力すると自動で画面に反映されます（上のスコアボードの回をタップして過去の回も確認できます）
                    </p>
                    <button
                      type="button"
                      onClick={() => setMonitorMode("full")}
                      className="mt-1 inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300 border border-slate-700 text-[11px] font-black cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>ここまでの全文速報を見る</span>
                    </button>
                  </div>
                ) : (
                  currentInningLines.map((line) => (
                    <p
                      key={line.id}
                      className="py-0.5 text-[12.5px] font-bold text-slate-100 break-all"
                    >
                      {line.text}
                    </p>
                  ))
                )}
              </div>
            ) : (
              <div className="font-sans text-xs leading-relaxed text-slate-100 whitespace-pre-wrap">
                {fullFormattedText}
              </div>
              )}
            </div>
          )}
        </div>

        {/* 閲覧モード専用ボトムバー（入力キーパッドなし・上段ステータス/担当引継 ＋ 下段コピー＆LINE共有でモバイル重複を完全防止） */}
        <div className="shrink-0 bg-card border-t-2 border-[#0f172a] shadow-[0_-4px_12px_rgba(15,23,42,0.08)] px-2.5 pt-2 pb-[max(env(safe-area-inset-bottom),10px)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex items-center justify-between sm:justify-start gap-2 min-w-0">
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-sky-500/12 text-sky-700 dark:text-sky-300 border border-sky-500/30 text-[10.5px] font-black min-w-0 max-w-full">
              <Eye className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">閲覧モード（参照専用）</span>
            </span>
            {onRequestTakeover && (
              <button
                type="button"
                onClick={onRequestTakeover}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-muted hover:bg-accent text-[10.5px] font-black text-muted-foreground hover:text-foreground cursor-pointer shrink-0 whitespace-nowrap active:scale-95 transition-all"
                title="担当者交代時などに自分が入力担当を引き継ぎます"
              >
                <ArrowRightLeft className="w-3 h-3 shrink-0" />
                <span>担当引継</span>
              </button>
            )}
          </div>

          {(onCopyText || onShareLine) && (
            <div className="flex items-center gap-2 shrink-0">
              {onCopyText && (
                <button
                  type="button"
                  onClick={onCopyText}
                  className="flex-1 sm:flex-none h-10 px-3 rounded-xl border border-border bg-card hover:bg-muted text-foreground text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all whitespace-nowrap min-w-0"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span>コピー済</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-primary shrink-0" />
                      <span>全文コピー</span>
                    </>
                  )}
                </button>
              )}
              {onShareLine && (
                <button
                  type="button"
                  onClick={onShareLine}
                  className="flex-1 sm:flex-none h-10 px-3.5 rounded-xl bg-[#06C755] hover:bg-[#05b34c] text-white text-xs font-black inline-flex items-center justify-center gap-1.5 shadow-xs cursor-pointer active:scale-95 transition-all whitespace-nowrap min-w-0"
                >
                  <Share2 className="w-3.5 h-3.5 shrink-0" />
                  <span>LINE共有</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // 確定前「一言」トレイの攻守別プリセット（手動切替時は activeReactionSide、守備時は打球方向守備者名付きチップも付与）
  const reactionSuggestions: string[] = buildReactionTraySuggestions({
    side: activeReactionSide,
    presets: reactionPresets,
    activeDefenderSurname:
      activeReactionSide === "defense" ? activeDefenderSurname : "",
  });
  const modalReactionSuggestions: string[] = buildReactionTraySuggestions({
    side: isMyAttack ? "attack" : "defense",
    presets: reactionPresets,
    activeDefenderSurname: !isMyAttack ? activeDefenderSurname : "",
  });

  const lastEntryForUndo =
    currentHalf && currentHalf.entries.length > 0
      ? currentHalf.entries[currentHalf.entries.length - 1]!
      : null;
  const undoArmedSummary = lastEntryForUndo
    ? formatUndoEntryBriefLabel(
        lastEntryForUndo,
        isMyAttack,
        doc.showSurnameOnly
      )
    : "";

  const getPitchChipToneClass = (p: LiveReportPitchType): string => {
    switch (p) {
      case "ball":
        return "bg-emerald-600 text-white border-emerald-500";
      case "strike":
        return "bg-amber-400 text-slate-950 border-amber-300";
      case "swinging_strike":
        return "bg-orange-500 text-white border-orange-400";
      case "bunt_swinging":
        return "bg-fuchsia-600 text-white border-fuchsia-500";
      case "foul":
        return "bg-slate-600 text-white border-slate-500";
      case "bunt_foul":
        return "bg-pink-600 text-white border-pink-500";
      case "pickoff_1b":
      case "pickoff_2b":
      case "pickoff_3b":
      case "pickoff":
        return "bg-cyan-700 text-white border-cyan-500";
      case "in_play":
        return "bg-indigo-600 text-white border-indigo-400";
    }
  };

  const pendingPitchEditChoices: ReadonlyArray<{
    code: LiveReportPitchType;
    label: string;
  }> = [
    { code: "ball", label: "ボール" },
    { code: "strike", label: "見逃S" },
    { code: "swinging_strike", label: "空振S" },
    { code: "bunt_swinging", label: "バントS" },
    { code: "foul", label: "ファウル" },
    { code: "bunt_foul", label: "バントF" },
    { code: "pickoff_1b", label: "牽制1" },
    { code: "pickoff_2b", label: "牽制2" },
    { code: "pickoff_3b", label: "牽制3" },
  ];

  const modalPitchEditChoices: ReadonlyArray<{
    code: LiveReportPitchType;
    label: string;
  }> = [...pendingPitchEditChoices, { code: "in_play", label: "打球" }];

  const renderPendingPitchChipsSection = (mode: "live" | "edit") => {
    if (numberedPendingPitches.length === 0 && !projectedTerminalPitch) {
      if (mode === "edit") {
        return (
          <p className="text-[10px] font-bold text-slate-400 pt-0.5">
            投球未記録（下の球数ボタンから追加できます）
          </p>
        );
      }
      return null;
    }

    const totalOfficial =
      pendingBallStrikeCount.officialPitchCount +
      (projectedTerminalPitch && !isLiveReportPickoffEvent(projectedTerminalPitch)
        ? 1
        : 0);
    const pickoffCount = pendingBallStrikeCount.pickoffCount;
    const selectedItem =
      editingPendingPitchIdx !== null &&
      editingPendingPitchIdx >= 0 &&
      editingPendingPitchIdx < numberedPendingPitches.length
        ? numberedPendingPitches[editingPendingPitchIdx] ?? null
        : null;

    return (
      <div className="pt-1 border-t border-slate-700/70 space-y-1">
        <div className="flex flex-wrap items-center gap-1">
          {numberedPendingPitches.map((item) => (
            <button
              key={`${item.pitch}-${item.idx}`}
              type="button"
              onClick={() =>
                setEditingPendingPitchIdx((prev) =>
                  prev === item.idx ? null : item.idx
                )
              }
              title="タップしてこの1球を変更・削除"
              className={cn(
                "px-1.5 py-0.5 rounded border text-[9.5px] font-black leading-tight inline-flex items-center gap-0.5 cursor-pointer active:scale-95 transition-transform",
                getPitchChipToneClass(item.pitch),
                editingPendingPitchIdx === item.idx && "ring-2 ring-white"
              )}
            >
              {!item.isPickoff && item.pitchNum !== null && (
                <span className="opacity-80 font-mono text-[8.5px]">
                  {item.pitchNum}
                </span>
              )}
              <span>{getLiveReportPitchDisplayLabel(item.pitch)}</span>
            </button>
          ))}
          {projectedTerminalPitch && (
            <span
              className="px-1.5 py-0.5 rounded border border-dashed border-amber-300/80 bg-slate-900 text-amber-200 text-[9.5px] font-black leading-tight inline-flex items-center gap-0.5"
              title="確定時に自動付与される最終球"
            >
              {!isLiveReportPickoffEvent(projectedTerminalPitch) && (
                <span className="opacity-80 font-mono text-[8.5px]">
                  {pendingBallStrikeCount.officialPitchCount + 1}
                </span>
              )}
              <span>
                確定:{getLiveReportPitchDisplayLabel(projectedTerminalPitch)}
              </span>
            </span>
          )}
          <span className="ml-auto text-[9.5px] font-black text-slate-300 tabular-nums shrink-0 inline-flex items-center gap-1.5">
            <span>
              計{totalOfficial}球{pickoffCount > 0 ? `・牽${pickoffCount}` : ""}
            </span>
            {pendingPitches.length > 0 && (
              <button
                type="button"
                onClick={handleClearPendingPitches}
                className="px-1.5 py-0.5 rounded bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-600 text-[9px] font-black cursor-pointer"
              >
                全消去
              </button>
            )}
          </span>
        </div>

        {selectedItem && (
          <div className="rounded-lg bg-slate-950 border border-slate-700 px-2 py-1.5 space-y-1">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[10px] font-black text-amber-300">
                {selectedItem.isPickoff
                  ? "牽制イベント"
                  : `第${selectedItem.pitchNum}球`}
                「{getLiveReportPitchDisplayLabel(selectedItem.pitch)}」を変更
              </span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDeletePendingPitch(selectedItem.idx)}
                  className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[9.5px] font-black cursor-pointer"
                >
                  削除
                </button>
                <button
                  type="button"
                  onClick={() => setEditingPendingPitchIdx(null)}
                  className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-600 text-[9.5px] font-black cursor-pointer"
                >
                  閉じる
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1">
              {pendingPitchEditChoices.map((choice) => {
                const pickoffBase: LiveReportBaseNum | null =
                  choice.code === "pickoff_1b"
                    ? 1
                    : choice.code === "pickoff_2b"
                    ? 2
                    : choice.code === "pickoff_3b"
                    ? 3
                    : null;
                const isDisabled =
                  pickoffBase !== null &&
                  !effectiveRunnersBefore.includes(pickoffBase);
                const isCurrent = selectedItem.pitch === choice.code;
                return (
                  <button
                    key={choice.code}
                    type="button"
                    disabled={isDisabled}
                    onClick={() =>
                      handleReplacePendingPitch(selectedItem.idx, choice.code)
                    }
                    className={cn(
                      "px-2 py-0.5 rounded border text-[9.5px] font-black cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed",
                      isCurrent
                        ? "bg-primary text-white border-white"
                        : "bg-slate-800 hover:bg-slate-700 text-slate-100 border-slate-600"
                    )}
                  >
                    {choice.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderDirectionPadButton = (item: DirectionPadItem) => {
    const isSelected =
      selectedDirection !== "" &&
      (selectedDirectionAnchor
        ? selectedDirectionAnchor === item.dir
        : selectedDirection === item.dir);
    const showPosNumber =
      Boolean(item.posNumber) && !(isSelected && selectedDirection !== item.dir);
    const defenderSurname = item.posNumber
      ? defenderSurnamesByPos[item.posNumber] || ""
      : "";

    return (
      <FlickPadButton
        key={item.dir}
        label={item.dir}
        activeLabel={isSelected ? selectedDirection : null}
        subLabel={defenderSurname || null}
        title={defenderSurname ? `${item.dir}（${defenderSurname}）` : undefined}
        isSelected={isSelected}
        popupTitle={item.popupTitle}
        options={DIRECTION_FLICK_OPTIONS[item.dir] || []}
        onShortTap={() => selectDirection(item.dir)}
        onSelectOption={(opt) => selectDirection(item.dir, opt.value)}
        contextKey={padContextKey}
        leadingIcon={
          showPosNumber ? (
            <span
              className={cn(
                "text-[9px] font-mono font-black leading-none shrink-0",
                isSelected ? "text-white/85" : "opacity-60"
              )}
            >
              {item.posNumber}
            </span>
          ) : undefined
        }
        hintDotClassName={getDirectionHintDotClass(item.zone, isSelected)}
        className={cn(
          hasAnyDefenderSurname
            ? "h-[34px] px-1 py-0.5 rounded-lg border text-[11px] font-black transition-all cursor-pointer active:scale-95 flex items-center justify-center gap-0.5"
            : "h-[27px] px-1 rounded-lg border text-xs font-black transition-all cursor-pointer active:scale-95 flex items-center justify-center gap-0.5",
          item.colClassName,
          getDirectionPadToneClass(item.zone, isSelected)
        )}
      />
    );
  };

  return (
    <>
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* ════════════════════════════════════════════════════════════════
            CENTER ZONE: 可変伸縮する速報ライブモニター（余白をフル活用・外枠スクロール0）
           ════════════════════════════════════════════════════════════════ */}
        <div className="flex-1 min-h-0 flex flex-col bg-slate-900 text-slate-100 overflow-hidden">
          {/* モニター上部固定バー: 表示切替 ＋ 攻守・得点（コピー・LINE送信は全文タブに集約） */}
          <div className="shrink-0 px-2.5 py-1 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1 min-w-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <button
                type="button"
                onClick={() => setMonitorMode("inning")}
                className={cn(
                  "px-2 py-0.5 rounded-md text-[10.5px] font-black transition-all cursor-pointer shrink-0",
                  monitorMode === "inning"
                    ? "bg-primary text-white"
                    : "bg-slate-800 text-slate-300 hover:text-white"
                )}
              >
                {doc.activeInning}回{doc.activeIsBottom ? "裏" : "表"}
              </button>
              <button
                type="button"
                onClick={() => setMonitorMode("full")}
                className={cn(
                  "px-2 py-0.5 rounded-md text-[10.5px] font-black transition-all cursor-pointer shrink-0",
                  monitorMode === "full"
                    ? "bg-primary text-white"
                    : "bg-slate-800 text-slate-300 hover:text-white"
                )}
              >
                全文
              </button>
              <button
                type="button"
                onClick={() => setMonitorMode("scorebook")}
                className={cn(
                  "px-2 py-0.5 rounded-md text-[10.5px] font-black transition-all cursor-pointer shrink-0 flex items-center gap-0.5",
                  monitorMode === "scorebook"
                    ? "bg-primary text-white"
                    : "bg-slate-800 text-slate-300 hover:text-white"
                )}
              >
                <Table2 className="w-3 h-3" />
                <span>スコア</span>
              </button>

              {monitorMode !== "full" ? (
                <>
                  <span
                    className={cn(
                      "ml-0.5 px-1.5 py-0.5 rounded text-[9.5px] font-black shrink-0",
                      isMyAttack
                        ? "bg-rose-600 text-white"
                        : "bg-sky-700 text-white"
                    )}
                  >
                    {isMyAttack ? "攻撃" : "守備"}
                  </span>
                  <span className="ml-0.5 font-mono text-[10.5px] font-black text-amber-300 truncate">
                    得点{Math.max(0, autoSituation.runs + pendingScoreDelta)} ｜{" "}
                    {liveFirstTotal}-{liveSecondTotal}
                  </span>
                </>
              ) : (
                onChangeOutputMode && (
                  <div className="flex items-center gap-0.5 ml-0.5 bg-slate-900 rounded-md p-0.5 border border-slate-800 shrink-0">
                    {(
                      [
                        { id: "full", label: "全文" },
                        { id: "latest_inning", label: "直近" },
                        { id: "lineup", label: "スタメン" },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onChangeOutputMode(m.id)}
                        className={cn(
                          "px-1.5 py-0.5 rounded text-[9.5px] font-black cursor-pointer",
                          outputMode === m.id
                            ? "bg-amber-400 text-slate-950"
                            : "text-slate-400 hover:text-white"
                        )}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                )
              )}
            </div>

            {/* 右端: パッド切替（標準/省パッド） ＋ 試合終了出力ON表示 ＋ 全文タブへのショートカット */}
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                aria-pressed={isCompactKeypad}
                onClick={toggleCompactKeypad}
                title={
                  isCompactKeypad
                    ? "現在：省スペースパッド（タップで三振・四死球バーありの標準パッドへ切替）"
                    : "現在：標準パッド（タップで三振・四死球を投球バーへ統合した省スペースパッドへ切替）"
                }
                className={cn(
                  "h-6 px-1.5 rounded-lg border text-[9.5px] font-black inline-flex items-center gap-0.5 cursor-pointer transition-colors active:scale-95",
                  isCompactKeypad
                    ? "bg-sky-600 hover:bg-sky-500 text-white border-sky-400"
                    : "bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700"
                )}
              >
                {isCompactKeypad ? (
                  <Maximize2 className="w-2.5 h-2.5 shrink-0" />
                ) : (
                  <Minimize2 className="w-2.5 h-2.5 shrink-0" />
                )}
                <span>{isCompactKeypad ? "省パッド" : "標準"}</span>
              </button>
              {doc.isGameFinished && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[9.5px] font-black">
                  終了ON
                </span>
              )}
              {onOpenFullPreview && (
                <button
                  type="button"
                  onClick={onOpenFullPreview}
                  title="全文タブ（コピー・LINE送信・手直し）を開く"
                  className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
                >
                  <FileText className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {/* 球数制限・肩肘保護ソリッドアラートバナー（到達時のみ表示・外枠スクロール0） */}
          {pitchAlert.level !== "none" && (
            <div className="shrink-0 px-2.5 py-1 bg-slate-950 border-b border-slate-800">
              <div
                className={cn(
                  "px-2 py-1 rounded-lg border flex items-center justify-between gap-2",
                  getPitchAlertBannerClasses(pitchAlert.level)
                )}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <div className="min-w-0 leading-tight">
                    <p className="text-[10.5px] font-black truncate">
                      {pitchAlert.bannerTitle}
                    </p>
                    <p className="text-[9.5px] font-bold truncate opacity-95">
                      {pitchAlert.bannerDetail}
                    </p>
                  </div>
                </div>
                {pitchAlert.badgeText && (
                  <span
                    className={cn(
                      "px-1.5 py-0.5 rounded text-[9.5px] font-black shrink-0 border",
                      pitchAlert.level === "limit"
                        ? "bg-white text-red-700 border-red-200"
                        : getPitchAlertChipClasses(pitchAlert.level)
                    )}
                  >
                    {pitchAlert.badgeText}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* モニター本文（自動で残り縦幅いっぱいに伸縮し、長くなったらここだけスクロール） */}
          {monitorMode === "scorebook" ? (
            <LiveScorebookMonitorPane
              doc={doc}
              myTeamDisplayName={myTeamDisplayName}
              rosterPlayers={rosterPlayers}
              teamSymbolRules={teamSymbolRules}
              viewedInning={viewedInning}
              viewedIsBottom={viewedIsBottom}
              pendingInput={liveScorebookPendingInput}
              activeContextKey={activeContextKey}
              isActiveTab={isActiveTab}
            />
          ) : (
            <div
              ref={monitorScrollRef}
              className="flex-1 min-h-0 overflow-y-auto px-3 py-1.5"
            >
              {monitorMode === "inning" ? (
              <div className="space-y-0.5 font-sans text-[11.5px] leading-snug">
                {currentInningLines.length === 0 &&
                !previewLine &&
                pendingPitches.length === 0 ? (
                  <p className="text-[11px] font-bold text-slate-400 py-1">
                    下のボタンを選択（長押し・スライドで重盗や手前/ライン際等も選択可）➔「記録確定」。記録した行はタップで再入力できます
                  </p>
                ) : (
                  currentInningLines.map((line) => {
                    const isEditingThisRow =
                      isPadEditMode && padEditingEntry?.id === line.id;

                    if (isEditingThisRow) {
                      return (
                        <div
                          key={line.id}
                          className="my-0.5 px-2 py-1 rounded-lg bg-slate-800 border border-amber-400 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[9.5px] font-black shrink-0">
                                パッド修正中
                              </span>
                              <span className="text-[11px] font-bold text-slate-300 break-all">
                                {line.text}
                              </span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => openFineTuneModal(line.id)}
                                className="px-1.5 py-0.5 rounded bg-slate-900 hover:bg-slate-700 text-slate-200 border border-slate-600 text-[9.5px] font-black cursor-pointer"
                                title="テキスト微調整モーダルを開く"
                              >
                                文字編集
                              </button>
                              <button
                                type="button"
                                onClick={cancelPadEditEntry}
                                className="px-1.5 py-0.5 rounded bg-slate-900 hover:bg-slate-700 text-amber-300 border border-slate-600 text-[9.5px] font-black cursor-pointer"
                                title="修正モードを解除して通常入力へ戻る"
                              >
                                解除
                              </button>
                            </div>
                          </div>
                          {previewLine && previewLine !== line.text ? (
                            <p className="text-[11.5px] font-black text-amber-300 break-all">
                              ➔ 修正後: {previewLine}
                            </p>
                          ) : hasPadPitchEdits ? (
                            <p className="text-[10.5px] font-black text-amber-300">
                              ➔ 投球内容を修正中（下の「修正を反映」で確定）
                            </p>
                          ) : (
                            <p className="text-[10px] font-bold text-amber-200">
                              下のパッドで方向・結果をタップすると再入力できます（確定で「修正を反映」）
                            </p>
                          )}
                          {renderPendingPitchChipsSection("edit")}
                        </div>
                      );
                    }

                    return (
                      <button
                        key={line.id}
                        type="button"
                        onClick={() =>
                          line.entryType === "batter"
                            ? startPadEditEntry(line.id)
                            : openFineTuneModal(line.id)
                        }
                        title={
                          line.entryType === "batter"
                            ? "タップしてこの打席を入力パッドで再入力・修正"
                            : "タップしてこのイベント行を編集・削除"
                        }
                        className="w-full text-left py-0.5 px-1.5 -mx-1.5 rounded-md hover:bg-slate-800/80 active:bg-slate-800 flex items-center justify-between gap-1.5 transition-colors cursor-pointer group"
                      >
                        <span className="text-[11.5px] font-bold text-slate-100 break-all">
                          {line.text}
                        </span>
                        <span className="inline-flex items-center gap-0.5 text-[9.5px] font-black text-slate-500 group-hover:text-amber-300 shrink-0">
                          <Pencil className="w-3 h-3" />
                          <span className="hidden sm:inline">
                            {line.entryType === "batter" ? "再入力" : "編集"}
                          </span>
                        </span>
                      </button>
                    );
                  })
                )}

                {quickBrFeedback && (
                  <div className="mt-1 px-2 py-0.5 rounded-md bg-teal-500/20 border border-teal-400/50 text-[10.5px] font-black text-teal-200">
                    {quickBrFeedback}
                  </div>
                )}

                {!isPadEditMode &&
                  (previewLine || pendingPitches.length > 0) && (
                    <div
                      className={cn(
                        "mt-1 px-2 py-1 rounded-md border space-y-1",
                        previewLine
                          ? "bg-amber-400/15 border-amber-400/60"
                          : "bg-sky-500/12 border-sky-400/50"
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        {previewLine ? (
                          <>
                            <p className="text-[11.5px] font-black text-amber-300 break-all">
                              ➕ {previewLine}
                            </p>
                            <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[9.5px] font-black shrink-0">
                              確定待ち
                            </span>
                          </>
                        ) : (
                          <>
                            <p className="text-[11px] font-black text-sky-200 break-all">
                              ⚾ {displayedOrder}.
                              {isMyAttack && displayedBatterName
                                ? `${formatPlayerReportName(
                                    displayedBatterName,
                                    doc.showSurnameOnly
                                  )} `
                                : ""}
                              打席中
                            </p>
                            <span className="px-1.5 py-0.5 rounded bg-[#0f172a] text-amber-300 border border-sky-400/50 text-[9.5px] font-black font-mono shrink-0 tabular-nums">
                              B{pendingBallStrikeCount.balls}-S
                              {pendingBallStrikeCount.strikes}
                            </span>
                          </>
                        )}
                      </div>
                      {(pendingPitches.length > 0 ||
                        projectedTerminalPitch) &&
                        renderPendingPitchChipsSection("live")}
                    </div>
                  )}
              </div>
            ) : (
              <div className="font-sans text-[11px] leading-relaxed text-slate-100 whitespace-pre-wrap">
                {fullFormattedText}
              </div>
              )}
            </div>
          )}

          {/* 3アウト到達時のワンタップ次イニング誘導バー */}
          {!isPadEditMode && autoSituation.outs >= 3 && (
            <div className="shrink-0 px-2.5 py-1.5 bg-slate-950 border-t border-slate-800">
              <button
                type="button"
                onClick={() => handleStepHalfInning(1)}
                className="w-full py-1.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-2xs transition-all active:scale-98 cursor-pointer"
              >
                <span>⚾️ 3アウトチェンジ！ 次の「{nextHalfLabel}」へ進む</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* ════════════════════════════════════════════════════════════════
            BOTTOM DOCK: ボトムナビの代わりに最下部へ固定配置する片手操作パッド
           ════════════════════════════════════════════════════════════════ */}
        <div className="shrink-0 bg-card border-t-2 border-[#0f172a] shadow-[0_-4px_12px_rgba(15,23,42,0.08)] px-2 pt-1.5 pb-[max(env(safe-area-inset-bottom),8px)] space-y-1 select-none">
          {/* ① 状況・打者・4列投球バー */}
          <div
            className={cn(
              "rounded-xl border px-2 py-1 space-y-1",
              isPadEditMode
                ? "border-amber-500 bg-amber-500/10"
                : "border-border bg-muted/50"
            )}
          >
            {/* 上段: 回送り(修正中は打席前ラベル) ＋ アウト ＋ 走者 ＋ 走塁追記/戻す(修正中は解除) */}
            <div className="flex items-center justify-between gap-1">
              {isPadEditMode ? (
                <span
                  className="inline-flex items-center gap-1 px-2 h-6 rounded-lg bg-[#0f172a] text-amber-300 text-[10px] font-black shrink-0"
                  title="修正中の打席が始まる直前のアウト数・塁上走者（タップで微調整可）"
                >
                  <Pencil className="w-3 h-3 shrink-0" />
                  <span>打席前:</span>
                </span>
              ) : (
                <div className="inline-flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleStepHalfInning(-1)}
                    disabled={doc.activeInning === 1 && !doc.activeIsBottom}
                    className="w-6 h-6 rounded-lg border border-border bg-card hover:bg-accent disabled:opacity-40 flex items-center justify-center text-foreground cursor-pointer"
                    title="前の回へ"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-1.5 py-0.5 rounded-md bg-[#0f172a] text-white text-[10.5px] font-black">
                    {doc.activeInning}回{doc.activeIsBottom ? "裏" : "表"}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleStepHalfInning(1)}
                    className="w-6 h-6 rounded-lg border border-border bg-card hover:bg-accent flex items-center justify-center text-foreground cursor-pointer"
                    title="次の回へ"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* アウト数（通常時はイニング現在状況、パッド修正中は対象打席の直前アウト） */}
              <div className="inline-flex items-center gap-1 bg-card border border-border rounded-lg px-1.5 h-6 shrink-0">
                {[0, 1, 2].map((o) => {
                  const active =
                    o < (effectiveOutsBefore >= 3 ? 3 : effectiveOutsBefore);
                  return (
                    <button
                      key={o}
                      type="button"
                      onClick={() => {
                        const target =
                          o + 1 === effectiveOutsBefore ? o : o + 1;
                        if (isPadEditMode) {
                          setPadEditSituOuts(target);
                          if (target >= 3) {
                            setPadEditSituRunners([]);
                          }
                          return;
                        }
                        updateCurrentHalfSituation({ outs: target });
                      }}
                      className={cn(
                        "w-3.5 h-3.5 rounded-full border transition-all cursor-pointer",
                        active
                          ? "bg-slate-900 border-slate-900"
                          : "bg-muted border-slate-300"
                      )}
                      title={`${o + 1}アウトに切替`}
                    />
                  );
                })}
                <span className="text-[10px] font-black font-mono text-foreground">
                  {effectiveOutsBefore >= 3 ? "3死" : `${effectiveOutsBefore}死`}
                </span>
              </div>

              {/* 走者ピル（通常時はイニング現在走者、パッド修正中は対象打席の直前走者） */}
              <div className="inline-flex items-center gap-0.5 shrink-0">
                {([1, 2, 3] as const).map((b) => {
                  const onBase = effectiveRunnersBefore.includes(b);
                  return (
                    <button
                      key={b}
                      type="button"
                      onClick={() => {
                        const next = onBase
                          ? effectiveRunnersBefore.filter((x) => x !== b)
                          : normalizeRunnersList([
                              ...effectiveRunnersBefore,
                              b,
                            ]);
                        if (isPadEditMode) {
                          if (effectiveOutsBefore >= 3) {
                            setPadEditSituOuts(2);
                          }
                          setPadEditSituRunners(next);
                          return;
                        }
                        updateCurrentHalfSituation({
                          outs: effectiveOutsBefore >= 3 ? 2 : undefined,
                          runners: next,
                        });
                      }}
                      className={cn(
                        "px-1.5 h-6 rounded-lg text-[10px] font-black border transition-all cursor-pointer",
                        onBase
                          ? "bg-amber-400 text-slate-950 border-amber-500"
                          : "bg-card text-muted-foreground border-border hover:text-foreground"
                      )}
                    >
                      {b}塁
                    </button>
                  );
                })}
              </div>

              {/* 直前走塁追記（短押し＝モーダル / 長押しスライド＝重盗・二盗・三盗・暴投等を即記録！） ＆ 戻す/解除 */}
              <div className="inline-flex items-center gap-1 ml-auto shrink-0">
                <FlickPadButton
                  label="走塁"
                  disabled={
                    isPadEditMode
                      ? brOutsBefore >= 3 || brRunnersBefore.length === 0
                      : (!lastBatterEntry &&
                          effectiveRunnersBefore.length === 0) ||
                        (effectiveOutsBefore >= 3 && !lastBatterEntry)
                  }
                  title="タップで走塁追記モーダル / 長押しスライドで重盗・二盗・暴投などを即記録"
                  popupTitle="走塁プレー（スライドして離すと即記録）"
                  options={quickBaserunningOptions}
                  onShortTap={() => {
                    if (targetFollowUpEntry) {
                      openFollowUpModal();
                    }
                  }}
                  onSelectOption={(opt) =>
                    handleQuickBaserunningFlick(opt.value)
                  }
                  contextKey={padContextKey}
                  leadingIcon={
                    <Footprints className="w-3 h-3 text-teal-600 shrink-0" />
                  }
                  className="px-1.5 pr-2.5 h-6 rounded-lg border border-border bg-card hover:bg-muted disabled:opacity-40 text-[10px] font-black text-foreground inline-flex items-center gap-0.5 cursor-pointer active:scale-95"
                />
                {isPadEditMode ? (
                  <button
                    type="button"
                    onClick={cancelPadEditEntry}
                    className="px-2 h-6 rounded-lg border border-[#0f172a] bg-[#0f172a] hover:bg-slate-800 text-[10px] font-black text-white inline-flex items-center gap-0.5 cursor-pointer active:scale-95"
                    title="修正モードを解除して新規入力へ戻る"
                  >
                    <X className="w-3 h-3 text-amber-300 shrink-0" />
                    <span>解除</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!lastEntryForUndo}
                    onClick={handleUndoLastEntry}
                    className={cn(
                      "px-1.5 h-6 rounded-lg border text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer active:scale-95 transition-all disabled:opacity-40 disabled:cursor-not-allowed",
                      isUndoArmed
                        ? "border-rose-700 bg-rose-600 hover:bg-rose-700 text-white ring-2 ring-rose-300"
                        : "border-border bg-card hover:bg-muted text-foreground"
                    )}
                    title={
                      isUndoArmed
                        ? "もう一度押すと直前の1行を取り消します"
                        : "2回タップで直前の1行を取り消す（誤操作ガード付）"
                    }
                  >
                    <Undo2
                      className={cn(
                        "w-3 h-3 shrink-0",
                        isUndoArmed ? "text-white" : "text-slate-600"
                      )}
                    />
                    <span>{isUndoArmed ? "消す?" : "戻す"}</span>
                  </button>
                )}
              </div>
            </div>

            {!isPadEditMode && isUndoArmed && lastEntryForUndo && (
              <div className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/60">
                <p className="text-[10px] font-black text-rose-800 dark:text-rose-200 truncate min-w-0">
                  「{undoArmedSummary}」を取消？ もう一度「消す?」で実行
                </p>
                <button
                  type="button"
                  onClick={() => setIsUndoArmed(false)}
                  aria-label="取り消し確認をキャンセル"
                  className="px-1.5 h-5 rounded-md border border-rose-300 dark:border-rose-700 bg-card text-[9.5px] font-black text-rose-700 dark:text-rose-200 shrink-0 cursor-pointer active:scale-95"
                >
                  中止
                </button>
              </div>
            )}

            {/* 中段: 現在の打者(修正中は対象行の打者) ＆ サブ操作ボタン */}
            <div className="flex items-center justify-between gap-1 pt-1 border-t border-border/70">
              <div className="flex items-center gap-1 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => handleShiftOrder(-1)}
                  className="w-6 h-6 rounded-lg bg-card border border-border text-xs font-black text-foreground flex items-center justify-center shrink-0 cursor-pointer active:scale-95"
                >
                  -
                </button>
                <span
                  className={cn(
                    "px-1.5 py-0.5 rounded-lg font-mono text-[10.5px] font-black shrink-0",
                    isPadEditMode
                      ? "bg-amber-400 text-slate-950 border border-amber-500"
                      : "bg-[#0f172a] text-white"
                  )}
                >
                  {displayedOrder}番
                </span>
                <button
                  type="button"
                  onClick={() => handleShiftOrder(1)}
                  className="w-6 h-6 rounded-lg bg-card border border-border text-xs font-black text-foreground flex items-center justify-center shrink-0 cursor-pointer active:scale-95"
                >
                  +
                </button>

                {isMyAttack ? (
                  <button
                    type="button"
                    onClick={openBatterQuickModal}
                    className={cn(
                      "min-w-0 ml-0.5 px-2 h-6 rounded-lg border text-left inline-flex items-center gap-1 transition-all cursor-pointer active:scale-95",
                      displayedBatterName
                        ? "bg-card border-border hover:border-primary/40 text-foreground"
                        : "bg-amber-500/15 border-amber-500/45 text-amber-800 dark:text-amber-300"
                    )}
                    title="タップして打者の選手名・守備位置を設定"
                  >
                    {displayedBatterName ? (
                      <>
                        <span className="text-xs font-black truncate">
                          {formatPlayerReportName(
                            displayedBatterName,
                            doc.showSurnameOnly
                          )}
                        </span>
                        {displayedBatterSlot && (
                          <span className="text-[9.5px] font-bold text-muted-foreground shrink-0">
                            (
                            {normalizeReportPositionCode(
                              displayedBatterSlot.position
                            )}
                            )
                          </span>
                        )}
                        <Pencil className="w-2.5 h-2.5 text-muted-foreground shrink-0" />
                      </>
                    ) : (
                      <span className="text-[10.5px] font-black truncate">
                        ＋{displayedOrder}番を設定
                      </span>
                    )}
                  </button>
                ) : (
                  <span className="text-[10.5px] font-bold text-muted-foreground ml-1 truncate">
                    {isPadEditMode ? "相手打者（修正中）" : "相手打者"}
                    {(doc.opponentBatterCount || 9) > 9
                      ? `（全${doc.opponentBatterCount}人打順）`
                      : "（番号のみ）"}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {isPadEditMode && padEditingEntry ? (
                  <>
                    {effectiveEditChains.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setPadEditChainedPlays([])}
                        className="inline-flex items-center gap-0.5 px-1.5 h-6 rounded-lg bg-card border border-border hover:bg-muted text-[10px] font-black text-muted-foreground hover:text-rose-600 cursor-pointer active:scale-95"
                        title="この行に連結されている盗塁・走塁記録をクリア"
                      >
                        <X className="w-3 h-3" />
                        <span>走塁解除</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => openFineTuneModal(padEditingEntry.id)}
                      className={cn(
                        "inline-flex items-center gap-0.5 px-1.5 h-6 rounded-lg border text-[10px] font-black cursor-pointer active:scale-95",
                        hasCustomOverride
                          ? "bg-amber-400 text-slate-950 border-amber-500"
                          : "bg-card text-foreground border-border hover:bg-muted"
                      )}
                      title="自由テキストやアウト・得点を直接編集"
                    >
                      <SlidersHorizontal className="w-3 h-3" />
                      <span>文字微調整</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        handleDeleteRecordedEntryById(padEditingEntry.id)
                      }
                      className="inline-flex items-center gap-0.5 px-1.5 h-6 rounded-lg bg-rose-600 hover:bg-rose-700 border border-rose-700 text-white text-[10px] font-black cursor-pointer active:scale-95"
                      title="この記録行を削除"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>行削除</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={openSubstitutionModal}
                      className="inline-flex items-center gap-0.5 px-1.5 h-6 rounded-lg bg-card border border-border hover:bg-muted text-[10px] font-black text-primary cursor-pointer active:scale-95"
                    >
                      <UserPlus className="w-3 h-3" />
                      <span>{isMyAttack ? "代打/走" : "交代"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openFineTuneModal()}
                      className={cn(
                        "inline-flex items-center gap-0.5 px-1.5 h-6 rounded-lg border text-[10px] font-black cursor-pointer active:scale-95",
                        hasCustomOverride
                          ? "bg-amber-400 text-slate-950 border-amber-500"
                          : "bg-card text-foreground border-border hover:bg-muted"
                      )}
                    >
                      <SlidersHorizontal className="w-3 h-3" />
                      <span>微調整</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsGameSetPanelOpen(true)}
                      className={cn(
                        "inline-flex items-center gap-0.5 px-1.5 h-6 rounded-lg border text-[10px] font-black cursor-pointer active:scale-95",
                        doc.isGameFinished
                          ? "bg-emerald-600 text-white border-emerald-600"
                          : "bg-card text-foreground border-border hover:bg-muted"
                      )}
                    >
                      <Flag
                        className={cn(
                          "w-3 h-3",
                          doc.isGameFinished ? "text-white" : "text-amber-500"
                        )}
                      />
                      <span>{doc.isGameFinished ? "終了ON" : "終了"}</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* 下段: 球数カウンター ＆ 規定ワンタップ切替ピル */}
            <div className="pt-1 border-t border-border/70 space-y-1">
              <div className="flex items-center justify-between gap-1 min-w-0">
                <div className="flex items-center gap-1 min-w-0 overflow-hidden">
                  <span className="text-[10px] font-black text-foreground truncate tabular-nums">
                    ⚾{" "}
                    {formatPlayerReportName(
                      pitchSummary.activeMyPitcherName,
                      doc.showSurnameOnly
                    )}
                    : {liveMyPitcherTotal}球
                    {pitchSpec.limit ? `/${pitchSpec.limit}` : ""}
                  </span>
                  {pitchAlert.level !== "none" && pitchAlert.badgeText && (
                    <span
                      className={cn(
                        "px-1.5 py-0.5 rounded border text-[9px] font-black leading-none shrink-0 tabular-nums",
                        getPitchAlertChipClasses(pitchAlert.level)
                      )}
                    >
                      {pitchAlert.badgeText}
                    </span>
                  )}
                  {isMyAttack &&
                    (liveOpponentPitchTotal > 0 ||
                      pendingBallStrikeCount.officialPitchCount > 0) && (
                      <span className="text-[9.5px] font-bold text-muted-foreground shrink-0 tabular-nums">
                        ｜相手投:{liveOpponentPitchTotal}球
                      </span>
                    )}
                  {pendingPitches.length > 0 && (
                    <span
                      title={pendingPitches
                        .map(getLiveReportPitchShortLabel)
                        .join(" → ")}
                      className="px-1.5 py-0.5 rounded bg-[#0f172a] text-amber-300 text-[9px] font-black font-mono leading-none shrink-0 tabular-nums inline-flex items-center gap-1"
                    >
                      <span>
                        B{pendingBallStrikeCount.balls}-S
                        {pendingBallStrikeCount.strikes}(
                        {pendingBallStrikeCount.officialPitchCount}球
                        {pendingBallStrikeCount.pickoffCount > 0
                          ? `・牽${pendingBallStrikeCount.pickoffCount}`
                          : ""}
                        )
                      </span>
                      {lastSpecialPitchTag && (
                        <span className="px-1 py-0.2 rounded bg-slate-700 text-sky-200 text-[8px] font-sans font-black leading-none">
                          {lastSpecialPitchTag}
                        </span>
                      )}
                    </span>
                  )}
                </div>

                {/* 球数規定ワンタップ切替ピル (70球 / 100球 / なし) */}
                <div className="inline-flex items-center bg-card border border-border rounded-lg p-0.5 shrink-0">
                  {(
                    [
                      { target: 70 as const, label: "70球", activeLimit: 70 },
                      { target: 100 as const, label: "100球", activeLimit: 100 },
                      { target: "none" as const, label: "なし", activeLimit: null },
                    ] as const
                  ).map((item) => {
                    const isManualSelected = doc.pitchLimitOverride === item.target;
                    const isEffectiveDefault =
                      doc.pitchLimitOverride == null &&
                      pitchSpec.limit === item.activeLimit;
                    return (
                      <button
                        key={String(item.target)}
                        type="button"
                        onClick={() => handleQuickSwitchPitchRule(item.target)}
                        title={`1日の球数制限基準を「${item.label}」に切替（再タップで規定自動へ戻す）`}
                        className={cn(
                          "px-1.5 py-0.5 rounded text-[9.5px] font-black leading-none transition-colors cursor-pointer",
                          isManualSelected
                            ? "bg-[#0f172a] text-white"
                            : isEffectiveDefault
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 1行球数入力バー（4列広幅）: [ボール(長押し)] [ストライク(長押し/2S即メニュー)] [ファウル(長押し)] [牽制(タップ/長押し)] */}
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,1.05fr)_minmax(0,0.9fr)] gap-1">
                <FlickPadButton
                  label={isBallCountFull ? "B→四球" : "ボール"}
                  contextKey={padContextKey}
                  popupTitle="ボール／四死球クイック"
                  options={BALL_FLICK_OPTIONS}
                  onShortTap={() => handleAppendPendingPitch("ball")}
                  onSelectOption={(opt) =>
                    selectDirectOutcome(
                      opt.value.code,
                      opt.value.variant,
                      opt.value.activeChip ?? opt.shortActiveLabel ?? null,
                      true
                    )
                  }
                  hintDotClassName="text-emerald-100/85"
                  title={
                    isBallCountFull
                      ? "3ボール：タップで四球を選択（長押しで死球・敬遠も選択可）"
                      : "短押しでボール (+1)・長押しで四球/死球/敬遠"
                  }
                  className="h-[26px] px-1 rounded-lg border border-emerald-600 bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-black inline-flex items-center justify-center whitespace-nowrap cursor-pointer active:scale-95"
                />
                <FlickPadButton
                  label={isStrikeCountFull ? "三振" : "ストライク"}
                  openPopupOnShortTap={isStrikeCountFull}
                  contextKey={padContextKey}
                  popupTitle={
                    isStrikeCountFull
                      ? "2ストライク → 三振種別を選択"
                      : "ストライク種別（長押し／フリック）"
                  }
                  options={strikeFlickOptions}
                  onShortTap={() => handleAppendPendingPitch("strike")}
                  onSelectOption={(opt) => {
                    if (opt.value.kind === "direct") {
                      selectDirectOutcome(
                        opt.value.code,
                        opt.value.variant,
                        opt.value.activeChip ?? opt.shortActiveLabel ?? null,
                        true
                      );
                    } else {
                      handleAppendPendingPitch(opt.value.pitch, true);
                    }
                  }}
                  hintDotClassName="text-slate-900/75"
                  title={
                    isStrikeCountFull
                      ? "2ストライク：タップまたは長押しで空振り/見逃し/振逃/3バントを選択"
                      : isCompactKeypad
                      ? "短押しで見逃し・長押しで空振り/バント/三振を選択"
                      : "短押しで見逃し・長押しで空振り/バントストライク"
                  }
                  className={cn(
                    "h-[26px] px-1.5 rounded-lg border text-[10px] font-black inline-flex items-center justify-center whitespace-nowrap cursor-pointer active:scale-95",
                    isStrikeCountFull
                      ? "border-amber-600 bg-amber-400 hover:bg-amber-500 text-slate-950 ring-2 ring-amber-300/80"
                      : "border-amber-500 bg-amber-400 hover:bg-amber-500 text-slate-950"
                  )}
                />
                <FlickPadButton
                  label="ファウル"
                  contextKey={padContextKey}
                  popupTitle="ファウル種別（長押し／フリック）"
                  options={foulFlickOptions}
                  onShortTap={() => handleAppendPendingPitch("foul")}
                  onSelectOption={(opt) =>
                    handleAppendPendingPitch(opt.value, true)
                  }
                  hintDotClassName="text-slate-200/80"
                  title={
                    isStrikeCountFull
                      ? "短押しで通常ファウル（粘り）・長押しでバントファウル（スリーバント失敗）"
                      : "短押しで通常ファウル・長押しでバントファウル"
                  }
                  className="h-[26px] px-1.5 rounded-lg border border-slate-600 bg-slate-700 hover:bg-slate-800 text-white text-[10px] font-black inline-flex items-center justify-center whitespace-nowrap cursor-pointer active:scale-95"
                />
                <FlickPadButton
                  label={
                    activePickoffBases.length === 1
                      ? `牽制${activePickoffBases[0]}`
                      : "牽制"
                  }
                  disabled={activePickoffBases.length === 0}
                  openPopupOnShortTap={activePickoffBases.length >= 2}
                  contextKey={padContextKey}
                  popupTitle="牽制塁を選択"
                  options={pickoffFlickOptions}
                  onShortTap={() => {
                    if (activePickoffBases.length !== 1) return;
                    const singleBase = activePickoffBases[0];
                    handleAppendPendingPitch(
                      singleBase === 1
                        ? "pickoff_1b"
                        : singleBase === 2
                        ? "pickoff_2b"
                        : "pickoff_3b"
                    );
                  }}
                  onSelectOption={(opt) =>
                    handleAppendPendingPitch(opt.value, true)
                  }
                  hintDotClassName="text-cyan-100/80"
                  title={
                    activePickoffBases.length === 0
                      ? "走者がいないため牽制は記録できません"
                      : activePickoffBases.length === 1
                      ? `${activePickoffBases[0]}塁へ牽制（球数・カウント対象外）`
                      : "タップ／長押しで牽制する塁を選択（球数・カウント対象外）"
                  }
                  className="h-[26px] px-1 rounded-lg border border-cyan-700 bg-cyan-700 hover:bg-cyan-800 disabled:border-border disabled:bg-muted disabled:text-muted-foreground disabled:opacity-45 disabled:cursor-not-allowed text-white text-[10px] font-black inline-flex items-center justify-center whitespace-nowrap cursor-pointer active:scale-95"
                />
              </div>
            </div>
          </div>

          {/* ② 片手親指キーパッド（投球直結[標準時] → バックネット裏ダイヤモンド → 打球結果2×5） */}
          <div className="space-y-1">
            {/* 投球直結行（4列：標準パッド時のみ表示、省パッド時は上段ボール/ストライクへ統合） */}
            {!isCompactKeypad && (
              <div className="grid grid-cols-4 gap-1">
                {DIRECT_PAD_OUTCOMES.map((item) => {
                  const isSelected =
                    item.code === "strikeout_swing"
                      ? selectedDirect === "strikeout_swing" ||
                        selectedDirect === "dropped_3rd_safe" ||
                        selectedDirect === "dropped_3rd_out"
                      : item.code === "walk"
                      ? selectedDirect === "walk" || selectedDirect === "ibb"
                      : selectedDirect === item.code;
                  const resolvedActiveLabel =
                    item.code === "strikeout_swing"
                      ? selectedDirect === "dropped_3rd_safe"
                        ? selectedDirectActiveChip ?? "振逃生"
                        : selectedDirect === "dropped_3rd_out"
                        ? selectedDirectActiveChip ?? "振逃死"
                        : selectedDirect === "strikeout_swing"
                        ? selectedDirectActiveChip
                        : null
                      : item.code === "walk"
                      ? selectedDirect === "ibb"
                        ? selectedDirectActiveChip ?? "敬遠"
                        : selectedDirect === "walk"
                        ? selectedDirectActiveChip
                        : null
                      : isSelected
                      ? selectedDirectActiveChip
                      : null;
                  const shouldHighlight =
                    !isSelected &&
                    ((isStrikeCountFull &&
                      (item.code === "strikeout_swing" ||
                        item.code === "strikeout_look")) ||
                      (isBallCountFull && item.code === "walk"));
                  const isBtnDisabled = isDirectOutcomeDisabled(item.code);
                  return (
                    <FlickPadButton
                      key={item.code}
                      label={item.label}
                      disabled={isBtnDisabled}
                      activeLabel={resolvedActiveLabel}
                      isSelected={isSelected}
                      popupTitle={`「${item.label}」の詳細選択`}
                      options={getDirectFlickOptionsForSituation(item.code)}
                      onShortTap={() => selectDirectOutcome(item.code)}
                      onSelectOption={(opt) =>
                        selectDirectOutcome(
                          opt.value.code,
                          opt.value.variant,
                          opt.value.activeChip ?? opt.shortActiveLabel ?? null,
                          true
                        )
                      }
                      contextKey={padContextKey}
                      className={cn(
                        "h-[28px] px-1 rounded-lg border text-[11px] font-black transition-all cursor-pointer active:scale-95 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center",
                        isSelected
                          ? "bg-[#0f172a] text-white border-[#0f172a] shadow-2xs"
                          : item.tone === "reach"
                          ? cn(
                              "bg-sky-500/10 text-sky-800 dark:text-sky-300 border-sky-500/30 hover:bg-sky-500/15",
                              shouldHighlight && "ring-2 ring-emerald-500 border-emerald-600"
                            )
                          : cn(
                              "bg-slate-100 dark:bg-slate-800 text-foreground border-border hover:bg-muted",
                              shouldHighlight && "ring-2 ring-amber-400 border-amber-500"
                            )
                      )}
                    />
                  );
                })}
              </div>
            )}

            {/* 打球方向（バックネット裏視点の球場ダイヤモンド配置：上段 外野[緑] ／ 中段 遊・投・二 ／ 下段 三・捕・一） */}
            <div className="relative rounded-xl border border-emerald-600/35 dark:border-emerald-500/40 bg-emerald-100/50 dark:bg-emerald-950/35 p-1 overflow-hidden">
              <svg
                aria-hidden="true"
                viewBox="0 0 320 97"
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-0 w-full h-full"
              >
                <path
                  d="M 8 18 Q 160 -2 312 18"
                  fill="none"
                  stroke="rgba(5, 150, 105, 0.22)"
                  strokeWidth="1.2"
                />
                <line
                  x1="160"
                  y1="92"
                  x2="8"
                  y2="14"
                  stroke="rgba(16, 185, 129, 0.25)"
                  strokeWidth="1.2"
                />
                <line
                  x1="160"
                  y1="92"
                  x2="312"
                  y2="14"
                  stroke="rgba(16, 185, 129, 0.25)"
                  strokeWidth="1.2"
                />
                <polygon
                  points="160,34 264,72 160,92 56,72"
                  fill="rgba(217, 119, 6, 0.09)"
                  stroke="rgba(217, 119, 6, 0.24)"
                  strokeWidth="1.2"
                />
                <ellipse
                  cx="160"
                  cy="52"
                  rx="18"
                  ry="8"
                  fill="rgba(14, 165, 233, 0.10)"
                  stroke="rgba(14, 165, 233, 0.22)"
                  strokeWidth="1"
                />
              </svg>
              <div className="relative z-10 space-y-1">
                <div className="grid grid-cols-5 gap-1">
                  {OUTFIELD_DIRECTION_ROW.map(renderDirectionPadButton)}
                </div>
                <div className="grid grid-cols-12 gap-1">
                  {INFIELD_UPPER_DIRECTION_ROW.map(renderDirectionPadButton)}
                </div>
                <div className="grid grid-cols-12 gap-1">
                  {INFIELD_LOWER_DIRECTION_ROW.map(renderDirectionPadButton)}
                </div>
              </div>
            </div>

            {/* Row 1: アウト・バント系（5列 — 強襲ゴロ/邪飛/犠飛は方向連動＆長押しフリックに統合） */}
            <div className="grid grid-cols-5 gap-1">
              {BATTED_OUT_BUNT_ROW.map((item) => {
                const isSelected =
                  item.code === "groundout"
                    ? selectedBatted === "groundout" ||
                      selectedBatted === "hard_groundout"
                    : item.code === "flyout"
                    ? selectedBatted === "flyout" ||
                      selectedBatted === "foul_fly" ||
                      selectedBatted === "sac_fly"
                    : selectedBatted === item.code;
                const displayLabel =
                  item.code === "groundout"
                    ? selectedBatted === "hard_groundout" ||
                      selectedDirection.endsWith("強襲")
                      ? "強襲ゴロ"
                      : "ゴロ"
                    : item.code === "flyout"
                    ? selectedBatted === "foul_fly" ||
                      selectedDirection.endsWith("邪")
                      ? "邪飛"
                      : selectedBatted === "sac_fly"
                      ? "犠飛"
                      : "フライ"
                    : item.label;
                const activeLabel = isSelected
                  ? selectedBattedActiveChip ??
                    (item.code === "groundout" &&
                    selectedBatted === "hard_groundout"
                      ? "強襲ゴロ"
                      : item.code === "flyout" && selectedBatted === "foul_fly"
                      ? "邪飛"
                      : item.code === "flyout" && selectedBatted === "sac_fly"
                      ? "犠飛"
                      : null)
                  : null;
                const isBtnDisabled = isBattedOutcomeDisabled(item.code);
                return (
                  <FlickPadButton
                    key={item.code}
                    label={displayLabel}
                    disabled={isBtnDisabled}
                    activeLabel={activeLabel}
                    isSelected={isSelected}
                    popupTitle={`「${item.label}」の詳細選択`}
                    options={getBattedFlickOptionsForSituation(item.code)}
                    onShortTap={() => selectBattedOutcome(item.code)}
                    onSelectOption={(opt) =>
                      selectBattedOutcome(
                        opt.value.code,
                        opt.value.variant,
                        opt.value.activeChip ?? opt.shortActiveLabel ?? null,
                        true
                      )
                    }
                    contextKey={padContextKey}
                    className={cn(
                      "h-[30px] px-0.5 rounded-lg border text-[11px] font-black transition-all cursor-pointer active:scale-95 disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center",
                      isSelected
                        ? "bg-[#0f172a] text-white border-[#0f172a] shadow-2xs"
                        : item.group === "sac"
                        ? "bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/35 hover:bg-amber-500/20"
                        : "bg-card text-foreground border-border hover:bg-muted"
                    )}
                  />
                );
              })}
            </div>

            {/* Row 2: セーフ（安打・長打・エラー/野選）系（5列 — ヒットは方向連動自動判定＋長押し対応） */}
            <div className="grid grid-cols-5 gap-1">
              {BATTED_SAFE_ERROR_ROW.map((item) => {
                const isSelected =
                  item.code === "hit"
                    ? selectedBatted === "hit" ||
                      selectedBatted === "front_hit" ||
                      selectedBatted === "infield_hit"
                    : item.code === "homerun"
                    ? selectedBatted === "homerun" ||
                      selectedBatted === "rh_homerun"
                    : item.code === "error"
                    ? selectedBatted === "error" || selectedBatted === "fc"
                    : selectedBatted === item.code;
                const displayLabel =
                  item.code === "hit"
                    ? selectedBatted === "infield_hit"
                      ? "内野安打"
                      : selectedBatted === "front_hit"
                      ? "前ヒット"
                      : resolveSmartSingleButtonPreview(selectedDirection)
                    : item.code === "homerun"
                    ? selectedBatted === "rh_homerun"
                      ? "走本塁打"
                      : "本塁打"
                    : item.code === "error"
                    ? selectedBatted === "fc"
                      ? "野選"
                      : "エラー"
                    : item.label;
                const activeLabel = isSelected
                  ? selectedBattedActiveChip ??
                    (item.code === "hit" && selectedBatted === "infield_hit"
                      ? "内野安打"
                      : item.code === "hit" && selectedBatted === "front_hit"
                      ? "前ヒット"
                      : item.code === "homerun" &&
                        selectedBatted === "rh_homerun"
                      ? "走本塁打"
                      : item.code === "error" && selectedBatted === "fc"
                      ? "野選"
                      : null)
                  : null;
                return (
                  <FlickPadButton
                    key={item.code}
                    label={displayLabel}
                    activeLabel={activeLabel}
                    isSelected={isSelected}
                    popupTitle={`「${item.label}」の詳細選択`}
                    options={getBattedFlickOptionsForSituation(item.code)}
                    onShortTap={() => selectBattedOutcome(item.code)}
                    onSelectOption={(opt) =>
                      selectBattedOutcome(
                        opt.value.code,
                        opt.value.variant,
                        opt.value.activeChip ?? opt.shortActiveLabel ?? null,
                        true
                      )
                    }
                    contextKey={padContextKey}
                    className={cn(
                      "h-[30px] px-0.5 rounded-lg border text-[11px] font-black transition-all cursor-pointer active:scale-95 flex items-center justify-center",
                      isSelected
                        ? "bg-[#0f172a] text-white border-[#0f172a] shadow-2xs"
                        : item.group === "hit"
                        ? "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30 hover:bg-rose-500/15"
                        : "bg-purple-500/10 text-purple-700 dark:text-purple-300 border-purple-500/30 hover:bg-purple-500/15"
                    )}
                  />
                );
              })}
            </div>
          </div>

          {/* ③ 最下部・プレビュー ＆ 記録確定 / 修正反映バー（人間工学的ボトム固定・一言/走者切替は直上展開） */}
          <div
            className={cn(
              "rounded-xl border px-2 py-1.5 transition-all space-y-1.5",
              isPadEditMode
                ? "border-amber-500 bg-amber-500/12 shadow-2xs"
                : finalPlayText
                ? "border-primary bg-primary/8 shadow-2xs"
                : "border-border bg-muted/40"
            )}
          >
            {/* 走者がいる場合の自動進塁パターン切替ピル（確定バー直上に展開） */}
            {candidates.length > 1 && (
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-1 border-b border-border/70">
                <span
                  className={cn(
                    "text-[10px] font-black shrink-0",
                    isPadEditMode
                      ? "text-amber-800 dark:text-amber-300"
                      : "text-primary"
                  )}
                >
                  走者:
                </span>
                {candidates.map((cand, idx) => {
                  const active = idx === selectedCandidateIdx;
                  return (
                    <button
                      key={cand.id}
                      type="button"
                      onClick={() => {
                        setSelectedCandidateIdx(idx);
                        setCustomPlayText(null);
                        setCustomOutsAfter(null);
                        setCustomRunnersAfter(null);
                        setCustomRunsScored(null);
                      }}
                      className={cn(
                        "px-2 py-0.5 rounded-lg border text-[10px] font-black whitespace-nowrap transition-all cursor-pointer",
                        active
                          ? isPadEditMode
                            ? "bg-[#0f172a] text-white border-[#0f172a] shadow-2xs"
                            : "bg-primary text-primary-foreground border-primary shadow-2xs"
                          : "bg-card text-foreground border-border hover:bg-muted"
                      )}
                    >
                      {cand.chipLabel}
                    </button>
                  );
                })}
              </div>
            )}

            {/* 確定前の「一言」トレイ（ボタン押下時のみ確定バー直上に展開・攻守自動/手動切替＋カスタムプリセット＋自由入力） */}
            {finalPlayText && showReactionTray && (
              <div className="space-y-1 pb-1.5 border-b border-border/70">
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <div className="inline-flex items-center bg-muted p-0.5 rounded-lg border border-border shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setReactionSideOverride(isMyAttack ? null : "attack")
                        }
                        className={cn(
                          "px-2 py-0.5 rounded-md text-[10px] font-black transition-all cursor-pointer active:scale-95",
                          activeReactionSide === "attack"
                            ? "bg-rose-600 text-white shadow-2xs"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        攻撃
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setReactionSideOverride(!isMyAttack ? null : "defense")
                        }
                        className={cn(
                          "px-2 py-0.5 rounded-md text-[10px] font-black transition-all cursor-pointer active:scale-95",
                          activeReactionSide === "defense"
                            ? "bg-sky-700 text-white shadow-2xs"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        守備
                      </button>
                    </div>
                    <span className="text-[10px] font-black text-muted-foreground truncate">
                      {activeReactionSide === "attack" ? "攻撃用" : "守備用"}
                      {reactionSideOverride ? "（手動）" : ""}
                    </span>
                  </div>
                  {onOpenReactionPresetSetup && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenReactionPresetSetup(activeReactionSide)
                      }
                      className="inline-flex items-center gap-0.5 px-2 h-6 rounded-md border border-border bg-card hover:bg-muted text-[10px] font-black text-foreground shrink-0 cursor-pointer active:scale-95"
                    >
                      <Pencil className="w-2.5 h-2.5 text-primary shrink-0" />
                      <span>一言編集</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                  {reactionSuggestions.length > 0 ? (
                    reactionSuggestions.map((chip) => {
                      const isSelected = reactionText === chip;
                      return (
                        <button
                          key={chip}
                          type="button"
                          onClick={() =>
                            setReactionText(isSelected ? "" : chip)
                          }
                          className={cn(
                            "px-2 h-[26px] rounded-lg border text-[10.5px] font-black whitespace-nowrap transition-all cursor-pointer shrink-0 active:scale-95",
                            isSelected
                              ? "bg-amber-400 text-slate-950 border-amber-500"
                              : "bg-card text-foreground border-border hover:bg-muted"
                          )}
                        >
                          {chip}
                        </button>
                      );
                    })
                  ) : (
                    <span className="text-[10.5px] font-bold text-muted-foreground py-1">
                      プリセット未登録（設定から追加できます）
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={reactionText}
                    onChange={(e) => setReactionText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        (e.target as HTMLInputElement).blur();
                      }
                    }}
                    maxLength={40}
                    enterKeyHint="done"
                    placeholder={
                      activeReactionSide === "attack"
                        ? "攻撃の一言を自由入力（例: 先制タイムリー❗️）"
                        : "守備の一言を自由入力（例: ナイスピッチ❗️ / 好守備❗️）"
                    }
                    className="flex-1 min-w-0 h-8 px-2 rounded-lg border border-border bg-card text-base sm:text-xs font-bold text-foreground outline-none focus:border-primary"
                  />
                  {reactionText && (
                    <button
                      type="button"
                      onClick={() => setReactionText("")}
                      className="h-8 px-2 rounded-lg border border-border bg-card hover:bg-muted text-[10.5px] font-black text-muted-foreground shrink-0 cursor-pointer"
                    >
                      消す
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* 最下部固定アクション行（親指が往復せず常に同じ位置で押せる） */}
            <div className="flex items-center justify-between gap-1.5">
              <div className="min-w-0 flex-1 flex items-center gap-1.5">
                {isPadEditMode && (
                  <span className="px-1.5 py-0.5 rounded bg-[#0f172a] text-amber-300 text-[9.5px] font-black shrink-0">
                    修正
                  </span>
                )}
                {previewLine ? (
                  <>
                    {totalPreviewRunsScored > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-black shrink-0">
                        +{totalPreviewRunsScored}点
                      </span>
                    )}
                    <p className="text-xs font-black text-foreground truncate">
                      {previewLine}
                    </p>
                  </>
                ) : (
                  <p className="text-[10.5px] font-bold text-muted-foreground truncate">
                    {selectedDirection
                      ? `方向「${selectedDirection}」選択中 ➔ 結果を選択（長押しで詳細）`
                      : isPadEditMode
                      ? "新しい打球方向・結果をタップ ➔「修正を反映」"
                      : "ボタン選択（長押しスライドで詳細打球・重盗）➔「記録確定」"}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {(selectedDirection ||
                  selectedBatted ||
                  selectedDirect ||
                  hasCustomOverride) && (
                  <button
                    type="button"
                    onClick={resetPadSelection}
                    className="w-8 h-9 rounded-xl border border-border bg-card hover:bg-muted text-muted-foreground flex items-center justify-center cursor-pointer active:scale-95"
                    title="打球・結果の選択をクリアして選び直す"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
                {finalPlayText && (
                  <button
                    type="button"
                    onClick={() => setShowReactionTray((v) => !v)}
                    aria-expanded={showReactionTray}
                    className={cn(
                      "h-9 px-2.5 rounded-xl border text-[10.5px] font-black inline-flex items-center justify-center gap-0.5 transition-all active:scale-95 cursor-pointer",
                      reactionText.trim()
                        ? "bg-amber-400 text-slate-950 border-amber-500"
                        : showReactionTray
                        ? "bg-[#0f172a] text-white border-[#0f172a]"
                        : "bg-card text-foreground border-border hover:bg-muted"
                    )}
                    title="この打席に一言コメントを添えて確定する"
                  >
                    <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>一言</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={!finalPlayText}
                  onClick={handleRecordAtBat}
                  className={cn(
                    "h-9 px-4 rounded-xl disabled:bg-muted disabled:text-muted-foreground text-xs font-black inline-flex items-center justify-center gap-1 shadow-xs transition-all active:scale-95 cursor-pointer disabled:cursor-not-allowed",
                    isPadEditMode
                      ? "bg-amber-500 hover:bg-amber-600 text-slate-950"
                      : "bg-primary hover:bg-primary/90 text-primary-foreground"
                  )}
                >
                  {isPadEditMode ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>修正を反映</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-3.5 h-3.5" />
                      <span>記録確定</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* モーダル1: 現在打者のクイック設定モーダル（createPortal + z-[9999]） */}
      {mounted &&
        isBatterQuickModalOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/70 animate-in fade-in duration-150"
            role="dialog"
            aria-modal="true"
            onClick={() => setIsBatterQuickModalOpen(false)}
          >
            <div
              className="w-full sm:max-w-md max-h-[88dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden text-foreground"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-primary px-4 py-3 flex items-center justify-between shrink-0">
                <h3 className="text-sm font-black text-white">
                  {displayedOrder}番打者の設定
                  {isPadEditMode ? "（修正中の行）" : ""}
                </h3>
                <button
                  type="button"
                  onClick={() => setIsBatterQuickModalOpen(false)}
                  className="w-8 h-8 rounded-xl bg-slate-800 text-slate-200 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 overflow-y-auto space-y-3 flex-1">
                {onOpenLineupEditor && !isPadEditMode && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsBatterQuickModalOpen(false);
                      onOpenLineupEditor();
                    }}
                    className="w-full py-2 px-3 rounded-xl bg-[#0f172a] hover:bg-slate-800 text-white border border-slate-700 text-xs font-black flex items-center justify-between gap-2 cursor-pointer active:scale-95"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span>スタメン・控え編成画面を開く（一括設定）</span>
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                  </button>
                )}

                {rosterPlayers.length > 0 && (
                  <div className="space-y-1">
                    <label className="block text-xs font-black text-muted-foreground">
                      チーム名簿から1タップ選択
                    </label>
                    <LiffSelect
                      value={quickBatterPlayerId}
                      onChange={(pid) => {
                        setQuickBatterPlayerId(pid);
                        const matched = rosterPlayers.find(
                          (rp) => rp.id === pid
                        );
                        if (matched) {
                          setQuickBatterName(matched.name);
                        }
                      }}
                      options={[
                        {
                          value: "",
                          label: "手入力する（名簿未選択）",
                        },
                        ...rosterPlayers.map((rp) => {
                          const otherSlot = !isPadEditMode
                            ? activeLineup.find(
                                (s) =>
                                  s.order !== displayedOrder &&
                                  s.playerId === rp.id &&
                                  Boolean(s.playerName.trim() || s.playerId)
                              )
                            : undefined;
                          const isDhStarter =
                            !isPadEditMode &&
                            doc.dhStarterPitcher?.playerId === rp.id;
                          const cond = normalizePlayerConditionStatus(
                            rp.conditionStatus
                          );
                          const att = doc.myAttendance?.[rp.id];
                          const isLocked = Boolean(
                            otherSlot ||
                              isDhStarter ||
                              cond === "rehab" ||
                              att === "absent" ||
                              att === "excluded"
                          );
                          let badge: string | undefined =
                            rp.mainPosition || undefined;
                          let badgeTone: LiffSelectBadgeTone = "slate";
                          if (otherSlot) {
                            badge = `出場中(${otherSlot.order}番)`;
                            badgeTone = "slate";
                          } else if (isDhStarter) {
                            badge = "出場中(先発P)";
                            badgeTone = "slate";
                          } else if (cond === "rehab") {
                            badge = "調整中(出場不可)";
                            badgeTone = "rose";
                          } else if (att === "absent") {
                            badge = "欠席";
                            badgeTone = "rose";
                          } else if (att === "excluded") {
                            badge = "対象外";
                            badgeTone = "slate";
                          } else if (cond === "restricted") {
                            badge = "⚠️一部制限";
                            badgeTone = "amber";
                          }
                          const workloadSub =
                            (rp.yesterdayPitches ?? 0) > 0 ||
                            (rp.last7DaysPitches ?? 0) > 0
                              ? `⚾ 前日${rp.yesterdayPitches ?? 0}球・7日計${
                                  rp.last7DaysPitches ?? 0
                                }球`
                              : undefined;
                          return {
                            value: rp.id,
                            label: `${
                              rp.uniformNumber ? `#${rp.uniformNumber} ` : ""
                            }${rp.name}`,
                            sublabel: rp.conditionNote?.trim() || workloadSub,
                            badge,
                            badgeTone,
                            disabled: isLocked,
                            keywords: `${rp.uniformNumber || ""} ${rp.name}`,
                          };
                        }),
                      ]}
                      title={`${displayedOrder}番打者を名簿から選択`}
                      size="md"
                      searchable={true}
                      searchPlaceholder="選手名・背番号で検索..."
                      className="w-full"
                    />
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <label className="block text-xs font-black text-muted-foreground">
                      守備位置
                    </label>
                    <LiffSelect
                      value={normalizeReportPositionCode(quickBatterPos)}
                      onChange={(val) => setQuickBatterPos(val)}
                      options={[
                        ...POSITION_OPTIONS.map((p) => {
                          const occupiedSlot =
                            !isPadEditMode && p.code !== "D"
                              ? activeLineup.find(
                                  (s) =>
                                    s.order !== displayedOrder &&
                                    Boolean(s.playerId || s.playerName.trim()) &&
                                    normalizeReportPositionCode(s.position) ===
                                      p.code
                                )
                              : undefined;
                          const occupiedByDhPitcher =
                            !isPadEditMode &&
                            p.code === "1" &&
                            Boolean(
                              doc.dhStarterPitcher &&
                                (doc.dhStarterPitcher.playerId ||
                                  doc.dhStarterPitcher.playerName.trim())
                            );
                          return {
                            value: p.code,
                            label: p.shortLabel,
                            badge: occupiedSlot
                              ? `${occupiedSlot.order}番設定中`
                              : occupiedByDhPitcher
                              ? "DH先発P"
                              : undefined,
                            badgeTone: "slate" as const,
                            disabled: Boolean(
                              occupiedSlot || occupiedByDhPitcher
                            ),
                          };
                        }),
                        { value: "打", label: "打" },
                      ]}
                      title="守備位置を選択"
                      size="md"
                      searchable={false}
                      className="w-full"
                    />
                  </div>

                  <div className="col-span-2 space-y-1">
                    <label className="block text-xs font-black text-muted-foreground">
                      選手名（自由入力も可）
                    </label>
                    <input
                      type="text"
                      value={quickBatterName}
                      onChange={(e) => setQuickBatterName(e.target.value)}
                      placeholder="例: 山田 太郎"
                      className="w-full h-10 rounded-xl border border-border bg-card px-3 text-base sm:text-xs font-black text-foreground outline-none focus:border-primary"
                    />
                  </div>
                </div>
              </div>

              <div className="border-t border-border bg-muted/40 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 flex gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsBatterQuickModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-border bg-card text-xs font-black text-foreground cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={handleSaveQuickBatter}
                  className="flex-1 py-2.5 rounded-xl bg-primary text-primary-foreground text-xs font-black cursor-pointer active:scale-95"
                >
                  設定する
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* モーダル2: 打席結果・記録行・状況の微調整モーダル（createPortal + z-[9999]） */}
      {mounted &&
        showCustomOverride &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/70 animate-in fade-in duration-150"
            role="dialog"
            aria-modal="true"
            onClick={() => setShowCustomOverride(false)}
          >
            <div
              className="w-full sm:max-w-md max-h-[88dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden text-foreground"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 px-4 py-3 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-amber-400" />
                  <h3 className="text-sm font-black text-white">
                    打席結果・走者・得点の微調整
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCustomOverride(false)}
                  className="w-8 h-8 rounded-xl bg-slate-800 text-slate-200 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* モード切替タブ */}
              <div className="px-4 pt-3 pb-1 bg-card shrink-0">
                <div className="grid grid-cols-3 gap-1 bg-muted p-1 rounded-xl border border-border">
                  <button
                    type="button"
                    disabled={(currentHalf?.entries.length || 0) === 0}
                    onClick={() => {
                      const entries = currentHalf?.entries || [];
                      if (!editingRecordedEntry && entries.length > 0) {
                        const latest = entries[entries.length - 1];
                        if (latest) {
                          setEditingRecordedEntry(cloneEntryForEdit(latest));
                        }
                      }
                      setClearManualRunsOnEditSave(false);
                      setFineTuneTab("edit_recorded");
                    }}
                    className={cn(
                      "py-2 px-1.5 rounded-lg text-[11px] font-black transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed",
                      fineTuneTab === "edit_recorded"
                        ? "bg-[#0f172a] text-white shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    記録行を修正
                    {(currentHalf?.entries.length || 0) > 0
                      ? ` (${currentHalf!.entries.length})`
                      : ""}
                  </button>
                  <button
                    type="button"
                    onClick={() => setFineTuneTab("new_atbat")}
                    className={cn(
                      "py-2 px-1.5 rounded-lg text-[11px] font-black transition-colors cursor-pointer",
                      fineTuneTab === "new_atbat"
                        ? "bg-[#0f172a] text-white shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    今回の打席
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSituDraftOuts(autoSituation.outs);
                      setSituDraftRunners([...autoSituation.runners]);
                      setSituDraftRuns(autoSituation.runs);
                      setSituClearManualRuns(false);
                      setFineTuneTab("situation");
                    }}
                    className={cn(
                      "py-2 px-1.5 rounded-lg text-[11px] font-black transition-colors cursor-pointer",
                      fineTuneTab === "situation"
                        ? "bg-[#0f172a] text-white shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    状況・得点
                  </button>
                </div>
              </div>

              {fineTuneTab === "edit_recorded" && editingRecordedEntry ? (
                (() => {
                  const recFinal = getEffectiveEntryFinalState(
                    editingRecordedEntry
                  );
                  const halfEntries = currentHalf?.entries || [];
                  const modalPitches: LiveReportPitchType[] = Array.isArray(
                    editingRecordedEntry.pitches
                  )
                    ? editingRecordedEntry.pitches
                    : [];
                  const modalPitchSummary =
                    computeLiveReportBallStrikeCount(modalPitches);
                  const updateModalEntryPitches = (
                    next: LiveReportPitchType[]
                  ) => {
                    setEditingRecordedEntry({
                      ...editingRecordedEntry,
                      pitches: next.length > 0 ? next : undefined,
                      pitchCount:
                        next.length > 0
                          ? countOfficialLiveReportPitches(next)
                          : undefined,
                    });
                  };
                  let modalOfficialSeqNum = 0;
                  const numberedModalPitches = modalPitches.map(
                    (pitch, idx) => {
                      const isPickoff = isLiveReportPickoffEvent(pitch);
                      if (!isPickoff) modalOfficialSeqNum += 1;
                      return {
                        pitch,
                        idx,
                        pitchNum: isPickoff ? null : modalOfficialSeqNum,
                        isPickoff,
                      };
                    }
                  );
                  const selectedModalPitch =
                    editingModalPitchIdx !== null &&
                    editingModalPitchIdx >= 0 &&
                    editingModalPitchIdx < numberedModalPitches.length
                      ? numberedModalPitches[editingModalPitchIdx] ?? null
                      : null;

                  return (
                    <>
                      <div className="p-4 overflow-y-auto space-y-3.5 flex-1">
                        {halfEntries.length > 1 && (
                          <div className="space-y-1">
                            <label className="block text-[11px] font-black text-muted-foreground">
                              修正する記録行（{doc.activeInning}回
                              {doc.activeIsBottom ? "裏" : "表"}）
                            </label>
                            <LiffSelect
                              value={editingRecordedEntry.id}
                              onChange={(val) => {
                                const found = halfEntries.find(
                                  (ent) => ent.id === val
                                );
                                if (found) {
                                  setEditingRecordedEntry(
                                    cloneEntryForEdit(found)
                                  );
                                  setEditingModalPitchIdx(null);
                                  setClearManualRunsOnEditSave(false);
                                }
                              }}
                              options={halfEntries.map((ent, idx) => ({
                                value: ent.id,
                                label: `${idx + 1}行目: ${formatSinglePlayEntryLine(
                                  ent,
                                  isMyAttack,
                                  doc.showSurnameOnly
                                )}`,
                              }))}
                              size="sm"
                              searchable={false}
                              title="修正する記録行を選択"
                            />
                          </div>
                        )}

                        {editingRecordedEntry.entryType === "batter" && (
                          <button
                            type="button"
                            onClick={() =>
                              startPadEditEntry(editingRecordedEntry.id)
                            }
                            className="w-full py-2.5 px-3 rounded-xl bg-[#0f172a] hover:bg-slate-800 text-white border border-slate-700 text-xs font-black flex items-center justify-between gap-2 cursor-pointer active:scale-95"
                          >
                            <span className="inline-flex items-center gap-1.5">
                              <Zap className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                              <span>この行を入力パッドで再入力・修正する</span>
                            </span>
                            <ChevronRight className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                          </button>
                        )}

                        <div className="rounded-xl border border-primary/35 bg-primary/8 px-3 py-2 text-xs font-black text-foreground">
                          プレビュー:{" "}
                          {formatSinglePlayEntryLine(
                            editingRecordedEntry,
                            isMyAttack,
                            doc.showSurnameOnly
                          )}
                        </div>

                        {editingRecordedEntry.entryType !== "batter" ? (
                          <div className="space-y-1">
                            <label className="block text-xs font-black text-muted-foreground">
                              イベント・交代テキスト
                            </label>
                            <input
                              type="text"
                              value={editingRecordedEntry.eventText}
                              onChange={(e) =>
                                setEditingRecordedEntry({
                                  ...editingRecordedEntry,
                                  eventText: e.target.value,
                                })
                              }
                              className="w-full h-10 rounded-xl border border-border bg-card px-3 text-base sm:text-xs font-black text-foreground outline-none focus:border-primary"
                            />
                          </div>
                        ) : (
                          <>
                            <div className="grid grid-cols-3 gap-2">
                              <div>
                                <label className="block text-[11px] font-black text-muted-foreground mb-1">
                                  打順
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  max={20}
                                  value={editingRecordedEntry.battingOrder}
                                  onChange={(e) =>
                                    setEditingRecordedEntry({
                                      ...editingRecordedEntry,
                                      battingOrder: Math.max(
                                        1,
                                        Number(e.target.value) || 1
                                      ),
                                    })
                                  }
                                  className="w-full h-10 rounded-xl border border-border bg-card px-2.5 text-base sm:text-xs font-black text-foreground outline-none focus:border-primary"
                                />
                              </div>
                              <div className="col-span-2">
                                <label className="block text-[11px] font-black text-muted-foreground mb-1">
                                  選手名（自チーム攻撃時）
                                </label>
                                <input
                                  type="text"
                                  value={editingRecordedEntry.batterName}
                                  onChange={(e) =>
                                    setEditingRecordedEntry({
                                      ...editingRecordedEntry,
                                      batterName: e.target.value,
                                    })
                                  }
                                  placeholder="例: 山田 太郎"
                                  className="w-full h-10 rounded-xl border border-border bg-card px-3 text-base sm:text-xs font-black text-foreground outline-none focus:border-primary"
                                />
                              </div>
                            </div>

                            <div className="space-y-1">
                              <label className="block text-xs font-black text-muted-foreground">
                                プレー結果テキスト
                              </label>
                              <input
                                type="text"
                                value={editingRecordedEntry.playText}
                                onChange={(e) =>
                                  setEditingRecordedEntry({
                                    ...editingRecordedEntry,
                                    playText: e.target.value,
                                  })
                                }
                                className="w-full h-10 rounded-xl border border-border bg-card px-3 text-base sm:text-xs font-black text-foreground outline-none focus:border-primary"
                              />
                            </div>

                            <div className="space-y-1">
                              <label className="block text-xs font-black text-muted-foreground">
                                一言コメント・リアクション
                              </label>
                              <input
                                type="text"
                                value={editingRecordedEntry.reactionText}
                                onChange={(e) =>
                                  setEditingRecordedEntry({
                                    ...editingRecordedEntry,
                                    reactionText: e.target.value,
                                  })
                                }
                                placeholder={
                                  isMyAttack
                                    ? "例: ナイスバッティング❗️"
                                    : "例: ナイスピッチ❗️ / 好守備❗️"
                                }
                                className="w-full h-10 rounded-xl border border-border bg-card px-3 text-base sm:text-xs font-black text-foreground outline-none focus:border-primary"
                              />
                              {modalReactionSuggestions.length > 0 && (
                                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pt-0.5">
                                  {modalReactionSuggestions.map((chip) => {
                                    const isSelected =
                                      editingRecordedEntry.reactionText ===
                                      chip;
                                    return (
                                      <button
                                        key={chip}
                                        type="button"
                                        onClick={() =>
                                          setEditingRecordedEntry({
                                            ...editingRecordedEntry,
                                            reactionText: isSelected
                                              ? ""
                                              : chip,
                                          })
                                        }
                                        className={cn(
                                          "px-2 h-[26px] rounded-lg border text-[10.5px] font-black whitespace-nowrap transition-all cursor-pointer shrink-0 active:scale-95",
                                          isSelected
                                            ? "bg-amber-400 text-slate-950 border-amber-500"
                                            : "bg-card text-foreground border-border hover:bg-muted"
                                        )}
                                      >
                                        {chip}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>

                            {editingRecordedEntry.chainedPlays.length > 0 && (
                              <div className="space-y-1.5 rounded-xl border border-border bg-muted/35 p-2.5">
                                <span className="block text-[11px] font-black text-muted-foreground">
                                  続行プレー（盗塁・進塁など）
                                </span>
                                {editingRecordedEntry.chainedPlays.map(
                                  (cp, cpIdx) => (
                                    <div
                                      key={cp.id || cpIdx}
                                      className="flex items-center gap-1.5"
                                    >
                                      <input
                                        type="text"
                                        value={cp.playText}
                                        onChange={(e) => {
                                          const nextChains =
                                            editingRecordedEntry.chainedPlays.map(
                                              (item, i) =>
                                                i === cpIdx
                                                  ? {
                                                      ...item,
                                                      playText: e.target.value,
                                                    }
                                                  : item
                                            );
                                          setEditingRecordedEntry({
                                            ...editingRecordedEntry,
                                            chainedPlays: nextChains,
                                          });
                                        }}
                                        className="flex-1 h-9 rounded-lg border border-border bg-card px-2.5 text-base sm:text-xs font-black text-foreground outline-none focus:border-primary"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const nextChains =
                                            editingRecordedEntry.chainedPlays.filter(
                                              (_, i) => i !== cpIdx
                                            );
                                          setEditingRecordedEntry({
                                            ...editingRecordedEntry,
                                            chainedPlays: nextChains,
                                          });
                                        }}
                                        className="w-9 h-9 rounded-lg border border-border bg-card text-muted-foreground hover:text-red-600 flex items-center justify-center cursor-pointer"
                                        aria-label="続行プレーを削除"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  )
                                )}
                              </div>
                            )}

                            <div className="space-y-2 rounded-xl border border-border bg-muted/35 p-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="text-[11px] font-black text-muted-foreground shrink-0">
                                    投球履歴
                                  </span>
                                  <span className="text-[10.5px] font-black font-mono text-foreground tabular-nums truncate">
                                    B{modalPitchSummary.balls}-S
                                    {modalPitchSummary.strikes}（計
                                    {modalPitchSummary.officialPitchCount}球
                                    {modalPitchSummary.pickoffCount > 0
                                      ? `・牽${modalPitchSummary.pickoffCount}`
                                      : ""}
                                    ）
                                  </span>
                                </div>
                                {modalPitches.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      updateModalEntryPitches([]);
                                      setEditingModalPitchIdx(null);
                                    }}
                                    className="px-2 py-0.5 rounded-lg border border-border bg-card hover:bg-muted text-[10px] font-black text-muted-foreground hover:text-rose-600 cursor-pointer shrink-0"
                                  >
                                    全消去
                                  </button>
                                )}
                              </div>

                              {numberedModalPitches.length === 0 ? (
                                <p className="text-[10.5px] font-bold text-muted-foreground">
                                  投球履歴なし（下のボタンから追加できます）
                                </p>
                              ) : (
                                <div className="flex flex-wrap items-center gap-1">
                                  {numberedModalPitches.map((item) => (
                                    <button
                                      key={`modal-pitch-${item.pitch}-${item.idx}`}
                                      type="button"
                                      onClick={() =>
                                        setEditingModalPitchIdx((prev) =>
                                          prev === item.idx ? null : item.idx
                                        )
                                      }
                                      title="タップしてこの1球を変更・削除"
                                      className={cn(
                                        "px-2 py-0.5 rounded-md border text-[10px] font-black leading-tight inline-flex items-center gap-0.5 cursor-pointer active:scale-95 transition-transform",
                                        getPitchChipToneClass(item.pitch),
                                        editingModalPitchIdx === item.idx &&
                                          "ring-2 ring-[#0f172a] dark:ring-white"
                                      )}
                                    >
                                      {!item.isPickoff &&
                                        item.pitchNum !== null && (
                                          <span className="opacity-80 font-mono text-[9px]">
                                            {item.pitchNum}
                                          </span>
                                        )}
                                      <span>
                                        {getLiveReportPitchDisplayLabel(
                                          item.pitch
                                        )}
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              )}

                              {selectedModalPitch && (
                                <div className="rounded-lg bg-[#0f172a] text-slate-100 border border-slate-700 p-2 space-y-1.5">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[10.5px] font-black text-amber-300">
                                      {selectedModalPitch.isPickoff
                                        ? "牽制イベント"
                                        : `第${selectedModalPitch.pitchNum}球`}
                                      「
                                      {getLiveReportPitchDisplayLabel(
                                        selectedModalPitch.pitch
                                      )}
                                      」を変更
                                    </span>
                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const next = modalPitches.filter(
                                            (_, i) =>
                                              i !== selectedModalPitch.idx
                                          );
                                          updateModalEntryPitches(next);
                                          setEditingModalPitchIdx(null);
                                        }}
                                        className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-black cursor-pointer"
                                      >
                                        削除
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setEditingModalPitchIdx(null)
                                        }
                                        className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-600 text-[10px] font-black cursor-pointer"
                                      >
                                        閉じる
                                      </button>
                                    </div>
                                  </div>
                                  <div className="flex flex-wrap gap-1">
                                    {modalPitchEditChoices.map((choice) => {
                                      const isCurrent =
                                        selectedModalPitch.pitch === choice.code;
                                      return (
                                        <button
                                          key={`modal-replace-${choice.code}`}
                                          type="button"
                                          onClick={() => {
                                            const next = modalPitches.map(
                                              (p, i) =>
                                                i === selectedModalPitch.idx
                                                  ? choice.code
                                                  : p
                                            );
                                            updateModalEntryPitches(next);
                                            setEditingModalPitchIdx(null);
                                          }}
                                          className={cn(
                                            "px-2 py-0.5 rounded border text-[10px] font-black cursor-pointer",
                                            isCurrent
                                              ? "bg-primary text-white border-white"
                                              : "bg-slate-800 hover:bg-slate-700 text-slate-100 border-slate-600"
                                          )}
                                        >
                                          {choice.label}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}

                              <div className="pt-1 border-t border-border/70 flex flex-wrap items-center gap-1">
                                <span className="text-[10px] font-black text-muted-foreground mr-0.5">
                                  追加:
                                </span>
                                {modalPitchEditChoices.map((choice) => (
                                  <button
                                    key={`modal-add-${choice.code}`}
                                    type="button"
                                    onClick={() => {
                                      updateModalEntryPitches([
                                        ...modalPitches,
                                        choice.code,
                                      ]);
                                      setEditingModalPitchIdx(null);
                                    }}
                                    className="px-1.5 py-0.5 rounded border border-border bg-card hover:bg-muted text-foreground text-[10px] font-black cursor-pointer"
                                  >
                                    +{choice.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              <div className="flex items-center gap-1">
                                <span className="text-xs font-black text-muted-foreground">
                                  後アウト:
                                </span>
                                {[0, 1, 2, 3].map((o) => (
                                  <button
                                    key={o}
                                    type="button"
                                    onClick={() =>
                                      setEditingRecordedEntry(
                                        applyFinalStateToPlayEntry(
                                          editingRecordedEntry,
                                          { outsAfter: o }
                                        )
                                      )
                                    }
                                    className={cn(
                                      "w-8 h-8 rounded-lg border text-xs font-black cursor-pointer",
                                      recFinal.outsAfter === o
                                        ? "bg-slate-900 text-white border-slate-900"
                                        : "bg-card text-foreground border-border"
                                    )}
                                  >
                                    {o}
                                  </button>
                                ))}
                              </div>

                              <div className="flex items-center gap-1">
                                <span className="text-xs font-black text-muted-foreground">
                                  後走者:
                                </span>
                                {([1, 2, 3] as const).map((b) => {
                                  const onB = recFinal.runnersAfter.includes(b);
                                  return (
                                    <button
                                      key={b}
                                      type="button"
                                      disabled={recFinal.outsAfter >= 3}
                                      onClick={() => {
                                        const nextRunners = onB
                                          ? recFinal.runnersAfter.filter(
                                              (x) => x !== b
                                            )
                                          : normalizeRunnersList([
                                              ...recFinal.runnersAfter,
                                              b,
                                            ]);
                                        setEditingRecordedEntry(
                                          applyFinalStateToPlayEntry(
                                            editingRecordedEntry,
                                            { runnersAfter: nextRunners }
                                          )
                                        );
                                      }}
                                      className={cn(
                                        "px-2.5 h-8 rounded-lg border text-xs font-black cursor-pointer disabled:opacity-40",
                                        onB
                                          ? "bg-amber-400 text-slate-950 border-amber-500"
                                          : "bg-card text-foreground border-border"
                                      )}
                                    >
                                      {b}塁
                                    </button>
                                  );
                                })}
                              </div>

                              <div className="flex items-center gap-1">
                                <span className="text-xs font-black text-muted-foreground">
                                  得点:
                                </span>
                                {[0, 1, 2, 3, 4].map((r) => (
                                  <button
                                    key={r}
                                    type="button"
                                    onClick={() =>
                                      setEditingRecordedEntry(
                                        applyFinalStateToPlayEntry(
                                          editingRecordedEntry,
                                          { runsScored: r }
                                        )
                                      )
                                    }
                                    className={cn(
                                      "w-7 h-8 rounded-lg border text-xs font-black cursor-pointer",
                                      editingRecordedEntry.runsScored === r
                                        ? "bg-primary text-primary-foreground border-primary"
                                        : "bg-card text-foreground border-border"
                                    )}
                                  >
                                    {r}
                                  </button>
                                ))}
                              </div>
                            </div>

                            {currentHalf?.manualRunsOverride != null && (
                              <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 flex items-center justify-between gap-2">
                                <span className="text-[11px] font-bold text-amber-950">
                                  イニング手動得点（
                                  {currentHalf.manualRunsOverride}点）が設定中
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setClearManualRunsOnEditSave((v) => !v)
                                  }
                                  className={cn(
                                    "px-2.5 py-1 rounded-lg border text-[10.5px] font-black shrink-0 cursor-pointer",
                                    clearManualRunsOnEditSave
                                      ? "bg-primary text-primary-foreground border-primary"
                                      : "bg-white text-amber-950 border-amber-400"
                                  )}
                                >
                                  {clearManualRunsOnEditSave
                                    ? "打席合計に連動ON"
                                    : "打席合計に連動"}
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </div>

                      <div className="border-t border-border bg-muted/40 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 flex items-center justify-between gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={handleDeleteFineTunedRecordedEntry}
                          className="inline-flex items-center gap-1 px-3 py-2.5 rounded-xl border border-red-200 bg-red-50 text-xs font-black text-red-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>削除</span>
                        </button>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setShowCustomOverride(false)}
                            className="px-3.5 py-2.5 rounded-xl border border-border bg-card text-xs font-black text-foreground cursor-pointer"
                          >
                            キャンセル
                          </button>
                          <button
                            type="button"
                            onClick={handleSaveFineTunedRecordedEntry}
                            className="px-4 py-2.5 rounded-xl bg-primary text-primary-foreground text-xs font-black inline-flex items-center gap-1 cursor-pointer active:scale-95"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>更新を適用</span>
                          </button>
                        </div>
                      </div>
                    </>
                  );
                })()
              ) : fineTuneTab === "situation" ? (
                <>
                  <div className="p-4 overflow-y-auto space-y-4 flex-1">
                    <div className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-[11px] font-bold text-muted-foreground">
                      {doc.activeInning}回{doc.activeIsBottom ? "裏" : "表"}
                      の現在のアウト・塁上走者・イニング得点を直接調整して即座に反映します。
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-black text-muted-foreground">
                        現在のアウトカウント
                      </label>
                      <div className="grid grid-cols-4 gap-2">
                        {[0, 1, 2, 3].map((o) => (
                          <button
                            key={o}
                            type="button"
                            onClick={() => {
                              setSituDraftOuts(o);
                              if (o >= 3) {
                                setSituDraftRunners([]);
                              }
                            }}
                            className={cn(
                              "h-10 rounded-xl border text-xs font-black cursor-pointer",
                              situDraftOuts === o
                                ? "bg-slate-900 text-white border-slate-900"
                                : "bg-card text-foreground border-border"
                            )}
                          >
                            {o}死
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-black text-muted-foreground">
                        現在の塁上走者
                      </label>
                      <div className="grid grid-cols-4 gap-2">
                        <button
                          type="button"
                          disabled={situDraftOuts >= 3}
                          onClick={() => setSituDraftRunners([])}
                          className={cn(
                            "h-10 rounded-xl border text-xs font-black cursor-pointer disabled:opacity-40",
                            situDraftRunners.length === 0
                              ? "bg-slate-900 text-white border-slate-900"
                              : "bg-card text-foreground border-border"
                          )}
                        >
                          なし
                        </button>
                        {([1, 2, 3] as const).map((b) => {
                          const onB = situDraftRunners.includes(b);
                          return (
                            <button
                              key={b}
                              type="button"
                              disabled={situDraftOuts >= 3}
                              onClick={() => {
                                const next = onB
                                  ? situDraftRunners.filter((x) => x !== b)
                                  : normalizeRunnersList([
                                      ...situDraftRunners,
                                      b,
                                    ]);
                                setSituDraftRunners(next);
                              }}
                              className={cn(
                                "h-10 rounded-xl border text-xs font-black cursor-pointer disabled:opacity-40",
                                onB
                                  ? "bg-amber-400 text-slate-950 border-amber-500"
                                  : "bg-card text-foreground border-border"
                              )}
                            >
                              {b}塁
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="block text-xs font-black text-muted-foreground">
                          この回（{doc.activeInning}回
                          {doc.activeIsBottom ? "裏" : "表"}）の得点
                        </label>
                        {(currentHalf?.entries.length || 0) > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setSituDraftRuns(
                                sumHalfInningEntryRuns(
                                  currentHalf?.entries || []
                                )
                              );
                              setSituClearManualRuns(true);
                            }}
                            className="px-2.5 py-1 rounded-lg border border-border bg-muted text-[10.5px] font-black text-foreground cursor-pointer"
                          >
                            打席合計（
                            {sumHalfInningEntryRuns(currentHalf?.entries || [])}
                            点）に連動
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSituDraftRuns((r) => Math.max(0, r - 1));
                            setSituClearManualRuns(false);
                          }}
                          className="w-11 h-10 rounded-xl border border-border bg-card text-base font-black text-foreground cursor-pointer"
                        >
                          −
                        </button>
                        <div className="flex-1 h-10 rounded-xl border border-border bg-muted/40 flex items-center justify-center text-sm font-black text-foreground tabular-nums">
                          {situDraftRuns} 点
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSituDraftRuns((r) => r + 1);
                            setSituClearManualRuns(false);
                          }}
                          className="w-11 h-10 rounded-xl border border-border bg-card text-base font-black text-foreground cursor-pointer"
                        >
                          ＋
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-border bg-muted/40 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 flex items-center justify-end gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowCustomOverride(false)}
                      className="px-4 py-2.5 rounded-xl border border-border bg-card text-xs font-black text-foreground cursor-pointer"
                    >
                      キャンセル
                    </button>
                    <button
                      type="button"
                      onClick={handleApplySituationFineTune}
                      className="px-4 py-2.5 rounded-xl bg-primary text-primary-foreground text-xs font-black inline-flex items-center gap-1 cursor-pointer active:scale-95"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>状況を適用する</span>
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="p-4 overflow-y-auto space-y-3.5 flex-1">
                    {previewLine ? (
                      <div className="rounded-xl border border-primary/35 bg-primary/8 px-3 py-2 text-xs font-black text-foreground">
                        プレビュー: {previewLine}
                      </div>
                    ) : (
                      <div className="rounded-xl border border-border bg-muted/45 px-3 py-2 text-[11px] font-bold text-muted-foreground">
                        新しい打席結果を自由入力して「記録確定」で追加できます（記録済みの行を直す場合は「記録行を修正」、現在の走者・得点のみ直す場合は「状況・得点」タブを選択してください）。
                      </div>
                    )}

                    <div className="space-y-1">
                      <label className="block text-xs font-black text-muted-foreground">
                        プレー結果テキスト（自由入力・上書き可）
                      </label>
                      <input
                        type="text"
                        value={resolvedCustomInputText}
                        onChange={(e) => setCustomPlayText(e.target.value)}
                        placeholder="例: 中前ヒット中暴投 / 振り逃げセーフ"
                        className="w-full h-10 rounded-xl border border-border bg-card px-3 text-base sm:text-xs font-black text-foreground outline-none focus:border-primary"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-xs font-black text-muted-foreground">
                        一言コメント・リアクション（自由入力）
                      </label>
                      <input
                        type="text"
                        value={reactionText}
                        onChange={(e) => setReactionText(e.target.value)}
                        placeholder={
                          isMyAttack
                            ? "例: ナイスラン❗️ / 先制タイムリー❗️"
                            : "例: ナイスピッチ❗️ / 好守備❗️"
                        }
                        className="w-full h-10 rounded-xl border border-border bg-card px-3 text-base sm:text-xs font-black text-foreground outline-none focus:border-primary"
                      />
                      {modalReactionSuggestions.length > 0 && (
                        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pt-0.5">
                          {modalReactionSuggestions.map((chip) => {
                            const isSelected = reactionText === chip;
                            return (
                              <button
                                key={chip}
                                type="button"
                                onClick={() =>
                                  setReactionText(isSelected ? "" : chip)
                                }
                                className={cn(
                                  "px-2 h-[26px] rounded-lg border text-[10.5px] font-black whitespace-nowrap transition-all cursor-pointer shrink-0 active:scale-95",
                                  isSelected
                                    ? "bg-amber-400 text-slate-950 border-amber-500"
                                    : "bg-card text-foreground border-border hover:bg-muted"
                                )}
                              >
                                {chip}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex items-center gap-1">
                        <span className="text-xs font-black text-muted-foreground">
                          後アウト:
                        </span>
                        {[0, 1, 2, 3].map((o) => (
                          <button
                            key={o}
                            type="button"
                            onClick={() => setCustomOutsAfter(o)}
                            className={cn(
                              "w-8 h-8 rounded-lg border text-xs font-black cursor-pointer",
                              finalOutsAfter === o
                                ? "bg-slate-900 text-white border-slate-900"
                                : "bg-card text-foreground border-border"
                            )}
                          >
                            {o}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-1">
                        <span className="text-xs font-black text-muted-foreground">
                          後走者:
                        </span>
                        {([1, 2, 3] as const).map((b) => {
                          const onB = finalRunnersAfter.includes(b);
                          return (
                            <button
                              key={b}
                              type="button"
                              disabled={finalOutsAfter >= 3}
                              onClick={() => {
                                const next = onB
                                  ? finalRunnersAfter.filter((x) => x !== b)
                                  : normalizeRunnersList([
                                      ...finalRunnersAfter,
                                      b,
                                    ]);
                                setCustomRunnersAfter(next);
                              }}
                              className={cn(
                                "px-2.5 h-8 rounded-lg border text-xs font-black cursor-pointer disabled:opacity-40",
                                onB
                                  ? "bg-amber-400 text-slate-950 border-amber-500"
                                  : "bg-card text-foreground border-border"
                              )}
                            >
                              {b}塁
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex items-center gap-1">
                        <span className="text-xs font-black text-muted-foreground">
                          得点:
                        </span>
                        {[0, 1, 2, 3, 4].map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => setCustomRunsScored(r)}
                            className={cn(
                              "w-7 h-8 rounded-lg border text-xs font-black cursor-pointer",
                              finalRunsScored === r
                                ? "bg-primary text-primary-foreground border-primary"
                                : "bg-card text-foreground border-border"
                            )}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-border bg-muted/40 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 flex items-center justify-between gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setCustomPlayText(null);
                        setCustomOutsAfter(null);
                        setCustomRunnersAfter(null);
                        setCustomRunsScored(null);
                      }}
                      className="inline-flex items-center gap-1 px-3 py-2.5 rounded-xl border border-border bg-card text-xs font-black text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>リセット</span>
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowCustomOverride(false)}
                        className="px-3.5 py-2.5 rounded-xl border border-border bg-card text-xs font-black text-foreground cursor-pointer"
                      >
                        パッドへ反映
                      </button>
                      <button
                        type="button"
                        disabled={!finalPlayText}
                        onClick={handleRecordAtBat}
                        className="px-4 py-2.5 rounded-xl bg-primary text-primary-foreground disabled:opacity-40 text-xs font-black inline-flex items-center gap-1 cursor-pointer active:scale-95"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>記録確定</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>,
          document.body
        )}

      {/* モーダル3: 試合終了（ゲームセット）設定モーダル（createPortal + z-[9999]） */}
      {mounted &&
        isGameSetPanelOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/70 animate-in fade-in duration-150"
            role="dialog"
            aria-modal="true"
            onClick={() => setIsGameSetPanelOpen(false)}
          >
            <div
              className="w-full sm:max-w-md max-h-[88dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden text-foreground"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-primary px-4 py-3 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2">
                  <Flag className="w-4 h-4 text-amber-400" />
                  <h3 className="text-sm font-black text-white">
                    ゲームセット（試合終了行）の設定
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsGameSetPanelOpen(false)}
                  className="w-8 h-8 rounded-xl bg-slate-800 text-slate-200 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 overflow-y-auto space-y-3.5 flex-1">
                <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/45 p-3">
                  <div>
                    <p className="text-xs font-black text-foreground">
                      速報末尾に「試合終了」行を出力する
                    </p>
                    <p className="text-[10.5px] font-bold text-muted-foreground">
                      ONにすると最終スコアと結びコメントが付与されます
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeDoc((p) => ({
                        ...p,
                        isGameFinished: !p.isGameFinished,
                        endTime:
                          !p.isGameFinished && !p.endTime.trim()
                            ? getCurrentHmText()
                            : p.endTime,
                      }))
                    }
                    className={cn(
                      "px-3.5 py-2 rounded-xl text-xs font-black shrink-0 cursor-pointer transition-all active:scale-95",
                      doc.isGameFinished
                        ? "bg-emerald-600 text-white"
                        : "bg-card border border-border text-foreground"
                    )}
                  >
                    {doc.isGameFinished ? "試合終了ON" : "試合終了にする"}
                  </button>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-black text-muted-foreground">
                    試合終了時刻
                  </label>
                  <div className="flex items-center gap-2">
                    <div className="flex-1 flex items-center gap-2 rounded-xl border border-border bg-card px-3 h-10">
                      <Clock className="w-4 h-4 text-muted-foreground shrink-0" />
                      <input
                        type="text"
                        value={doc.endTime}
                        onChange={(e) =>
                          onChangeDoc((p) => ({
                            ...p,
                            endTime: e.target.value,
                          }))
                        }
                        placeholder="例: 13:17"
                        className="w-full bg-transparent text-base sm:text-xs font-mono font-black text-foreground outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeDoc((p) => ({
                          ...p,
                          endTime: getCurrentHmText(),
                        }))
                      }
                      className="h-10 px-3 rounded-xl border border-border bg-muted hover:bg-accent text-xs font-black text-primary shrink-0 cursor-pointer active:scale-95"
                    >
                      現在時刻
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-black text-muted-foreground">
                    結びコメント（タップで自動セット＆試合終了ON）
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      "勝利❗️応援ありがとうございました🙌",
                      "快勝‼️",
                      "惜敗。。",
                      "引き分け",
                    ].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() =>
                          onChangeDoc((p) => ({
                            ...p,
                            isGameFinished: true,
                            endTime: p.endTime.trim()
                              ? p.endTime
                              : getCurrentHmText(),
                            closingComment: preset,
                          }))
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-card border border-border hover:bg-muted text-[11px] font-black text-foreground cursor-pointer"
                      >
                        ＋{preset}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={doc.closingComment}
                    onChange={(e) =>
                      onChangeDoc((p) => ({
                        ...p,
                        closingComment: e.target.value,
                      }))
                    }
                    placeholder="結びコメント（例: 惜敗。。 / 見事勝利❗️）"
                    className="w-full h-10 rounded-xl border border-border bg-card px-3 text-base sm:text-xs font-bold text-foreground outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="border-t border-border bg-muted/40 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 space-y-2 shrink-0">
                {!readOnly && onOpenScorebookImport && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsGameSetPanelOpen(false);
                      onOpenScorebookImport();
                    }}
                    className="w-full py-2.5 px-3 rounded-xl bg-[#0f172a] hover:bg-slate-800 text-white border border-slate-700 text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                  >
                    <FileText className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    <span>この速報からスコアブック清書へ引き継ぐ</span>
                  </button>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setIsGameSetPanelOpen(false)}
                    className="flex-1 py-2.5 rounded-xl border border-border bg-card text-xs font-black text-foreground cursor-pointer"
                  >
                    閉じる
                  </button>
                  {onShareLine && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsGameSetPanelOpen(false);
                        onShareLine();
                      }}
                      className="flex-1 py-2.5 rounded-xl bg-[#06C755] hover:bg-[#05b34c] text-white text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>LINEで速報送信</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* モーダル4: 選手交代・自由メモモーダル（createPortal + z-[9999]） */}
      {mounted &&
        isSubModalOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/70 animate-in fade-in duration-150"
            role="dialog"
            aria-modal="true"
            onClick={() => setIsSubModalOpen(false)}
          >
            <div
              className="w-full sm:max-w-md max-h-[88dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden text-foreground"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-primary px-4 py-3 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-sky-400" />
                  <h3 className="text-sm font-black text-white">
                    選手交代・イベント行を追加（{doc.activeInning}回
                    {doc.activeIsBottom ? "裏" : "表"}）
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsSubModalOpen(false)}
                  className="w-8 h-8 rounded-xl bg-slate-800 text-slate-200 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 overflow-y-auto space-y-3.5 flex-1">
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1 bg-muted p-1 rounded-xl border border-border">
                  {(
                    [
                      { id: "P", label: "投手交代" },
                      { id: "PH", label: "代打" },
                      { id: "PR", label: "代走" },
                      { id: "TR", label: "臨時代走" },
                      { id: "DEF", label: "守備交代" },
                      { id: "NOTE", label: "自由行" },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setSubType(t.id);
                        if (t.id === "P") setSubNewPos("1");
                        if (t.id === "PR" || t.id === "TR") {
                          const defaultBase: LiveReportBaseNum =
                            effectiveRunnersBefore[0] || 1;
                          setSubRunnerBase(defaultBase);
                          const rName = autoSituation.runnerNames?.[defaultBase];
                          if (rName) {
                            const matchedSlot = activeLineup.find(
                              (s) => s.playerName && s.playerName === rName
                            );
                            if (matchedSlot) {
                              setSubSlotOrder(matchedSlot.order);
                              setSubNewPos(matchedSlot.position);
                            }
                          }
                        }
                      }}
                      className={cn(
                        "py-1.5 rounded-lg text-[11px] font-black cursor-pointer",
                        subType === t.id
                          ? "bg-card text-foreground shadow-2xs border border-border"
                          : "text-muted-foreground"
                      )}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {subType === "NOTE" ? (
                  <div className="space-y-1.5">
                    <label className="block text-xs font-black text-muted-foreground">
                      イニング内に挿入するテキスト
                    </label>
                    <input
                      type="text"
                      value={subCustomNote}
                      onChange={(e) => setSubCustomNote(e.target.value)}
                      placeholder="例: タイブレーク無死1・2塁から開始"
                      className="w-full h-10 rounded-xl border border-border bg-card px-3 text-base sm:text-xs font-bold text-foreground outline-none focus:border-primary"
                    />
                  </div>
                ) : (
                  <>
                    {(subType === "PR" || subType === "TR") && (
                      <div className="space-y-1.5">
                        <label className="block text-xs font-black text-muted-foreground">
                          どの塁の走者に{subType === "TR" ? "臨時代走" : "代走"}を送りますか？
                        </label>
                        <div className="grid grid-cols-3 gap-1.5">
                          {([1, 2, 3] as const).map((bNum) => {
                            const isOccupied =
                              effectiveRunnersBefore.includes(bNum);
                            const rName = autoSituation.runnerNames?.[bNum];
                            const selected = subRunnerBase === bNum;
                            return (
                              <button
                                key={bNum}
                                type="button"
                                onClick={() => {
                                  setSubRunnerBase(bNum);
                                  if (rName) {
                                    const matchedSlot = activeLineup.find(
                                      (s) =>
                                        s.playerName && s.playerName === rName
                                    );
                                    if (matchedSlot) {
                                      setSubSlotOrder(matchedSlot.order);
                                      setSubNewPos(matchedSlot.position);
                                    }
                                  }
                                }}
                                className={cn(
                                  "py-2 px-2 rounded-xl border text-left transition-all cursor-pointer",
                                  selected
                                    ? "bg-primary text-primary-foreground border-primary shadow-2xs"
                                    : isOccupied
                                    ? "bg-amber-500/12 border-amber-500/40 text-foreground"
                                    : "bg-card border-border text-muted-foreground"
                                )}
                              >
                                <span className="block text-[11px] font-black">
                                  {bNum}塁走者
                                </span>
                                <span
                                  className={cn(
                                    "block text-[10px] font-bold truncate",
                                    selected
                                      ? "text-primary-foreground/90"
                                      : "text-muted-foreground"
                                  )}
                                >
                                  {rName
                                    ? formatPlayerReportName(
                                        rName,
                                        doc.showSurnameOnly
                                      )
                                    : isOccupied
                                    ? "走者あり"
                                    : "走者なし"}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        {subType === "TR" && (
                          <p className="px-2.5 py-1.5 rounded-xl bg-amber-500/12 border border-amber-500/30 text-[10.5px] font-bold text-amber-900 dark:text-amber-200 leading-relaxed">
                            ※臨時代走（TR）はこのイニングの塁上走者のみ交代し、元の選手（捕手・投手等）の打順・守備位置は維持されます。
                          </p>
                        )}
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label className="block text-xs font-black text-muted-foreground">
                        {subType === "TR"
                          ? "元の走者の打順枠（打順・守備位置は変更されません）"
                          : "交代する打順枠（以降の打席も自動で新選手名に更新されます）"}
                      </label>
                      <LiffSelect
                        value={String(subSlotOrder)}
                        onChange={(val) => {
                          const ord = Number(val) || 1;
                          setSubSlotOrder(ord);
                          const found = activeLineup.find(
                            (s) => s.order === ord
                          );
                          if (found && subType !== "P") {
                            setSubNewPos(found.position);
                          }
                        }}
                        options={activeLineup.map((s) => ({
                          value: String(s.order),
                          label: `${s.order}番（現在: ${normalizeReportPositionCode(
                            s.position
                          )} ${s.playerName || "未登録"}）`,
                        }))}
                        title="対象の打順枠を選択"
                        size="md"
                        searchable={false}
                        className="w-full"
                      />
                    </div>

                    <div
                      className={cn(
                        "grid gap-2",
                        subType === "TR" ? "grid-cols-1" : "grid-cols-3"
                      )}
                    >
                      {subType !== "TR" && (
                        <div className="space-y-1">
                          <label className="block text-[11px] font-black text-muted-foreground">
                            守備位置
                          </label>
                          <LiffSelect
                            value={normalizeReportPositionCode(subNewPos)}
                            onChange={(val) => setSubNewPos(val)}
                            options={[
                              ...POSITION_OPTIONS.map((p) => ({
                                value: p.code,
                                label: p.shortLabel,
                              })),
                              { value: "打", label: "打" },
                            ]}
                            title="交代後の守備位置を選択"
                            size="md"
                            searchable={false}
                            className="w-full"
                          />
                        </div>
                      )}

                      <div
                        className={cn(
                          "space-y-1",
                          subType === "TR" ? "col-span-1" : "col-span-2"
                        )}
                      >
                        <label className="block text-[11px] font-black text-muted-foreground">
                          {subType === "TR"
                            ? "臨時代走で走る選手（名簿選択 or 手入力）"
                            : "交代で入る選手（名簿選択 or 手入力）"}
                        </label>
                        {rosterPlayers.length > 0 && (
                          <LiffSelect
                            value={subPlayerId}
                            onChange={(pid) => {
                              setSubPlayerId(pid);
                              const matched = rosterPlayers.find(
                                (r) => r.id === pid
                              );
                              if (matched) setSubNewName(matched.name);
                            }}
                            options={[
                              {
                                value: "",
                                label: "チーム名簿から選ぶ...",
                                sublabel: "手入力する場合は未選択のままでOKです",
                              },
                              ...rosterPlayers.map((rp) => {
                                const activeSlot = activeLineup.find(
                                  (s) =>
                                    s.playerId === rp.id &&
                                    Boolean(s.playerName.trim() || s.playerId)
                                );
                                const cond = normalizePlayerConditionStatus(
                                  rp.conditionStatus
                                );
                                const att = doc.myAttendance?.[rp.id];
                                const isBlockedByActive = Boolean(
                                  activeSlot &&
                                    subType !== "DEF" &&
                                    subType !== "P" &&
                                    subType !== "TR" &&
                                    activeSlot.order !== subSlotOrder
                                );
                                // 試合ルールのリエントリー判定（臨時代走は正式交代ではないため対象外）
                                const reentryCheck =
                                  subType === "TR"
                                    ? null
                                    : evaluateLiveReportReentry(
                                        doc,
                                        { playerId: rp.id, name: rp.name },
                                        subSlotOrder
                                      );
                                const isBlockedByReentry = Boolean(
                                  reentryCheck && !reentryCheck.allowed
                                );
                                const isLocked = Boolean(
                                  isBlockedByActive ||
                                    isBlockedByReentry ||
                                    cond === "rehab" ||
                                    att === "absent" ||
                                    att === "excluded"
                                );
                                let badge: string | undefined =
                                  rp.mainPosition || undefined;
                                let badgeTone: LiffSelectBadgeTone = "slate";
                                if (activeSlot) {
                                  badge = `出場中(${activeSlot.order}番)`;
                                  badgeTone = isBlockedByActive
                                    ? "slate"
                                    : "primary";
                                } else if (isBlockedByReentry) {
                                  badge = "交代済(再出場不可)";
                                  badgeTone = "rose";
                                } else if (reentryCheck?.isReentry) {
                                  badge = "リエントリー可";
                                  badgeTone = "amber";
                                } else if (cond === "rehab") {
                                  badge = "調整中(出場不可)";
                                  badgeTone = "rose";
                                } else if (att === "absent") {
                                  badge = "欠席";
                                  badgeTone = "rose";
                                } else if (att === "excluded") {
                                  badge = "対象外";
                                  badgeTone = "slate";
                                } else if (cond === "restricted") {
                                  badge = "⚠️一部制限";
                                  badgeTone = "amber";
                                } else {
                                  badge = rp.mainPosition
                                    ? `控え・${rp.mainPosition}`
                                    : "控え";
                                  badgeTone = "teal";
                                }
                                const workloadSub =
                                  (rp.yesterdayPitches ?? 0) > 0 ||
                                  (rp.last7DaysPitches ?? 0) > 0
                                    ? `⚾ 前日${
                                        rp.yesterdayPitches ?? 0
                                      }球・7日計${rp.last7DaysPitches ?? 0}球`
                                    : undefined;
                                return {
                                  value: rp.id,
                                  label: `${
                                    rp.uniformNumber
                                      ? `#${rp.uniformNumber} `
                                      : ""
                                  }${rp.name}`,
                                  sublabel: isBlockedByReentry
                                    ? reentryCheck?.reason
                                    : rp.conditionNote?.trim() || workloadSub,
                                  badge,
                                  badgeTone,
                                  disabled: isLocked,
                                  keywords: `${rp.uniformNumber || ""} ${
                                    rp.name
                                  }`,
                                };
                              }),
                            ]}
                            placeholder="チーム名簿から選ぶ..."
                            title="選手を選択"
                            size="sm"
                            searchable={true}
                            searchPlaceholder="選手名・背番号で検索..."
                            className="w-full h-9 mb-1.5 bg-muted/50"
                          />
                        )}
                        <input
                          type="text"
                          value={subNewName}
                          onChange={(e) => setSubNewName(e.target.value)}
                          placeholder="選手名を入力"
                          className="w-full h-10 rounded-xl border border-border bg-card px-3 text-base sm:text-xs font-black text-foreground outline-none focus:border-primary"
                        />
                      </div>
                    </div>
                  </>
                )}
              </div>

              <div className="border-t border-border bg-muted/40 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 flex gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsSubModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-border bg-card text-xs font-black text-foreground cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={handleCommitSubstitution}
                  className="flex-1 py-2.5 rounded-xl bg-primary text-primary-foreground text-xs font-black cursor-pointer active:scale-95"
                >
                  反映する
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* モーダル5: 直前の打席への走塁追記モーダル（暴投・盗塁・飛び出し封殺等） */}
      {mounted &&
        isFollowUpModalOpen &&
        lastBatterEntry &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/70 animate-in fade-in duration-150"
            role="dialog"
            aria-modal="true"
            onClick={() => setIsFollowUpModalOpen(false)}
          >
            <div
              className="w-full sm:max-w-md max-h-[88dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-border bg-card shadow-xl overflow-hidden text-foreground"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 px-4 py-3 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2">
                  <Footprints className="w-4 h-4 text-teal-400" />
                  <h3 className="text-sm font-black text-white">
                    直前の打席行に走塁プレーを追記
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsFollowUpModalOpen(false)}
                  className="w-8 h-8 rounded-xl bg-slate-800 text-slate-200 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 overflow-y-auto space-y-3.5 flex-1">
                <div className="rounded-xl border border-border bg-muted/50 px-3 py-2 text-xs font-bold text-foreground">
                  対象:{" "}
                  {formatSinglePlayEntryLine(
                    lastBatterEntry,
                    isMyAttack,
                    doc.showSurnameOnly
                  )}
                </div>

                <div className="space-y-1.5">
                  <span className="block text-[11px] font-black text-muted-foreground">
                    1タップ定型プリセット（走塁ボタンの長押しスライドでも即記録できます）:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      {
                        label: "ダブルスチール（重盗）",
                        mode: "chained" as const,
                        text: "重盗",
                        outDelta: 0,
                        kind: "double_steal" as const,
                        disabled:
                          followUpBaseState.outs >= 3 ||
                          followUpBaseState.runners.length < 2,
                      },
                      {
                        label: "二盗成功",
                        mode: "chained" as const,
                        text: "二盗",
                        outDelta: 0,
                        kind: "steal_2b" as const,
                        disabled:
                          followUpBaseState.outs >= 3 ||
                          !followUpBaseState.runners.includes(1) ||
                          followUpBaseState.runners.includes(2),
                      },
                      {
                        label: "三盗成功",
                        mode: "chained" as const,
                        text: "三盗",
                        outDelta: 0,
                        kind: "steal_3b" as const,
                        disabled:
                          followUpBaseState.outs >= 3 ||
                          !followUpBaseState.runners.includes(2) ||
                          followUpBaseState.runners.includes(3),
                      },
                      {
                        label: "本盗（ホームスチール）",
                        mode: "chained" as const,
                        text: "本盗",
                        outDelta: 0,
                        kind: "home_steal" as const,
                        disabled:
                          followUpBaseState.outs >= 3 ||
                          !followUpBaseState.runners.includes(3),
                      },
                      {
                        label: "中暴投（進塁）",
                        mode: "inline" as const,
                        text: "中暴投",
                        outDelta: 0,
                        kind: "advance_all" as const,
                        disabled:
                          followUpBaseState.outs >= 3 ||
                          followUpBaseState.runners.length === 0,
                      },
                      {
                        label: "暴投（進塁）",
                        mode: "chained" as const,
                        text: "暴投進塁",
                        outDelta: 0,
                        kind: "advance_all" as const,
                        disabled:
                          followUpBaseState.outs >= 3 ||
                          followUpBaseState.runners.length === 0,
                      },
                      {
                        label: "捕逸（進塁）",
                        mode: "chained" as const,
                        text: "捕逸進塁",
                        outDelta: 0,
                        kind: "advance_all" as const,
                        disabled:
                          followUpBaseState.outs >= 3 ||
                          followUpBaseState.runners.length === 0,
                      },
                      {
                        label: "ボーク（進塁）",
                        mode: "chained" as const,
                        text: "ボーク進塁",
                        outDelta: 0,
                        kind: "advance_all" as const,
                        disabled:
                          followUpBaseState.outs >= 3 ||
                          followUpBaseState.runners.length === 0,
                      },
                      {
                        label: "二塁走者飛び出し封殺",
                        mode: "chained" as const,
                        text: "二塁走者飛び出し封殺",
                        outDelta: 1,
                        kind: "out_2b" as const,
                        disabled:
                          followUpBaseState.outs >= 3 ||
                          !followUpBaseState.runners.includes(2),
                      },
                      {
                        label: "一塁走者飛び出し封殺",
                        mode: "chained" as const,
                        text: "一塁走者飛び出し封殺",
                        outDelta: 1,
                        kind: "out_1b" as const,
                        disabled:
                          followUpBaseState.outs >= 3 ||
                          !followUpBaseState.runners.includes(1),
                      },
                      {
                        label: "盗塁死",
                        mode: "chained" as const,
                        text: "盗塁死",
                        outDelta: 1,
                        kind: "out_auto" as const,
                        disabled:
                          followUpBaseState.outs >= 3 ||
                          followUpBaseState.runners.length === 0,
                      },
                      {
                        label: "牽制死",
                        mode: "chained" as const,
                        text: "牽制死",
                        outDelta: 1,
                        kind: "out_auto" as const,
                        disabled:
                          followUpBaseState.outs >= 3 ||
                          followUpBaseState.runners.length === 0,
                      },
                    ].map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        disabled={p.disabled}
                        onClick={() => applyFollowUpPreset(p)}
                        className="px-2.5 py-1.5 rounded-lg border border-border bg-card hover:bg-muted disabled:opacity-35 disabled:cursor-not-allowed text-[11px] font-black text-foreground cursor-pointer"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5 bg-muted p-1 rounded-xl border border-border">
                  <button
                    type="button"
                    onClick={() => setFollowUpMode("chained")}
                    className={cn(
                      "py-1.5 rounded-lg text-[11px] font-black cursor-pointer",
                      followUpMode === "chained"
                        ? "bg-card text-foreground shadow-2xs"
                        : "text-muted-foreground"
                    )}
                  >
                    後ろに連結（⚫️2塁　〇〇　⚫️⚫️⚫️）
                  </button>
                  <button
                    type="button"
                    onClick={() => setFollowUpMode("inline")}
                    className={cn(
                      "py-1.5 rounded-lg text-[11px] font-black cursor-pointer",
                      followUpMode === "inline"
                        ? "bg-card text-foreground shadow-2xs"
                        : "text-muted-foreground"
                    )}
                  >
                    結果に直結（中前ヒット中暴投　⚫️2塁）
                  </button>
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-black text-muted-foreground">
                    追記テキスト
                  </label>
                  <input
                    type="text"
                    value={followUpText}
                    onChange={(e) => setFollowUpText(e.target.value)}
                    placeholder="例: 二塁走者飛び出し封殺 / 盗塁"
                    className="w-full h-10 rounded-xl border border-border bg-card px-3 text-base sm:text-xs font-black text-foreground outline-none focus:border-primary"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] font-black text-muted-foreground">
                      後アウト:
                    </span>
                    {[0, 1, 2, 3].map((o) => (
                      <button
                        key={o}
                        type="button"
                        onClick={() => setFollowUpOuts(o)}
                        className={cn(
                          "w-7 h-7 rounded-lg border text-xs font-black cursor-pointer",
                          followUpOuts === o
                            ? "bg-slate-900 text-white border-slate-900"
                            : "bg-card text-foreground border-border"
                        )}
                      >
                        {o}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1">
                    <span className="text-[11px] font-black text-muted-foreground">
                      後走者:
                    </span>
                    {([1, 2, 3] as const).map((b) => {
                      const active = followUpRunners.includes(b);
                      return (
                        <button
                          key={b}
                          type="button"
                          disabled={followUpOuts >= 3}
                          onClick={() =>
                            setFollowUpRunners(
                              active
                                ? followUpRunners.filter((x) => x !== b)
                                : normalizeRunnersList([...followUpRunners, b])
                            )
                          }
                          className={cn(
                            "px-2 h-7 rounded-lg border text-[11px] font-black cursor-pointer disabled:opacity-40",
                            active
                              ? "bg-amber-400 text-slate-950 border-amber-500"
                              : "bg-card text-foreground border-border"
                          )}
                        >
                          {b}塁
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-1">
                    <span className="text-[11px] font-black text-muted-foreground">
                      追加得点:
                    </span>
                    {[0, 1, 2].map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setFollowUpAddRuns(r)}
                        className={cn(
                          "w-7 h-7 rounded-lg border text-xs font-black cursor-pointer",
                          followUpAddRuns === r
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-card text-foreground border-border"
                        )}
                      >
                        +{r}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="border-t border-border bg-muted/40 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),20px)] sm:pb-3.5 flex gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsFollowUpModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-border bg-card text-xs font-black text-foreground cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  disabled={!followUpText.trim()}
                  onClick={handleCommitFollowUp}
                  className="flex-1 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-40 text-white text-xs font-black cursor-pointer active:scale-95"
                >
                  この打席行に追記する
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
