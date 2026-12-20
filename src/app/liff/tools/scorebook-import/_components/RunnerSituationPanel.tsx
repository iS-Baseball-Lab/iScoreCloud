// filepath: src/app/liff/tools/scorebook-import/_components/RunnerSituationPanel.tsx
"use client";

import React, { useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Plus,
  Trash2,
  UserCheck,
} from "lucide-react";
import {
  ADVANCE_METHOD_LABELS,
  isNonPitchMoundEvent,
  type AdvanceMethodCode,
  type AppealOutKind,
  type CanonicalPitchResult,
  type ScorebookBatterSlot,
  type ScorebookRosterPlayer,
  type ScorebookV2Advance,
  type ScorebookV2AtBat,
} from "@/types/scorebook-v2";
import {
  applyBatterAdditionalStep,
  applyPrecedingRunnerAdditionalStep,
  applyPrecedingRunnerSelection,
  computeBasesAtInPlayFromAdvances,
  computeSyncedStatsFromAdvances,
  formatBaseJa,
  formatOccupiedRunnersShort,
  formatOutsAndBasesLabel,
  formatRunnerBadgeName,
  isForceOutGroundout,
  isPitchBoundPrePlayAdvance,
  isPrePlayAdvanceMethod,
  removeBatterLastExtraStep,
  removePrecedingRunnerLastStep,
  sortAdvancesClosestToHomeFirst,
  sortPrecedingRunnersClosestToHomeFirst,
  type AtBatRunnerSnapshot,
  type BaseRunnerMap,
  type DeferredPersonalRunInfo,
  type OccupiedBaseKey,
  type PrecedingRunnerSummary,
} from "@/lib/liff/scorebook-runners";
import {
  extractRelayChainFromHitDirection,
  harmonizeOcrFieldingAndLabel,
  normalizeLegacyForceOutAtBat,
  normalizeThrowChainToken,
} from "@/lib/liff/scorebook-fielding";
import { resolveEffectiveBattingCycleFromBatters } from "@/lib/liff/scorebook-validator";
import {
  LiffSelect,
  type LiffSelectOption,
} from "@/components/liff/LiffSelect";
import { ScorebookSingleCellThumbnail } from "@/components/liff/ScorebookCellGuideModal";
import type { CompiledScorebookCell } from "@/lib/liff/scorebook-renderer-model";
import {
  DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
  formatAdvanceMethodByRules,
  type ScorebookSymbolRules,
} from "@/lib/liff/scorebook-symbol-rules";

function baseKeyToSegmentLevel(
  base: OccupiedBaseKey | "HP" | "BAT"
): 1 | 2 | 3 | 4 {
  if (base === "1B" || base === "BAT") return 1;
  if (base === "2B") return 2;
  if (base === "3B") return 3;
  return 4;
}

function sanitizeThrowChainDraft(
  raw: string,
  allowErrorMarker = false
): string {
  const normalized = raw
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[Ａ-Ｚａ-ｚ]/g, (c) =>
      String.fromCharCode(c.charCodeAt(0) - 0xfee0)
    )
    .replace(/[－ー―‐=＝→⇒・\s]+/g, "-");
  const filtered = allowErrorMarker
    ? normalized.toUpperCase().replace(/[^1-9E-]/g, "")
    : normalized.replace(/[^1-9-]/g, "");
  return filtered
    .replace(/-{2,}/g, "-")
    .replace(/^-/, "")
    .slice(0, 20);
}

function buildSuggestedThrowChains(params: {
  battedDirection?: string;
  targetBase: OccupiedBaseKey | "HP";
  isOut: boolean;
  method: AdvanceMethodCode;
  isBatterStretch: boolean;
}): string[] {
  const { battedDirection, targetBase, isOut, method, isBatterStretch } =
    params;
  const rawDir = (battedDirection || "").trim();
  const isLeftCenterGap = /^7[-・]8$/.test(rawDir);
  const isRightCenterGap = /^8[-・]9$/.test(rawDir);
  const digits = rawDir.match(/[1-9]/g) || [];
  const primaryFielder = isLeftCenterGap
    ? "8"
    : isRightCenterGap
    ? "8"
    : digits[0] || "";
  const secondaryGapFielder = isLeftCenterGap
    ? "7"
    : isRightCenterGap
    ? "9"
    : "";

  const pushUnique = (list: string[], token: string) => {
    const norm = normalizeThrowChainToken(token);
    if (!norm) return;
    const parts = norm.split("-");
    if (
      parts.length === 2 &&
      parts[0]!.replace(/E/gi, "") === parts[1]!.replace(/E/gi, "")
    ) {
      return;
    }
    if (!list.includes(norm)) list.push(norm);
  };

  const out: string[] = [];

  if (!isOut) {
    if (method === "obstruction") {
      const defaults =
        targetBase === "2B"
          ? ["6", "4", "3", "5"]
          : targetBase === "3B"
          ? ["5", "6", "4"]
          : ["2", "5", "3", "1"];
      for (const d of defaults) pushUnique(out, d);
      return out;
    }
    if (method === "pickoff_error") {
      for (const d of ["1", "2", "3", "6", "4", "5"]) pushUnique(out, d);
      return out;
    }
    if (method === "error") {
      const coverPos =
        targetBase === "1B"
          ? "3"
          : targetBase === "2B"
          ? primaryFielder === "4"
            ? "6"
            : "4"
          : targetBase === "3B"
          ? "5"
          : "2";
      if (primaryFielder && primaryFielder !== coverPos) {
        pushUnique(out, `${primaryFielder}-E${coverPos}`);
        pushUnique(out, `${primaryFielder}E-${coverPos}`);
      }
      if (primaryFielder) pushUnique(out, primaryFielder);
      if (coverPos) pushUnique(out, coverPos);
      if (secondaryGapFielder) pushUnique(out, secondaryGapFielder);
      for (const d of ["8", "7", "9", "6", "4", "5", "3", "2", "1"]) {
        pushUnique(out, d);
      }
      return out.slice(0, 6);
    }
    return out;
  }

  if (method === "caught_stealing") {
    const csDefaults =
      targetBase === "2B"
        ? ["2-6", "2-4", "1-3-6", "1-6", "2-3-6"]
        : targetBase === "3B"
        ? ["2-5", "2-6-5", "1-5", "1-4-5"]
        : ["2", "1-2", "2-5-2", "2-6-2"];
    for (const d of csDefaults) pushUnique(out, d);
    return out;
  }

  if (method === "pickoff_out" || method === "appeal_out") {
    const poDefaults =
      targetBase === "1B"
        ? ["1-3", "2-3", "1-3-6"]
        : targetBase === "2B"
        ? ["1-6", "1-4", "2-6", "2-4"]
        : ["1-5", "2-5", "1-6-5"];
    for (const d of poDefaults) pushUnique(out, d);
    return out;
  }

  const isOutfielder =
    primaryFielder === "7" || primaryFielder === "8" || primaryFielder === "9";

  if (targetBase === "1B") {
    if (primaryFielder && primaryFielder !== "3") {
      pushUnique(out, `${primaryFielder}-3`);
    }
    if (isOutfielder) {
      pushUnique(out, `${primaryFielder}-6-3`);
      pushUnique(out, `${primaryFielder}-4-3`);
    }
    for (const d of ["6-3", "4-3", "5-3", "8-3", "9-3", "3"]) {
      pushUnique(out, d);
    }
    return out.slice(0, 6);
  }

  if (targetBase === "2B") {
    if (isOutfielder) {
      pushUnique(out, `${primaryFielder}-6`);
      pushUnique(out, `${primaryFielder}-4`);
      if (secondaryGapFielder) {
        pushUnique(out, `${secondaryGapFielder}-6`);
        pushUnique(out, `${secondaryGapFielder}-4`);
      }
      pushUnique(out, `${primaryFielder}-6-4`);
      pushUnique(out, `${primaryFielder}-4-6`);
      return out.slice(0, 6);
    }
    if (primaryFielder) {
      pushUnique(out, `${primaryFielder}-6`);
      pushUnique(out, `${primaryFielder}-4`);
    }
    const base2Defaults = isBatterStretch
      ? ["8-6", "8-4", "7-6", "9-4", "9-6"]
      : ["6-4", "4-6", "5-4", "3-6", "8-6", "8-4"];
    for (const d of base2Defaults) pushUnique(out, d);
    return out.slice(0, 6);
  }

  if (targetBase === "3B") {
    if (isOutfielder) {
      pushUnique(out, `${primaryFielder}-5`);
      pushUnique(out, `${primaryFielder}-6-5`);
      pushUnique(out, `${primaryFielder}-4-5`);
      if (secondaryGapFielder) {
        pushUnique(out, `${secondaryGapFielder}-5`);
        pushUnique(out, `${secondaryGapFielder}-6-5`);
      }
      return out.slice(0, 6);
    }
    if (primaryFielder) {
      pushUnique(out, `${primaryFielder}-5`);
    }
    for (const d of ["8-5", "9-5", "7-5", "6-5", "5", "4-5"]) {
      pushUnique(out, d);
    }
    return out.slice(0, 6);
  }

  // targetBase === "HP"
  if (isOutfielder) {
    pushUnique(out, `${primaryFielder}-2`);
    pushUnique(out, `${primaryFielder}-6-2`);
    pushUnique(out, `${primaryFielder}-4-2`);
    pushUnique(out, `${primaryFielder}-3-2`);
    if (secondaryGapFielder) {
      pushUnique(out, `${secondaryGapFielder}-6-2`);
    }
    return out.slice(0, 6);
  }
  if (primaryFielder) {
    pushUnique(out, `${primaryFielder}-2`);
  }
  for (const d of ["8-2", "8-6-2", "9-4-2", "6-2", "4-2", "5-2"]) {
    pushUnique(out, d);
  }
  return out.slice(0, 6);
}

interface ThrowChainSelectorRowProps {
  value?: string;
  isOut: boolean;
  method: AdvanceMethodCode;
  suggestions: readonly string[];
  symbolRules?: ScorebookSymbolRules;
  targetBase?: 1 | 2 | 3 | 4;
  isForceOut?: boolean;
  onSelect: (nextChain: string | undefined) => void;
}

function ThrowChainSelectorRow({
  value,
  isOut,
  method,
  suggestions,
  symbolRules,
  targetBase,
  isForceOut,
  onSelect,
}: ThrowChainSelectorRowProps) {
  const normalizedCurrent = normalizeThrowChainToken(value);
  const titleLabel = isOut
    ? "送球経路（補殺-刺殺）:"
    : method === "obstruction"
    ? "妨害野手番号（OB）:"
    : "失策野手番号（E）:";

  const allowErrorMarker =
    !isOut && (method === "error" || method === "pickoff_error");
  const formatChipDisplay = (tok: string): string => {
    if (!isOut && method === "obstruction") return `OB${tok}`;
    if (allowErrorMarker) {
      return /E/i.test(tok) ? tok.toUpperCase() : `${tok}E`;
    }
    return tok;
  };

  const effectiveRules = symbolRules ?? DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES;
  const formattedPreview = normalizedCurrent
    ? formatAdvanceMethodByRules(method, effectiveRules, undefined, {
        isOut,
        targetBase,
        isForceOut,
        throwChain: normalizedCurrent,
      }) || formatChipDisplay(normalizedCurrent)
    : "";

  return (
    <div className="pt-1 border-t border-border/60 space-y-1">
      <div className="flex items-center justify-between gap-1.5">
        <span className="text-[9px] font-black text-muted-foreground">
          {titleLabel}
        </span>
        {formattedPreview && (
          <span className="text-[9px] font-black text-foreground bg-muted px-1.5 py-0.5 rounded border border-border">
            清書表記: {formattedPreview}
          </span>
        )}
      </div>
      <div className="flex items-center flex-wrap gap-1">
        <button
          type="button"
          onClick={() => onSelect(undefined)}
          className={`px-2 py-0.5 rounded-lg border text-[10px] font-black cursor-pointer ${
            !value
              ? "bg-slate-800 text-white border-slate-800"
              : "bg-card text-muted-foreground border-border"
          }`}
        >
          指定なし
        </button>
        {suggestions.map((sug) => {
          const active = normalizedCurrent === sug;
          return (
            <button
              key={sug}
              type="button"
              onClick={() => onSelect(active ? undefined : sug)}
              className={`px-2 py-0.5 rounded-lg border text-[10px] font-black cursor-pointer ${
                active
                  ? isOut
                    ? "bg-destructive text-white border-destructive"
                    : "bg-primary text-primary-foreground border-primary"
                  : "bg-card text-foreground border-border"
              }`}
            >
              {formatChipDisplay(sug)}
            </button>
          );
        })}
        <input
          type="text"
          inputMode="text"
          value={value ?? ""}
          onChange={(e) => {
            const draft = sanitizeThrowChainDraft(
              e.target.value,
              allowErrorMarker
            );
            onSelect(draft || undefined);
          }}
          onBlur={(e) => {
            onSelect(normalizeThrowChainToken(e.target.value));
          }}
          placeholder={
            isOut
              ? "手入力 例:8-6"
              : method === "obstruction"
              ? "例:6"
              : "例:6-E4 / 8"
          }
          aria-label={titleLabel}
          className={`h-6 ${
            allowErrorMarker ? "w-28" : "w-24"
          } px-1.5 rounded-lg border border-border bg-card text-[10px] font-black text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary`}
        />
      </div>
    </div>
  );
}

interface MiniBaseDiamondProps {
  bases: BaseRunnerMap;
  size?: "sm" | "md";
  tone?: "before" | "after";
  dimmed?: boolean;
}

/**
 * 直射日光下でも一目で「一・二・三塁のどこに走者がいるか」が判別できる高コントラスト・ソリッドSVGダイヤモンド
 */
export function MiniBaseDiamond({
  bases,
  size = "sm",
  tone = "before",
  dimmed = false,
}: MiniBaseDiamondProps) {
  const px = size === "md" ? 38 : 22;
  const activeFill =
    tone === "after" ? "#10b981" : "#f59e0b"; // emerald-500 / amber-500
  const activeStroke =
    tone === "after" ? "#047857" : "#b45309"; // emerald-700 / amber-700
  const emptyFill = dimmed ? "#e2e8f0" : "#f8fafc";
  const emptyStroke = "#64748b";

  const has1B = !dimmed && Boolean(bases["1B"]);
  const has2B = !dimmed && Boolean(bases["2B"]);
  const has3B = !dimmed && Boolean(bases["3B"]);

  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 36 36"
      aria-hidden="true"
      className="shrink-0"
    >
      {/* 内野ラインガイド */}
      <polygon
        points="18,6 30,18 18,30 6,18"
        fill="none"
        stroke="#94a3b8"
        strokeWidth="1.2"
        strokeDasharray="2 1.5"
      />
      {/* 二塁 (Top) */}
      <polygon
        points="18,2.5 23.5,8 18,13.5 12.5,8"
        fill={has2B ? activeFill : emptyFill}
        stroke={has2B ? activeStroke : emptyStroke}
        strokeWidth="1.8"
      />
      {/* 三塁 (Left) */}
      <polygon
        points="6.5,14 12,19.5 6.5,25 1,19.5"
        fill={has3B ? activeFill : emptyFill}
        stroke={has3B ? activeStroke : emptyStroke}
        strokeWidth="1.8"
      />
      {/* 一塁 (Right) */}
      <polygon
        points="29.5,14 35,19.5 29.5,25 24,19.5"
        fill={has1B ? activeFill : emptyFill}
        stroke={has1B ? activeStroke : emptyStroke}
        strokeWidth="1.8"
      />
      {/* 本塁 (Bottom pentagon) */}
      <polygon
        points="15,28.5 21,28.5 21,31.5 18,34 15,31.5"
        fill="#cbd5e1"
        stroke="#475569"
        strokeWidth="1.3"
      />
    </svg>
  );
}

const PITCH_SHORT_LABEL: Partial<Record<CanonicalPitchResult, string>> = {
  ball: "ボール",
  strike: "見逃S",
  swinging_strike: "空振S",
  bunt_swinging: "バント空振",
  foul: "ファウル",
  bunt_foul: "バントF",
  in_play: "打撃",
  hit: "安打",
  hbp: "死球",
};

function formatPrePlayTimingShort(pitchNumber?: number): string {
  if (pitchNumber === 0) return "投球外";
  if (typeof pitchNumber === "number" && pitchNumber >= 1) {
    return `${pitchNumber}球目`;
  }
  return "";
}

function buildPrePlayTimingChoices(
  pitches: CanonicalPitchResult[],
  currentPitchNumber?: number
): Array<{
  pitchNumber: number;
  chipLabel: string;
  selectLabel: string;
}> {
  const formalPitches = pitches.filter((p) => !isNonPitchMoundEvent(p));
  const maxPitchCount = Math.max(
    formalPitches.length,
    typeof currentPitchNumber === "number" && currentPitchNumber >= 1
      ? currentPitchNumber
      : 0,
    5
  );

  const list: Array<{
    pitchNumber: number;
    chipLabel: string;
    selectLabel: string;
  }> = [
    {
      pitchNumber: 0,
      chipLabel: "投球外(牽制・返球等)",
      selectLabel: "投球外（牽制・返球間・投球前等）",
    },
  ];

  for (let n = 1; n <= maxPitchCount; n++) {
    const pCode = formalPitches[n - 1];
    const shortName = pCode ? PITCH_SHORT_LABEL[pCode] : undefined;
    list.push({
      pitchNumber: n,
      chipLabel: shortName ? `${n}球目(${shortName})` : `${n}球目`,
      selectLabel: shortName ? `${n}球目（${shortName}）` : `${n}球目`,
    });
  }

  return list;
}

interface AtBatCardRunnerStripProps {
  atBat: ScorebookV2AtBat;
  snapshot?: AtBatRunnerSnapshot;
  deferredPersonalRun?: DeferredPersonalRunInfo;
}

/**
 * Step 3 打席カード内に常時表示する「打席前 ➔ 打席後走者・アウト状況 ＆ 先行走者の進塁結果」バー
 */
export function AtBatCardRunnerStrip({
  atBat,
  snapshot,
  deferredPersonalRun,
}: AtBatCardRunnerStripProps) {
  if (!snapshot) return null;

  const beforeRunnersText = formatOccupiedRunnersShort(snapshot.basesBefore);
  const afterRunnersText = snapshot.isInningOver
    ? ""
    : formatOccupiedRunnersShort(snapshot.basesAfterPlay);

  const hasPrecedingRunners = snapshot.precedingRunners.length > 0;
  const hasBatterExtra = Boolean(snapshot.batterSummary.extraExplicitMove);
  const hasDeferredPersonalRun = Boolean(deferredPersonalRun);

  return (
    <div className="rounded-xl bg-card border border-border px-2.5 py-1.5 space-y-1.5">
      {/* 上段: 打席前ダイヤモンド ➔ 打席後ダイヤモンド */}
      <div className="flex items-center justify-between gap-1.5 flex-wrap">
        <div className="flex items-center gap-1.5 min-w-0">
          <MiniBaseDiamond
            bases={snapshot.basesBefore}
            size="sm"
            tone="before"
          />
          <div className="min-w-0">
            <span className="text-[10px] font-black text-foreground block leading-tight">
              開始: {formatOutsAndBasesLabel(snapshot.outsBefore, snapshot.basesBefore)}
            </span>
            {beforeRunnersText && (
              <span className="text-[9px] font-bold text-muted-foreground block truncate leading-tight">
                {beforeRunnersText}
              </span>
            )}
          </div>
        </div>

        <ArrowRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />

        <div className="flex items-center gap-1.5 min-w-0">
          <MiniBaseDiamond
            bases={snapshot.basesAfterPlay}
            size="sm"
            tone="after"
            dimmed={snapshot.isInningOver}
          />
          <div className="min-w-0 text-right sm:text-left">
            <span
              className={`text-[10px] font-black block leading-tight ${
                snapshot.isInningOver
                  ? "text-muted-foreground"
                  : "text-primary"
              }`}
            >
              終了:{" "}
              {formatOutsAndBasesLabel(
                snapshot.outsAfter,
                snapshot.basesAfterPlay,
                snapshot.isInningOver
              )}
            </span>
            {afterRunnersText && (
              <span className="text-[9px] font-bold text-primary block truncate leading-tight">
                {afterRunnersText}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* 下段: 前の走者がいた場合、それぞれの進塁・生還・アウト・残留、および出塁打者の後続生還（●）を明示 */}
      {(hasPrecedingRunners || hasBatterExtra || hasDeferredPersonalRun) && (
        <div className="pt-1 border-t border-border flex items-center flex-wrap gap-1">
          {snapshot.precedingRunners.map((pr) => {
            const rLabel = formatRunnerBadgeName(pr.runner);
            const preTag =
              pr.prePlayMoves.length > 0
                ? `${pr.prePlayMoves
                    .map((m) => {
                      const tShort = formatPrePlayTimingShort(m.pitchNumber);
                      return `${formatBaseJa(m.from)}→${formatBaseJa(m.to)}(${
                        ADVANCE_METHOD_LABELS[m.method]
                      }${tShort ? `・${tShort}` : ""})`;
                    })
                    .join("・")}`
                : "";
            const lastPreMove =
              pr.prePlayMoves.length > 0
                ? pr.prePlayMoves[pr.prePlayMoves.length - 1]
                : undefined;
            const lastPreTiming =
              lastPreMove &&
              !pr.inPlayExplicitMove &&
              pr.effectiveMethod === lastPreMove.method
                ? formatPrePlayTimingShort(lastPreMove.pitchNumber)
                : "";

            if (pr.isOut) {
              return (
                <span
                  key={`${atBat.id}-pr-${pr.startBase}`}
                  className="px-1.5 py-0.5 rounded-md bg-destructive/12 border border-destructive/35 text-destructive text-[10px] font-black"
                >
                  ✖ {rLabel}: {formatBaseJa(pr.startBase)}→
                  {formatBaseJa(pr.finalBase)}アウト（
                  {ADVANCE_METHOD_LABELS[pr.effectiveMethod]}
                  {lastPreTiming ? `・${lastPreTiming}` : ""}）
                </span>
              );
            }

            if (pr.finalBase === "HP") {
              return (
                <span
                  key={`${atBat.id}-pr-${pr.startBase}`}
                  className="px-1.5 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/35 text-rose-700 dark:text-rose-300 text-[10px] font-black"
                >
                  🏠 {rLabel}: {formatBaseJa(pr.startBase)}→本塁生還
                  {preTag ? `［${preTag}後］` : `（${ADVANCE_METHOD_LABELS[pr.effectiveMethod]}）`}
                </span>
              );
            }

            if (pr.finalBase !== pr.startBase) {
              return (
                <span
                  key={`${atBat.id}-pr-${pr.startBase}`}
                  className="px-1.5 py-0.5 rounded-md bg-primary/10 border border-primary/25 text-primary text-[10px] font-black"
                >
                  🏃 {rLabel}: {formatBaseJa(pr.startBase)}→
                  {formatBaseJa(pr.finalBase)}（
                  {ADVANCE_METHOD_LABELS[pr.effectiveMethod]}
                  {lastPreTiming ? `・${lastPreTiming}` : ""}
                  {pr.isImplicit ? "・自動" : ""}）
                </span>
              );
            }

            if (snapshot.isInningOver) {
              return (
                <span
                  key={`${atBat.id}-pr-${pr.startBase}`}
                  className="px-1.5 py-0.5 rounded-md bg-muted border border-border text-muted-foreground text-[10px] font-bold"
                >
                  {rLabel}: {formatBaseJa(pr.startBase)}残塁
                </span>
              );
            }

            return (
              <span
                key={`${atBat.id}-pr-${pr.startBase}`}
                className="px-1.5 py-0.5 rounded-md bg-muted border border-border text-foreground text-[10px] font-black"
              >
                ⏸ {rLabel}: {formatBaseJa(pr.startBase)}のまま（進塁時はタップで変更）
              </span>
            );
          })}

          {snapshot.batterSummary.extraExplicitMove && (
            <span
              className={`px-1.5 py-0.5 rounded-md border text-[10px] font-black ${
                snapshot.batterSummary.isOutOnBases
                  ? "bg-destructive/12 border-destructive/35 text-destructive"
                  : "bg-primary/10 border-primary/25 text-primary"
              }`}
            >
              打者走者({atBat.battingOrder}.{atBat.batterName || "打者"}):{" "}
              {formatBaseJa(snapshot.batterSummary.extraExplicitMove.from)}→
              {formatBaseJa(snapshot.batterSummary.extraExplicitMove.to)}
              {snapshot.batterSummary.isOutOnBases ? "アウト" : ""}（
              {
                ADVANCE_METHOD_LABELS[
                  snapshot.batterSummary.extraExplicitMove.method
                ]
              }
              ）
            </span>
          )}

          {deferredPersonalRun && (
            <span className="px-1.5 py-0.5 rounded-md bg-primary/10 border border-primary/25 text-primary text-[10px] font-black">
              ● 後続（{deferredPersonalRun.scorerBattingOrder}番{" "}
              {deferredPersonalRun.scorerName}）で生還 ➔ 本人の個人得点+1
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export interface PrecedingRunnerCellCrop {
  startBase: OccupiedBaseKey;
  currentBase?: OccupiedBaseKey | "HP" | null;
  battingOrder: number;
  runnerName: string;
  atBatId: string | null;
  columnIndex: number;
  cropUrl: string;
}

export interface PinchRunnerApplyParams {
  startBase: OccupiedBaseKey;
  battingOrder: number;
  currentRunnerName: string;
  subType: "PR" | "TR";
  name: string;
  uniformNumber: string;
  playerId: string | null;
}

interface AtBatModalRunnerEditorProps {
  atBat: ScorebookV2AtBat;
  snapshot?: AtBatRunnerSnapshot;
  batters: ScorebookBatterSlot[];
  isMyTeamBatting?: boolean;
  isLeadOffOfHalfInning?: boolean;
  roster?: ScorebookRosterPlayer[];
  runnerCellCrops?: Partial<Record<OccupiedBaseKey, PrecedingRunnerCellCrop>>;
  runnerCompiledCells?: Partial<Record<OccupiedBaseKey, CompiledScorebookCell>>;
  symbolRules?: ScorebookSymbolRules;
  onJumpToRunnerAtBat?: (atBatId: string) => void;
  onApplyPinchRunner?: (params: PinchRunnerApplyParams) => void;
  onRemovePinchRunner?: (startBase: OccupiedBaseKey, battingOrder: number) => void;
  onUpdateAtBat: (updater: (prev: ScorebookV2AtBat) => ScorebookV2AtBat) => void;
}

const IN_PLAY_SAFE_REASON_CHIPS: ReadonlyArray<{
  code: AdvanceMethodCode;
  label: string;
}> = [
  { code: "hit", label: "打撃・インプレー" },
  { code: "sac", label: "犠打・犠飛" },
  { code: "error", label: "失策・悪送球(E)" },
  { code: "throw_advance", label: "送球間(T)" },
  { code: "walk", label: "四死球押出" },
  { code: "fc", label: "野選(FC)" },
  { code: "obstruction", label: "走塁妨害" },
];

const IN_PLAY_OUT_REASON_CHIPS: ReadonlyArray<{
  code: AdvanceMethodCode;
  label: string;
}> = [
  { code: "fc", label: "封殺アウト" },
  { code: "out_on_base", label: "走塁死・タッチアウト" },
  { code: "caught_stealing", label: "盗塁死(CS)" },
  { code: "pickoff_out", label: "牽制死(PO)" },
  { code: "interference_out", label: "守備妨害" },
  { code: "appeal_out", label: "アピール死" },
  { code: "passing_out", label: "追い越し死" },
];

const QUICK_EVENT_PRESETS: ReadonlyArray<{
  label: string;
  from: "1B" | "2B" | "3B";
  to: "1B" | "2B" | "3B" | "HP";
  method: AdvanceMethodCode;
  isOut: boolean;
}> = [
  { label: "+本盗(3→本塁)", from: "3B", to: "HP", method: "steal", isOut: false },
  { label: "+三盗(2→3塁)", from: "2B", to: "3B", method: "steal", isOut: false },
  { label: "+二盗(1→2塁)", from: "1B", to: "2B", method: "steal", isOut: false },
  { label: "+盗塁死(CS)", from: "1B", to: "2B", method: "caught_stealing", isOut: true },
  { label: "+牽制死(PO)", from: "1B", to: "1B", method: "pickoff_out", isOut: true },
  { label: "+牽制悪送球", from: "1B", to: "2B", method: "pickoff_error", isOut: false },
  { label: "+暴投(WP)", from: "1B", to: "2B", method: "wp", isOut: false },
  { label: "+捕逸(PB)", from: "1B", to: "2B", method: "pb", isOut: false },
  { label: "+ボーク(BK)", from: "1B", to: "2B", method: "balk", isOut: false },
  { label: "+タイブレーク3塁", from: "3B", to: "3B", method: "tiebreak", isOut: false },
  { label: "+タイブレーク2塁", from: "2B", to: "2B", method: "tiebreak", isOut: false },
  { label: "+タイブレーク1塁", from: "1B", to: "1B", method: "tiebreak", isOut: false },
  { label: "+アピール死", from: "1B", to: "1B", method: "appeal_out", isOut: true },
];

function isHoldMarker(adv: ScorebookV2Advance): boolean {
  return (
    !adv.isOut &&
    adv.from !== "BAT" &&
    adv.from === adv.to &&
    adv.method !== "tiebreak"
  );
}

function resolvePrecedingSlotRunnerName(
  batters: readonly ScorebookBatterSlot[],
  currentOrder: number,
  inning: number,
  offsetBack: 1 | 2 | 3
): string {
  const maxOrd = resolveEffectiveBattingCycleFromBatters(batters);
  const targetOrd =
    (((Math.max(1, currentOrder || 1) - 1 - offsetBack) % maxOrd) + maxOrd) %
      maxOrd +
    1;
  const slot = batters.find((b) => b.battingOrder === targetOrd);
  if (!slot) return "";
  let activeName = slot.name || "";
  for (const sub of slot.substitutions || []) {
    if (sub.subType === "TR") continue;
    if (sub.inningEntered <= inning && sub.name.trim()) {
      activeName = sub.name.trim();
    }
  }
  return activeName;
}

/**
 * 打席編集モーダル内の「走者状況（打席前➔打席後）＆ 前の走者のインプレー進塁・走塁ワンタップエディタ」
 */
export function AtBatModalRunnerEditor({
  atBat,
  snapshot,
  batters,
  isMyTeamBatting = false,
  isLeadOffOfHalfInning = false,
  roster = [],
  runnerCellCrops,
  runnerCompiledCells,
  symbolRules = DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
  onJumpToRunnerAtBat,
  onApplyPinchRunner,
  onRemovePinchRunner,
  onUpdateAtBat,
}: AtBatModalRunnerEditorProps) {
  const [showOtherEventPresets, setShowOtherEventPresets] = useState(false);
  const [openPrePlayForBase, setOpenPrePlayForBase] =
    useState<OccupiedBaseKey | null>(null);
  const [openExtraInPlayForBase, setOpenExtraInPlayForBase] =
    useState<OccupiedBaseKey | null>(null);
  const [openBatterExtraTray, setOpenBatterExtraTray] = useState(false);
  const [pendingPrePlayPitchNumber, setPendingPrePlayPitchNumber] = useState<
    number | undefined
  >(undefined);
  const [openPinchRunnerBase, setOpenPinchRunnerBase] =
    useState<OccupiedBaseKey | null>(null);
  const [prSubType, setPrSubType] = useState<"PR" | "TR">("PR");
  const [prSelectedRosterId, setPrSelectedRosterId] = useState<string>("");
  const [prCustomName, setPrCustomName] = useState<string>("");
  const [prCustomUniform, setPrCustomUniform] = useState<string>("");

  const usedLineupPlayerIds = new Set<string>();
  for (const b of batters) {
    if (b.playerId) usedLineupPlayerIds.add(b.playerId);
    for (const s of b.substitutions) {
      if (s.playerId && s.subType !== "TR") {
        usedLineupPlayerIds.add(s.playerId);
      }
    }
  }
  const benchRosterPlayers = roster.filter((p) => !usedLineupPlayerIds.has(p.id));
  const activeRosterPlayers = roster.filter((p) => usedLineupPlayerIds.has(p.id));

  const outsBefore = snapshot?.outsBefore ?? 0;
  const outsAfter =
    snapshot?.outsAfter ?? Math.min(3, outsBefore + atBat.outsInPlay);
  const basesBefore: BaseRunnerMap = snapshot?.basesBefore ?? {
    "1B": null,
    "2B": null,
    "3B": null,
  };
  const basesAfterPlay: BaseRunnerMap = snapshot?.basesAfterPlay ?? {
    "1B": null,
    "2B": null,
    "3B": null,
  };
  const isInningOver = snapshot?.isInningOver ?? outsAfter >= 3;
  const precedingRunners = sortPrecedingRunnersClosestToHomeFirst(
    snapshot?.precedingRunners ?? []
  );
  const batterSummary = snapshot?.batterSummary;

  const visibleExplicitAdvances = sortAdvancesClosestToHomeFirst(
    atBat.advances.filter(
      (a) =>
        !isHoldMarker(a) &&
        !(
          a.from === "BAT" &&
          !a.isOut &&
          batterSummary?.initialBase &&
          a.to === batterSummary.initialBase
        )
    )
  );

  // デフォルトの手動追加用走者（常にホームに近い占有走者: 3塁 ➔ 2塁 ➔ 1塁 を優先し、未登録塁があればそこを優先）
  const resolveDefaultManualRunner = (
    currentAdvances: readonly ScorebookV2Advance[] = atBat.advances
  ): {
    name: string;
    from: "1B" | "2B" | "3B";
  } => {
    for (const bKey of ["3B", "2B", "1B"] as const) {
      const r = basesBefore[bKey];
      if (!r) continue;
      const alreadyHasInPlay = currentAdvances.some(
        (a) =>
          !isHoldMarker(a) &&
          a.method !== "tiebreak" &&
          !isPrePlayAdvanceMethod(a.method) &&
          a.from === bKey
      );
      if (!alreadyHasInPlay) {
        return { name: r.name, from: bKey };
      }
    }
    if (basesBefore["3B"]) {
      return { name: basesBefore["3B"].name, from: "3B" };
    }
    if (basesBefore["2B"]) {
      return { name: basesBefore["2B"].name, from: "2B" };
    }
    if (basesBefore["1B"]) {
      return { name: basesBefore["1B"].name, from: "1B" };
    }
    const maxOrd = resolveEffectiveBattingCycleFromBatters(batters);
    const prevOrd = ((atBat.battingOrder - 2 + maxOrd) % maxOrd) + 1;
    const prevSlot = batters.find((b) => b.battingOrder === prevOrd);
    return {
      name: prevSlot?.name || "",
      from: "1B",
    };
  };

  const handleSelectRunnerOutcome = (
    summary: PrecedingRunnerSummary,
    targetBase: OccupiedBaseKey | "HP",
    isOut: boolean,
    preferredMethod?: AdvanceMethodCode
  ) => {
    onUpdateAtBat((prev) => {
      const res = applyPrecedingRunnerSelection({
        ab: prev,
        summary,
        allSummaries: precedingRunners,
        targetBase,
        isOut,
        preferredMethod,
        outsBefore,
        basesBefore,
      });

      const hasAnyInPlayRunnerOut = res.advances.some(
        (a) => a.isOut && a.from !== "BAT" && !isPrePlayAdvanceMethod(a.method)
      );

      // 封殺ゴロ（二封・三封・本封）で先行走者を全員セーフに切り替えた場合は、自動的にオールセーフ野選（FC）へ昇格
      if (
        !isOut &&
        !hasAnyInPlayRunnerOut &&
        isForceOutGroundout(
          prev.resultCode,
          prev.battedDirection,
          prev.resultLabel
        )
      ) {
        const fcHarmonized = harmonizeOcrFieldingAndLabel(
          "fc",
          prev.battedDirection,
          ""
        );
        const fcCandidate: ScorebookV2AtBat = {
          ...prev,
          resultCode: "fc",
          battedDirection: fcHarmonized.battedDirection,
          resultLabel: fcHarmonized.resultLabel,
          advances: res.advances,
        };
        const fcSynced = computeSyncedStatsFromAdvances(
          fcCandidate,
          res.advances,
          outsBefore,
          basesBefore
        );
        return {
          ...fcCandidate,
          outsInPlay: fcSynced.outsInPlay,
          runsInPlay: fcSynced.runsInPlay,
          rbi: fcSynced.rbi,
          confidence: "high",
        };
      }

      const nextAb: ScorebookV2AtBat = {
        ...prev,
        advances: res.advances,
        outsInPlay: res.outsInPlay,
        runsInPlay: res.runsInPlay,
        rbi: res.rbi,
        confidence: "high",
      };
      return normalizeLegacyForceOutAtBat(nextAb);
    });
  };

  const handleAddPrePlayEventForRunner = (
    summary: PrecedingRunnerSummary,
    toBase: OccupiedBaseKey | "HP",
    method: AdvanceMethodCode,
    isOut: boolean,
    pitchNumber?: number
  ) => {
    const startFrom: OccupiedBaseKey =
      summary.baseAtInPlay && summary.baseAtInPlay !== "HP"
        ? summary.baseAtInPlay
        : summary.startBase;

    const resolvedPitchNumber =
      pitchNumber !== undefined
        ? pitchNumber
        : method === "pickoff_out" || method === "pickoff_error" || method === "balk"
        ? 0
        : undefined;

    onUpdateAtBat((prev) => {
      if (method === "balk" && !isOut) {
        const activeAtBalk = computeBasesAtInPlayFromAdvances(
          basesBefore,
          prev.advances
        );
        const balkGroup: ScorebookV2Advance[] = [];
        const movedFromSet = new Set<OccupiedBaseKey>();
        for (const bKey of ["3B", "2B", "1B"] as const) {
          const occupant = activeAtBalk[bKey];
          if (!occupant) continue;
          const dest: OccupiedBaseKey | "HP" =
            bKey === "3B" ? "HP" : bKey === "2B" ? "3B" : "2B";
          movedFromSet.add(bKey);
          balkGroup.push({
            id: crypto.randomUUID(),
            runnerName: occupant.name,
            from: bKey,
            to: dest,
            method: "balk",
            isOut: false,
            ...(resolvedPitchNumber !== undefined
              ? { pitchNumber: resolvedPitchNumber }
              : {}),
          });
        }
        if (balkGroup.length > 0) {
          const cleaned = prev.advances.filter(
            (a) =>
              !(
                !isPrePlayAdvanceMethod(a.method) &&
                a.method !== "tiebreak" &&
                a.from !== "BAT" &&
                movedFromSet.has(a.from)
              )
          );
          const nextAdvances = sortAdvancesClosestToHomeFirst([
            ...cleaned,
            ...balkGroup,
          ]);
          const synced = computeSyncedStatsFromAdvances(
            prev,
            nextAdvances,
            outsBefore,
            basesBefore
          );
          return {
            ...prev,
            advances: nextAdvances,
            outsInPlay: synced.outsInPlay,
            runsInPlay: synced.runsInPlay,
            rbi: synced.rbi,
            confidence: "high",
          };
        }
      }

      const newAdv: ScorebookV2Advance = {
        id: crypto.randomUUID(),
        runnerName: summary.runner.name,
        from: startFrom,
        to: toBase,
        method,
        isOut,
        ...(resolvedPitchNumber !== undefined
          ? { pitchNumber: resolvedPitchNumber }
          : {}),
      };
      // 既存の元塁インプレー進塁があれば起点を更新または一旦クリアして再評価させる
      const cleaned = prev.advances.filter(
        (a) =>
          !(
            !isPrePlayAdvanceMethod(a.method) &&
            a.method !== "tiebreak" &&
            a.from === startFrom &&
            (!a.runnerName || a.runnerName === summary.runner.name)
          )
      );
      const nextAdvances = sortAdvancesClosestToHomeFirst([
        ...cleaned,
        newAdv,
      ]);
      const synced = computeSyncedStatsFromAdvances(
        prev,
        nextAdvances,
        outsBefore,
        basesBefore
      );
      return {
        ...prev,
        advances: nextAdvances,
        outsInPlay: synced.outsInPlay,
        runsInPlay: synced.runsInPlay,
        rbi: synced.rbi,
        confidence: "high",
      };
    });
    setOpenPrePlayForBase(null);
  };

  const handleSetBatterExtraAdvance = (
    targetBase: OccupiedBaseKey | "HP" | null,
    isOut: boolean,
    method: AdvanceMethodCode = "throw_advance"
  ) => {
    const initialBase = batterSummary?.initialBase;
    if (!initialBase || initialBase === "HP") return;

    onUpdateAtBat((prev) => {
      const existingExtraId = batterSummary?.extraExplicitMove?.id;
      const existingExtraIds = new Set(
        (batterSummary?.extraExplicitMoves ?? []).map((m) => m.id)
      );
      if (existingExtraId) existingExtraIds.add(existingExtraId);
      const prevBatterTrimmed = prev.batterName.trim();
      const occupiedAtInit = Boolean(basesBefore[initialBase]);
      const preservedThrowChain =
        targetBase &&
        batterSummary?.extraExplicitMove &&
        batterSummary.extraExplicitMove.to === targetBase &&
        batterSummary.extraExplicitMove.isOut === isOut &&
        (isOut || method === "error" || method === "obstruction")
          ? normalizeThrowChainToken(
              batterSummary.extraExplicitMove.throwChain
            )
          : undefined;
      const defaultRelayChain =
        targetBase && isOut && !preservedThrowChain
          ? extractRelayChainFromHitDirection(
              prev.resultCode,
              prev.battedDirection
            )
          : undefined;

      const withoutBatterExtra = prev.advances.filter((a) => {
        if (a.from === "BAT") return false;
        if (existingExtraIds.has(a.id)) return false;
        if (
          a.from === initialBase &&
          !isPrePlayAdvanceMethod(a.method) &&
          a.method !== "tiebreak"
        ) {
          const rTrim = a.runnerName.trim();
          if (rTrim && prevBatterTrimmed && rTrim === prevBatterTrimmed) {
            return false;
          }
          if (!occupiedAtInit && !rTrim) {
            return false;
          }
        }
        return true;
      });

      let nextAdvances = withoutBatterExtra;
      if (targetBase && (isOut || targetBase !== initialBase)) {
        const effectiveChain = preservedThrowChain || defaultRelayChain;
        nextAdvances = [
          ...withoutBatterExtra,
          {
            id: existingExtraId || crypto.randomUUID(),
            runnerName: prev.batterName,
            from: initialBase,
            to: targetBase,
            method,
            isOut,
            ...(effectiveChain ? { throwChain: effectiveChain } : {}),
          },
        ];
      }
      nextAdvances = sortAdvancesClosestToHomeFirst(nextAdvances);
      const synced = computeSyncedStatsFromAdvances(
        prev,
        nextAdvances,
        outsBefore,
        basesBefore
      );
      return {
        ...prev,
        advances: nextAdvances,
        outsInPlay: synced.outsInPlay,
        runsInPlay: synced.runsInPlay,
        rbi: synced.rbi,
        confidence: "high",
      };
    });
  };

  const handleSetBatterExtraThrowChain = (nextChain: string | undefined) => {
    const extraMove = batterSummary?.extraExplicitMove;
    if (!extraMove) return;
    handleUpdateExplicitAdvanceRow(extraMove.id, (cur) => ({
      ...cur,
      throwChain: nextChain,
    }));
  };

  const handleAddBatterExtraStep = (
    targetBase: OccupiedBaseKey | "HP",
    isOut: boolean,
    method: AdvanceMethodCode
  ) => {
    if (!batterSummary) return;
    onUpdateAtBat((prev) => {
      const res = applyBatterAdditionalStep({
        ab: prev,
        summary: batterSummary,
        outsBefore,
        basesBefore,
        targetBase,
        isOut,
        method,
      });
      return {
        ...prev,
        advances: res.advances,
        outsInPlay: res.outsInPlay,
        runsInPlay: res.runsInPlay,
        rbi: res.rbi,
        confidence: "high",
      };
    });
    setOpenBatterExtraTray(false);
  };

  const handleRemoveBatterLastExtraStep = () => {
    if (!batterSummary) return;
    onUpdateAtBat((prev) => {
      const res = removeBatterLastExtraStep({
        ab: prev,
        summary: batterSummary,
        outsBefore,
        basesBefore,
      });
      return {
        ...prev,
        advances: res.advances,
        outsInPlay: res.outsInPlay,
        runsInPlay: res.runsInPlay,
        rbi: res.rbi,
        confidence: "high",
      };
    });
  };

  const handleToggleHrAppealOut = () => {
    onUpdateAtBat((prev) => {
      const existing = prev.advances.find(
        (a) => a.from === "BAT" && a.isOut && a.method === "appeal_out"
      );
      const nextAdvances = existing
        ? prev.advances.filter((a) => a.id !== existing.id)
        : sortAdvancesClosestToHomeFirst([
            ...prev.advances,
            {
              id: crypto.randomUUID(),
              runnerName: prev.batterName,
              from: "BAT",
              to: "HP",
              method: "appeal_out",
              isOut: true,
              appealType: "missed_base_non_force",
            },
          ]);
      const synced = computeSyncedStatsFromAdvances(
        prev,
        nextAdvances,
        outsBefore,
        basesBefore
      );
      return {
        ...prev,
        resultCode: synced.downgradedResultCode ?? prev.resultCode,
        advances: nextAdvances,
        outsInPlay: synced.outsInPlay,
        runsInPlay: synced.runsInPlay,
        rbi: synced.rbi,
        confidence: "high",
      };
    });
  };

  const handleSetRunnerThrowChain = (
    summary: PrecedingRunnerSummary,
    nextChain: string | undefined
  ) => {
    if (summary.inPlayExplicitMove) {
      handleUpdateExplicitAdvanceRow(summary.inPlayExplicitMove.id, (cur) => ({
        ...cur,
        throwChain: nextChain,
      }));
      return;
    }
    onUpdateAtBat((prev) => {
      const res = applyPrecedingRunnerSelection({
        ab: prev,
        summary,
        allSummaries: precedingRunners,
        targetBase: summary.finalBase,
        isOut: summary.isOut,
        preferredMethod: summary.effectiveMethod,
        outsBefore,
        basesBefore,
      });
      const inPlayStartBase: OccupiedBaseKey =
        summary.baseAtInPlay && summary.baseAtInPlay !== "HP"
          ? summary.baseAtInPlay
          : summary.startBase;
      const patchedAdvances = res.advances.map((a) => {
        const matchesRunner =
          a.from === inPlayStartBase &&
          a.to === summary.finalBase &&
          a.isOut === summary.isOut &&
          (!a.runnerName.trim() ||
            !summary.runner.name.trim() ||
            a.runnerName.trim() === summary.runner.name.trim());
        return matchesRunner ? { ...a, throwChain: nextChain } : a;
      });
      return {
        ...prev,
        advances: patchedAdvances,
        outsInPlay: res.outsInPlay,
        runsInPlay: res.runsInPlay,
        rbi: res.rbi,
        confidence: "high",
      };
    });
  };

  const handleAddRunnerExtraInPlayStep = (
    summary: PrecedingRunnerSummary,
    nextBase: OccupiedBaseKey | "HP",
    isOut: boolean,
    method: AdvanceMethodCode
  ) => {
    onUpdateAtBat((prev) => {
      const res = applyPrecedingRunnerAdditionalStep({
        ab: prev,
        summary,
        allSummaries: precedingRunners,
        nextBase,
        isOut,
        method,
        outsBefore,
        basesBefore,
      });
      return {
        ...prev,
        advances: res.advances,
        outsInPlay: res.outsInPlay,
        runsInPlay: res.runsInPlay,
        rbi: res.rbi,
        confidence: "high",
      };
    });
    setOpenExtraInPlayForBase(null);
  };

  const handleRemoveRunnerLastInPlayStep = (summary: PrecedingRunnerSummary) => {
    onUpdateAtBat((prev) => {
      const res = removePrecedingRunnerLastStep({
        ab: prev,
        summary,
        outsBefore,
        basesBefore,
      });
      return {
        ...prev,
        advances: res.advances,
        outsInPlay: res.outsInPlay,
        runsInPlay: res.runsInPlay,
        rbi: res.rbi,
        confidence: "high",
      };
    });
  };

  const handleManualAddInPlayAdvance = () => {
    onUpdateAtBat((prev) => {
      const def = resolveDefaultManualRunner(prev.advances);
      const defaultTo: "2B" | "3B" | "HP" =
        def.from === "3B" ? "HP" : def.from === "2B" ? "3B" : "2B";
      const newAdv: ScorebookV2Advance = {
        id: crypto.randomUUID(),
        runnerName: def.name,
        from: def.from,
        to: defaultTo,
        method: "hit",
        isOut: false,
      };
      const nextAdvances = sortAdvancesClosestToHomeFirst([
        ...prev.advances,
        newAdv,
      ]);
      const synced = computeSyncedStatsFromAdvances(
        prev,
        nextAdvances,
        outsBefore,
        basesBefore
      );
      return {
        ...prev,
        advances: nextAdvances,
        outsInPlay: synced.outsInPlay,
        runsInPlay: synced.runsInPlay,
        rbi: synced.rbi,
        confidence: "high",
      };
    });
  };

  const handleAddQuickPresetAdvance = (
    preset: (typeof QUICK_EVENT_PRESETS)[number]
  ) => {
    onUpdateAtBat((prev) => {
      if (preset.method === "balk" && !preset.isOut) {
        const activeAtBalk = computeBasesAtInPlayFromAdvances(
          basesBefore,
          prev.advances
        );
        const balkGroup: ScorebookV2Advance[] = [];
        const movedFromSet = new Set<OccupiedBaseKey>();
        for (const bKey of ["3B", "2B", "1B"] as const) {
          const occupant = activeAtBalk[bKey];
          if (!occupant) continue;
          const dest: OccupiedBaseKey | "HP" =
            bKey === "3B" ? "HP" : bKey === "2B" ? "3B" : "2B";
          movedFromSet.add(bKey);
          balkGroup.push({
            id: crypto.randomUUID(),
            runnerName: occupant.name,
            from: bKey,
            to: dest,
            method: "balk",
            isOut: false,
          });
        }
        if (balkGroup.length > 0) {
          const cleaned = prev.advances.filter(
            (a) =>
              !(
                !isPrePlayAdvanceMethod(a.method) &&
                a.method !== "tiebreak" &&
                a.from !== "BAT" &&
                movedFromSet.has(a.from)
              )
          );
          const nextAdvances = sortAdvancesClosestToHomeFirst([
            ...cleaned,
            ...balkGroup,
          ]);
          const synced = computeSyncedStatsFromAdvances(
            prev,
            nextAdvances,
            outsBefore,
            basesBefore
          );
          return {
            ...prev,
            advances: nextAdvances,
            outsInPlay: synced.outsInPlay,
            runsInPlay: synced.runsInPlay,
            rbi: synced.rbi,
            confidence: "high",
          };
        }
      }

      let resolvedFrom: "1B" | "2B" | "3B" = preset.from;
      let resolvedTo: "1B" | "2B" | "3B" | "HP" = preset.to;
      if (preset.method !== "steal" && preset.method !== "tiebreak") {
        const leadOccupied = (["3B", "2B", "1B"] as const).find((bKey) =>
          Boolean(basesBefore[bKey])
        );
        if (leadOccupied) {
          resolvedFrom = leadOccupied;
          if (
            preset.method === "pickoff_out" ||
            preset.method === "appeal_out"
          ) {
            resolvedTo = leadOccupied;
          } else {
            resolvedTo =
              leadOccupied === "3B"
                ? "HP"
                : leadOccupied === "2B"
                ? "3B"
                : "2B";
          }
        }
      }

      if (preset.method === "tiebreak") {
        const offsetBack: 1 | 2 | 3 =
          resolvedFrom === "3B" ? 3 : resolvedFrom === "2B" ? 2 : 1;
        const maxOrd = resolveEffectiveBattingCycleFromBatters(batters);
        const targetOrd =
          (((Math.max(1, prev.battingOrder || 1) - 1 - offsetBack) % maxOrd) +
            maxOrd) %
            maxOrd +
          1;
        const resolvedTiebreakName =
          resolvePrecedingSlotRunnerName(
            batters,
            prev.battingOrder,
            prev.inning,
            offsetBack
          ) ||
          basesBefore[resolvedFrom]?.name ||
          "";
        const newAdv: ScorebookV2Advance = {
          id: crypto.randomUUID(),
          runnerName: resolvedTiebreakName,
          from: resolvedFrom,
          to: resolvedFrom,
          method: "tiebreak",
          isOut: false,
        };
        const withoutSameBaseTiebreak = prev.advances.filter(
          (a) => !(a.method === "tiebreak" && a.from === resolvedFrom)
        );
        const nextAdvances = sortAdvancesClosestToHomeFirst([
          ...withoutSameBaseTiebreak,
          newAdv,
        ]);
        const effectiveBasesBefore: BaseRunnerMap = {
          ...basesBefore,
          [resolvedFrom]: {
            battingOrder: targetOrd,
            name: resolvedTiebreakName,
            playerId: null,
          },
        };
        const synced = computeSyncedStatsFromAdvances(
          prev,
          nextAdvances,
          outsBefore,
          effectiveBasesBefore
        );
        return {
          ...prev,
          resultCode: synced.downgradedResultCode ?? prev.resultCode,
          advances: nextAdvances,
          outsInPlay: synced.outsInPlay,
          runsInPlay: synced.runsInPlay,
          rbi: synced.rbi,
          confidence: "high",
        };
      }

      const runnerOnTargetFrom =
        basesBefore[resolvedFrom]?.name ||
        resolveDefaultManualRunner(prev.advances).name;

      const newAdv: ScorebookV2Advance = {
        id: crypto.randomUUID(),
        runnerName: runnerOnTargetFrom,
        from: resolvedFrom,
        to: resolvedTo,
        method: preset.method,
        isOut: preset.isOut,
      };
      const nextAdvances = sortAdvancesClosestToHomeFirst([
        ...prev.advances,
        newAdv,
      ]);
      const synced = computeSyncedStatsFromAdvances(
        prev,
        nextAdvances,
        outsBefore,
        basesBefore
      );
      return {
        ...prev,
        resultCode: synced.downgradedResultCode ?? prev.resultCode,
        advances: nextAdvances,
        outsInPlay: synced.outsInPlay,
        runsInPlay: synced.runsInPlay,
        rbi: synced.rbi,
        confidence: "high",
      };
    });
  };

  const handleApplyTiebreakPreset = (
    mode:
      | "zero_out_2"
      | "zero_out_12"
      | "zero_out_loaded"
      | "one_out_12"
      | "one_out_loaded"
      | "two_out_loaded"
      | "clear"
  ) => {
    onUpdateAtBat((prev) => {
      const nonTiebreakAdvances = prev.advances.filter(
        (a) => a.method !== "tiebreak"
      );
      if (mode === "clear") {
        const nonTiebreakBases: BaseRunnerMap = {
          "1B": prev.advances.some(
            (a) => a.method === "tiebreak" && a.from === "1B"
          )
            ? null
            : basesBefore["1B"],
          "2B": prev.advances.some(
            (a) => a.method === "tiebreak" && a.from === "2B"
          )
            ? null
            : basesBefore["2B"],
          "3B": prev.advances.some(
            (a) => a.method === "tiebreak" && a.from === "3B"
          )
            ? null
            : basesBefore["3B"],
        };
        const nextPrev: ScorebookV2AtBat = {
          ...prev,
          tiebreakInitialOuts: undefined,
        };
        const synced = computeSyncedStatsFromAdvances(
          nextPrev,
          nonTiebreakAdvances,
          0,
          nonTiebreakBases
        );
        return {
          ...nextPrev,
          advances: nonTiebreakAdvances,
          outsInPlay: synced.outsInPlay,
          runsInPlay: synced.runsInPlay,
          rbi: synced.rbi,
          confidence: "high",
        };
      }

      const targetBases: ReadonlyArray<OccupiedBaseKey> =
        mode === "zero_out_2"
          ? ["2B"]
          : mode === "zero_out_12" || mode === "one_out_12"
          ? ["2B", "1B"]
          : ["3B", "2B", "1B"];
      const initialOuts: 1 | 2 | undefined =
        mode === "two_out_loaded"
          ? 2
          : mode === "one_out_12" || mode === "one_out_loaded"
          ? 1
          : undefined;
      const maxOrd = resolveEffectiveBattingCycleFromBatters(batters);

      const seededMap: BaseRunnerMap = {
        "1B": null,
        "2B": null,
        "3B": null,
      };
      const tiebreakRows: ScorebookV2Advance[] = targetBases.map((bKey, idx) => {
        const offsetBack: 1 | 2 | 3 =
          mode === "zero_out_2"
            ? 1
            : bKey === "3B"
            ? 3
            : bKey === "2B"
            ? 2
            : 1;
        void idx;
        const targetOrd =
          (((Math.max(1, prev.battingOrder || 1) - 1 - offsetBack) % maxOrd) +
            maxOrd) %
            maxOrd +
          1;
        const rName = resolvePrecedingSlotRunnerName(
          batters,
          prev.battingOrder,
          prev.inning,
          offsetBack
        );
        seededMap[bKey] = {
          battingOrder: targetOrd,
          name: rName,
          playerId: null,
        };
        return {
          id: crypto.randomUUID(),
          runnerName: rName,
          from: bKey,
          to: bKey,
          method: "tiebreak",
          isOut: false,
        };
      });

      const nextAdvances = sortAdvancesClosestToHomeFirst([
        ...tiebreakRows,
        ...nonTiebreakAdvances,
      ]);
      const nextPrev: ScorebookV2AtBat = {
        ...prev,
        tiebreakInitialOuts: initialOuts,
      };
      const synced = computeSyncedStatsFromAdvances(
        nextPrev,
        nextAdvances,
        initialOuts ?? 0,
        seededMap
      );
      return {
        ...nextPrev,
        resultCode: synced.downgradedResultCode ?? prev.resultCode,
        advances: nextAdvances,
        outsInPlay: synced.outsInPlay,
        runsInPlay: synced.runsInPlay,
        rbi: synced.rbi,
        confidence: "high",
      };
    });
  };

  const handleSetTiebreakInitialOuts = (outsVal: 0 | 1 | 2) => {
    onUpdateAtBat((prev) => {
      const nextOuts = outsVal === 0 ? undefined : outsVal;
      const nextPrev: ScorebookV2AtBat = {
        ...prev,
        tiebreakInitialOuts: nextOuts,
      };
      const synced = computeSyncedStatsFromAdvances(
        nextPrev,
        prev.advances,
        outsVal,
        basesBefore
      );
      return {
        ...nextPrev,
        outsInPlay: synced.outsInPlay,
        runsInPlay: synced.runsInPlay,
        rbi: synced.rbi,
      };
    });
  };

  const handleApplyDoubleSteal = () => {
    const activeRunners = precedingRunners.filter(
      (pr) => !pr.isOutPrePlay && pr.baseAtInPlay && pr.baseAtInPlay !== "HP"
    );
    if (activeRunners.length < 2) return;
    const sharedPitchNumber = atBat.pitches.some((p) => !isNonPitchMoundEvent(p))
      ? 1
      : 0;
    onUpdateAtBat((prev) => {
      const dsMoves: ScorebookV2Advance[] = activeRunners.map((pr) => {
        const fromBase = pr.baseAtInPlay as OccupiedBaseKey;
        const toBase: OccupiedBaseKey | "HP" =
          fromBase === "1B" ? "2B" : fromBase === "2B" ? "3B" : "HP";
        return {
          id: crypto.randomUUID(),
          runnerName: pr.runner.name,
          from: fromBase,
          to: toBase,
          method: "steal",
          isOut: false,
          pitchNumber: sharedPitchNumber,
        };
      });
      const nextAdvances = sortAdvancesClosestToHomeFirst([
        ...prev.advances,
        ...dsMoves,
      ]);
      const synced = computeSyncedStatsFromAdvances(
        prev,
        nextAdvances,
        outsBefore,
        basesBefore
      );
      return {
        ...prev,
        advances: nextAdvances,
        outsInPlay: synced.outsInPlay,
        runsInPlay: synced.runsInPlay,
        rbi: synced.rbi,
        confidence: "high",
      };
    });
  };

  const handleUpdateExplicitAdvanceRow = (
    advId: string,
    patcher: (cur: ScorebookV2Advance) => ScorebookV2Advance
  ) => {
    onUpdateAtBat((prev) => {
      const nextAdvances = sortAdvancesClosestToHomeFirst(
        prev.advances.map((a) => (a.id === advId ? patcher(a) : a))
      );
      const synced = computeSyncedStatsFromAdvances(
        prev,
        nextAdvances,
        outsBefore,
        basesBefore
      );
      return {
        ...prev,
        resultCode: synced.downgradedResultCode ?? prev.resultCode,
        advances: nextAdvances,
        outsInPlay: synced.outsInPlay,
        runsInPlay: synced.runsInPlay,
        rbi: synced.rbi,
        confidence: "high",
      };
    });
  };

  const handleDeleteExplicitAdvanceRow = (advId: string) => {
    onUpdateAtBat((prev) => {
      const nextAdvances = prev.advances.filter((a) => a.id !== advId);
      const hasRemainingTiebreak = nextAdvances.some(
        (a) => a.method === "tiebreak"
      );
      const nextInitialOuts = hasRemainingTiebreak
        ? prev.tiebreakInitialOuts
        : undefined;
      const effectiveOuts = hasRemainingTiebreak ? outsBefore : 0;
      const nextPrev: ScorebookV2AtBat = {
        ...prev,
        tiebreakInitialOuts: nextInitialOuts,
      };
      const synced = computeSyncedStatsFromAdvances(
        nextPrev,
        nextAdvances,
        effectiveOuts,
        basesBefore
      );
      return {
        ...nextPrev,
        advances: nextAdvances,
        outsInPlay: synced.outsInPlay,
        runsInPlay: synced.runsInPlay,
        rbi: synced.rbi,
        confidence: "high",
      };
    });
  };

  const hasActiveTiebreak =
    atBat.advances.some((a) => a.method === "tiebreak") ||
    Boolean(atBat.tiebreakInitialOuts);
  const showTiebreakQuickBar =
    atBat.inning >= 2 && (isLeadOffOfHalfInning || hasActiveTiebreak);
  const hasTiebreak1B = atBat.advances.some(
    (a) => a.method === "tiebreak" && a.from === "1B"
  );
  const hasTiebreak2B = atBat.advances.some(
    (a) => a.method === "tiebreak" && a.from === "2B"
  );
  const hasTiebreak3B = atBat.advances.some(
    (a) => a.method === "tiebreak" && a.from === "3B"
  );
  const isZeroOut2Tiebreak =
    !atBat.tiebreakInitialOuts && !hasTiebreak1B && hasTiebreak2B && !hasTiebreak3B;
  const isZeroOut12Tiebreak =
    !atBat.tiebreakInitialOuts && hasTiebreak1B && hasTiebreak2B && !hasTiebreak3B;
  const isZeroOutLoadedTiebreak =
    !atBat.tiebreakInitialOuts && hasTiebreak1B && hasTiebreak2B && hasTiebreak3B;
  const isOneOut12Tiebreak =
    atBat.tiebreakInitialOuts === 1 && hasTiebreak1B && hasTiebreak2B && !hasTiebreak3B;
  const isOneOutLoadedTiebreak =
    atBat.tiebreakInitialOuts === 1 && hasTiebreak1B && hasTiebreak2B && hasTiebreak3B;
  const isTwoOutLoadedTiebreak =
    atBat.tiebreakInitialOuts === 2 && hasTiebreak1B && hasTiebreak2B && hasTiebreak3B;
  const canApplyDoubleSteal =
    precedingRunners.filter(
      (pr) => !pr.isOutPrePlay && pr.baseAtInPlay && pr.baseAtInPlay !== "HP"
    ).length >= 2;

  return (
    <div className="p-3 rounded-2xl border border-border bg-card shadow-xs space-y-3 overflow-hidden">
      {/* A-3 Dark Solid Header Cap */}
      <div className="-mx-3 -mt-3 px-3 py-2.5 bg-[#0f172a] text-slate-50 border-b-[3px] border-primary flex items-center justify-between gap-2 flex-wrap">
        <span className="text-xs font-black text-white flex items-center gap-1.5">
          <span className="px-1.5 py-0.5 rounded-md bg-primary/20 text-blue-300 border border-primary/40 text-[10px] font-black">
            STEP 3
          </span>
          <span>走者・進塁（塁上の走者状況 ＆ 前の走者の進塁・生還）</span>
        </span>
        <span className="text-[10px] font-bold text-slate-300">
          ボタン1タップで進塁・得点・アウト連動
        </span>
      </div>

      {/* 1. 打席開始前 ➔ 打席終了後 ビジュアルダイヤモンド比較パネル（ソリッド高視認性） */}
      <div className="grid grid-cols-11 gap-1.5 items-stretch">
        {/* 打席前 */}
        <div className="col-span-5 p-2.5 rounded-xl bg-muted border border-border flex flex-col justify-between gap-1.5">
          <div className="flex items-center gap-2">
            <MiniBaseDiamond bases={basesBefore} size="md" tone="before" />
            <div className="min-w-0">
              <span className="text-[9px] font-bold text-muted-foreground block">
                打席開始前
              </span>
              <span className="text-xs font-black text-foreground block leading-tight">
                {formatOutsAndBasesLabel(outsBefore, basesBefore)}
              </span>
            </div>
          </div>
          <div className="space-y-0.5 text-[10px] font-bold border-t border-border pt-1">
            {(["3B", "2B", "1B"] as const).map((bKey) => {
              const r = basesBefore[bKey];
              return (
                <div
                  key={`before-${bKey}`}
                  className="flex items-center justify-between gap-1"
                >
                  <span className="text-muted-foreground shrink-0">
                    {formatBaseJa(bKey)}:
                  </span>
                  <span
                    className={`truncate font-black ${
                      r ? "text-foreground" : "text-muted-foreground/60"
                    }`}
                  >
                    {r ? formatRunnerBadgeName(r) : "ー"}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* 矢印 */}
        <div className="col-span-1 flex items-center justify-center">
          <ArrowRight className="w-4 h-4 text-primary" />
        </div>

        {/* 打席後 */}
        <div className="col-span-5 p-2.5 rounded-xl bg-muted border border-border flex flex-col justify-between gap-1.5">
          <div className="flex items-center gap-2">
            <MiniBaseDiamond
              bases={basesAfterPlay}
              size="md"
              tone="after"
              dimmed={isInningOver}
            />
            <div className="min-w-0">
              <span className="text-[9px] font-bold text-muted-foreground block">
                打席終了後
              </span>
              <span
                className={`text-xs font-black block leading-tight ${
                  isInningOver
                    ? "text-muted-foreground"
                    : "text-primary"
                }`}
              >
                {formatOutsAndBasesLabel(outsAfter, basesAfterPlay, isInningOver)}
              </span>
            </div>
          </div>
          {isInningOver ? (
            <div className="border-t border-border pt-1.5 flex items-center justify-center h-full">
              <span className="px-2 py-0.5 rounded-md bg-card text-muted-foreground border border-border text-[10px] font-black">
                3アウト攻守交代
              </span>
            </div>
          ) : (
            <div className="space-y-0.5 text-[10px] font-bold border-t border-border pt-1">
              {(["3B", "2B", "1B"] as const).map((bKey) => {
                const r = basesAfterPlay[bKey];
                return (
                  <div
                    key={`after-${bKey}`}
                    className="flex items-center justify-between gap-1"
                  >
                    <span className="text-muted-foreground shrink-0">
                      {formatBaseJa(bKey)}:
                    </span>
                    <span
                      className={`truncate font-black ${
                        r
                          ? "text-primary"
                          : "text-muted-foreground/60"
                      }`}
                    >
                      {r ? formatRunnerBadgeName(r) : "ー"}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 1-B. イニング先頭打者のタイブレーク1タップ初期配置バー（6パターン / 初期アウト数 / 解除） */}
      {showTiebreakQuickBar && (
        <div className="p-2.5 rounded-xl bg-muted border border-border space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5">
              <span className="px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/35 text-[10px] font-black">
                タイブレーク
              </span>
              <span className="text-[10px] font-bold text-muted-foreground">
                前位打者を自動配置（自責点対象外）
              </span>
            </div>
            {hasActiveTiebreak && (
              <div className="flex items-center gap-1">
                <span className="text-[9px] font-bold text-muted-foreground mr-0.5">
                  開始アウト:
                </span>
                {([0, 1, 2] as const).map((oVal) => {
                  const active = (atBat.tiebreakInitialOuts ?? 0) === oVal;
                  return (
                    <button
                      key={`tb-out-${oVal}`}
                      type="button"
                      onClick={() => handleSetTiebreakInitialOuts(oVal)}
                      className={`px-2 py-0.5 rounded-md border text-[10px] font-black transition-all cursor-pointer active:scale-95 ${
                        active
                          ? "bg-amber-600 text-white border-amber-600 shadow-2xs"
                          : "bg-card hover:bg-accent text-foreground border-border"
                      }`}
                    >
                      {oVal}死
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                { mode: "zero_out_2", label: "無死二塁", active: isZeroOut2Tiebreak },
                { mode: "zero_out_12", label: "無死一・二塁", active: isZeroOut12Tiebreak },
                { mode: "zero_out_loaded", label: "無死満塁", active: isZeroOutLoadedTiebreak },
                { mode: "one_out_12", label: "一死一・二塁", active: isOneOut12Tiebreak },
                { mode: "one_out_loaded", label: "一死満塁", active: isOneOutLoadedTiebreak },
                { mode: "two_out_loaded", label: "二死満塁", active: isTwoOutLoadedTiebreak },
              ] as const
            ).map((preset) => (
              <button
                key={preset.mode}
                type="button"
                onClick={() => handleApplyTiebreakPreset(preset.mode)}
                className={`px-2 py-1 rounded-lg border text-[10px] font-black transition-all cursor-pointer active:scale-95 ${
                  preset.active
                    ? "bg-primary text-primary-foreground border-primary shadow-2xs"
                    : "bg-card hover:bg-accent text-foreground border-border"
                }`}
              >
                {preset.label}
              </button>
            ))}
            {hasActiveTiebreak && (
              <button
                type="button"
                onClick={() => handleApplyTiebreakPreset("clear")}
                className="px-2 py-1 rounded-lg bg-card hover:bg-destructive/10 border border-border text-[10px] font-black text-muted-foreground hover:text-destructive transition-all cursor-pointer active:scale-95"
              >
                解除
              </button>
            )}
          </div>
        </div>
      )}

      {/* 2. 塁上にいる各先行走者（3塁走者 ➔ 2塁走者 ➔ 1塁走者）のワンタップ進塁カード */}
      {precedingRunners.length > 0 ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] font-black text-foreground">
              塁上の走者ごとの結果（タップで進塁先・生還・アウトを指定）:
            </span>
            <div className="flex items-center gap-1.5 flex-wrap">
              {canApplyDoubleSteal && (
                <button
                  type="button"
                  onClick={handleApplyDoubleSteal}
                  className="px-2 py-0.5 rounded-full bg-primary text-primary-foreground border border-primary text-[10px] font-black cursor-pointer active:scale-95 transition-all shadow-2xs"
                >
                  重盗（全走者1塁進塁）
                </button>
              )}
              {precedingRunners.length >= 2 && (
                <span className="px-2 py-0.5 rounded-full bg-primary/10 border border-primary/25 text-primary text-[10px] font-black">
                  ホームに近い走者順（
                  {precedingRunners
                    .map((r) => formatBaseJa(r.baseAtInPlay ?? r.startBase))
                    .join(" ➔ ")}
                  ）
                </span>
              )}
            </div>
          </div>

          {precedingRunners.map((pr, runnerIdx) => {
            const inPlayBase: OccupiedBaseKey | "HP" | null = pr.baseAtInPlay;
            const orderCircled =
              runnerIdx === 0 ? "①" : runnerIdx === 1 ? "②" : "③";
            const displayCurrentBase =
              inPlayBase && inPlayBase !== "HP" ? inPlayBase : pr.startBase;
            const candidateTargets: ReadonlyArray<OccupiedBaseKey | "HP"> =
              inPlayBase === "3B"
                ? ["3B", "HP"]
                : inPlayBase === "2B"
                ? ["2B", "3B", "HP"]
                : ["1B", "2B", "3B", "HP"];

            const outCandidateBases: ReadonlyArray<OccupiedBaseKey | "HP"> =
              inPlayBase === "3B"
                ? ["HP", "3B"]
                : inPlayBase === "2B"
                ? ["3B", "HP", "2B"]
                : ["2B", "3B", "HP", "1B"];

            const isHolding =
              !pr.isOut && inPlayBase !== null && pr.finalBase === inPlayBase;

            return (
              <div
                key={`runner-card-${pr.startBase}`}
                className="p-2.5 rounded-2xl border border-border bg-card shadow-xs space-y-2"
              >
                {/* 走者ヘッダー */}
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded-md bg-primary/10 text-primary text-[10px] font-black">
                      {precedingRunners.length >= 2 ? `${orderCircled} ` : ""}
                      {formatBaseJa(displayCurrentBase)}走者
                      {displayCurrentBase !== pr.startBase
                        ? `（開始${formatBaseJa(pr.startBase)}）`
                        : ""}
                    </span>
                    <span className="text-xs font-black text-foreground">
                      {pr.runner.battingOrder > 0
                        ? `${pr.runner.battingOrder}番 `
                        : ""}
                      {pr.runner.name || "走者"}
                    </span>
                  </div>

                  {/* 現在ステータスバッジ ＋ 代走ボタン */}
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {onApplyPinchRunner && (
                      <button
                        type="button"
                        onClick={() => {
                          if (openPinchRunnerBase === pr.startBase) {
                            setOpenPinchRunnerBase(null);
                            return;
                          }
                          const existingEntry = atBat.pinchRunners?.find(
                            (e) =>
                              e.base === pr.startBase ||
                              (pr.runner.battingOrder > 0 &&
                                e.battingOrder === pr.runner.battingOrder)
                          );
                          setPrSubType(existingEntry?.subType ?? "PR");
                          setPrSelectedRosterId(existingEntry?.playerId ?? "");
                          setPrCustomName(existingEntry?.name ?? "");
                          setPrCustomUniform(existingEntry?.uniformNumber ?? "");
                          setOpenPinchRunnerBase(pr.startBase);
                        }}
                        className={`px-2 py-0.5 rounded-lg border text-[10px] font-black inline-flex items-center gap-1 cursor-pointer transition-colors ${
                          openPinchRunnerBase === pr.startBase ||
                          atBat.pinchRunners?.some(
                            (e) =>
                              e.base === pr.startBase ||
                              (pr.runner.battingOrder > 0 &&
                                e.battingOrder === pr.runner.battingOrder)
                          )
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-primary/10 border-primary/25 text-primary hover:bg-primary/15"
                        }`}
                      >
                        <UserCheck className="w-3 h-3" />
                        <span>代走・走者変更</span>
                      </button>
                    )}

                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                        pr.isOut
                          ? "bg-destructive text-white"
                          : pr.finalBase === "HP"
                          ? "bg-rose-600 text-white"
                          : !isHolding
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground border border-border"
                      }`}
                    >
                      {pr.isOut
                        ? `✖ ${formatBaseJa(pr.finalBase)}アウト`
                        : pr.finalBase === "HP"
                        ? "🏠 本塁生還 (+1点)"
                        : !isHolding
                        ? `➔ ${formatBaseJa(pr.finalBase)}へ進塁${
                            pr.isImplicit ? "（自動）" : ""
                          }`
                        : `${formatBaseJa(pr.startBase)}のまま`}
                    </span>
                  </div>
                </div>

                {/* この走者に代走・臨時代走が起用されている場合の表示バッジ */}
                {(() => {
                  const activeEntry = atBat.pinchRunners?.find(
                    (e) =>
                      e.base === pr.startBase ||
                      (pr.runner.battingOrder > 0 &&
                        e.battingOrder === pr.runner.battingOrder)
                  );
                  if (!activeEntry) return null;
                  return (
                    <div className="px-2.5 py-1.5 rounded-xl bg-primary/10 border border-primary/25 flex items-center justify-between gap-2 text-[10px] font-black text-primary">
                      <span>
                        🏃 {activeEntry.subType === "TR" ? "臨時代走 (TR)" : "代走 (PR)"}:{" "}
                        {activeEntry.uniformNumber
                          ? `#${activeEntry.uniformNumber} `
                          : ""}
                        {activeEntry.name}
                        {activeEntry.replacedName
                          ? `（← ${activeEntry.replacedName}）`
                          : ""}
                      </span>
                      {onRemovePinchRunner && (
                        <button
                          type="button"
                          onClick={() => {
                            onRemovePinchRunner(
                              pr.startBase,
                              pr.runner.battingOrder
                            );
                            setOpenPinchRunnerBase(null);
                          }}
                          className="px-2 py-0.5 rounded-md bg-card border border-border text-destructive text-[10px] font-black cursor-pointer"
                        >
                          解除
                        </button>
                      )}
                    </div>
                  );
                })()}

                {/* インライン代走・臨時代走設定パネル */}
                {onApplyPinchRunner && openPinchRunnerBase === pr.startBase && (
                  <div className="p-2.5 rounded-xl bg-muted border border-border space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-black text-foreground">
                        {formatBaseJa(pr.startBase)}走者（
                        {pr.runner.battingOrder > 0
                          ? `${pr.runner.battingOrder}番 `
                          : ""}
                        {pr.runner.name || "走者"}）へ代走を送る
                      </span>
                      <button
                        type="button"
                        onClick={() => setOpenPinchRunnerBase(null)}
                        className="text-[10px] font-bold text-muted-foreground cursor-pointer"
                      >
                        閉じる
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPrSubType("PR")}
                        className={`py-1.5 px-2 rounded-lg border text-[10px] font-black cursor-pointer ${
                          prSubType === "PR"
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-card border-border text-foreground"
                        }`}
                      >
                        代走 (PR)・打順も引継
                      </button>
                      <button
                        type="button"
                        onClick={() => setPrSubType("TR")}
                        className={`py-1.5 px-2 rounded-lg border text-[10px] font-black cursor-pointer ${
                          prSubType === "TR"
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-card border-border text-foreground"
                        }`}
                      >
                        臨時代走 (TR)・この回のみ
                      </button>
                    </div>

                    {isMyTeamBatting && roster.length > 0 && (
                      <LiffSelect
                        value={prSelectedRosterId}
                        onChange={(pid) => {
                          setPrSelectedRosterId(pid);
                          const matched = roster.find((r) => r.id === pid);
                          if (matched) {
                            setPrCustomName(matched.name);
                            setPrCustomUniform(matched.uniformNumber || "");
                          }
                        }}
                        title="代走・臨時代走の選手を選択"
                        subtitle="控えメンバーまたは臨時代走の出場中メンバーを選択できます"
                        searchable={true}
                        searchPlaceholder="背番号・選手名で検索..."
                        size="sm"
                        className="w-full"
                        ariaLabel="代走・臨時代走の選手を選択"
                        options={[
                          {
                            value: "",
                            label:
                              "登録メンバーから選択（または下に直接入力）",
                          },
                          ...benchRosterPlayers.map(
                            (rp): LiffSelectOption => ({
                              value: rp.id,
                              label: `#${rp.uniformNumber} ${rp.name}`,
                              group: "控え・未出場メンバー（推奨）",
                              sublabel: rp.primaryPosition
                                ? `主守備: ${rp.primaryPosition}`
                                : undefined,
                              keywords: `${rp.uniformNumber} ${rp.name} ${
                                rp.nameKana || ""
                              }`,
                            })
                          ),
                          ...activeRosterPlayers.map(
                            (rp): LiffSelectOption => ({
                              value: rp.id,
                              label: `#${rp.uniformNumber} ${rp.name}`,
                              group: "出場中メンバー（臨時代走等）",
                              sublabel: rp.primaryPosition
                                ? `主守備: ${rp.primaryPosition}`
                                : undefined,
                              keywords: `${rp.uniformNumber} ${rp.name} ${
                                rp.nameKana || ""
                              }`,
                            })
                          ),
                        ]}
                      />
                    )}

                    <div className="grid grid-cols-12 gap-1.5">
                      <input
                        type="text"
                        value={prCustomUniform}
                        onChange={(e) => setPrCustomUniform(e.target.value)}
                        placeholder="背番"
                        className="col-span-3 h-9 px-2 rounded-lg bg-card border border-border text-xs font-black text-center text-foreground"
                      />
                      <input
                        type="text"
                        value={prCustomName}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          setPrCustomName(nextVal);
                          if (prSelectedRosterId) {
                            const matched = roster.find(
                              (r) => r.id === prSelectedRosterId
                            );
                            if (matched && matched.name !== nextVal) {
                              setPrSelectedRosterId("");
                            }
                          }
                        }}
                        placeholder="代走の選手名を入力"
                        className="col-span-9 h-9 px-2.5 rounded-lg bg-card border border-border text-xs font-bold text-foreground"
                      />
                    </div>

                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        disabled={!prCustomName.trim()}
                        onClick={() => {
                          const cleanName = prCustomName.trim();
                          if (!cleanName) return;
                          const existingEntry = atBat.pinchRunners?.find(
                            (e) =>
                              e.base === pr.startBase ||
                              (pr.runner.battingOrder > 0 &&
                                e.battingOrder === pr.runner.battingOrder)
                          );
                          onApplyPinchRunner({
                            startBase: pr.startBase,
                            battingOrder: pr.runner.battingOrder,
                            currentRunnerName:
                              existingEntry?.replacedName ||
                              pr.runner.name ||
                              "",
                            subType: prSubType,
                            name: cleanName,
                            uniformNumber: prCustomUniform.trim(),
                            playerId: prSelectedRosterId || null,
                          });
                          setOpenPinchRunnerBase(null);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground text-[11px] font-black disabled:opacity-40 cursor-pointer"
                      >
                        この打席から{prSubType === "TR" ? "臨時代走" : "代走"}を反映
                      </button>
                    </div>
                  </div>
                )}

                {/* 先行走者の手書き原本マス切り抜き ＆ リアルタイム清書プレビュー（進塁線・本塁●・アウトⅠⅡⅢを即比較） */}
                {(() => {
                  const rCrop = runnerCellCrops?.[pr.startBase];
                  const rCompiled = runnerCompiledCells?.[pr.startBase];
                  if (!rCrop?.cropUrl && !rCompiled) return null;
                  const runnerOrder =
                    rCrop?.battingOrder ?? pr.runner.battingOrder;
                  const runnerTitleName =
                    rCrop?.runnerName || pr.runner.name || "走者";
                  const runnerColSuffix =
                    rCrop && rCrop.columnIndex >= 2
                      ? `・${rCrop.columnIndex}列目`
                      : "";
                  const jumpAtBatId = rCrop?.atBatId ?? null;
                  const headerLabel =
                    rCrop?.cropUrl && rCompiled
                      ? `原本マス ＆ 清書（${
                          runnerOrder > 0 ? `${runnerOrder}番 ` : ""
                        }${runnerTitleName}${runnerColSuffix}）`
                      : rCrop?.cropUrl
                      ? `原本マス（${
                          runnerOrder > 0 ? `${runnerOrder}番 ` : ""
                        }${runnerTitleName}${runnerColSuffix}）※進塁線・●・ⅠⅡⅢを確認`
                      : `清書プレビュー（${
                          runnerOrder > 0 ? `${runnerOrder}番 ` : ""
                        }${runnerTitleName}${runnerColSuffix}）`;
                  return (
                    <div className="rounded-xl bg-neutral-950 border border-border overflow-hidden">
                      <div className="px-2.5 py-1 bg-[#0f172a] border-b border-slate-800 flex items-center justify-between gap-2">
                        <span className="text-[10px] font-black text-white truncate">
                          {headerLabel}
                        </span>
                        {jumpAtBatId && onJumpToRunnerAtBat && (
                          <button
                            type="button"
                            onClick={() => onJumpToRunnerAtBat(jumpAtBatId)}
                            className="px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 hover:text-white text-[9px] font-black shrink-0 cursor-pointer"
                          >
                            この走者の打席へ
                          </button>
                        )}
                      </div>
                      {rCrop?.cropUrl && rCompiled ? (
                        <div className="p-1.5 grid grid-cols-2 gap-1.5 bg-neutral-950">
                          <div className="rounded-lg border border-slate-800 bg-neutral-900 overflow-hidden flex flex-col">
                            <div className="px-2 py-0.5 bg-slate-900 border-b border-slate-800 text-[9px] font-black text-slate-200">
                              原本（手書き）
                            </div>
                            <div className="p-1 flex-1 flex items-center justify-center bg-neutral-950">
                              <img
                                src={rCrop.cropUrl}
                                alt={`${formatBaseJa(pr.startBase)}走者の原本マス`}
                                className="h-28 w-full object-contain rounded"
                              />
                            </div>
                          </div>
                          <div className="rounded-lg border border-slate-300 bg-[#fffefb] overflow-hidden flex flex-col">
                            <div className="px-2 py-0.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-1 text-slate-800">
                              <span className="text-[9px] font-black truncate">
                                清書（リアルタイム）
                              </span>
                              <span className="px-1 py-0 rounded bg-emerald-600 text-white text-[8px] font-black shrink-0">
                                LIVE
                              </span>
                            </div>
                            <div className="p-1 flex-1 flex items-center justify-center bg-[#fffefb]">
                              <ScorebookSingleCellThumbnail
                                cell={rCompiled}
                                rules={symbolRules}
                                showLeftOutsideSub
                                className="h-28 w-auto max-w-full"
                              />
                            </div>
                          </div>
                        </div>
                      ) : rCrop?.cropUrl ? (
                        <div className="p-1.5 flex items-center justify-center">
                          <img
                            src={rCrop.cropUrl}
                            alt={`${formatBaseJa(pr.startBase)}走者の原本マス`}
                            className="max-h-28 w-full object-contain rounded-md"
                          />
                        </div>
                      ) : rCompiled ? (
                        <div className="p-1.5 flex items-center justify-center bg-[#fffefb]">
                          <ScorebookSingleCellThumbnail
                            cell={rCompiled}
                            rules={symbolRules}
                            showLeftOutsideSub
                            className="h-28 w-auto max-w-full"
                          />
                        </div>
                      ) : null}
                    </div>
                  );
                })()}

                {/* 投球間イベント（盗塁・暴投等）が入っている場合の表示 ＋ 発生タイミング（何球目 / 投球外）ワンタップ設定 */}
                {pr.prePlayMoves.length > 0 && (
                  <div className="space-y-1.5">
                    {pr.prePlayMoves.map((pm) => {
                      const timingChoices = buildPrePlayTimingChoices(
                        atBat.pitches,
                        pm.pitchNumber
                      );
                      const timingBadgeText =
                        pm.pitchNumber === 0
                          ? "投球外（牽制・返球等）"
                          : typeof pm.pitchNumber === "number" &&
                            pm.pitchNumber >= 1
                          ? `${pm.pitchNumber}球目`
                          : "タイミング未設定";
                      return (
                        <div
                          key={pm.id}
                          className="p-2 rounded-xl bg-primary/8 border border-primary/25 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="flex items-center flex-wrap gap-1 min-w-0">
                              <span className="text-[10px] font-black text-primary">
                                投球間: {formatBaseJa(pm.from)}→
                                {formatBaseJa(pm.to)}（
                                {ADVANCE_METHOD_LABELS[pm.method]}）
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded-md border text-[9px] font-black ${
                                  pm.pitchNumber !== undefined
                                    ? "bg-primary text-primary-foreground border-primary"
                                    : "bg-card text-muted-foreground border-border"
                                }`}
                              >
                                {timingBadgeText}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                handleDeleteExplicitAdvanceRow(pm.id)
                              }
                              className="px-1.5 py-0.5 rounded-md bg-destructive/12 border border-destructive/30 text-destructive text-[9px] font-black shrink-0 cursor-pointer"
                              aria-label="投球間進塁を削除"
                            >
                              × 削除
                            </button>
                          </div>

                          <div className="space-y-1">
                            <span className="text-[9px] font-bold text-muted-foreground block">
                              発生タイミング（何球目 / 投球外［牽制・返球間等］）:
                            </span>
                            <div className="flex items-center flex-wrap gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateExplicitAdvanceRow(
                                    pm.id,
                                    (cur) => ({
                                      ...cur,
                                      pitchNumber: undefined,
                                    })
                                  )
                                }
                                className={`px-2 py-0.5 rounded-lg border text-[9px] font-black cursor-pointer ${
                                  pm.pitchNumber === undefined
                                    ? "bg-slate-700 text-white border-slate-700"
                                    : "bg-card text-muted-foreground border-border"
                                }`}
                              >
                                指定なし
                              </button>
                              {timingChoices.map((tc) => {
                                const active =
                                  pm.pitchNumber === tc.pitchNumber;
                                return (
                                  <button
                                    key={tc.pitchNumber}
                                    type="button"
                                    onClick={() =>
                                      handleUpdateExplicitAdvanceRow(
                                        pm.id,
                                        (cur) => ({
                                          ...cur,
                                          pitchNumber:
                                            cur.pitchNumber === tc.pitchNumber
                                              ? undefined
                                              : tc.pitchNumber,
                                        })
                                      )
                                    }
                                    className={`px-2 py-0.5 rounded-lg border text-[9px] font-black cursor-pointer ${
                                      active
                                        ? "bg-primary text-primary-foreground border-primary"
                                        : "bg-card text-foreground border-border"
                                    }`}
                                  >
                                    {tc.chipLabel}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                          {(pm.isOut ||
                            pm.method === "error" ||
                            pm.method === "pickoff_error") && (
                            <ThrowChainSelectorRow
                              value={pm.throwChain}
                              isOut={pm.isOut}
                              method={pm.method}
                              symbolRules={symbolRules}
                              targetBase={baseKeyToSegmentLevel(pm.to)}
                              isForceOut={false}
                              suggestions={buildSuggestedThrowChains({
                                battedDirection: "",
                                targetBase: pm.to,
                                isOut: pm.isOut,
                                method: pm.method,
                                isBatterStretch: false,
                              })}
                              onSelect={(nextChain) =>
                                handleUpdateExplicitAdvanceRow(pm.id, (cur) => ({
                                  ...cur,
                                  throwChain: nextChain,
                                }))
                              }
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* インプレー進塁先ワンタップボタン群（投球間アウト・本盗生還済でない場合） */}
                {!pr.isOutPrePlay && inPlayBase && inPlayBase !== "HP" && (
                  <>
                    <div
                      className={`grid gap-1 ${
                        candidateTargets.length === 4
                          ? "grid-cols-5"
                          : candidateTargets.length === 3
                          ? "grid-cols-4"
                          : "grid-cols-3"
                      }`}
                    >
                      {candidateTargets.map((tBase) => {
                        const isSameBase = tBase === inPlayBase;
                        const isBlocked =
                          tBase !== "HP" && pr.blockedHoldBases.includes(tBase);
                        const isSelected = !pr.isOut && pr.finalBase === tBase;

                        const btnLabel = isSameBase
                          ? `${formatBaseJa(tBase)}のまま`
                          : tBase === "HP"
                          ? "→本塁生還"
                          : `→${formatBaseJa(tBase)}へ`;

                        return (
                          <button
                            key={tBase}
                            type="button"
                            disabled={isBlocked}
                            onClick={() =>
                              handleSelectRunnerOutcome(pr, tBase, false)
                            }
                            className={`py-2 px-1 rounded-xl border text-[10px] font-black transition-all cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                              isSelected
                                ? tBase === "HP"
                                  ? "bg-rose-600 text-white border-rose-600 shadow-2xs"
                                  : isSameBase
                                  ? "bg-primary/15 text-primary border-primary/40"
                                  : "bg-primary text-primary-foreground border-primary shadow-2xs"
                                : "bg-muted border-border text-foreground hover:bg-muted/80"
                            }`}
                          >
                            {btnLabel}
                          </button>
                        );
                      })}

                      {/* アウトボタン */}
                      <button
                        type="button"
                        onClick={() => {
                          const defaultOutTarget: OccupiedBaseKey | "HP" =
                            inPlayBase === "3B"
                              ? "HP"
                              : inPlayBase === "2B"
                              ? "3B"
                              : "2B";
                          handleSelectRunnerOutcome(pr, defaultOutTarget, true);
                        }}
                        className={`py-2 px-1 rounded-xl border text-[10px] font-black transition-all cursor-pointer ${
                          pr.isOut
                            ? "bg-destructive text-white border-destructive shadow-2xs"
                            : "bg-destructive/8 border-destructive/30 text-destructive hover:bg-destructive/15"
                        }`}
                      >
                        アウト
                      </button>
                    </div>

                    {/* 複数段階のインプレー進塁（例: 1塁→2塁(打撃)＋2塁→本塁(悪送球E)） */}
                    {pr.inPlayExplicitMoves.length >= 2 && (
                      <div className="pt-1 space-y-2 rounded-xl border border-primary/30 bg-muted/60 p-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-black text-primary">
                            この打席内の段階進塁（{pr.inPlayExplicitMoves.length}段階・清書に個別表示）
                          </span>
                        </div>
                        {pr.inPlayExplicitMoves.map((mv, mvIdx) => {
                          const isLastStep =
                            mvIdx === pr.inPlayExplicitMoves.length - 1;
                          const stepChips = mv.isOut
                            ? IN_PLAY_OUT_REASON_CHIPS
                            : IN_PLAY_SAFE_REASON_CHIPS;
                          return (
                            <div
                              key={mv.id}
                              className="rounded-lg border border-border bg-card p-2 space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] font-black text-foreground">
                                  {mvIdx + 1}段階目：{formatBaseJa(mv.from)}→
                                  {formatBaseJa(mv.to)}
                                  {mv.isOut ? "（アウト）" : ""}
                                </span>
                                {isLastStep && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleRemoveRunnerLastInPlayStep(pr)
                                    }
                                    className="px-1.5 py-0.5 rounded border border-destructive/30 bg-destructive/10 text-[9px] font-black text-destructive cursor-pointer"
                                  >
                                    × 削除
                                  </button>
                                )}
                              </div>
                              <div className="flex flex-wrap gap-1">
                                {stepChips.map((chip) => {
                                  const active = mv.method === chip.code;
                                  return (
                                    <button
                                      key={chip.code}
                                      type="button"
                                      onClick={() =>
                                        handleUpdateExplicitAdvanceRow(
                                          mv.id,
                                          (cur) => ({
                                            ...cur,
                                            method: chip.code,
                                            throwChain:
                                              mv.isOut ||
                                              chip.code === "error" ||
                                              chip.code === "obstruction"
                                                ? cur.throwChain
                                                : undefined,
                                          })
                                        )
                                      }
                                      className={`px-2 py-0.5 rounded-lg border text-[10px] font-black cursor-pointer ${
                                        active
                                          ? mv.isOut
                                            ? "bg-destructive text-white border-destructive"
                                            : "bg-primary text-primary-foreground border-primary"
                                          : "bg-muted border-border text-foreground"
                                      }`}
                                    >
                                      {chip.label}
                                    </button>
                                  );
                                })}
                              </div>
                              {(mv.isOut ||
                                mv.method === "error" ||
                                mv.method === "obstruction") && (
                                <ThrowChainSelectorRow
                                  value={mv.throwChain}
                                  isOut={mv.isOut}
                                  method={mv.method}
                                  symbolRules={symbolRules}
                                  targetBase={baseKeyToSegmentLevel(mv.to)}
                                  isForceOut={false}
                                  suggestions={buildSuggestedThrowChains({
                                    battedDirection: atBat.battedDirection,
                                    targetBase: mv.to,
                                    isOut: mv.isOut,
                                    method: mv.method,
                                    isBatterStretch: false,
                                  })}
                                  onSelect={(nextChain) =>
                                    handleUpdateExplicitAdvanceRow(
                                      mv.id,
                                      (cur) => ({
                                        ...cur,
                                        throwChain: nextChain,
                                      })
                                    )
                                  }
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* セーフ進塁時の理由ワンタップ選択 */}
                    {pr.inPlayExplicitMoves.length <= 1 &&
                      !pr.isOut &&
                      pr.finalBase !== inPlayBase && (
                        <div className="pt-1 space-y-1.5">
                          <span className="text-[9px] font-bold text-muted-foreground block">
                            進塁理由（タップで切替）:
                          </span>
                          <div className="flex flex-wrap gap-1">
                            {IN_PLAY_SAFE_REASON_CHIPS.map((chip) => {
                              const active = pr.effectiveMethod === chip.code;
                              return (
                                <button
                                  key={chip.code}
                                  type="button"
                                  onClick={() =>
                                    handleSelectRunnerOutcome(
                                      pr,
                                      pr.finalBase,
                                      false,
                                      chip.code
                                    )
                                  }
                                  className={`px-2 py-1 rounded-lg border text-[10px] font-black cursor-pointer ${
                                    active
                                      ? "bg-primary text-primary-foreground border-primary"
                                      : "bg-muted border-border text-foreground"
                                  }`}
                                >
                                  {chip.label}
                                </button>
                              );
                            })}
                          </div>
                          {(pr.effectiveMethod === "error" ||
                            pr.effectiveMethod === "obstruction") && (
                            <ThrowChainSelectorRow
                              value={pr.inPlayExplicitMove?.throwChain}
                              isOut={false}
                              method={pr.effectiveMethod}
                              symbolRules={symbolRules}
                              targetBase={baseKeyToSegmentLevel(pr.finalBase)}
                              isForceOut={false}
                              suggestions={buildSuggestedThrowChains({
                                battedDirection: atBat.battedDirection,
                                targetBase: pr.finalBase,
                                isOut: false,
                                method: pr.effectiveMethod,
                                isBatterStretch: false,
                              })}
                              onSelect={(nextChain) =>
                                handleSetRunnerThrowChain(pr, nextChain)
                              }
                            />
                          )}
                        </div>
                      )}

                    {/* 追加進塁（2段階目・3段階目以降：悪送球・送球間・走塁妨害OB・走塁死・アピール死AP） */}
                    {!pr.isOut &&
                      pr.finalBase !== inPlayBase &&
                      (pr.finalBase === "2B" || pr.finalBase === "3B") && (
                        <div className="pt-0.5 space-y-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setOpenExtraInPlayForBase((prev) =>
                                prev === pr.startBase ? null : pr.startBase
                              )
                            }
                            className="w-full py-1.5 px-2.5 rounded-lg border border-dashed border-primary/50 bg-primary/5 text-[10px] font-black text-primary cursor-pointer"
                          >
                            {openExtraInPlayForBase === pr.startBase
                              ? "▲ 追加進塁メニューを閉じる"
                              : "＋ さらにこの打席内で追加進塁（悪送球・送球間・走塁妨害・走塁死）"}
                          </button>
                          {openExtraInPlayForBase === pr.startBase && (
                            <div className="p-2 rounded-xl border border-primary/25 bg-muted/70 flex flex-wrap gap-1.5">
                              {pr.finalBase === "2B" && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAddRunnerExtraInPlayStep(
                                        pr,
                                        "3B",
                                        false,
                                        "error"
                                      )
                                    }
                                    className="px-2 py-1 rounded-lg border border-border bg-card text-[10px] font-black text-foreground cursor-pointer"
                                  >
                                    →3塁へ（悪送球）
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAddRunnerExtraInPlayStep(
                                        pr,
                                        "HP",
                                        false,
                                        "error"
                                      )
                                    }
                                    className="px-2 py-1 rounded-lg border border-rose-500/40 bg-rose-600 text-[10px] font-black text-white cursor-pointer"
                                  >
                                    →本塁生還（悪送球）
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAddRunnerExtraInPlayStep(
                                        pr,
                                        "3B",
                                        false,
                                        "throw_advance"
                                      )
                                    }
                                    className="px-2 py-1 rounded-lg border border-border bg-card text-[10px] font-black text-foreground cursor-pointer"
                                  >
                                    →3塁へ（送球間）
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAddRunnerExtraInPlayStep(
                                        pr,
                                        "HP",
                                        false,
                                        "throw_advance"
                                      )
                                    }
                                    className="px-2 py-1 rounded-lg border border-rose-500/30 bg-card text-[10px] font-black text-rose-700 cursor-pointer"
                                  >
                                    →本塁生還（送球間）
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAddRunnerExtraInPlayStep(
                                        pr,
                                        "3B",
                                        false,
                                        "obstruction"
                                      )
                                    }
                                    className="px-2 py-1 rounded-lg border border-amber-500/40 bg-amber-500/15 text-[10px] font-black text-amber-800 dark:text-amber-300 cursor-pointer"
                                  >
                                    →3塁へ（走塁妨害OB）
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAddRunnerExtraInPlayStep(
                                        pr,
                                        "3B",
                                        true,
                                        "out_on_base"
                                      )
                                    }
                                    className="px-2 py-1 rounded-lg border border-destructive/30 bg-destructive/10 text-[10px] font-black text-destructive cursor-pointer"
                                  >
                                    3塁でアウト
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAddRunnerExtraInPlayStep(
                                        pr,
                                        "HP",
                                        true,
                                        "out_on_base"
                                      )
                                    }
                                    className="px-2 py-1 rounded-lg border border-destructive/30 bg-destructive/10 text-[10px] font-black text-destructive cursor-pointer"
                                  >
                                    本塁でアウト
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAddRunnerExtraInPlayStep(
                                        pr,
                                        "3B",
                                        true,
                                        "appeal_out"
                                      )
                                    }
                                    className="px-2 py-1 rounded-lg border border-destructive/30 bg-destructive/10 text-[10px] font-black text-destructive cursor-pointer"
                                  >
                                    アピール死(AP)
                                  </button>
                                </>
                              )}
                              {pr.finalBase === "3B" && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAddRunnerExtraInPlayStep(
                                        pr,
                                        "HP",
                                        false,
                                        "error"
                                      )
                                    }
                                    className="px-2 py-1 rounded-lg border border-rose-500/40 bg-rose-600 text-[10px] font-black text-white cursor-pointer"
                                  >
                                    →本塁生還（悪送球）
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAddRunnerExtraInPlayStep(
                                        pr,
                                        "HP",
                                        false,
                                        "throw_advance"
                                      )
                                    }
                                    className="px-2 py-1 rounded-lg border border-rose-500/30 bg-card text-[10px] font-black text-rose-700 cursor-pointer"
                                  >
                                    →本塁生還（送球間）
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAddRunnerExtraInPlayStep(
                                        pr,
                                        "HP",
                                        false,
                                        "obstruction"
                                      )
                                    }
                                    className="px-2 py-1 rounded-lg border border-amber-500/40 bg-amber-500/15 text-[10px] font-black text-amber-800 dark:text-amber-300 cursor-pointer"
                                  >
                                    →本塁生還（走塁妨害OB）
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAddRunnerExtraInPlayStep(
                                        pr,
                                        "HP",
                                        true,
                                        "out_on_base"
                                      )
                                    }
                                    className="px-2 py-1 rounded-lg border border-destructive/30 bg-destructive/10 text-[10px] font-black text-destructive cursor-pointer"
                                  >
                                    本塁でアウト
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAddRunnerExtraInPlayStep(
                                        pr,
                                        "HP",
                                        true,
                                        "appeal_out"
                                      )
                                    }
                                    className="px-2 py-1 rounded-lg border border-destructive/30 bg-destructive/10 text-[10px] font-black text-destructive cursor-pointer"
                                  >
                                    アピール死(AP)
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                    {/* アウト時のアウト塁＆アウト理由＆送球経路ワンタップ選択 */}
                    {pr.inPlayExplicitMoves.length <= 1 && pr.isOut && (
                      <div className="pt-1 space-y-1.5">
                        <div className="flex items-center flex-wrap gap-1">
                          <span className="text-[9px] font-bold text-muted-foreground mr-1">
                            アウト塁:
                          </span>
                          {outCandidateBases.map((ob) => (
                            <button
                              key={ob}
                              type="button"
                              onClick={() =>
                                handleSelectRunnerOutcome(
                                  pr,
                                  ob,
                                  true,
                                  pr.effectiveMethod
                                )
                              }
                              className={`px-2 py-0.5 rounded-lg border text-[10px] font-black cursor-pointer ${
                                pr.finalBase === ob
                                  ? "bg-destructive text-white border-destructive"
                                  : "bg-muted border-border text-foreground"
                              }`}
                            >
                              {formatBaseJa(ob)}でアウト
                            </button>
                          ))}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {IN_PLAY_OUT_REASON_CHIPS.map((chip) => (
                            <button
                              key={chip.code}
                              type="button"
                              onClick={() =>
                                handleSelectRunnerOutcome(
                                  pr,
                                  pr.finalBase,
                                  true,
                                  chip.code
                                )
                              }
                              className={`px-2 py-1 rounded-lg border text-[10px] font-black cursor-pointer ${
                                pr.effectiveMethod === chip.code
                                  ? "bg-destructive text-white border-destructive"
                                  : "bg-muted border-border text-foreground"
                              }`}
                            >
                              {chip.label}
                            </button>
                          ))}
                        </div>
                        {pr.effectiveMethod === "appeal_out" &&
                          pr.inPlayExplicitMove && (
                            <div className="flex items-center gap-1.5 pt-0.5">
                              <span className="text-[9px] font-black text-muted-foreground shrink-0">
                                アピール種別:
                              </span>
                              <LiffSelect
                                value={
                                  pr.inPlayExplicitMove.appealType ?? "__auto__"
                                }
                                onChange={(val) => {
                                  const nextType: AppealOutKind | null =
                                    val === "__auto__"
                                      ? null
                                      : (val as AppealOutKind);
                                  handleUpdateExplicitAdvanceRow(
                                    pr.inPlayExplicitMove!.id,
                                    (cur) => ({
                                      ...cur,
                                      appealType: nextType,
                                    })
                                  );
                                }}
                                title="アピールアウトの詳細種別を選択"
                                subtitle="公認野球規則 5.08(a)・9.06(b)/(c)・9.08(d) に基づき安打格下げや第3アウト得点有効性を自動同期します"
                                size="xs"
                                searchable={false}
                                className="min-w-0 flex-1"
                                ariaLabel="アピールアウト種別"
                                options={[
                                  {
                                    value: "__auto__",
                                    label: "自動判定（走者配置・到達塁から判別）",
                                  },
                                  {
                                    value: "missed_base_force",
                                    label:
                                      "強制進塁の空過（フォース相当・第3アウト得点無効）",
                                  },
                                  {
                                    value: "missed_base_non_force",
                                    label:
                                      "非フォース塁の空過（安打格下げ・タイムプレー）",
                                  },
                                  {
                                    value: "retouch_early",
                                    label:
                                      "タッチアップ離塁アピール（タイムプレー・先行生還有効）",
                                  },
                                  {
                                    value: "batting_out_of_turn",
                                    label: "打順誤りアピール（規則6.03(b)）",
                                  },
                                ]}
                              />
                            </div>
                          )}
                        <ThrowChainSelectorRow
                          value={pr.inPlayExplicitMove?.throwChain}
                          isOut={true}
                          method={pr.effectiveMethod}
                          symbolRules={symbolRules}
                          targetBase={baseKeyToSegmentLevel(pr.finalBase)}
                          isForceOut={
                            pr.effectiveMethod === "fc" &&
                            atBat.resultCode !== "flyout" &&
                            String(atBat.resultCode) !== "lineout" &&
                            atBat.resultCode !== "sac_fly" &&
                            atBat.resultCode !== "infield_fly" &&
                            atBat.resultCode !== "strikeout" &&
                            ((inPlayBase === "1B" && pr.finalBase === "2B") ||
                              (inPlayBase === "2B" &&
                                pr.finalBase === "3B" &&
                                precedingRunners.some(
                                  (other) =>
                                    !other.isOutPrePlay &&
                                    other.baseAtInPlay === "1B"
                                )) ||
                              (inPlayBase === "3B" &&
                                pr.finalBase === "HP" &&
                                precedingRunners.some(
                                  (other) =>
                                    !other.isOutPrePlay &&
                                    other.baseAtInPlay === "1B"
                                ) &&
                                precedingRunners.some(
                                  (other) =>
                                    !other.isOutPrePlay &&
                                    other.baseAtInPlay === "2B"
                                )))
                          }
                          suggestions={buildSuggestedThrowChains({
                            battedDirection: atBat.battedDirection,
                            targetBase: pr.finalBase,
                            isOut: true,
                            method: pr.effectiveMethod,
                            isBatterStretch: false,
                          })}
                          onSelect={(nextChain) =>
                            handleSetRunnerThrowChain(pr, nextChain)
                          }
                        />
                      </div>
                    )}
                  </>
                )}

                {/* この走者の投球間イベント（盗塁・暴投・牽制死等）をワンタップ追加するサブトグル */}
                {!pr.isOutPrePlay && inPlayBase && inPlayBase !== "HP" && (
                  <div className="pt-0.5 border-t border-border">
                    <button
                      type="button"
                      onClick={() =>
                        setOpenPrePlayForBase((prev) =>
                          prev === pr.startBase ? null : pr.startBase
                        )
                      }
                      className="text-[10px] font-black text-primary inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>
                        ＋ この走者の盗塁・暴投・捕逸・ボーク・牽制死を記録
                      </span>
                      {openPrePlayForBase === pr.startBase ? (
                        <ChevronUp className="w-3 h-3" />
                      ) : (
                        <ChevronDown className="w-3 h-3" />
                      )}
                    </button>

                    {openPrePlayForBase === pr.startBase && (
                      <div className="space-y-2 pt-1.5">
                        {/* 1. 発生タイミング選択（何球目 / 投球外） */}
                        {(() => {
                          const timingChoices = buildPrePlayTimingChoices(
                            atBat.pitches,
                            pendingPrePlayPitchNumber
                          );
                          return (
                            <div className="p-2 rounded-xl bg-muted border border-border space-y-1">
                              <span className="text-[9px] font-bold text-muted-foreground block">
                                ① 発生タイミング（任意・追加後も変更可）:
                              </span>
                              <div className="flex items-center flex-wrap gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPendingPrePlayPitchNumber(undefined)
                                  }
                                  className={`px-2 py-0.5 rounded-lg border text-[9px] font-black cursor-pointer ${
                                    pendingPrePlayPitchNumber === undefined
                                      ? "bg-slate-700 text-white border-slate-700"
                                      : "bg-card text-muted-foreground border-border"
                                  }`}
                                >
                                  指定なし
                                </button>
                                {timingChoices.map((tc) => {
                                  const active =
                                    pendingPrePlayPitchNumber ===
                                    tc.pitchNumber;
                                  return (
                                    <button
                                      key={tc.pitchNumber}
                                      type="button"
                                      onClick={() =>
                                        setPendingPrePlayPitchNumber((prev) =>
                                          prev === tc.pitchNumber
                                            ? undefined
                                            : tc.pitchNumber
                                        )
                                      }
                                      className={`px-2 py-0.5 rounded-lg border text-[9px] font-black cursor-pointer ${
                                        active
                                          ? "bg-primary text-primary-foreground border-primary"
                                          : "bg-card text-foreground border-border"
                                      }`}
                                    >
                                      {tc.chipLabel}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })()}

                        {/* 2. 投球間・投球外イベント種別ボタン */}
                        <div className="grid grid-cols-3 gap-1">
                          {(() => {
                            const nextB: OccupiedBaseKey | "HP" =
                              inPlayBase === "1B"
                                ? "2B"
                                : inPlayBase === "2B"
                                ? "3B"
                                : "HP";
                            const items: Array<{
                              label: string;
                              to: OccupiedBaseKey | "HP";
                              method: AdvanceMethodCode;
                              isOut: boolean;
                              pitchNumberOverride?: number;
                            }> = [
                              {
                                label: `盗塁 (→${formatBaseJa(nextB)})`,
                                to: nextB,
                                method: "steal",
                                isOut: false,
                              },
                              {
                                label: `盗塁死 (${formatBaseJa(nextB)})`,
                                to: nextB,
                                method: "caught_stealing",
                                isOut: true,
                              },
                              {
                                label: `牽制死 (${formatBaseJa(inPlayBase)})`,
                                to: inPlayBase,
                                method: "pickoff_out",
                                isOut: true,
                              },
                              {
                                label: `牽制悪送球 (→${formatBaseJa(nextB)})`,
                                to: nextB,
                                method: "pickoff_error",
                                isOut: false,
                              },
                              {
                                label: `送球エラー (→${formatBaseJa(nextB)})`,
                                to: nextB,
                                method: "error",
                                isOut: false,
                                pitchNumberOverride:
                                  pendingPrePlayPitchNumber ?? 0,
                              },
                              {
                                label: `暴投WP (→${formatBaseJa(nextB)})`,
                                to: nextB,
                                method: "wp",
                                isOut: false,
                              },
                              {
                                label: `捕逸PB (→${formatBaseJa(nextB)})`,
                                to: nextB,
                                method: "pb",
                                isOut: false,
                              },
                              {
                                label: `ボーク (全走者進塁)`,
                                to: nextB,
                                method: "balk",
                                isOut: false,
                              },
                              {
                                label: `守備無関心O (→${formatBaseJa(nextB)})`,
                                to: nextB,
                                method: "indifference",
                                isOut: false,
                              },
                            ];
                            if (inPlayBase === "1B") {
                              items.push(
                                {
                                  label: "暴投WP (→3塁)",
                                  to: "3B",
                                  method: "wp",
                                  isOut: false,
                                },
                                {
                                  label: "捕逸PB (→3塁)",
                                  to: "3B",
                                  method: "pb",
                                  isOut: false,
                                },
                                {
                                  label: "牽制失 (→3塁)",
                                  to: "3B",
                                  method: "pickoff_error",
                                  isOut: false,
                                }
                              );
                            } else if (inPlayBase === "2B") {
                              items.push(
                                {
                                  label: "暴投WP (→本塁)",
                                  to: "HP",
                                  method: "wp",
                                  isOut: false,
                                },
                                {
                                  label: "捕逸PB (→本塁)",
                                  to: "HP",
                                  method: "pb",
                                  isOut: false,
                                },
                                {
                                  label: "牽制失 (→本塁)",
                                  to: "HP",
                                  method: "pickoff_error",
                                  isOut: false,
                                }
                              );
                            }
                            return items.map((ev) => (
                              <button
                                key={ev.label}
                                type="button"
                                onClick={() =>
                                  handleAddPrePlayEventForRunner(
                                    pr,
                                    ev.to,
                                    ev.method,
                                    ev.isOut,
                                    ev.pitchNumberOverride ??
                                      pendingPrePlayPitchNumber
                                  )
                                }
                                className={`py-1.5 px-1 rounded-lg border text-[10px] font-black cursor-pointer ${
                                  ev.isOut
                                    ? "bg-destructive/10 border-destructive/30 text-destructive"
                                    : "bg-primary/10 border-primary/25 text-primary"
                                }`}
                              >
                                {ev.label}
                              </button>
                            ));
                          })()}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="p-2.5 rounded-xl bg-muted border border-border text-[11px] font-bold text-muted-foreground">
          打席開始時は「走者なし」です（前の打席が出塁すると自動でここに走者が表示されます。タイブレークや手動進塁は下のボタンから追加できます）
        </div>
      )}

      {/* 3. 打者走者が出塁する結果（単打・二塁打・三塁打・四球・失策・野選等）の送球間進塁・走塁死指定 */}
      {batterSummary?.initialBase && batterSummary.initialBase !== "HP" && (
        <div className="p-2.5 rounded-xl bg-muted border border-border space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-black text-foreground">
              打者走者（{atBat.battingOrder}番 {atBat.batterName || "打者"}）の到達塁:
            </span>
            <span className="text-[10px] font-bold text-muted-foreground">
              基本: {formatBaseJa(batterSummary.initialBase)}出塁
            </span>
          </div>

          <div className="flex flex-wrap gap-1">
            {(() => {
              const initB = batterSummary.initialBase;
              const opts: Array<{
                label: string;
                to: OccupiedBaseKey | "HP" | null;
                isOut: boolean;
                method: AdvanceMethodCode;
              }> = [
                {
                  label: `${formatBaseJa(initB)}止まり`,
                  to: null,
                  isOut: false,
                  method: "hit",
                },
              ];
              if (initB === "1B") {
                opts.push(
                  { label: "+送球間2塁", to: "2B", isOut: false, method: "throw_advance" },
                  { label: "+失策2塁", to: "2B", isOut: false, method: "error" },
                  { label: "+送球間3塁", to: "3B", isOut: false, method: "throw_advance" },
                  { label: "+失策3塁", to: "3B", isOut: false, method: "error" },
                  { label: "+本塁生還", to: "HP", isOut: false, method: "error" },
                  { label: "2塁走塁死", to: "2B", isOut: true, method: "out_on_base" },
                  { label: "3塁走塁死", to: "3B", isOut: true, method: "out_on_base" },
                  { label: "本塁憤死", to: "HP", isOut: true, method: "out_on_base" },
                  { label: "走塁妨害(OB)", to: "2B", isOut: false, method: "obstruction" },
                  { label: "アピール死(AP)", to: "2B", isOut: true, method: "appeal_out" }
                );
              } else if (initB === "2B") {
                opts.push(
                  { label: "+送球間3塁", to: "3B", isOut: false, method: "throw_advance" },
                  { label: "+失策3塁", to: "3B", isOut: false, method: "error" },
                  { label: "+送球間本塁", to: "HP", isOut: false, method: "throw_advance" },
                  { label: "+失策本塁", to: "HP", isOut: false, method: "error" },
                  { label: "3塁走塁死", to: "3B", isOut: true, method: "out_on_base" },
                  { label: "本塁憤死", to: "HP", isOut: true, method: "out_on_base" },
                  { label: "アピール死(AP)", to: "3B", isOut: true, method: "appeal_out" }
                );
              } else if (initB === "3B") {
                opts.push(
                  { label: "+送球間本塁", to: "HP", isOut: false, method: "throw_advance" },
                  { label: "+失策本塁", to: "HP", isOut: false, method: "error" },
                  { label: "本塁憤死", to: "HP", isOut: true, method: "out_on_base" },
                  { label: "アピール死(AP)", to: "HP", isOut: true, method: "appeal_out" }
                );
              }

              const singleExtra =
                batterSummary.extraExplicitMoves.length <= 1
                  ? batterSummary.extraExplicitMove
                  : null;
              return opts.map((o) => {
                const isSelected =
                  o.to === null
                    ? batterSummary.extraExplicitMoves.length === 0
                    : Boolean(
                        singleExtra &&
                          singleExtra.to === o.to &&
                          singleExtra.isOut === o.isOut &&
                          singleExtra.method === o.method
                      );
                return (
                  <button
                    key={o.label}
                    type="button"
                    onClick={() =>
                      handleSetBatterExtraAdvance(o.to, o.isOut, o.method)
                    }
                    className={`px-2 py-1.5 rounded-xl border text-[10px] font-black cursor-pointer ${
                      isSelected
                        ? o.isOut
                          ? "bg-destructive text-white border-destructive"
                          : o.to === null
                          ? "bg-primary/15 text-primary border-primary/40"
                          : "bg-primary text-primary-foreground border-primary"
                        : "bg-card border-border text-foreground"
                    }`}
                  >
                    {o.label}
                  </button>
                );
              });
            })()}
          </div>

          {/* 1段階の追加進塁時：アピール種別・送球経路 */}
          {batterSummary.extraExplicitMoves.length <= 1 &&
            batterSummary.extraExplicitMove && (
              <>
                {batterSummary.extraExplicitMove.method === "appeal_out" && (
                  <div className="flex items-center gap-1.5 pt-0.5">
                    <span className="text-[9px] font-black text-muted-foreground shrink-0">
                      アピール種別:
                    </span>
                    <LiffSelect
                      value={
                        batterSummary.extraExplicitMove.appealType ?? "__auto__"
                      }
                      onChange={(val) => {
                        const nextType: AppealOutKind | null =
                          val === "__auto__"
                            ? null
                            : (val as AppealOutKind);
                        handleUpdateExplicitAdvanceRow(
                          batterSummary.extraExplicitMove!.id,
                          (cur) => ({
                            ...cur,
                            appealType: nextType,
                          })
                        );
                      }}
                      title="アピールアウトの詳細種別を選択"
                      size="xs"
                      searchable={false}
                      className="min-w-0 flex-1"
                      ariaLabel="アピールアウト種別"
                      options={[
                        {
                          value: "__auto__",
                          label: "自動判定（走者配置・到達塁から判別）",
                        },
                        {
                          value: "missed_base_force",
                          label:
                            "強制進塁の空過（フォース相当・第3アウト得点無効）",
                        },
                        {
                          value: "missed_base_non_force",
                          label:
                            "非フォース塁の空過（安打格下げ・タイムプレー）",
                        },
                        {
                          value: "retouch_early",
                          label:
                            "タッチアップ離塁アピール（タイムプレー・先行生還有効）",
                        },
                        {
                          value: "batting_out_of_turn",
                          label: "打順誤りアピール（規則6.03(b)）",
                        },
                      ]}
                    />
                  </div>
                )}
                {(batterSummary.extraExplicitMove.isOut ||
                  batterSummary.extraExplicitMove.method === "error" ||
                  batterSummary.extraExplicitMove.method === "obstruction") && (
                  <ThrowChainSelectorRow
                    value={batterSummary.extraExplicitMove.throwChain}
                    isOut={batterSummary.extraExplicitMove.isOut}
                    method={batterSummary.extraExplicitMove.method}
                    symbolRules={symbolRules}
                    targetBase={baseKeyToSegmentLevel(
                      batterSummary.extraExplicitMove.to
                    )}
                    isForceOut={false}
                    suggestions={buildSuggestedThrowChains({
                      battedDirection: atBat.battedDirection,
                      targetBase: batterSummary.extraExplicitMove.to,
                      isOut: batterSummary.extraExplicitMove.isOut,
                      method: batterSummary.extraExplicitMove.method,
                      isBatterStretch: true,
                    })}
                    onSelect={(nextChain) =>
                      handleSetBatterExtraThrowChain(nextChain)
                    }
                  />
                )}
              </>
            )}

          {/* 複数段階の打者走者追加進塁（例: 単打1B→2B送球間→3B悪送球/本塁憤死） */}
          {batterSummary.extraExplicitMoves.length >= 2 && (
            <div className="pt-1 space-y-2 rounded-xl border border-primary/30 bg-card/60 p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-black text-primary">
                  打者走者の段階進塁（{batterSummary.extraExplicitMoves.length}段階・清書に個別表示）
                </span>
              </div>
              {batterSummary.extraExplicitMoves.map((mv, mvIdx) => {
                const isLastStep =
                  mvIdx === batterSummary.extraExplicitMoves.length - 1;
                const stepChips = mv.isOut
                  ? IN_PLAY_OUT_REASON_CHIPS
                  : IN_PLAY_SAFE_REASON_CHIPS;
                return (
                  <div
                    key={mv.id}
                    className="rounded-lg border border-border bg-card p-2 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-black text-foreground">
                        {mvIdx + 1}段階目：{formatBaseJa(mv.from)}→
                        {formatBaseJa(mv.to)}
                        {mv.isOut ? "（アウト）" : ""}
                      </span>
                      {isLastStep && (
                        <button
                          type="button"
                          onClick={handleRemoveBatterLastExtraStep}
                          className="px-1.5 py-0.5 rounded border border-destructive/30 bg-destructive/10 text-[9px] font-black text-destructive cursor-pointer"
                        >
                          × 削除
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {stepChips.map((chip) => {
                        const active = mv.method === chip.code;
                        return (
                          <button
                            key={chip.code}
                            type="button"
                            onClick={() =>
                              handleUpdateExplicitAdvanceRow(mv.id, (cur) => ({
                                ...cur,
                                method: chip.code,
                                throwChain:
                                  mv.isOut ||
                                  chip.code === "error" ||
                                  chip.code === "obstruction"
                                    ? cur.throwChain
                                    : undefined,
                              }))
                            }
                            className={`px-2 py-0.5 rounded-lg border text-[10px] font-black cursor-pointer ${
                              active
                                ? mv.isOut
                                  ? "bg-destructive text-white border-destructive"
                                  : "bg-primary text-primary-foreground border-primary"
                                : "bg-muted border-border text-foreground"
                            }`}
                          >
                            {chip.label}
                          </button>
                        );
                      })}
                    </div>
                    {(mv.isOut ||
                      mv.method === "error" ||
                      mv.method === "obstruction") && (
                      <ThrowChainSelectorRow
                        value={mv.throwChain}
                        isOut={mv.isOut}
                        method={mv.method}
                        symbolRules={symbolRules}
                        targetBase={baseKeyToSegmentLevel(mv.to)}
                        isForceOut={false}
                        suggestions={buildSuggestedThrowChains({
                          battedDirection: atBat.battedDirection,
                          targetBase: mv.to,
                          isOut: mv.isOut,
                          method: mv.method,
                          isBatterStretch: true,
                        })}
                        onSelect={(nextChain) =>
                          handleUpdateExplicitAdvanceRow(mv.id, (cur) => ({
                            ...cur,
                            throwChain: nextChain,
                          }))
                        }
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* 打者走者の追加進塁ステップトレイ */}
          {!batterSummary.isOutOnBases &&
            batterSummary.extraExplicitMoves.length >= 1 &&
            (batterSummary.finalBase === "2B" ||
              batterSummary.finalBase === "3B") && (
              <div className="pt-0.5 space-y-1.5">
                <button
                  type="button"
                  onClick={() => setOpenBatterExtraTray((prev) => !prev)}
                  className="w-full py-1.5 px-2.5 rounded-lg border border-dashed border-primary/50 bg-primary/5 text-[10px] font-black text-primary cursor-pointer"
                >
                  {openBatterExtraTray
                    ? "▲ 追加進塁メニューを閉じる"
                    : "＋ さらに打者走者の追加進塁"}
                </button>
                {openBatterExtraTray && (
                  <div className="p-2 rounded-xl border border-primary/25 bg-card flex flex-wrap gap-1.5">
                    {batterSummary.finalBase === "2B" && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            handleAddBatterExtraStep("3B", false, "error")
                          }
                          className="px-2 py-1 rounded-lg border border-border bg-muted text-[10px] font-black text-foreground cursor-pointer"
                        >
                          →3塁へ（悪送球）
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleAddBatterExtraStep(
                              "3B",
                              false,
                              "throw_advance"
                            )
                          }
                          className="px-2 py-1 rounded-lg border border-border bg-muted text-[10px] font-black text-foreground cursor-pointer"
                        >
                          →3塁へ（送球間）
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleAddBatterExtraStep("3B", false, "obstruction")
                          }
                          className="px-2 py-1 rounded-lg border border-amber-500/40 bg-amber-500/15 text-[10px] font-black text-amber-800 dark:text-amber-300 cursor-pointer"
                        >
                          →3塁へ（走塁妨害OB）
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleAddBatterExtraStep("HP", false, "error")
                          }
                          className="px-2 py-1 rounded-lg border border-rose-500/40 bg-rose-600 text-[10px] font-black text-white cursor-pointer"
                        >
                          →本塁生還（悪送球）
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleAddBatterExtraStep(
                              "HP",
                              false,
                              "throw_advance"
                            )
                          }
                          className="px-2 py-1 rounded-lg border border-rose-500/30 bg-card text-[10px] font-black text-rose-700 cursor-pointer"
                        >
                          →本塁生還（送球間）
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleAddBatterExtraStep("3B", true, "out_on_base")
                          }
                          className="px-2 py-1 rounded-lg border border-destructive/30 bg-destructive/10 text-[10px] font-black text-destructive cursor-pointer"
                        >
                          3塁でアウト
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleAddBatterExtraStep("HP", true, "out_on_base")
                          }
                          className="px-2 py-1 rounded-lg border border-destructive/30 bg-destructive/10 text-[10px] font-black text-destructive cursor-pointer"
                        >
                          本塁憤死
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleAddBatterExtraStep("3B", true, "appeal_out")
                          }
                          className="px-2 py-1 rounded-lg border border-destructive/30 bg-destructive/10 text-[10px] font-black text-destructive cursor-pointer"
                        >
                          アピール死(AP)
                        </button>
                      </>
                    )}
                    {batterSummary.finalBase === "3B" && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            handleAddBatterExtraStep("HP", false, "error")
                          }
                          className="px-2 py-1 rounded-lg border border-rose-500/40 bg-rose-600 text-[10px] font-black text-white cursor-pointer"
                        >
                          →本塁生還（悪送球）
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleAddBatterExtraStep(
                              "HP",
                              false,
                              "throw_advance"
                            )
                          }
                          className="px-2 py-1 rounded-lg border border-rose-500/30 bg-card text-[10px] font-black text-rose-700 cursor-pointer"
                        >
                          →本塁生還（送球間）
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleAddBatterExtraStep("HP", false, "obstruction")
                          }
                          className="px-2 py-1 rounded-lg border border-amber-500/40 bg-amber-500/15 text-[10px] font-black text-amber-800 dark:text-amber-300 cursor-pointer"
                        >
                          →本塁生還（走塁妨害OB）
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleAddBatterExtraStep("HP", true, "out_on_base")
                          }
                          className="px-2 py-1 rounded-lg border border-destructive/30 bg-destructive/10 text-[10px] font-black text-destructive cursor-pointer"
                        >
                          本塁憤死
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleAddBatterExtraStep("HP", true, "appeal_out")
                          }
                          className="px-2 py-1 rounded-lg border border-destructive/30 bg-destructive/10 text-[10px] font-black text-destructive cursor-pointer"
                        >
                          アピール死(AP)
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
        </div>
      )}

      {/* 本塁打時の空過アピール死（AP）トグル */}
      {batterSummary?.initialBase === "HP" && (
        <div className="p-2.5 rounded-xl bg-muted border border-border flex items-center justify-between gap-2 flex-wrap">
          <span className="text-[11px] font-black text-foreground">
            打者走者（{atBat.battingOrder}番 {atBat.batterName || "打者"}・本塁打）
          </span>
          {(() => {
            const hasHrAppealOut = atBat.advances.some(
              (a) => a.from === "BAT" && a.isOut && a.method === "appeal_out"
            );
            return (
              <button
                type="button"
                onClick={handleToggleHrAppealOut}
                className={`px-2.5 py-1 rounded-xl border text-[10px] font-black cursor-pointer active:scale-95 transition-all ${
                  hasHrAppealOut
                    ? "bg-destructive text-white border-destructive"
                    : "bg-card border-destructive/35 text-destructive hover:bg-destructive/10"
                }`}
              >
                {hasHrAppealOut
                  ? "空過アピール死 (AP) 適用中"
                  : "空過アピール死 (AP)"}
              </button>
            );
          })()}
        </div>
      )}

      {/* 4. いつでも使える手動追加ボタン ＆ 個別明細リスト */}
      <div className="pt-1 border-t border-border space-y-2">
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={handleManualAddInPlayAdvance}
            className="h-9 px-2.5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-[11px] font-black flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer shadow-2xs"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>インプレー進塁を追加</span>
          </button>

          <button
            type="button"
            onClick={() => setShowOtherEventPresets((prev) => !prev)}
            className="h-9 px-2.5 rounded-xl bg-card border border-border hover:bg-muted text-foreground text-[11px] font-black flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 shrink-0 text-primary" />
            <span>盗塁・暴投・他を追加</span>
            {showOtherEventPresets ? (
              <ChevronUp className="w-3 h-3 shrink-0" />
            ) : (
              <ChevronDown className="w-3 h-3 shrink-0" />
            )}
          </button>
        </div>

        {showOtherEventPresets && (
          <div className="grid grid-cols-3 gap-1 p-2 rounded-xl bg-muted border border-border">
            {QUICK_EVENT_PRESETS.map((q) => (
              <button
                key={q.label}
                type="button"
                onClick={() => handleAddQuickPresetAdvance(q)}
                className={`py-1.5 px-1 rounded-lg border text-[10px] font-black active:scale-95 cursor-pointer ${
                  q.isOut
                    ? "bg-destructive/10 text-destructive border-destructive/25"
                    : q.to === "HP"
                    ? "bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/30"
                    : "bg-card text-foreground border-border"
                }`}
              >
                {q.label}
              </button>
            ))}
          </div>
        )}

        {/* 登録済み進塁明細行（2段構成でスマホでも文字切れゼロ＆セーフ/アウト明示切替対応） */}
        {visibleExplicitAdvances.length > 0 && (
          <div className="space-y-1.5 pt-0.5">
            <span className="text-[10px] font-black text-muted-foreground block">
              登録済みの進塁・走塁記録（{visibleExplicitAdvances.length}件・直接編集可）:
            </span>
            {visibleExplicitAdvances.map((adv) => {
              const runnerOptions: LiffSelectOption[] = [];
              const seenRunnerNames = new Set<string>();
              const runnerValueToName = new Map<string, string>();
              for (const b of batters) {
                const starterName = b.name.trim();
                if (starterName && !seenRunnerNames.has(starterName)) {
                  seenRunnerNames.add(starterName);
                  const val = `order:${b.battingOrder}`;
                  runnerOptions.push({
                    value: val,
                    label: `${b.battingOrder}番: ${
                      starterName || `#${b.uniformNumber}`
                    }`,
                  });
                  runnerValueToName.set(val, starterName);
                }
                for (let sIdx = 0; sIdx < b.substitutions.length; sIdx++) {
                  const sub = b.substitutions[sIdx]!;
                  const subName = sub.name.trim();
                  if (!subName || seenRunnerNames.has(subName)) continue;
                  seenRunnerNames.add(subName);
                  const roleLabel =
                    sub.subType === "PH"
                      ? "代打"
                      : sub.subType === "PR"
                      ? "代走"
                      : sub.subType === "TR"
                      ? "臨時代走"
                      : "守備交代";
                  const val = `sub:${b.battingOrder}:${sIdx}`;
                  runnerOptions.push({
                    value: val,
                    label: `${b.battingOrder}番(${roleLabel}): ${subName}`,
                  });
                  runnerValueToName.set(val, subName);
                }
              }
              const matchedOpt = runnerOptions.find(
                (o) => runnerValueToName.get(o.value) === adv.runnerName.trim()
              );
              const selectValue = matchedOpt ? matchedOpt.value : "__custom__";

              return (
                <div
                  key={adv.id}
                  className="p-2 rounded-xl bg-muted border border-border space-y-1.5"
                >
                  {/* 1段目: 走者選択（先発・交代メンバーからワンタップ選択可）＋ セーフ/アウト切替 ＋ 削除 */}
                  <div className="flex items-center gap-1.5">
                    {runnerOptions.length > 0 ? (
                      <LiffSelect
                        value={selectValue}
                        onChange={(val) => {
                          if (val === "__custom__") return;
                          const pickedName = runnerValueToName.get(val);
                          if (!pickedName) return;
                          handleUpdateExplicitAdvanceRow(adv.id, (cur) => ({
                            ...cur,
                            runnerName: pickedName,
                          }));
                        }}
                        title="走者を選択"
                        size="xs"
                        searchable={false}
                        className="min-w-0 flex-1"
                        ariaLabel="走者を選択"
                        options={[
                          {
                            value: "__custom__",
                            label: adv.runnerName
                              ? `走者: ${adv.runnerName}`
                              : "走者を選択...",
                          },
                          ...runnerOptions,
                        ]}
                      />
                    ) : null}

                    {(runnerOptions.length === 0 || selectValue === "__custom__") && (
                      <input
                        type="text"
                        value={adv.runnerName}
                        onChange={(e) =>
                          handleUpdateExplicitAdvanceRow(adv.id, (cur) => ({
                            ...cur,
                            runnerName: e.target.value,
                          }))
                        }
                        placeholder="走者名"
                        className="h-8 px-2 rounded-lg bg-card border border-border text-[11px] font-black text-foreground w-24 shrink-0"
                      />
                    )}

                    {/* セーフ / アウト 明示トグルボタン */}
                    <button
                      type="button"
                      onClick={() =>
                        handleUpdateExplicitAdvanceRow(adv.id, (cur) => ({
                          ...cur,
                          isOut: !cur.isOut,
                        }))
                      }
                      className={`h-8 px-2.5 rounded-lg border text-[10px] font-black shrink-0 cursor-pointer ${
                        adv.isOut
                          ? "bg-destructive text-white border-destructive"
                          : "bg-primary text-primary-foreground border-primary"
                      }`}
                    >
                      {adv.isOut ? "アウト" : "セーフ"}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteExplicitAdvanceRow(adv.id)}
                      className="h-8 w-8 rounded-lg bg-destructive/10 text-destructive flex items-center justify-center shrink-0 cursor-pointer"
                      aria-label="進塁行を削除"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* 2段目: 元塁 ➔ 先塁 ＋ 進塁理由 */}
                  <div className="grid grid-cols-12 gap-1 items-center">
                    <LiffSelect
                      value={adv.from}
                      onChange={(val) =>
                        handleUpdateExplicitAdvanceRow(adv.id, (cur) => ({
                          ...cur,
                          from: val as "BAT" | "1B" | "2B" | "3B",
                        }))
                      }
                      title="進塁元の塁を選択"
                      size="xs"
                      searchable={false}
                      className="col-span-3 w-full"
                      ariaLabel="進塁元の塁"
                      options={[
                        { value: "3B", label: "3塁から" },
                        { value: "2B", label: "2塁から" },
                        { value: "1B", label: "1塁から" },
                        { value: "BAT", label: "打者走者" },
                      ]}
                    />

                    <LiffSelect
                      value={adv.to}
                      onChange={(val) =>
                        handleUpdateExplicitAdvanceRow(adv.id, (cur) => ({
                          ...cur,
                          to: val as "1B" | "2B" | "3B" | "HP",
                        }))
                      }
                      title="進塁先の塁を選択"
                      size="xs"
                      searchable={false}
                      className="col-span-3 w-full"
                      ariaLabel="進塁先の塁"
                      options={[
                        { value: "HP", label: "→本塁" },
                        { value: "3B", label: "→3塁" },
                        { value: "2B", label: "→2塁" },
                        { value: "1B", label: "→1塁" },
                      ]}
                    />

                    <LiffSelect
                      value={adv.method}
                      onChange={(val) => {
                        const m = val as AdvanceMethodCode;
                        const forceOutMethod =
                          m === "caught_stealing" ||
                          m === "pickoff_out" ||
                          m === "interference_out" ||
                          m === "appeal_out" ||
                          m === "passing_out" ||
                          m === "out_on_base";
                        const forceSafeMethod =
                          m === "steal" ||
                          m === "indifference" ||
                          m === "walk" ||
                          m === "wp" ||
                          m === "pb" ||
                          m === "balk" ||
                          m === "pickoff_error" ||
                          m === "obstruction" ||
                          m === "tiebreak";
                        handleUpdateExplicitAdvanceRow(adv.id, (cur) => ({
                          ...cur,
                          method: m,
                          isOut: forceOutMethod
                            ? true
                            : forceSafeMethod
                            ? false
                            : cur.isOut,
                        }));
                      }}
                      title="進塁・アウト理由を選択"
                      size="xs"
                      searchable={false}
                      className="col-span-6 w-full"
                      ariaLabel="進塁・アウト理由"
                      options={(
                        Object.keys(ADVANCE_METHOD_LABELS) as AdvanceMethodCode[]
                      ).map((k) => ({
                        value: k,
                        label: ADVANCE_METHOD_LABELS[k],
                      }))}
                    />
                  </div>

                  {/* 送球経路 / 対象守備番号（走塁死・盗塁死・牽制死・失策・走塁妨害時） */}
                  {(adv.isOut ||
                    adv.method === "error" ||
                    adv.method === "pickoff_error" ||
                    adv.method === "obstruction") && (
                    <div className="pt-1 border-t border-border/60 flex items-center gap-1.5">
                      <span className="text-[9px] font-black text-muted-foreground shrink-0">
                        {adv.isOut ? "送球経路(補殺-刺殺):" : "対象守備番号:"}
                      </span>
                      <input
                        type="text"
                        inputMode="text"
                        value={adv.throwChain ?? ""}
                        onChange={(e) => {
                          const draft = sanitizeThrowChainDraft(
                            e.target.value,
                            !adv.isOut &&
                              (adv.method === "error" ||
                                adv.method === "pickoff_error")
                          );
                          handleUpdateExplicitAdvanceRow(adv.id, (cur) => ({
                            ...cur,
                            throwChain: draft || undefined,
                          }));
                        }}
                        onBlur={(e) => {
                          const norm = normalizeThrowChainToken(e.target.value);
                          handleUpdateExplicitAdvanceRow(adv.id, (cur) => ({
                            ...cur,
                            throwChain: norm,
                          }));
                        }}
                        placeholder={
                          adv.isOut
                            ? "例: 8-6 / 2-6 / 1-3"
                            : adv.method === "obstruction"
                            ? "例: 6 (OB6)"
                            : "例: 6-E4 / 6E-4 / 8"
                        }
                        className="h-6 min-w-0 flex-1 px-2 rounded-lg border border-border bg-card text-[10px] font-black text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
                      />
                      {adv.throwChain && (
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateExplicitAdvanceRow(adv.id, (cur) => ({
                              ...cur,
                              throwChain: undefined,
                            }))
                          }
                          className="h-6 px-2 rounded-lg border border-border bg-muted text-[9px] font-black text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
                        >
                          解除
                        </button>
                      )}
                    </div>
                  )}

                  {adv.method === "appeal_out" && (
                    <div className="pt-1 border-t border-border/60 flex items-center gap-1.5">
                      <span className="text-[9px] font-black text-muted-foreground shrink-0">
                        アピール種別:
                      </span>
                      <LiffSelect
                        value={adv.appealType ?? "__auto__"}
                        onChange={(val) => {
                          const nextType: AppealOutKind | null =
                            val === "__auto__"
                              ? null
                              : (val as AppealOutKind);
                          handleUpdateExplicitAdvanceRow(adv.id, (cur) => ({
                            ...cur,
                            appealType: nextType,
                          }));
                        }}
                        title="アピールアウトの詳細種別を選択"
                        subtitle="公認野球規則 5.08(a)・9.06(b)/(c)・9.08(d) に基づき安打格下げや第3アウト得点有効性を自動同期します"
                        size="xs"
                        searchable={false}
                        className="min-w-0 flex-1"
                        ariaLabel="アピールアウト種別"
                        options={[
                          {
                            value: "__auto__",
                            label: "自動判定（走者配置・到達塁から判別）",
                          },
                          {
                            value: "missed_base_force",
                            label:
                              "強制進塁の空過（フォース相当・第3アウト得点無効）",
                          },
                          {
                            value: "missed_base_non_force",
                            label:
                              "非フォース塁の空過（安打格下げ・タイムプレー）",
                          },
                          {
                            value: "retouch_early",
                            label:
                              "タッチアップ離塁アピール（タイムプレー・先行生還有効）",
                          },
                          {
                            value: "batting_out_of_turn",
                            label: "打順誤りアピール（規則6.03(b)）",
                          },
                        ]}
                      />
                    </div>
                  )}

                  {/* 3段目: 投球間・投球外イベント（盗塁・盗塁死・暴投・捕逸・牽制死・ボーク・アピール・送球失策・妨害等）の場合のタイミング選択 */}
                  {(isPrePlayAdvanceMethod(adv.method) ||
                    adv.method === "appeal_out" ||
                    adv.method === "error" ||
                    adv.method === "obstruction" ||
                    adv.method === "interference_out") && (
                    <div className="pt-1 border-t border-border/60 flex items-center gap-1.5">
                      <span className="text-[9px] font-black text-muted-foreground shrink-0">
                        発生タイミング:
                      </span>
                      <LiffSelect
                        value={
                          adv.pitchNumber === undefined
                            ? "__unset__"
                            : String(adv.pitchNumber)
                        }
                        onChange={(val) => {
                          const nextPitchNumber =
                            val === "__unset__" ? undefined : Number(val);
                          handleUpdateExplicitAdvanceRow(adv.id, (cur) => ({
                            ...cur,
                            pitchNumber: nextPitchNumber,
                          }));
                        }}
                        title="発生タイミング（何球目 / 投球外）を選択"
                        size="xs"
                        searchable={false}
                        className="min-w-0 flex-1"
                        ariaLabel="発生タイミング"
                        options={[
                          {
                            value: "__unset__",
                            label:
                              adv.method === "appeal_out"
                                ? "インプレー直後（当該打席プレイへのアピール）"
                                : "指定なし（球数指定なし）",
                          },
                          ...buildPrePlayTimingChoices(
                            atBat.pitches,
                            adv.pitchNumber
                          ).map((tc) => ({
                            value: String(tc.pitchNumber),
                            label: tc.selectLabel,
                          })),
                        ]}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
