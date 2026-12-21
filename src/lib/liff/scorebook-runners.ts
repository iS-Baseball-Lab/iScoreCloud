// filepath: src/lib/liff/scorebook-runners.ts
import {
  type AdvanceMethodCode,
  type CanonicalAtBatResult,
  type ScorebookSheetStructure,
  type ScorebookV2Advance,
  type ScorebookV2AtBat,
} from "@/types/scorebook-v2";
import {
  extractRelayChainFromHitDirection,
  normalizeLegacyForceOutAtBat,
  normalizeThrowChainToken,
} from "./scorebook-fielding";
import {
  classifyDroppedThirdStrikeReach,
  isAerialMultiOutAtBat,
  resolveAppealOutPlayAdjustment,
} from "./baseball-official-rules";

export type OccupiedBaseKey = "1B" | "2B" | "3B";

export interface RunnerOnBase {
  battingOrder: number;
  name: string;
  playerId: string | null;
}

export interface BaseRunnerMap {
  "1B": RunnerOnBase | null;
  "2B": RunnerOnBase | null;
  "3B": RunnerOnBase | null;
}

export interface EffectiveRunnerMove {
  explicitAdvanceId: string | null;
  runnerOrder: number;
  runnerName: string;
  runnerPlayerId: string | null;
  from: "BAT" | "1B" | "2B" | "3B";
  to: "1B" | "2B" | "3B" | "HP";
  method: AdvanceMethodCode;
  isOut: boolean;
  isImplicit: boolean;
  pitchNumber?: number;
  throwChain?: string;
}

export interface PrecedingRunnerSummary {
  startBase: OccupiedBaseKey;
  runner: RunnerOnBase;
  /** 投球間（盗塁・暴投・捕逸・ボーク・牽制死等）の明示的イベント */
  prePlayMoves: ScorebookV2Advance[];
  /** インプレー打球時点の所在塁（投球間アウト時は null、本塁生還済時は "HP"） */
  baseAtInPlay: OccupiedBaseKey | "HP" | null;
  isOutPrePlay: boolean;
  /** インプレーでの明示的 ScorebookV2Advance（未登録なら null。複数段階時は最終段階） */
  inPlayExplicitMove: ScorebookV2Advance | null;
  /** インプレーでの明示的 ScorebookV2Advance 一覧（同一打席内の2段階進塁等を順番通り保持） */
  inPlayExplicitMoves: ScorebookV2Advance[];
  /** 打席終了時点の最終到達塁（アウト時はアウトになった塁） */
  finalBase: OccupiedBaseKey | "HP";
  isOut: boolean;
  effectiveMethod: AdvanceMethodCode;
  isImplicit: boolean;
  /** 打者出塁・押し出し等により物理的に残留できない塁 */
  blockedHoldBases: OccupiedBaseKey[];
}

export interface BatterRunnerSummary {
  initialBase: OccupiedBaseKey | "HP" | null;
  extraExplicitMove: ScorebookV2Advance | null;
  /** 打者走者の同一打席内追加進塁ステップ一覧（2段階以上の送球間→悪送球・走塁死等を保持） */
  extraExplicitMoves: ScorebookV2Advance[];
  finalBase: OccupiedBaseKey | "HP" | null;
  isOutOnBases: boolean;
  effectiveMethod: AdvanceMethodCode;
}

export interface AtBatRunnerSnapshot {
  atBatId: string;
  inning: number;
  outsBefore: number;
  outsAfter: number;
  basesBefore: BaseRunnerMap;
  basesAfterPlay: BaseRunnerMap;
  basesForNextBatter: BaseRunnerMap;
  isInningOver: boolean;
  precedingRunners: PrecedingRunnerSummary[];
  precedingRunnerMoves: EffectiveRunnerMove[];
  batterSummary: BatterRunnerSummary;
}

const PRE_PLAY_METHODS: ReadonlySet<AdvanceMethodCode> = new Set([
  "steal",
  "indifference",
  "caught_stealing",
  "pickoff_out",
  "pickoff_error",
  "wp",
  "pb",
  "balk",
]);

const RBI_ELIGIBLE_METHODS: ReadonlySet<AdvanceMethodCode> = new Set([
  "hit",
  "sac",
  "walk",
  "fc",
  "throw_advance",
]);

export function isPrePlayAdvanceMethod(method: AdvanceMethodCode): boolean {
  return PRE_PLAY_METHODS.has(method);
}

/** 投球番号（0＝投球外含む）に紐づけられた走者エラー・走塁妨害・守備妨害・投球前アピール等も Phase 1 の打前イベントとして扱う */
export function isPitchBoundPrePlayAdvance(adv: ScorebookV2Advance): boolean {
  if (isPrePlayAdvanceMethod(adv.method)) return true;
  if (adv.method === "appeal_out" && adv.pitchNumber === 0) return true;
  if (
    (adv.method === "error" ||
      adv.method === "obstruction" ||
      adv.method === "interference_out") &&
    typeof adv.pitchNumber === "number" &&
    adv.pitchNumber >= 0
  ) {
    return true;
  }
  return false;
}

export function createEmptyBaseMap(): BaseRunnerMap {
  return {
    "1B": null,
    "2B": null,
    "3B": null,
  };
}

export function cloneBaseMap(src: BaseRunnerMap): BaseRunnerMap {
  return {
    "1B": src["1B"] ? { ...src["1B"] } : null,
    "2B": src["2B"] ? { ...src["2B"] } : null,
    "3B": src["3B"] ? { ...src["3B"] } : null,
  };
}

export function countOccupiedBases(bases: BaseRunnerMap): number {
  return (
    (bases["1B"] ? 1 : 0) + (bases["2B"] ? 1 : 0) + (bases["3B"] ? 1 : 0)
  );
}

export type SimpleOccupiedBases = Record<OccupiedBaseKey, boolean>;

/** タイブレーク初期配置走者を簡易占有ベースマップへ反映する（非破壊） */
export function applyTiebreakToSimpleBases(
  bases: SimpleOccupiedBases,
  advances: ScorebookV2Advance[]
): SimpleOccupiedBases {
  const result: SimpleOccupiedBases = { ...bases };
  for (const adv of advances) {
    if (
      adv.method === "tiebreak" &&
      !adv.isOut &&
      (adv.to === "1B" || adv.to === "2B" || adv.to === "3B")
    ) {
      result[adv.to] = true;
    }
  }
  return result;
}

/** タイブレークおよび投球間安全進塁（盗塁・暴投・捕逸・ボーク・無関心）で到達可能な開始塁を返す */
export function resolveReachableBasesForOutCheck(
  bases: SimpleOccupiedBases,
  advances: ScorebookV2Advance[]
): SimpleOccupiedBases {
  const result = applyTiebreakToSimpleBases(bases, advances);
  for (let pass = 0; pass < 3; pass++) {
    let updated = false;
    for (const adv of advances) {
      if (
        !adv.isOut &&
        isPrePlayAdvanceMethod(adv.method) &&
        adv.from !== "BAT" &&
        result[adv.from] &&
        (adv.to === "1B" || adv.to === "2B" || adv.to === "3B") &&
        !result[adv.to]
      ) {
        result[adv.to] = true;
        updated = true;
      }
    }
    if (!updated) break;
  }
  return result;
}

/**
 * 1打席の打撃結果・明示的進塁配列から次打席向けの簡易占有ベースマップを進める。
 * 暗黙の押し出し（連続出塁で先行走者を2B/3Bへ送る挙動）を正確に反映し、
 * 次打席以降の先行走者アウト誤判定（activeBases 欠落による outsInPlay=0 化）を防ぐ。
 */
export function advanceSimpleOccupiedBases(params: {
  basesBefore: SimpleOccupiedBases;
  resultCode: CanonicalAtBatResult;
  battedDirection?: string;
  resultLabel?: string;
  advances: ScorebookV2Advance[];
  runningOutsAfter: number;
  batterOverrunOut: number;
}): SimpleOccupiedBases {
  const {
    basesBefore,
    resultCode,
    battedDirection,
    resultLabel,
    advances,
    runningOutsAfter,
    batterOverrunOut,
  } = params;

  const baseWithTb = applyTiebreakToSimpleBases(basesBefore, advances);
  const unmoved: SimpleOccupiedBases = { ...baseWithTb };
  for (const adv of advances) {
    if (adv.method === "tiebreak") continue;
    if (adv.from === "1B" || adv.from === "2B" || adv.from === "3B") {
      unmoved[adv.from] = false;
    }
  }

  let batterTargetBase: OccupiedBaseKey | "HP" | null = null;
  if (runningOutsAfter < 3 && batterOverrunOut === 0) {
    const batAdvances = advances.filter(
      (a) => a.method !== "tiebreak" && a.from === "BAT"
    );
    if (batAdvances.length > 0) {
      if (!batAdvances.some((a) => a.isOut)) {
        let bestRank = 0;
        for (const a of batAdvances) {
          const rk = getBaseClosestToHomeRank(a.to);
          if (rk > bestRank) {
            bestRank = rk;
            batterTargetBase = a.to;
          }
        }
        // 打者のBAT進塁に続く同一走者の追加進塁ステップ（空塁から連続）を辿る
        for (let step = 0; step < 3 && batterTargetBase && batterTargetBase !== "HP"; step++) {
          const curBase = batterTargetBase;
          if (baseWithTb[curBase]) break;
          const chain = advances.find(
            (a) =>
              a.method !== "tiebreak" &&
              !isNoOpHoldAdvance(a) &&
              a.from === curBase
          );
          if (!chain) break;
          if (chain.isOut) {
            batterTargetBase = null;
            break;
          }
          if (getBaseClosestToHomeRank(chain.to) > getBaseClosestToHomeRank(curBase)) {
            batterTargetBase = chain.to;
          } else {
            break;
          }
        }
      }
    } else if (resultCode === "home_run") {
      batterTargetBase = "HP";
    } else if (resultCode === "triple") {
      batterTargetBase = "3B";
    } else if (resultCode === "double") {
      batterTargetBase = "2B";
    } else if (
      resultCode === "single" ||
      resultCode === "walk" ||
      resultCode === "intentional_walk" ||
      resultCode === "hit_by_pitch" ||
      resultCode === "interference" ||
      resultCode === "error" ||
      resultCode === "fc" ||
      resultCode === "dropped_third_strike" ||
      isForceOutGroundout(resultCode, battedDirection, resultLabel)
    ) {
      batterTargetBase = "1B";
    }
  }

  const next: SimpleOccupiedBases = { "1B": false, "2B": false, "3B": false };

  if (batterTargetBase === "HP" || batterTargetBase === "3B") {
    // 押し出し・長打で残りの暗黙走者は生還扱い
  } else if (batterTargetBase === "2B") {
    if (unmoved["1B"]) next["3B"] = true;
  } else if (batterTargetBase === "1B") {
    const isForceOut = isForceOutGroundout(
      resultCode,
      battedDirection,
      resultLabel
    );
    const hasExplicitRunnerOut = advances.some(
      (a) => a.method !== "tiebreak" && a.isOut && a.from !== "BAT"
    );
    if (isForceOut && !hasExplicitRunnerOut) {
      if (unmoved["2B"]) next["2B"] = true;
      if (unmoved["3B"]) next["3B"] = true;
    } else if (unmoved["1B"]) {
      next["2B"] = true;
      if (unmoved["2B"] || unmoved["3B"]) {
        next["3B"] = true;
      }
    } else {
      if (unmoved["2B"]) next["2B"] = true;
      if (unmoved["3B"]) next["3B"] = true;
    }
  } else {
    next["1B"] = unmoved["1B"];
    next["2B"] = unmoved["2B"];
    next["3B"] = unmoved["3B"];
  }

  for (const adv of advances) {
    if (
      adv.method === "tiebreak" ||
      adv.from === "BAT" ||
      adv.isOut ||
      (adv.to !== "1B" && adv.to !== "2B" && adv.to !== "3B")
    ) {
      continue;
    }
    const isContinuedBySameRunner = advances.some(
      (other) =>
        other.id !== adv.id &&
        other.method !== "tiebreak" &&
        !isNoOpHoldAdvance(other) &&
        other.from === adv.to &&
        (!baseWithTb[adv.to] ||
          (adv.runnerName.trim() !== "" &&
            other.runnerName.trim() !== "" &&
            namesLikelyMatch(adv.runnerName, other.runnerName)))
    );
    if (!isContinuedBySameRunner) {
      next[adv.to] = true;
    }
  }

  if (
    batterTargetBase === "1B" ||
    batterTargetBase === "2B" ||
    batterTargetBase === "3B"
  ) {
    next[batterTargetBase] = true;
  }

  return next;
}


export function formatBaseSituationLabel(bases: BaseRunnerMap): string {
  const b1 = Boolean(bases["1B"]);
  const b2 = Boolean(bases["2B"]);
  const b3 = Boolean(bases["3B"]);

  if (b1 && b2 && b3) return "満塁";
  if (b2 && b3) return "二・三塁";
  if (b1 && b3) return "一・三塁";
  if (b1 && b2) return "一・二塁";
  if (b3) return "三塁";
  if (b2) return "二塁";
  if (b1) return "一塁";
  return "走者なし";
}

export function formatOutsLabel(outs: number): string {
  if (outs <= 0) return "無死";
  if (outs >= 3) return "3死";
  return `${outs}死`;
}

export function formatOutsAndBasesLabel(
  outs: number,
  bases: BaseRunnerMap,
  isInningOver = false
): string {
  if (isInningOver || outs >= 3) {
    return "3死チェンジ";
  }
  return `${formatOutsLabel(outs)} ${formatBaseSituationLabel(bases)}`;
}

export function formatRunnerBadgeName(runner: RunnerOnBase): string {
  const cleanName = (runner.name || "").trim();
  if (runner.battingOrder > 0 && cleanName) {
    return `${runner.battingOrder}.${cleanName}`;
  }
  if (cleanName) return cleanName;
  if (runner.battingOrder > 0) return `${runner.battingOrder}番`;
  return "走者";
}

export function formatOccupiedRunnersShort(bases: BaseRunnerMap): string {
  const parts: string[] = [];
  if (bases["3B"]) parts.push(`3塁:${formatRunnerBadgeName(bases["3B"])}`);
  if (bases["2B"]) parts.push(`2塁:${formatRunnerBadgeName(bases["2B"])}`);
  if (bases["1B"]) parts.push(`1塁:${formatRunnerBadgeName(bases["1B"])}`);
  return parts.join(" / ");
}

export function formatBaseJa(base: "BAT" | "1B" | "2B" | "3B" | "HP"): string {
  switch (base) {
    case "BAT":
      return "打者";
    case "1B":
      return "1塁";
    case "2B":
      return "2塁";
    case "3B":
      return "3塁";
    case "HP":
      return "本塁";
  }
}

/**
 * 本塁に近い走者を先頭に並べるための優先度スコア（HP > 3B > 2B > 1B > BAT）
 */
export function getBaseClosestToHomeRank(
  base: "BAT" | OccupiedBaseKey | "HP" | null | undefined
): number {
  switch (base) {
    case "HP":
      return 5;
    case "3B":
      return 4;
    case "2B":
      return 3;
    case "1B":
      return 2;
    case "BAT":
      return 1;
    default:
      return 0;
  }
}

/**
 * 塁上の先行走者リストを「ホームに最も近い走者順（3塁走者 ➔ 2塁走者 ➔ 1塁走者）」に安定ソートする
 */
export function sortPrecedingRunnersClosestToHomeFirst<
  T extends {
    startBase: OccupiedBaseKey;
    baseAtInPlay?: OccupiedBaseKey | "HP" | null;
  }
>(runners: readonly T[]): T[] {
  return [...runners].sort((a, b) => {
    const aActive = a.baseAtInPlay ?? a.startBase;
    const bActive = b.baseAtInPlay ?? b.startBase;
    const activeDiff =
      getBaseClosestToHomeRank(bActive) - getBaseClosestToHomeRank(aActive);
    if (activeDiff !== 0) return activeDiff;
    return (
      getBaseClosestToHomeRank(b.startBase) -
      getBaseClosestToHomeRank(a.startBase)
    );
  });
}

/**
 * 進塁・走塁記録（advances）を「ホームに近い走者順（3塁走者 ➔ 2塁走者 ➔ 1塁走者 ➔ 打者走者）」に整列する。
 * 同一走者が投球間進塁（例: 1B→2B 盗塁）の後にインプレー進塁（2B→HP 安打）している場合は、
 * その走者グループ内で時系列順（投球間 ➔ インプレー）を維持する。
 */
export function sortAdvancesClosestToHomeFirst(
  advances: readonly ScorebookV2Advance[]
): ScorebookV2Advance[] {
  if (advances.length <= 1) return [...advances];

  const isSameRunnerSecondStep = (
    prevAdv: ScorebookV2Advance,
    curAdv: ScorebookV2Advance
  ): boolean => {
    if (prevAdv.id === curAdv.id) return false;
    if (prevAdv.from === "BAT" || curAdv.from === "BAT") return false;
    if (
      prevAdv.isOut ||
      prevAdv.method === "tiebreak" ||
      (!prevAdv.isOut && prevAdv.from === prevAdv.to)
    ) {
      return false;
    }
    if (prevAdv.to !== curAdv.from) return false;

    const pName = prevAdv.runnerName.replace(/\s+/g, "").trim();
    const cName = curAdv.runnerName.replace(/\s+/g, "").trim();
    if (pName && cName) {
      return pName === cName || pName.includes(cName) || cName.includes(pName);
    }
    return (
      isPrePlayAdvanceMethod(prevAdv.method) &&
      !isPrePlayAdvanceMethod(curAdv.method)
    );
  };

  const resolveOriginRank = (
    adv: ScorebookV2Advance,
    visited: Set<string>
  ): number => {
    if (adv.from === "BAT") return 1;
    visited.add(adv.id);
    for (const cand of advances) {
      if (visited.has(cand.id)) continue;
      if (isSameRunnerSecondStep(cand, adv)) {
        return resolveOriginRank(cand, visited);
      }
    }
    return getBaseClosestToHomeRank(adv.from);
  };

  const indexed = advances.map((adv, idx) => {
    const originRank = resolveOriginRank(adv, new Set<string>());
    const phase =
      adv.method === "tiebreak"
        ? 0
        : isPrePlayAdvanceMethod(adv.method)
        ? 1
        : 2;
    return {
      adv,
      idx,
      originRank,
      phase,
      fromRank: getBaseClosestToHomeRank(adv.from),
      toRank: getBaseClosestToHomeRank(adv.to),
    };
  });

  indexed.sort((a, b) => {
    // 1. ホームに近い走者（3B=4 > 2B=3 > 1B=2 > BAT=1）を最優先で上位へ
    if (b.originRank !== a.originRank) {
      return b.originRank - a.originRank;
    }
    // 2. 同一走者の複数進塁はタイブレーク ➔ 投球間 ➔ インプレーの時系列順
    if (a.phase !== b.phase) {
      return a.phase - b.phase;
    }
    // 3. 同一走者・同フェーズで 1B→2B ➔ 2B→3B のような連続移動は開始塁昇順
    if (a.fromRank !== b.fromRank) {
      return a.fromRank - b.fromRank;
    }
    // 4. 到達塁がよりホームに近いものを優先
    if (b.toRank !== a.toRank) {
      return b.toRank - a.toRank;
    }
    return a.idx - b.idx;
  });

  return indexed.map((item) => item.adv);
}

/**
 * ゴロ表記であっても二封・三封・本封（先行走者フォースアウトで打者1塁残り）かどうかを判定する
 */
export function isForceOutGroundout(
  resultCode: CanonicalAtBatResult,
  battedDirection?: string | null,
  resultLabel?: string | null
): boolean {
  if (resultCode !== "groundout") return false;
  const dir = (battedDirection || "").trim();
  const label = (resultLabel || "").trim();
  if (/^(?:BH|B)?3-4$/i.test(dir) && !/二封|三封|本封|封殺/.test(label)) {
    return false;
  }
  if (/^(?:BH|B)?[1-9]-[2456](?:[BCH]|TO)?$/i.test(dir)) return true;
  if (/^(?:BH|B)?[1-9][BCH]$/i.test(dir)) return true;
  if (/二封|三封|本封|封殺|本塁憤死|本塁アウト/.test(label)) return true;
  return false;
}

/**
 * 打撃結果コード単体から、打者自身が到達する基本塁を返す（凡退時は null）
 */
export function getBatterInitialSafeBase(
  ab: Pick<
    ScorebookV2AtBat,
    "resultCode" | "battedDirection" | "resultLabel" | "outsInPlay"
  >,
  hasRunnerForceOut = false
): OccupiedBaseKey | "HP" | null {
  switch (ab.resultCode) {
    case "home_run":
      return "HP";
    case "triple":
      return "3B";
    case "double":
      return "2B";
    case "single":
    case "walk":
    case "intentional_walk":
    case "hit_by_pitch":
    case "interference":
    case "dropped_third_strike":
    case "error":
    case "fc":
      return "1B";
    case "groundout":
      if (
        isForceOutGroundout(
          ab.resultCode,
          ab.battedDirection,
          ab.resultLabel
        ) ||
        (hasRunnerForceOut && ab.outsInPlay === 1)
      ) {
        return "1B";
      }
      return null;
    default:
      return null;
  }
}

export function isIntrinsicBatterOutResult(
  resultCode: CanonicalAtBatResult,
  battedDirection?: string | null,
  resultLabel?: string | null
): boolean {
  if (isForceOutGroundout(resultCode, battedDirection, resultLabel)) {
    return false;
  }
  return (
    resultCode === "groundout" ||
    resultCode === "flyout" ||
    resultCode === "infield_fly" ||
    resultCode === "strikeout" ||
    resultCode === "dropped_third_strike_out" ||
    resultCode === "sac_bunt" ||
    resultCode === "sac_fly" ||
    resultCode === "interference_out" ||
    resultCode === "double_play" ||
    resultCode === "triple_play"
  );
}

export function getDefaultInPlayMethodForResult(
  resultCode: CanonicalAtBatResult,
  isOut = false
): AdvanceMethodCode {
  if (isOut) {
    if (
      resultCode === "fc" ||
      resultCode === "double_play" ||
      resultCode === "triple_play" ||
      resultCode === "groundout"
    ) {
      return "fc";
    }
    if (resultCode === "other") {
      return "caught_stealing";
    }
    return "out_on_base";
  }

  switch (resultCode) {
    case "walk":
    case "intentional_walk":
    case "hit_by_pitch":
    case "interference":
      return "walk";
    case "sac_bunt":
    case "sac_fly":
      return "sac";
    case "dropped_third_strike":
      return "wp";
    case "error":
      return "error";
    case "fc":
      return "fc";
    default:
      return "hit";
  }
}

function resolveRunnerFromStructureByName(
  rawName: string,
  inning: number,
  structure?: ScorebookSheetStructure | null
): RunnerOnBase {
  const trimmed = rawName.trim();
  if (!structure || !trimmed) {
    return { battingOrder: 0, name: trimmed || "走者", playerId: null };
  }

  for (const slot of structure.batters) {
    if (slot.name && (slot.name === trimmed || slot.name.includes(trimmed) || trimmed.includes(slot.name))) {
      // 代走(PR)がそのイニングで出ていれば反映
      const activePr = slot.substitutions
        .filter((s) => s.subType === "PR" && s.inningEntered <= inning && s.name.trim() !== "")
        .sort((a, b) => a.inningEntered - b.inningEntered);
      if (activePr.length > 0) {
        const pr = activePr[activePr.length - 1];
        return {
          battingOrder: slot.battingOrder,
          name: pr.name,
          playerId: pr.playerId,
        };
      }
      return {
        battingOrder: slot.battingOrder,
        name: slot.name,
        playerId: slot.playerId,
      };
    }
    for (const sub of slot.substitutions) {
      if (sub.name && (sub.name === trimmed || sub.name.includes(trimmed) || trimmed.includes(sub.name))) {
        return {
          battingOrder: slot.battingOrder,
          name: sub.name,
          playerId: sub.playerId,
        };
      }
    }
  }

  return { battingOrder: 0, name: trimmed, playerId: null };
}

function resolveBatterRunnerIdentity(
  ab: ScorebookV2AtBat,
  structure?: ScorebookSheetStructure | null
): RunnerOnBase {
  if (structure) {
    const slot = structure.batters.find((b) => b.battingOrder === ab.battingOrder);
    if (slot) {
      // 同じイニングまたはそれ以前に代走(PR)が登録されている場合も考慮（まずは打者本人をセット）
      const cleanBatter = (ab.batterName || slot.name || "").trim();
      return {
        battingOrder: ab.battingOrder,
        name: cleanBatter,
        playerId: ab.batterPlayerId || slot.playerId || null,
      };
    }
  }
  return {
    battingOrder: ab.battingOrder,
    name: (ab.batterName || "").trim(),
    playerId: ab.batterPlayerId || null,
  };
}

interface InternalTrackedRunner {
  startBase: OccupiedBaseKey;
  runner: RunnerOnBase;
  prePlayMoves: ScorebookV2Advance[];
  currentBase: OccupiedBaseKey | "HP" | null;
  isOutPrePlay: boolean;
  inPlayExplicitMove: ScorebookV2Advance | null;
  inPlayExplicitMoves: ScorebookV2Advance[];
  finalBase: OccupiedBaseKey | "HP";
  isOut: boolean;
  effectiveMethod: AdvanceMethodCode;
  isImplicit: boolean;
}

function isNoOpHoldAdvance(adv: ScorebookV2Advance): boolean {
  return (
    !adv.isOut &&
    adv.from !== "BAT" &&
    adv.from === adv.to &&
    adv.method !== "tiebreak"
  );
}

function namesLikelyMatch(a: string, b: string): boolean {
  const ca = a.replace(/\s+/g, "").trim();
  const cb = b.replace(/\s+/g, "").trim();
  if (!ca || !cb) return false;
  return ca === cb || ca.includes(cb) || cb.includes(ca);
}

function computeBlockedHoldBasesForRunner(
  inPlayBase: OccupiedBaseKey | "HP" | null,
  batterBase: OccupiedBaseKey | "HP" | null,
  ab: ScorebookV2AtBat,
  basesAtInPlay: BaseRunnerMap
): OccupiedBaseKey[] {
  if (!inPlayBase || inPlayBase === "HP") return [];

  if (
    ab.resultCode === "home_run" ||
    ab.resultCode === "triple" ||
    batterBase === "HP" ||
    batterBase === "3B"
  ) {
    return ["1B", "2B", "3B"];
  }
  if (ab.resultCode === "double" || batterBase === "2B") {
    return ["1B", "2B"];
  }

  const isAwardedFirst =
    ab.resultCode === "walk" ||
    ab.resultCode === "intentional_walk" ||
    ab.resultCode === "hit_by_pitch" ||
    ab.resultCode === "interference";

  if (isAwardedFirst) {
    const has1B = Boolean(basesAtInPlay["1B"]);
    const has2B = Boolean(basesAtInPlay["2B"]);
    const has3B = Boolean(basesAtInPlay["3B"]);
    if (inPlayBase === "1B") return ["1B"];
    if (inPlayBase === "2B" && has1B) return ["1B", "2B"];
    if (inPlayBase === "3B" && has1B && has2B && has3B) {
      return ["1B", "2B", "3B"];
    }
    return [];
  }

  if (batterBase === "1B") {
    if (inPlayBase === "1B") return ["1B"];
    if (inPlayBase === "2B" && Boolean(basesAtInPlay["1B"])) {
      // 1塁走者がアウトになっていない限り2塁も押し出される可能性が高いが、1塁は常に不可
      return ["1B"];
    }
  }

  return [];
}

/**
 * 1シート（表または裏）の全打席をイニングごとに時系列シミュレーションし、
 * 各打席の「開始前走者」「終了後走者」「先行走者ごとの明示/自動進塁状態」を算出する
 */
export function simulateSheetRunners(
  atBats: ScorebookV2AtBat[],
  structure?: ScorebookSheetStructure | null
): Map<string, AtBatRunnerSnapshot> {
  const resultMap = new Map<string, AtBatRunnerSnapshot>();
  if (atBats.length === 0) return resultMap;

  const byInning = new Map<number, ScorebookV2AtBat[]>();
  for (const rawAb of atBats) {
    const ab = normalizeLegacyForceOutAtBat(rawAb);
    const inn = Math.max(1, ab.inning || 1);
    const list = byInning.get(inn) || [];
    list.push(ab);
    byInning.set(inn, list);
  }

  const sortedInnings = Array.from(byInning.keys()).sort((a, b) => a - b);

  for (const inning of sortedInnings) {
    const inningAtBats = byInning.get(inning) || [];
    const inningAbIndexById = new Map<string, number>();
    const explicitPinchRunnerOrdersInInning = new Set<number>();
    inningAtBats.forEach((item, idx) => {
      inningAbIndexById.set(item.id, idx);
      if (Array.isArray(item.pinchRunners)) {
        for (const pr of item.pinchRunners) {
          if (pr.battingOrder > 0) {
            explicitPinchRunnerOrdersInInning.add(pr.battingOrder);
          }
        }
      }
    });

    let outs = Math.min(
      2,
      Math.max(0, inningAtBats[0]?.tiebreakInitialOuts || 0)
    );
    let currentBases = createEmptyBaseMap();
    const retiredOrScoredOrders = new Set<number>();
    const retiredOrScoredNames = new Set<string>();

    const isRunnerAlreadyRetiredOrScored = (
      order: number,
      rawName: string
    ): boolean => {
      if (order > 0 && retiredOrScoredOrders.has(order)) {
        return true;
      }
      const clean = rawName.replace(/\s+/g, "").trim();
      if (!clean) return false;
      for (const prevName of retiredOrScoredNames) {
        if (namesLikelyMatch(clean, prevName)) {
          return true;
        }
      }
      return false;
    };

    for (let abIdx = 0; abIdx < inningAtBats.length; abIdx++) {
      const ab = inningAtBats[abIdx];
      if (outs >= 3) {
        // 万一3アウト超過データがまだ残っている場合の安全リセットガード
        currentBases = createEmptyBaseMap();
        retiredOrScoredOrders.clear();
        retiredOrScoredNames.clear();
      }

      const outsBefore = Math.min(3, outs);
      const basesBefore = cloneBaseMap(currentBases);

      // タイブレーク走者設定 (method === "tiebreak") があれば打席開始前ベースへ反映
      for (const adv of ab.advances) {
        if (
          adv.method === "tiebreak" &&
          !adv.isOut &&
          (adv.to === "1B" || adv.to === "2B" || adv.to === "3B") &&
          !basesBefore[adv.to]
        ) {
          basesBefore[adv.to] = resolveRunnerFromStructureByName(
            adv.runnerName,
            inning,
            structure
          );
        }
      }

      // 1) この打席開始時点で明示指定された代走(PR)・臨時代走(TR)（ab.pinchRunners）を塁上走者へ反映
      if (Array.isArray(ab.pinchRunners) && ab.pinchRunners.length > 0) {
        for (const prEntry of ab.pinchRunners) {
          const cleanPrName = prEntry.name.trim();
          if (!cleanPrName) continue;
          let targetBase: OccupiedBaseKey | null = null;
          if (basesBefore[prEntry.base]) {
            targetBase = prEntry.base;
          } else if (prEntry.battingOrder > 0) {
            for (const bKey of ["3B", "2B", "1B"] as const) {
              if (basesBefore[bKey]?.battingOrder === prEntry.battingOrder) {
                targetBase = bKey;
                break;
              }
            }
          }
          const prevRunner = targetBase ? basesBefore[targetBase] : null;
          if (targetBase && prevRunner) {
            basesBefore[targetBase] = {
              battingOrder:
                prEntry.battingOrder > 0
                  ? prEntry.battingOrder
                  : prevRunner.battingOrder,
              name: cleanPrName,
              playerId: prEntry.playerId,
            };
            for (const prevName of Array.from(retiredOrScoredNames)) {
              if (namesLikelyMatch(prevName, cleanPrName)) {
                retiredOrScoredNames.delete(prevName);
              }
            }
          }
        }
      }

      // 2) シート骨格(structure)に登録された当回の代走(PR)・臨時代走(TR)を塁上走者へ反映
      //    - enteredAtBatId が当イニング内に存在する場合は、その起点打席以降にのみ適用（前打者の進塁を遡及上書きしない）
      //    - ab.pinchRunners が存在する打順は 1) で既に正確に制御済みのため重複遡及させない
      if (structure) {
        for (const bKey of ["3B", "2B", "1B"] as const) {
          const r = basesBefore[bKey];
          if (!r || r.battingOrder <= 0) continue;
          const slot = structure.batters.find(
            (s) => s.battingOrder === r.battingOrder
          );
          if (!slot || slot.substitutions.length === 0) continue;
          const prs = slot.substitutions
            .filter((s) => {
              if (
                (s.subType !== "PR" && s.subType !== "TR") ||
                s.inningEntered !== inning ||
                s.name.trim() === ""
              ) {
                return false;
              }
              if (s.enteredAtBatId && inningAbIndexById.has(s.enteredAtBatId)) {
                const enteredIdx =
                  inningAbIndexById.get(s.enteredAtBatId) ??
                  Number.MAX_SAFE_INTEGER;
                return abIdx >= enteredIdx;
              }
              if (explicitPinchRunnerOrdersInInning.has(r.battingOrder)) {
                return false;
              }
              return s.subType === "PR";
            })
            .sort((a, b) => a.inningEntered - b.inningEntered);
          if (prs.length > 0) {
            const latestPr = prs[prs.length - 1];
            basesBefore[bKey] = {
              battingOrder: r.battingOrder,
              name: latestPr.name,
              playerId: latestPr.playerId,
            };
            for (const prevName of Array.from(retiredOrScoredNames)) {
              if (namesLikelyMatch(prevName, latestPr.name)) {
                retiredOrScoredNames.delete(prevName);
              }
            }
          }
        }
      }

      // 先行走者トラッカーを 3B -> 2B -> 1B の順で初期化
      const trackedRunners: InternalTrackedRunner[] = [];
      for (const bKey of ["3B", "2B", "1B"] as const) {
        const r = basesBefore[bKey];
        if (r) {
          trackedRunners.push({
            startBase: bKey,
            runner: { ...r },
            prePlayMoves: [],
            currentBase: bKey,
            isOutPrePlay: false,
            inPlayExplicitMove: null,
            inPlayExplicitMoves: [],
            finalBase: bKey,
            isOut: false,
            effectiveMethod: "other",
            isImplicit: false,
          });
        }
      }

      // 明示的 advances（tiebreak以外）のうち先行走者分と打者分を分離
      // ※すでに本イニングの前打席で本塁生還・アウト退場済みの走者名が後続打席に亡霊残存している場合は除外する
      const nonTiebreakAdvances = ab.advances.filter((a) => {
        if (a.method === "tiebreak") return false;
        if (a.from === "BAT") return true;
        const rName = a.runnerName.trim();
        if (!rName) return true;
        const matchesCurrentBaseRunner = trackedRunners.some(
          (tr) =>
            Boolean(tr.runner.name.trim()) &&
            namesLikelyMatch(rName, tr.runner.name)
        );
        if (matchesCurrentBaseRunner) return true;
        if (ab.batterName.trim() && namesLikelyMatch(rName, ab.batterName)) {
          return true;
        }
        const resolved = resolveRunnerFromStructureByName(
          rName,
          inning,
          structure
        );
        if (isRunnerAlreadyRetiredOrScored(resolved.battingOrder, rName)) {
          return false;
        }
        return true;
      });

      // イニング先頭打席（abIdx === 0：途中回からの部分取り込み等）に限り、
      // basesBefore に走者が不在でも明示的に from: "1B"|"2B"|"3B" が登録されていれば仮想先行走者として補完する。
      // ※2打席目以降（abIdx > 0）は前打席終了時点の basesBefore + tiebreak が真の走者状態であり、
      //   生還済み・アウト済み走者の古い進塁行から幽霊走者が復活するのを完全に防ぐ。
      if (abIdx === 0) {
        const leadoffBatterInitBase = getBatterInitialSafeBase(ab, false);
        for (const adv of nonTiebreakAdvances) {
          if (isNoOpHoldAdvance(adv)) continue;
          if (adv.from === "1B" || adv.from === "2B" || adv.from === "3B") {
            const fromBase = adv.from;
            const namedAsBatter =
              adv.runnerName.trim() !== "" &&
              namesLikelyMatch(adv.runnerName, ab.batterName);
            const chainedFromEarlierBatterStep = nonTiebreakAdvances.some(
              (prevAdv) =>
                prevAdv.id !== adv.id &&
                !prevAdv.isOut &&
                prevAdv.to === fromBase &&
                (!prevAdv.runnerName.trim() ||
                  namesLikelyMatch(prevAdv.runnerName, ab.batterName))
            );
            const isLikelyBatterStretch =
              leadoffBatterInitBase !== null &&
              leadoffBatterInitBase !== "HP" &&
              !isPitchBoundPrePlayAdvance(adv) &&
              (namedAsBatter ||
                (adv.runnerName.trim() === "" &&
                  (fromBase === leadoffBatterInitBase ||
                    chainedFromEarlierBatterStep))) &&
              getBaseClosestToHomeRank(fromBase) >=
                getBaseClosestToHomeRank(leadoffBatterInitBase) &&
              (adv.isOut ||
                adv.method === "throw_advance" ||
                adv.method === "error" ||
                adv.method === "obstruction");
            if (isLikelyBatterStretch && !basesBefore[fromBase]) {
              continue;
            }
            const alreadyTracked = trackedRunners.some(
              (tr) =>
                tr.startBase === fromBase ||
                (adv.runnerName &&
                  namesLikelyMatch(tr.runner.name, adv.runnerName))
            );
            const couldBeSecondStep = trackedRunners.some((tr) =>
              nonTiebreakAdvances.some(
                (prevAdv) =>
                  prevAdv.id !== adv.id &&
                  prevAdv.from === tr.startBase &&
                  prevAdv.to === fromBase &&
                  !prevAdv.isOut
              )
            );
            if (!alreadyTracked && !couldBeSecondStep && !basesBefore[fromBase]) {
              const manualRunner = resolveRunnerFromStructureByName(
                adv.runnerName,
                inning,
                structure
              );
              if (
                !isRunnerAlreadyRetiredOrScored(
                  manualRunner.battingOrder,
                  manualRunner.name
                )
              ) {
                basesBefore[fromBase] = manualRunner;
                trackedRunners.push({
                  startBase: fromBase,
                  runner: manualRunner,
                  prePlayMoves: [],
                  currentBase: fromBase,
                  isOutPrePlay: false,
                  inPlayExplicitMove: null,
            inPlayExplicitMoves: [],
                  finalBase: fromBase,
                  isOut: false,
                  effectiveMethod: "other",
                  isImplicit: false,
                });
              }
            }
          }
        }
      }

      // 3B -> 2B -> 1B 順に整列
      const baseRank: Record<OccupiedBaseKey, number> = {
        "3B": 3,
        "2B": 2,
        "1B": 1,
      };
      trackedRunners.sort(
        (a, b) => baseRank[b.startBase] - baseRank[a.startBase]
      );

      const usedAdvIds = new Set<string>();

      const belongsToDifferentActivePerson = (
        advName: string,
        targetRunnerName: string
      ): boolean => {
        const trimmed = advName.trim();
        if (!trimmed) return false;
        if (namesLikelyMatch(trimmed, targetRunnerName)) return false;
        if (
          trackedRunners.some(
            (other) =>
              Boolean(other.runner.name.trim()) &&
              namesLikelyMatch(trimmed, other.runner.name)
          )
        ) {
          return true;
        }
        if (
          ab.batterName.trim() !== "" &&
          namesLikelyMatch(trimmed, ab.batterName)
        ) {
          return true;
        }
        return false;
      };

      // Phase 1: 投球間イベント（盗塁・盗塁死・牽制死・暴投・捕逸・ボーク・投球連動エラー・投球前アピール等）をリード走者優先ウェーブで適用
      const prePlayPool = nonTiebreakAdvances.filter(
        (a) => a.from !== "BAT" && isPitchBoundPrePlayAdvance(a)
      );
      let preWaveSafety = 0;
      while (preWaveSafety < 6) {
        preWaveSafety += 1;
        let matchedAny = false;
        for (const tr of trackedRunners) {
          if (!tr.currentBase || tr.currentBase === "HP" || tr.isOutPrePlay) {
            continue;
          }
          const curBase = tr.currentBase;
          const matchAdv =
            prePlayPool.find(
              (a) =>
                !usedAdvIds.has(a.id) &&
                a.from === curBase &&
                a.runnerName &&
                namesLikelyMatch(a.runnerName, tr.runner.name)
            ) ||
            prePlayPool.find(
              (a) =>
                !usedAdvIds.has(a.id) &&
                a.from === curBase &&
                !belongsToDifferentActivePerson(a.runnerName, tr.runner.name)
            );

          if (matchAdv) {
            usedAdvIds.add(matchAdv.id);
            matchedAny = true;
            tr.prePlayMoves.push(matchAdv);
            tr.effectiveMethod = matchAdv.method;
            if (matchAdv.isOut) {
              tr.isOutPrePlay = true;
              tr.isOut = true;
              tr.finalBase = matchAdv.to;
              tr.currentBase = null;
            } else {
              tr.finalBase = matchAdv.to;
              tr.currentBase = matchAdv.to;
            }
          }
        }
        if (!matchedAny) break;
      }

      // Phase 1-B: 開始塁誤読でも走者名が一致している投球間イベントをフォールバック紐づけ
      for (const tr of trackedRunners) {
        if (!tr.currentBase || tr.currentBase === "HP" || tr.isOutPrePlay) {
          continue;
        }
        const curBase = tr.currentBase;
        const nameFallback = prePlayPool.find(
          (a) =>
            !usedAdvIds.has(a.id) &&
            !isNoOpHoldAdvance(a) &&
            Boolean(a.runnerName.trim()) &&
            namesLikelyMatch(a.runnerName, tr.runner.name) &&
            (a.isOut ||
              a.to === "HP" ||
              getBaseClosestToHomeRank(a.to) > getBaseClosestToHomeRank(curBase))
        );
        if (nameFallback) {
          usedAdvIds.add(nameFallback.id);
          const normalizedPre: ScorebookV2Advance = {
            ...nameFallback,
            from: curBase,
          };
          tr.prePlayMoves.push(normalizedPre);
          tr.effectiveMethod = normalizedPre.method;
          if (normalizedPre.isOut) {
            tr.isOutPrePlay = true;
            tr.isOut = true;
            tr.finalBase = normalizedPre.to;
            tr.currentBase = null;
          } else {
            tr.finalBase = normalizedPre.to;
            tr.currentBase = normalizedPre.to;
          }
        }
      }

      // インプレー開始時点の塁マップを構築
      const basesAtInPlay = createEmptyBaseMap();
      for (const tr of trackedRunners) {
        if (
          !tr.isOutPrePlay &&
          (tr.currentBase === "1B" ||
            tr.currentBase === "2B" ||
            tr.currentBase === "3B")
        ) {
          basesAtInPlay[tr.currentBase] = tr.runner;
        }
      }

      // Phase 2: インプレーでの明示的先行走者イベントをリード走者優先で紐づけ
      const inPlayRunnerPool = nonTiebreakAdvances.filter(
        (a) => a.from !== "BAT" && !usedAdvIds.has(a.id)
      );
      let inPlayWaveSafety = 0;
      while (inPlayWaveSafety < 4) {
        inPlayWaveSafety += 1;
        let matchedAny = false;
        for (const tr of trackedRunners) {
          if (!tr.currentBase || tr.currentBase === "HP" || tr.isOut) {
            continue;
          }
          const curBase = tr.currentBase;
          const hitSafeBaseForCollision = getBatterInitialSafeBase(ab, false);
          const candidateUnnamedAtCurBase = inPlayRunnerPool.filter(
            (a) =>
              !usedAdvIds.has(a.id) &&
              a.from === curBase &&
              !belongsToDifferentActivePerson(a.runnerName, tr.runner.name)
          );
          const matchAdv =
            inPlayRunnerPool.find(
              (a) =>
                !usedAdvIds.has(a.id) &&
                a.from === curBase &&
                a.runnerName &&
                namesLikelyMatch(a.runnerName, tr.runner.name)
            ) ||
            (curBase === hitSafeBaseForCollision &&
            candidateUnnamedAtCurBase.length >= 2
              ? candidateUnnamedAtCurBase.find(
                  (a) => !(a.isOut && a.method === "out_on_base")
                ) || candidateUnnamedAtCurBase[0]
              : candidateUnnamedAtCurBase[0]);

          if (matchAdv) {
            usedAdvIds.add(matchAdv.id);
            matchedAny = true;
            tr.inPlayExplicitMoves.push(matchAdv);
            tr.inPlayExplicitMove = matchAdv;
            tr.effectiveMethod = matchAdv.method;
            tr.isImplicit = false;
            if (matchAdv.isOut) {
              tr.isOut = true;
              tr.finalBase = matchAdv.to;
              tr.currentBase = null;
            } else {
              tr.finalBase = matchAdv.to;
              tr.currentBase = matchAdv.to;
            }
          }
        }
        if (!matchedAny) break;
      }

      // Phase 2-B: 早稲田式で元の出塁塁（例: from:"1B"）としてAI出力されたが実際には2B/3Bにいた走者の本塁生還等を走者名・最上位塁優先で紐づけ
      for (const tr of trackedRunners) {
        if (
          !tr.currentBase ||
          tr.currentBase === "HP" ||
          tr.isOut ||
          tr.inPlayExplicitMove !== null
        ) {
          continue;
        }
        const curBase = tr.currentBase;
        const byName = inPlayRunnerPool.find(
          (a) =>
            !usedAdvIds.has(a.id) &&
            !isNoOpHoldAdvance(a) &&
            Boolean(a.runnerName.trim()) &&
            namesLikelyMatch(a.runnerName, tr.runner.name) &&
            (a.isOut ||
              a.to === "HP" ||
              getBaseClosestToHomeRank(a.to) > getBaseClosestToHomeRank(curBase))
        );
        if (byName) {
          usedAdvIds.add(byName.id);
          const normalizedAdv: ScorebookV2Advance = {
            ...byName,
            from: curBase,
          };
          tr.inPlayExplicitMoves.push(normalizedAdv);
          tr.inPlayExplicitMove = normalizedAdv;
          tr.effectiveMethod = normalizedAdv.method;
          tr.isImplicit = false;
          if (normalizedAdv.isOut) {
            tr.isOut = true;
            tr.finalBase = normalizedAdv.to;
            tr.currentBase = null;
          } else {
            tr.finalBase = normalizedAdv.to;
            tr.currentBase = normalizedAdv.to;
          }
        }
      }

      for (const namelessHp of inPlayRunnerPool) {
        if (usedAdvIds.has(namelessHp.id) || isNoOpHoldAdvance(namelessHp)) {
          continue;
        }
        if (namelessHp.isOut || namelessHp.to !== "HP") continue;
        if (namelessHp.runnerName.trim() !== "") continue;
        const leadTarget = trackedRunners.find(
          (tr) =>
            !tr.isOut &&
            tr.currentBase &&
            tr.currentBase !== "HP" &&
            tr.inPlayExplicitMove === null
        );
        if (leadTarget && leadTarget.currentBase && leadTarget.currentBase !== "HP") {
          usedAdvIds.add(namelessHp.id);
          const normalizedAdv: ScorebookV2Advance = {
            ...namelessHp,
            from: leadTarget.currentBase,
            runnerName: leadTarget.runner.name,
          };
          leadTarget.inPlayExplicitMoves.push(normalizedAdv);
          leadTarget.inPlayExplicitMove = normalizedAdv;
          leadTarget.effectiveMethod = normalizedAdv.method;
          leadTarget.isImplicit = false;
          leadTarget.finalBase = "HP";
          leadTarget.currentBase = "HP";
        }
      }

      // Phase 3: 明示的インプレー進塁が未登録の先行走者に対する野球物理推論
      // ※ 1死からの併殺打(outsBefore=1, outsInPlay=2 → 3アウト終了)や無死三重殺では
      //    先行走者の封殺・帰塁アウトを省略せず確実に記録するため、2死かつ単一打者アウト時のみスキップする
      let outsAfterPlay = Math.min(3, outsBefore + Math.max(0, ab.outsInPlay));
      const isThirdOutBatterPlay =
        outsBefore >= 2 &&
        ab.outsInPlay <= 1 &&
        ab.resultCode !== "double_play" &&
        ab.resultCode !== "triple_play" &&
        isIntrinsicBatterOutResult(
          ab.resultCode,
          ab.battedDirection,
          ab.resultLabel
        ) &&
        ab.runsInPlay === 0;

      const explicitRunnerOutsCount = trackedRunners.filter(
        (tr) => tr.isOut
      ).length;
      const rawDirTrimmed = (ab.battedDirection || "").trim();
      const rawLabelTrimmed = (ab.resultLabel || "").trim();
      const isAerialMultiOutPlay =
        ab.resultCode === "flyout" ||
        ab.resultCode === "sac_fly" ||
        ab.resultCode === "infield_fly" ||
        ((ab.resultCode === "double_play" || ab.resultCode === "triple_play") &&
          (/飛|フライ|直|ライナー|[⌒︵￣ˉ¯]/.test(rawLabelTrimmed) ||
            /[⌒︵￣ˉ¯]/.test(rawDirTrimmed) ||
            /^(?:[1-9][FL]|[FL][1-9])(?:-[1-9])*$/i.test(rawDirTrimmed)));

      const expectedTotalRunnerOuts = !isThirdOutBatterPlay
        ? ab.resultCode === "triple_play"
          ? Math.max(0, Math.min(3 - outsBefore, 3) - 1)
          : ab.resultCode === "double_play"
          ? outsBefore <= 1
            ? 1
            : 0
          : ab.resultCode === "fc" && ab.outsInPlay >= 1
          ? 1
          : isForceOutGroundout(
              ab.resultCode,
              ab.battedDirection,
              ab.resultLabel
            )
          ? 1
          : (ab.resultCode === "groundout" ||
              ab.resultCode === "flyout" ||
              ab.resultCode === "strikeout") &&
            ab.outsInPlay >= 2 &&
            outsBefore <= 1
          ? Math.min(2, ab.outsInPlay - 1)
          : 0
        : 0;

      const missingImplicitRunnerOuts = Math.max(
        0,
        expectedTotalRunnerOuts - explicitRunnerOutsCount
      );
      const hasImplicitRunnerForceOut =
        missingImplicitRunnerOuts > 0 && !isAerialMultiOutPlay;

      const batterInitialBase = getBatterInitialSafeBase(
        ab,
        hasImplicitRunnerForceOut || explicitRunnerOutsCount > 0
      );

      const batterProgressionRank = (
        base: ScorebookV2Advance["from"] | ScorebookV2Advance["to"]
      ): number => {
        if (base === "BAT") return 0;
        if (base === "1B") return 1;
        if (base === "2B") return 2;
        if (base === "3B") return 3;
        return 4;
      };

      // 打者の明示的進塁（単打＋送球間2塁、または単打→2塁タッチアウト等）を時系列順（BAT → 1B → 2B → 3B）に確認
      const batterExplicitAdvances = nonTiebreakAdvances
        .filter((a) => a.from === "BAT" || !usedAdvIds.has(a.id))
        .slice()
        .sort((a, b) => {
          const fromDiff =
            batterProgressionRank(a.from) - batterProgressionRank(b.from);
          if (fromDiff !== 0) return fromDiff;
          return batterProgressionRank(a.to) - batterProgressionRank(b.to);
        });
      let batterFinalBase: OccupiedBaseKey | "HP" | null = batterInitialBase;
      let batterOutOnBases = false;
      let batterEffectiveMethod: AdvanceMethodCode =
        getDefaultInPlayMethodForResult(ab.resultCode, false);
      let batterExtraExplicit: ScorebookV2Advance | null = null;
      const batterExtraExplicitMoves: ScorebookV2Advance[] = [];

      for (const bAdv of batterExplicitAdvances) {
        if (batterOutOnBases) break;
        const isDirectBatAdv = bAdv.from === "BAT";
        const isValidSamePlayBatterStretch =
          !isDirectBatAdv &&
          !isNoOpHoldAdvance(bAdv) &&
          batterFinalBase !== null &&
          bAdv.from === batterFinalBase &&
          (!bAdv.runnerName.trim() ||
            namesLikelyMatch(bAdv.runnerName, ab.batterName)) &&
          !trackedRunners.some(
            (tr) =>
              Boolean(bAdv.runnerName.trim()) &&
              Boolean(tr.runner.name.trim()) &&
              namesLikelyMatch(bAdv.runnerName, tr.runner.name)
          ) &&
          (bAdv.isOut ||
            bAdv.method === "throw_advance" ||
            bAdv.method === "error" ||
            bAdv.method === "obstruction");

        if (isDirectBatAdv || isValidSamePlayBatterStretch) {
          usedAdvIds.add(bAdv.id);
          batterEffectiveMethod = bAdv.method;
          if (
            bAdv.isOut ||
            (batterInitialBase && bAdv.to !== batterInitialBase)
          ) {
            batterExtraExplicit = bAdv;
            batterExtraExplicitMoves.push(bAdv);
          }
          if (bAdv.isOut) {
            batterOutOnBases = true;
            batterFinalBase = bAdv.to;
          } else {
            batterFinalBase = bAdv.to;
          }
        }
      }

      const explicitSafeHpCount =
        trackedRunners.filter((tr) => !tr.isOut && tr.finalBase === "HP")
          .length + (batterFinalBase === "HP" && !batterOutOnBases ? 1 : 0);
      let remainingRunsToAssign = Math.max(
        0,
        ab.runsInPlay - explicitSafeHpCount
      );

      const unmovedInPlayRunners = trackedRunners.filter(
        (tr) =>
          !tr.isOut &&
          tr.inPlayExplicitMove === null &&
          (tr.currentBase === "1B" ||
            tr.currentBase === "2B" ||
            tr.currentBase === "3B")
      );

      if (!isThirdOutBatterPlay && trackedRunners.length > 0) {
        // 3-A. 野選封殺 / ゴロ封殺 / 併殺打 / 三重殺 / フライ・ライナー飛び出し併殺 で先行走者アウトが未登録なら該当走者をアウト化
        if (missingImplicitRunnerOuts > 0 && unmovedInPlayRunners.length > 0) {
          const dir = rawDirTrimmed;
          const label = rawLabelTrimmed;
          const dirDigits = dir.match(/[1-9]/g) || [];
          const lastFielderDigit =
            dirDigits.length >= 2 ? dirDigits[dirDigits.length - 1] : "";

          for (let mIdx = 0; mIdx < missingImplicitRunnerOuts; mIdx++) {
            const candidates = unmovedInPlayRunners.filter((r) => !r.isOut);
            if (candidates.length === 0) break;

            if (isAerialMultiOutPlay) {
              // フライ・ライナー併殺：送球先の塁にいる走者の帰塁アウト（本塁送球2のみ3塁走者タッチアップ本塁憤死）を優先
              let aerialTarget: InternalTrackedRunner | undefined;
              let aerialOutBase: OccupiedBaseKey | "HP" = "1B";
              let aerialMethod: AdvanceMethodCode = "other";

              if (
                lastFielderDigit === "2" &&
                candidates.some((r) => r.currentBase === "3B")
              ) {
                aerialTarget = candidates.find((r) => r.currentBase === "3B");
                aerialOutBase = "HP";
                aerialMethod = "throw_advance";
              } else if (
                lastFielderDigit === "5" &&
                candidates.some((r) => r.currentBase === "3B")
              ) {
                aerialTarget = candidates.find((r) => r.currentBase === "3B");
                aerialOutBase = "3B";
              } else if (
                (lastFielderDigit === "4" || lastFielderDigit === "6") &&
                candidates.some((r) => r.currentBase === "2B")
              ) {
                aerialTarget = candidates.find((r) => r.currentBase === "2B");
                aerialOutBase = "2B";
              } else if (candidates.some((r) => r.currentBase === "1B")) {
                aerialTarget = candidates.find((r) => r.currentBase === "1B");
                aerialOutBase = "1B";
              } else if (candidates.some((r) => r.currentBase === "2B")) {
                aerialTarget = candidates.find((r) => r.currentBase === "2B");
                aerialOutBase = "2B";
              } else {
                aerialTarget = candidates[0];
                aerialOutBase = aerialTarget?.currentBase || "1B";
              }

              if (aerialTarget) {
                aerialTarget.isOut = true;
                aerialTarget.finalBase = aerialOutBase;
                aerialTarget.currentBase = null;
                aerialTarget.effectiveMethod = aerialMethod;
                aerialTarget.isImplicit = true;
              }
              continue;
            }

            let forcedTargetRunner: InternalTrackedRunner | undefined;
            let outAtBase: OccupiedBaseKey | "HP" = "2B";

            if (
              (/^[1-9]-2|^[1-9]H$/i.test(dir) || label.includes("本封")) &&
              candidates.some((r) => r.currentBase === "3B")
            ) {
              forcedTargetRunner = candidates.find(
                (r) => r.currentBase === "3B"
              );
              outAtBase = "HP";
            } else if (
              (/^[1-9]-5|^[1-9]C$/i.test(dir) ||
                (ab.resultCode === "triple_play" && /^5-/.test(dir)) ||
                label.includes("三封")) &&
              candidates.some((r) => r.currentBase === "2B")
            ) {
              forcedTargetRunner = candidates.find(
                (r) => r.currentBase === "2B"
              );
              outAtBase = "3B";
            } else if (candidates.some((r) => r.currentBase === "1B")) {
              forcedTargetRunner = candidates.find(
                (r) => r.currentBase === "1B"
              );
              outAtBase = "2B";
            } else {
              forcedTargetRunner = candidates[candidates.length - 1];
              outAtBase =
                forcedTargetRunner.currentBase === "3B"
                  ? "HP"
                  : forcedTargetRunner.currentBase === "2B"
                  ? "3B"
                  : "2B";
            }

            if (forcedTargetRunner) {
              const isReverseFirstBaseDp =
                (ab.resultCode === "double_play" ||
                  (ab.resultCode === "groundout" && ab.outsInPlay >= 2)) &&
                /^3A?-[46](?:-[1-9])?$/i.test(dir) &&
                outAtBase === "2B";
              forcedTargetRunner.isOut = true;
              forcedTargetRunner.finalBase = outAtBase;
              forcedTargetRunner.currentBase = null;
              forcedTargetRunner.effectiveMethod = isReverseFirstBaseDp
                ? "out_on_base"
                : "fc";
              forcedTargetRunner.isImplicit = true;
            }
          }
        }
      }

      if (!isThirdOutBatterPlay) {
        // 3-A2. イニング最終打席で安打・失策等の出塁結果かつ先行走者アウトが0なのに3アウト終了している場合、
        // 打者走者のオーバーラン・進塁タッチアウト（例: 二塁打→三塁/本塁憤死でⅢ）を補完する
        if (
          abIdx === inningAtBats.length - 1 &&
          outsBefore < 3 &&
          outsBefore + Math.max(0, ab.outsInPlay) >= 3 &&
          !batterOutOnBases &&
          batterInitialBase !== null &&
          batterInitialBase !== "HP" &&
          !isIntrinsicBatterOutResult(
            ab.resultCode,
            ab.battedDirection,
            ab.resultLabel
          ) &&
          trackedRunners.every((tr) => !tr.isOut) &&
          (batterExtraExplicit !== null ||
            trackedRunners.every((tr) => tr.finalBase === "HP"))
        ) {
          const nextStretchBase: OccupiedBaseKey | "HP" =
            batterFinalBase &&
            getBaseClosestToHomeRank(batterFinalBase) >
              getBaseClosestToHomeRank(batterInitialBase)
              ? batterFinalBase
              : batterInitialBase === "1B"
              ? "2B"
              : batterInitialBase === "2B"
              ? "3B"
              : "HP";
          batterOutOnBases = true;
          batterFinalBase = nextStretchBase;
          batterEffectiveMethod = "out_on_base";
        }

        // 実プレーで発生したアウト数（投球間走塁死＋インプレー走塁死＋打者アウト）と ab.outsInPlay のズレを解消：
        // - 同一打席内で盗塁死＋野選封殺の2アウトが発生している場合は実アウト数を優先
        // - 逆にイニング途中の安打・四死球・失策等で実アウト0なのに後続打席での走塁死数字(Ⅱ/Ⅲ)が誤って outsInPlay に混入していた場合は0アウトへ補正
        const actualRunnerOutsCount = trackedRunners.filter(
          (tr) => tr.isOut
        ).length;
        const actualBatterOutCount =
          (isIntrinsicBatterOutResult(
            ab.resultCode,
            ab.battedDirection,
            ab.resultLabel
          ) &&
            batterInitialBase === null) ||
          batterOutOnBases
            ? 1
            : 0;
        const actualOutsOnPlay = actualRunnerOutsCount + actualBatterOutCount;
        if (actualOutsOnPlay > ab.outsInPlay) {
          outsAfterPlay = Math.min(3, outsBefore + actualOutsOnPlay);
        } else if (
          actualOutsOnPlay === 0 &&
          ab.outsInPlay > 0 &&
          batterInitialBase !== null &&
          abIdx < inningAtBats.length - 1
        ) {
          outsAfterPlay = outsBefore;
        }
      }

      if (!isThirdOutBatterPlay && trackedRunners.length > 0) {
        const stillActiveUnmoved = trackedRunners.filter(
          (tr) =>
            !tr.isOut &&
            tr.inPlayExplicitMove === null &&
            (tr.currentBase === "1B" ||
              tr.currentBase === "2B" ||
              tr.currentBase === "3B")
        );

        const isWalkOffFinalBottomPlay =
          structure?.isTop === false &&
          inning === sortedInnings[sortedInnings.length - 1] &&
          abIdx === inningAtBats.length - 1 &&
          outsAfterPlay < 3 &&
          ab.runsInPlay >= 1 &&
          ab.resultCode !== "home_run";
        const canScoreTimePlayOnBatterStretchOut =
          batterOutOnBases && ab.runsInPlay > 0;

        // 3-B. 本塁打は塁上の非アウト走者全員が必ず本塁生還。三塁打・二塁打はサヨナラ決勝点上限（規則 9.06(f)）および打者走者タッチアウト時のタイムプレイ（規則 5.08(a)）に対応
        if (ab.resultCode === "home_run" && outsAfterPlay < 3) {
          for (const tr of trackedRunners) {
            if (tr.isOut) continue;
            const wasAtHp = tr.finalBase === "HP";
            tr.finalBase = "HP";
            tr.currentBase = "HP";
            if (
              !tr.inPlayExplicitMove ||
              isNoOpHoldAdvance(tr.inPlayExplicitMove)
            ) {
              tr.effectiveMethod = "hit";
              tr.isImplicit = true;
            } else if (tr.inPlayExplicitMove.to !== "HP") {
              tr.effectiveMethod = "hit";
              tr.inPlayExplicitMove = {
                ...tr.inPlayExplicitMove,
                to: "HP",
                method: "hit",
              };
              if (tr.inPlayExplicitMoves.length > 0) {
                tr.inPlayExplicitMoves[tr.inPlayExplicitMoves.length - 1] =
                  tr.inPlayExplicitMove;
              }
            }
            if (!wasAtHp && remainingRunsToAssign > 0) {
              remainingRunsToAssign -= 1;
            }
          }
        } else if (
          ab.resultCode === "triple" &&
          (outsAfterPlay < 3 || canScoreTimePlayOnBatterStretchOut)
        ) {
          if (isWalkOffFinalBottomPlay) {
            for (const tr of stillActiveUnmoved) {
              if (remainingRunsToAssign > 0) {
                tr.finalBase = "HP";
                tr.currentBase = "HP";
                tr.effectiveMethod = "hit";
                tr.isImplicit = true;
                remainingRunsToAssign -= 1;
              } else {
                const capDest: OccupiedBaseKey =
                  !trackedRunners.some(
                    (o) => o !== tr && !o.isOut && o.currentBase === "3B"
                  ) && batterFinalBase !== "3B"
                    ? "3B"
                    : !trackedRunners.some(
                        (o) => o !== tr && !o.isOut && o.currentBase === "2B"
                      )
                    ? "2B"
                    : "1B";
                tr.finalBase = capDest;
                tr.currentBase = capDest;
                tr.effectiveMethod = "hit";
                tr.isImplicit = true;
              }
            }
          } else {
            for (const tr of trackedRunners) {
              if (tr.isOut) continue;
              if (outsAfterPlay >= 3 && remainingRunsToAssign <= 0) break;
              const wasAtHp = tr.finalBase === "HP";
              tr.finalBase = "HP";
              tr.currentBase = "HP";
              if (
                !tr.inPlayExplicitMove ||
                isNoOpHoldAdvance(tr.inPlayExplicitMove)
              ) {
                tr.effectiveMethod = "hit";
                tr.isImplicit = true;
              } else if (tr.inPlayExplicitMove.to !== "HP") {
                tr.effectiveMethod = "hit";
                tr.inPlayExplicitMove = {
                  ...tr.inPlayExplicitMove,
                  to: "HP",
                  method: "hit",
                };
                if (tr.inPlayExplicitMoves.length > 0) {
                  tr.inPlayExplicitMoves[tr.inPlayExplicitMoves.length - 1] =
                    tr.inPlayExplicitMove;
                }
              }
              if (!wasAtHp && remainingRunsToAssign > 0) {
                remainingRunsToAssign -= 1;
              }
            }
          }
        } else if (ab.resultCode === "double") {
          // 二塁打: 3B走者は生還（サヨナラ上限・3アウト時は remainingRunsToAssign 優先）、2B/1B走者は得点に応じて生還または3B
          for (const tr of stillActiveUnmoved) {
            if (
              (tr.currentBase === "3B" &&
                outsAfterPlay < 3 &&
                (!isWalkOffFinalBottomPlay || remainingRunsToAssign > 0)) ||
              remainingRunsToAssign > 0
            ) {
              tr.finalBase = "HP";
              tr.currentBase = "HP";
              tr.effectiveMethod = "hit";
              tr.isImplicit = true;
              if (remainingRunsToAssign > 0) remainingRunsToAssign -= 1;
            } else {
              tr.finalBase = "3B";
              tr.currentBase = "3B";
              tr.effectiveMethod = "hit";
              tr.isImplicit = true;
            }
          }
        } else if (
          ab.resultCode === "walk" ||
          ab.resultCode === "intentional_walk" ||
          ab.resultCode === "hit_by_pitch" ||
          ab.resultCode === "interference"
        ) {
          // 四死球・打撃妨害: 1塁から連なるフォース走者のみ1つずつ進塁
          const r1 = stillActiveUnmoved.find((r) => r.currentBase === "1B");
          const r2 = stillActiveUnmoved.find((r) => r.currentBase === "2B");
          const r3 = stillActiveUnmoved.find((r) => r.currentBase === "3B");
          // 既に1Bから盗塁等で移動しておらず1Bにいる場合のみ連鎖押し出し
          const occupied1B = trackedRunners.some(
            (r) => !r.isOut && r.currentBase === "1B"
          );
          const occupied2B = trackedRunners.some(
            (r) => !r.isOut && r.currentBase === "2B"
          );
          if (occupied1B && occupied2B && r3) {
            r3.finalBase = "HP";
            r3.currentBase = "HP";
            r3.effectiveMethod = "walk";
            r3.isImplicit = true;
          }
          if (occupied1B && r2) {
            r2.finalBase = "3B";
            r2.currentBase = "3B";
            r2.effectiveMethod = "walk";
            r2.isImplicit = true;
          }
          if (r1) {
            r1.finalBase = "2B";
            r1.currentBase = "2B";
            r1.effectiveMethod = "walk";
            r1.isImplicit = true;
          }
        } else {
          // 単打・失策・野選・犠打・犠飛・内野ゴロ得点・振り逃げなど
          const dtsCls =
            ab.resultCode === "dropped_third_strike"
              ? classifyDroppedThirdStrikeReach(ab.battedDirection, ab.resultLabel)
              : null;
          const defaultMethod: AdvanceMethodCode = dtsCls
            ? dtsCls.kind === "pb"
              ? "pb"
              : dtsCls.kind === "wp"
              ? "wp"
              : "error"
            : getDefaultInPlayMethodForResult(ab.resultCode, false);

          // まず runsInPlay > 0 の未割当得点をリード走者（3B -> 2B -> 1B）から生還させる
          for (const tr of stillActiveUnmoved) {
            if (remainingRunsToAssign <= 0) break;
            tr.finalBase = "HP";
            tr.currentBase = "HP";
            tr.effectiveMethod = defaultMethod;
            tr.isImplicit = true;
            remainingRunsToAssign -= 1;
          }

          // 犠飛で 3B走者がまだ残っていれば生還（runsInPlay が 1 以上の場合は上で処理済）
          if (ab.resultCode === "sac_fly" && outsAfterPlay < 3) {
            const r3 = stillActiveUnmoved.find((r) => r.currentBase === "3B");
            if (r3 && ab.runsInPlay > 0) {
              r3.finalBase = "HP";
              r3.currentBase = "HP";
              r3.effectiveMethod = "sac";
              r3.isImplicit = true;
            }
          }

          // 犠打（送りバント）で 3アウト未満なら残っている 2B->3B, 1B->2B を1つ進める
          if (ab.resultCode === "sac_bunt" && outsAfterPlay < 3) {
            const r2 = stillActiveUnmoved.find((r) => r.currentBase === "2B");
            const r1 = stillActiveUnmoved.find((r) => r.currentBase === "1B");
            const is3BOccupied = trackedRunners.some(
              (r) => !r.isOut && r.currentBase === "3B"
            );
            if (r2 && !is3BOccupied) {
              r2.finalBase = "3B";
              r2.currentBase = "3B";
              r2.effectiveMethod = "sac";
              r2.isImplicit = true;
            }
            const is2BOccupiedAfter = trackedRunners.some(
              (r) => !r.isOut && r.currentBase === "2B"
            );
            if (r1 && !is2BOccupiedAfter) {
              r1.finalBase = "2B";
              r1.currentBase = "2B";
              r1.effectiveMethod = "sac";
              r1.isImplicit = true;
            }
          }
        }

        // 3-C. 明示的な中間進塁（例: 二塁打での 1B->3B や OCRの 1B->2B）が入っていても、
        // 打席得点 (runsInPlay) に対して本塁生還数が不足している場合はホームに近い走者から確実に本塁生還へ昇格させる
        if (
          (outsAfterPlay < 3 || canScoreTimePlayOnBatterStretchOut) &&
          ab.resultCode !== "home_run"
        ) {
          const currentSafeHp =
            trackedRunners.filter((r) => !r.isOut && r.finalBase === "HP")
              .length +
            (!batterOutOnBases && batterFinalBase === "HP" ? 1 : 0);
          let deficitRuns = Math.max(0, ab.runsInPlay - currentSafeHp);
          if (deficitRuns > 0) {
            const isAwardedFirst = isAwardedFirstBaseResult(ab.resultCode);
            const fallbackScoreMethod: AdvanceMethodCode = isAwardedFirst
              ? "wp"
              : ab.resultCode === "dropped_third_strike"
              ? classifyDroppedThirdStrikeReach(
                  ab.battedDirection,
                  ab.resultLabel
                ).kind === "pb"
                ? "pb"
                : classifyDroppedThirdStrikeReach(
                    ab.battedDirection,
                    ab.resultLabel
                  ).kind === "wp"
                ? "wp"
                : "error"
              : getDefaultInPlayMethodForResult(ab.resultCode, false);
            const promoteCandidates = trackedRunners
              .filter((r) => {
                if (r.isOut || r.finalBase === "HP") return false;
                if (isAwardedFirst) {
                  return r.finalBase === "3B" || r.startBase === "3B";
                }
                return true;
              })
              .sort((a, b) => {
                const aHold =
                  a.inPlayExplicitMove &&
                  isNoOpHoldAdvance(a.inPlayExplicitMove)
                    ? 1
                    : 0;
                const bHold =
                  b.inPlayExplicitMove &&
                  isNoOpHoldAdvance(b.inPlayExplicitMove)
                    ? 1
                    : 0;
                if (aHold !== bHold) return aHold - bHold;
                const fDiff =
                  getBaseClosestToHomeRank(b.finalBase) -
                  getBaseClosestToHomeRank(a.finalBase);
                if (fDiff !== 0) return fDiff;
                return (
                  getBaseClosestToHomeRank(b.startBase) -
                  getBaseClosestToHomeRank(a.startBase)
                );
              });

            for (const cand of promoteCandidates) {
              if (deficitRuns <= 0) break;
              cand.finalBase = "HP";
              cand.currentBase = "HP";
              if (
                !cand.inPlayExplicitMove ||
                isNoOpHoldAdvance(cand.inPlayExplicitMove)
              ) {
                cand.effectiveMethod = fallbackScoreMethod;
                cand.isImplicit = true;
              } else if (cand.inPlayExplicitMove.to !== "HP") {
                cand.effectiveMethod =
                  cand.inPlayExplicitMove.method === "other"
                    ? fallbackScoreMethod
                    : cand.inPlayExplicitMove.method;
                cand.inPlayExplicitMove = {
                  ...cand.inPlayExplicitMove,
                  to: "HP",
                  method: cand.effectiveMethod,
                };
                if (cand.inPlayExplicitMoves.length > 0) {
                  cand.inPlayExplicitMoves[
                    cand.inPlayExplicitMoves.length - 1
                  ] = cand.inPlayExplicitMove;
                }
              }
              deficitRuns -= 1;
            }
          }
        }

        // 3-D. 全打席共通：打者および後続走者によるベース重複・追い越し防止カスケード（打者 ➔ 1塁走者 ➔ 2塁走者 ➔ 3塁走者）
        if (outsAfterPlay < 3) {
          const defaultCascadeMethod = getDefaultInPlayMethodForResult(
            ab.resultCode,
            false
          );
          const baseToLevel = (
            b: OccupiedBaseKey | "HP" | null
          ): number =>
            b === "1B"
              ? 1
              : b === "2B"
              ? 2
              : b === "3B"
              ? 3
              : b === "HP"
              ? 4
              : 0;
          const levelToBase = (lv: number): OccupiedBaseKey | "HP" =>
            lv <= 1 ? "1B" : lv === 2 ? "2B" : lv === 3 ? "3B" : "HP";

          let occupiedFloor =
            !batterOutOnBases && batterFinalBase
              ? baseToLevel(batterFinalBase)
              : 0;

          for (let idx = trackedRunners.length - 1; idx >= 0; idx--) {
            const tr = trackedRunners[idx];
            if (tr.isOut) continue;
            const curLv = baseToLevel(tr.finalBase);
            if (curLv < 4 && curLv <= occupiedFloor) {
              const pushedLv = Math.min(4, occupiedFloor + 1);
              const pushedBase = levelToBase(pushedLv);
              tr.finalBase = pushedBase;
              tr.currentBase = pushedBase;
              if (
                !tr.inPlayExplicitMove ||
                isNoOpHoldAdvance(tr.inPlayExplicitMove)
              ) {
                tr.effectiveMethod = defaultCascadeMethod;
                tr.isImplicit = true;
              } else if (tr.inPlayExplicitMove.to !== pushedBase) {
                tr.inPlayExplicitMove = {
                  ...tr.inPlayExplicitMove,
                  to: pushedBase,
                };
                if (tr.inPlayExplicitMoves.length > 0) {
                  tr.inPlayExplicitMoves[tr.inPlayExplicitMoves.length - 1] =
                    tr.inPlayExplicitMove;
                }
              }
              occupiedFloor = Math.max(occupiedFloor, pushedLv);
            } else {
              occupiedFloor = Math.max(occupiedFloor, curLv);
            }
          }
        }
      }

      // 最終塁状況 (basesAfterPlay) の組み立て
      const basesAfterPlay = createEmptyBaseMap();
      for (const tr of trackedRunners) {
        if (
          !tr.isOut &&
          (tr.finalBase === "1B" ||
            tr.finalBase === "2B" ||
            tr.finalBase === "3B")
        ) {
          basesAfterPlay[tr.finalBase] = tr.runner;
        }
      }

      if (
        !batterOutOnBases &&
        (batterFinalBase === "1B" ||
          batterFinalBase === "2B" ||
          batterFinalBase === "3B")
      ) {
        basesAfterPlay[batterFinalBase] = resolveBatterRunnerIdentity(
          ab,
          structure
        );
      }

      const isInningOver = outsAfterPlay >= 3;
      const basesForNextBatter = isInningOver
        ? createEmptyBaseMap()
        : cloneBaseMap(basesAfterPlay);

      const effectiveBatterSafeBase =
        !batterOutOnBases && batterFinalBase
          ? batterFinalBase
          : batterInitialBase;

      // UI・検算用サマリー生成（常にホームに近い走者順: 3塁走者 ➔ 2塁走者 ➔ 1塁走者 に整列）
      const precedingRunners: PrecedingRunnerSummary[] =
        sortPrecedingRunnersClosestToHomeFirst(
          trackedRunners.map((tr) => {
            const baseAtInPlay: OccupiedBaseKey | "HP" | null = tr.isOutPrePlay
              ? null
              : tr.prePlayMoves.length > 0
              ? (tr.prePlayMoves[tr.prePlayMoves.length - 1].to as
                  | OccupiedBaseKey
                  | "HP")
              : tr.startBase;

            return {
              startBase: tr.startBase,
              runner: tr.runner,
              prePlayMoves: tr.prePlayMoves,
              baseAtInPlay,
              isOutPrePlay: tr.isOutPrePlay,
              inPlayExplicitMove: tr.inPlayExplicitMove,
              inPlayExplicitMoves: tr.inPlayExplicitMoves,
              finalBase: tr.finalBase,
              isOut: tr.isOut,
              effectiveMethod: tr.effectiveMethod,
              isImplicit: tr.isImplicit,
              blockedHoldBases: computeBlockedHoldBasesForRunner(
                baseAtInPlay,
                effectiveBatterSafeBase,
                ab,
                basesAtInPlay
              ),
            };
          })
        );

      const orderedTrackedRunners = [...trackedRunners].sort((a, b) => {
        const aInPlay = a.isOutPrePlay
          ? a.startBase
          : a.prePlayMoves.length > 0
          ? a.prePlayMoves[a.prePlayMoves.length - 1].to
          : a.startBase;
        const bInPlay = b.isOutPrePlay
          ? b.startBase
          : b.prePlayMoves.length > 0
          ? b.prePlayMoves[b.prePlayMoves.length - 1].to
          : b.startBase;
        const diff =
          getBaseClosestToHomeRank(bInPlay) -
          getBaseClosestToHomeRank(aInPlay);
        if (diff !== 0) return diff;
        return (
          getBaseClosestToHomeRank(b.startBase) -
          getBaseClosestToHomeRank(a.startBase)
        );
      });

      const precedingRunnerMoves: EffectiveRunnerMove[] = [];
      for (const tr of orderedTrackedRunners) {
        for (const pm of tr.prePlayMoves) {
          precedingRunnerMoves.push({
            explicitAdvanceId: pm.id,
            runnerOrder: tr.runner.battingOrder,
            runnerName: tr.runner.name || pm.runnerName,
            runnerPlayerId: tr.runner.playerId,
            from: pm.from,
            to: pm.to,
            method: pm.method,
            isOut: pm.isOut,
            isImplicit: false,
            pitchNumber: pm.pitchNumber,
            throwChain: normalizeThrowChainToken(pm.throwChain),
          });
        }

        const inPlayStart =
          tr.prePlayMoves.length > 0 && !tr.isOutPrePlay
            ? tr.prePlayMoves[tr.prePlayMoves.length - 1].to
            : tr.startBase;

        if (!tr.isOutPrePlay && inPlayStart !== "HP") {
          if (tr.inPlayExplicitMoves.length >= 2) {
            for (const mv of tr.inPlayExplicitMoves) {
              if (isNoOpHoldAdvance(mv)) continue;
              precedingRunnerMoves.push({
                explicitAdvanceId: mv.id,
                runnerOrder: tr.runner.battingOrder,
                runnerName: tr.runner.name || mv.runnerName,
                runnerPlayerId: tr.runner.playerId,
                from: mv.from,
                to: mv.to,
                method: mv.method,
                isOut: mv.isOut,
                isImplicit: false,
                pitchNumber: mv.pitchNumber,
                throwChain: normalizeThrowChainToken(mv.throwChain),
              });
            }
          } else if (
            tr.inPlayExplicitMove &&
            !isNoOpHoldAdvance(tr.inPlayExplicitMove) &&
            (tr.isOut || tr.finalBase !== inPlayStart)
          ) {
            precedingRunnerMoves.push({
              explicitAdvanceId: tr.inPlayExplicitMove.id,
              runnerOrder: tr.runner.battingOrder,
              runnerName: tr.runner.name || tr.inPlayExplicitMove.runnerName,
              runnerPlayerId: tr.runner.playerId,
              from: inPlayStart,
              to: tr.finalBase,
              method: tr.effectiveMethod,
              isOut: tr.isOut,
              isImplicit: false,
              pitchNumber: tr.inPlayExplicitMove.pitchNumber,
              throwChain: normalizeThrowChainToken(
                tr.inPlayExplicitMove.throwChain
              ),
            });
          } else if (tr.isImplicit && (tr.isOut || tr.finalBase !== inPlayStart)) {
            precedingRunnerMoves.push({
              explicitAdvanceId: null,
              runnerOrder: tr.runner.battingOrder,
              runnerName: tr.runner.name,
              runnerPlayerId: tr.runner.playerId,
              from: inPlayStart,
              to: tr.finalBase,
              method: tr.effectiveMethod,
              isOut: tr.isOut,
              isImplicit: true,
            });
          }
        }
      }

      // この打席で本塁生還またはアウト退場した走者・打者を記録し、打者一巡で再出塁しない限り後続打席での復活を防止
      for (const tr of trackedRunners) {
        if (tr.isOut || tr.finalBase === "HP") {
          if (tr.runner.battingOrder > 0) {
            retiredOrScoredOrders.add(tr.runner.battingOrder);
          }
          if (tr.runner.name.trim()) {
            retiredOrScoredNames.add(tr.runner.name.trim());
          }
        }
      }
      const batterIdentityForTrack = resolveBatterRunnerIdentity(ab, structure);
      const batterStayedOnBase =
        !isInningOver &&
        !batterOutOnBases &&
        (batterFinalBase === "1B" ||
          batterFinalBase === "2B" ||
          batterFinalBase === "3B");
      if (batterStayedOnBase) {
        if (batterIdentityForTrack.battingOrder > 0) {
          retiredOrScoredOrders.delete(batterIdentityForTrack.battingOrder);
        }
        if (batterIdentityForTrack.name.trim()) {
          for (const prevName of Array.from(retiredOrScoredNames)) {
            if (namesLikelyMatch(prevName, batterIdentityForTrack.name)) {
              retiredOrScoredNames.delete(prevName);
            }
          }
        }
      } else {
        if (batterIdentityForTrack.battingOrder > 0) {
          retiredOrScoredOrders.add(batterIdentityForTrack.battingOrder);
        }
        if (batterIdentityForTrack.name.trim()) {
          retiredOrScoredNames.add(batterIdentityForTrack.name.trim());
        }
      }

      resultMap.set(ab.id, {
        atBatId: ab.id,
        inning,
        outsBefore,
        outsAfter: outsAfterPlay,
        basesBefore,
        basesAfterPlay,
        basesForNextBatter,
        isInningOver,
        precedingRunners,
        precedingRunnerMoves,
        batterSummary: {
          initialBase: batterInitialBase,
          extraExplicitMove: batterExtraExplicit,
          extraExplicitMoves: batterExtraExplicitMoves,
          finalBase: batterFinalBase,
          isOutOnBases: batterOutOnBases,
          effectiveMethod: batterEffectiveMethod,
        },
      });

      outs = outsAfterPlay;
      currentBases = basesForNextBatter;
    }
  }

  return resultMap;
}

const ZERO_RBI_RESULT_CODES: ReadonlySet<CanonicalAtBatResult> = new Set([
  "triple_play",
  "error",
  "strikeout",
  "dropped_third_strike",
  "dropped_third_strike_out",
  "interference_out",
  "other",
]);

function isZeroDefaultRbiPlay(
  ab: Pick<ScorebookV2AtBat, "resultCode"> &
    Partial<Pick<ScorebookV2AtBat, "battedDirection" | "resultLabel">>
): boolean {
  if (ab.resultCode === "double_play") {
    return !isAerialMultiOutAtBat(
      ab.resultCode,
      ab.battedDirection,
      ab.resultLabel
    );
  }
  return ZERO_RBI_RESULT_CODES.has(ab.resultCode);
}

function isAwardedFirstBaseResult(rc: CanonicalAtBatResult): boolean {
  return (
    rc === "walk" ||
    rc === "intentional_walk" ||
    rc === "hit_by_pitch" ||
    rc === "interference"
  );
}

/**
 * 打席開始時の塁マップに対してタイブレーク走者および投球間イベント（盗塁・暴投・捕逸・ボーク・牽制等）を適用し、
 * インプレー（または四死球確定）時点の正確な走者配置を返す
 */
export function computeBasesAtInPlayFromAdvances(
  basesBefore: BaseRunnerMap,
  advances: ScorebookV2Advance[]
): BaseRunnerMap {
  const working = cloneBaseMap(basesBefore);
  for (const adv of advances) {
    if (
      adv.method === "tiebreak" &&
      !adv.isOut &&
      (adv.to === "1B" || adv.to === "2B" || adv.to === "3B") &&
      !working[adv.to]
    ) {
      working[adv.to] = {
        battingOrder: 0,
        name: adv.runnerName || "走者",
        playerId: null,
      };
    }
  }

  const prePlayPool = advances.filter(
    (a) =>
      !isNoOpHoldAdvance(a) &&
      a.from !== "BAT" &&
      isPrePlayAdvanceMethod(a.method)
  );
  if (prePlayPool.length === 0) {
    return working;
  }

  const slots: Array<{
    currentBase: OccupiedBaseKey | "HP" | null;
    runner: RunnerOnBase;
  }> = [];
  for (const bKey of ["3B", "2B", "1B"] as const) {
    if (working[bKey]) {
      slots.push({ currentBase: bKey, runner: { ...working[bKey] } });
    }
  }

  const usedIds = new Set<string>();
  let wave = 0;
  while (wave < 6) {
    wave += 1;
    let moved = false;
    for (const sl of slots) {
      if (!sl.currentBase || sl.currentBase === "HP") continue;
      const curBase = sl.currentBase;
      const match =
        prePlayPool.find(
          (a) =>
            !usedIds.has(a.id) &&
            a.from === curBase &&
            a.runnerName &&
            namesLikelyMatch(a.runnerName, sl.runner.name)
        ) || prePlayPool.find((a) => !usedIds.has(a.id) && a.from === curBase);
      if (match) {
        usedIds.add(match.id);
        moved = true;
        sl.currentBase = match.isOut ? null : match.to;
      }
    }
    if (!moved) break;
  }

  const afterPre = createEmptyBaseMap();
  for (const sl of slots) {
    if (
      sl.currentBase === "1B" ||
      sl.currentBase === "2B" ||
      sl.currentBase === "3B"
    ) {
      afterPre[sl.currentBase] = sl.runner;
    }
  }
  return afterPre;
}

/**
 * 指定された打席結果・進塁内容・打席得点に対する野球規則準拠の標準打点（RBI）を算出する
 */
export function computeDefaultRbiForAtBat(
  ab: Pick<ScorebookV2AtBat, "resultCode" | "advances"> &
    Partial<Pick<ScorebookV2AtBat, "battedDirection" | "resultLabel">>,
  nextRunsInPlay: number,
  basesBefore: BaseRunnerMap
): number {
  const safeRuns = Math.max(0, nextRunsInPlay);
  if (safeRuns === 0) return 0;
  if (isZeroDefaultRbiPlay(ab)) {
    return 0;
  }

  const realAdvances = ab.advances.filter((a) => !isNoOpHoldAdvance(a));
  const basesAtPlay = computeBasesAtInPlayFromAdvances(
    basesBefore,
    realAdvances
  );
  const isBasesLoadedAtPlay = Boolean(
    basesAtPlay["1B"] && basesAtPlay["2B"] && basesAtPlay["3B"]
  );

  if (isAwardedFirstBaseResult(ab.resultCode)) {
    return isBasesLoadedAtPlay ? 1 : 0;
  }

  const nonRbiExplicitHp = realAdvances.filter(
    (a) =>
      !a.isOut &&
      a.to === "HP" &&
      a.method !== "other" &&
      !RBI_ELIGIBLE_METHODS.has(a.method)
  ).length;

  if (ab.resultCode === "home_run") {
    return Math.max(1, safeRuns - nonRbiExplicitHp);
  }

  return Math.max(0, safeRuns - nonRbiExplicitHp);
}

/**
 * D1保存時や初期整合用に、暗黙の押し出し・生還・封殺進塁および本塁打の打者自身生還を実体の ScorebookV2Advance 配列へ具体化し、
 * UI専用の「そのまま残留マーカー（from === to && !isOut）」を除去したクリーンな打席リストを返す
 */
export function materializeSheetRunnerAdvances(
  atBats: ScorebookV2AtBat[],
  structure?: ScorebookSheetStructure | null
): ScorebookV2AtBat[] {
  const prunedList = pruneStaleSheetRunnerAdvances(atBats, structure).atBats;
  const snapshots = simulateSheetRunners(prunedList, structure);

  return prunedList.map((ab) => {
    const snap = snapshots.get(ab.id);
    if (!snap) return ab;

    // 1. 既存の明示的 advances から残留マーカーを除き、走者名・シミュレーション確定到達塁と同期
    const cleanedExplicit: ScorebookV2Advance[] = [];
    for (const a of ab.advances) {
      if (isNoOpHoldAdvance(a)) continue;
      if (a.from === "BAT") {
        const resolvedBatChain =
          normalizeThrowChainToken(a.throwChain) ||
          (a.isOut
            ? extractRelayChainFromHitDirection(
                ab.resultCode,
                ab.battedDirection
              )
            : undefined);
        cleanedExplicit.push({
          ...a,
          runnerName: ab.batterName.trim() !== "" ? ab.batterName : a.runnerName,
          ...(resolvedBatChain ? { throwChain: resolvedBatChain } : {}),
        });
        continue;
      }
      if (
        snap.batterSummary.extraExplicitMove?.id === a.id ||
        snap.batterSummary.extraExplicitMoves.some((m) => m.id === a.id)
      ) {
        const resolvedBatterChain =
          normalizeThrowChainToken(a.throwChain) ||
          (a.isOut
            ? extractRelayChainFromHitDirection(
                ab.resultCode,
                ab.battedDirection
              )
            : undefined);
        cleanedExplicit.push({
          ...a,
          runnerName: ab.batterName.trim() !== "" ? ab.batterName : a.runnerName,
          ...(resolvedBatterChain ? { throwChain: resolvedBatterChain } : {}),
        });
        continue;
      }
      const matchedPr = snap.precedingRunners.find(
        (pr) =>
          pr.inPlayExplicitMove?.id === a.id ||
          pr.inPlayExplicitMoves.some((m) => m.id === a.id)
      );
      if (matchedPr) {
        if (matchedPr.inPlayExplicitMoves.length >= 2) {
          const stepMove = matchedPr.inPlayExplicitMoves.find(
            (m) => m.id === a.id
          );
          if (stepMove && !isNoOpHoldAdvance(stepMove)) {
            const stepChain = normalizeThrowChainToken(stepMove.throwChain);
            cleanedExplicit.push({
              ...a,
              runnerName: matchedPr.runner.name || a.runnerName,
              from: stepMove.from,
              to: stepMove.to,
              method: stepMove.method,
              isOut: stepMove.isOut,
              ...(stepChain ? { throwChain: stepChain } : {}),
            });
          }
          continue;
        }
        const startFrom: OccupiedBaseKey =
          matchedPr.baseAtInPlay && matchedPr.baseAtInPlay !== "HP"
            ? matchedPr.baseAtInPlay
            : matchedPr.startBase;
        if (!matchedPr.isOut && matchedPr.finalBase === startFrom) {
          continue;
        }
        const prChain = normalizeThrowChainToken(a.throwChain);
        cleanedExplicit.push({
          ...a,
          runnerName: matchedPr.runner.name || a.runnerName,
          from: startFrom,
          to: matchedPr.finalBase,
          method: matchedPr.effectiveMethod,
          isOut: matchedPr.isOut,
          ...(prChain ? { throwChain: prChain } : {}),
        });
        continue;
      }
      const matchedPrePlayPr = snap.precedingRunners.find((pr) =>
        pr.prePlayMoves.some((pm) => pm.id === a.id)
      );
      if (matchedPrePlayPr && a.method !== "tiebreak") {
        const preChain = normalizeThrowChainToken(a.throwChain);
        cleanedExplicit.push({
          ...a,
          runnerName: matchedPrePlayPr.runner.name || a.runnerName,
          ...(preChain ? { throwChain: preChain } : {}),
        });
        continue;
      }
      const matchedRunner = snap.basesBefore[a.from];
      cleanedExplicit.push(
        a.method !== "tiebreak" && matchedRunner?.name
          ? { ...a, runnerName: matchedRunner.name }
          : a.runnerName.trim() !== ""
          ? a
          : matchedRunner?.name
          ? { ...a, runnerName: matchedRunner.name }
          : a
      );
    }

    // 2. 本塁打で打者自身の BAT -> HP 生還が明示登録されていなければ必ず具体化（個人成績の得点・打点集計に必須）
    const batterHrAdd: ScorebookV2Advance[] = [];
    if (
      ab.resultCode === "home_run" &&
      !cleanedExplicit.some((a) => a.from === "BAT" && a.to === "HP" && !a.isOut)
    ) {
      batterHrAdd.push({
        id: crypto.randomUUID(),
        runnerName: ab.batterName,
        from: "BAT",
        to: "HP",
        method: "hit",
        isOut: false,
      });
    }

    // 3. 暗黙推論された先行走者の実移動を追加
    const implicitToAdd: ScorebookV2Advance[] = snap.precedingRunnerMoves
      .filter((m) => m.isImplicit && (m.isOut || m.from !== m.to))
      .map((m) => ({
        id: crypto.randomUUID(),
        runnerName: m.runnerName,
        from: m.from,
        to: m.to,
        method: m.method,
        isOut: m.isOut,
      }));

    const combined = [...cleanedExplicit, ...batterHrAdd, ...implicitToAdd];

    // 4. 手動で打席得点 runsInPlay が増やされているのに HP 生還行が不足している場合、塁上の先行走者（3B→2B→1B）を生還へ昇格
    const currentSafeHp = combined.filter(
      (a) => !a.isOut && a.to === "HP"
    ).length;
    let deficit = Math.max(0, ab.runsInPlay - currentSafeHp);
    if (deficit > 0 && snap.precedingRunners.length > 0) {
      const fallbackMethod: AdvanceMethodCode = isAwardedFirstBaseResult(
        ab.resultCode
      )
        ? "wp"
        : getDefaultInPlayMethodForResult(ab.resultCode, false);
      for (const pr of snap.precedingRunners) {
        if (deficit <= 0) break;
        if (pr.isOut || pr.finalBase === "HP") continue;
        const startFrom: OccupiedBaseKey =
          pr.baseAtInPlay && pr.baseAtInPlay !== "HP"
            ? pr.baseAtInPlay
            : pr.startBase;
        const existingIdx = combined.findIndex(
          (a) =>
            !a.isOut &&
            a.from === startFrom &&
            a.to !== "HP" &&
            (!a.runnerName || namesLikelyMatch(a.runnerName, pr.runner.name))
        );
        if (existingIdx >= 0) {
          combined[existingIdx] = {
            ...combined[existingIdx],
            to: "HP",
            method: fallbackMethod,
          };
        } else {
          combined.push({
            id: crypto.randomUUID(),
            runnerName: pr.runner.name,
            from: startFrom,
            to: "HP",
            method: fallbackMethod,
            isOut: false,
          });
        }
        deficit -= 1;
      }
    }

    const snapOutsDelta = Math.max(0, snap.outsAfter - snap.outsBefore);
    const syncedOutsInPlay = Math.max(Math.max(0, ab.outsInPlay), snapOutsDelta);

    return {
      ...ab,
      outsInPlay: syncedOutsInPlay,
      endingOuts: Math.max(ab.endingOuts, snap.outsAfter),
      advances: sortAdvancesClosestToHomeFirst(combined),
    };
  });
}

/**
 * 進塁配列の変更から outsInPlay / runsInPlay / rbi を野球規則に沿って自動同期する
 */
export function computeSyncedStatsFromAdvances(
  ab: ScorebookV2AtBat,
  nextAdvances: ScorebookV2Advance[],
  outsBefore: number,
  basesBefore: BaseRunnerMap
): {
  outsInPlay: number;
  runsInPlay: number;
  rbi: number;
  downgradedResultCode?: CanonicalAtBatResult;
} {
  const realAdvances = nextAdvances.filter((a) => !isNoOpHoldAdvance(a));
  const appealAdj = resolveAppealOutPlayAdjustment(
    ab.resultCode,
    realAdvances,
    {
      "1B": basesBefore["1B"]?.name || null,
      "2B": basesBefore["2B"]?.name || null,
      "3B": basesBefore["3B"]?.name || null,
    }
  );
  const effectiveResultCode = appealAdj.downgradedResultCode || ab.resultCode;

  const runnerOuts = realAdvances.filter(
    (a) => a.isOut && a.from !== "BAT"
  ).length;
  const batterAdvOuts = realAdvances.filter(
    (a) => a.isOut && a.from === "BAT"
  ).length;

  let outsInPlay = ab.outsInPlay;
  if (
    isForceOutGroundout(effectiveResultCode, ab.battedDirection, ab.resultLabel)
  ) {
    outsInPlay = Math.max(1, runnerOuts + batterAdvOuts);
  } else if (effectiveResultCode === "triple_play") {
    outsInPlay = 3;
  } else if (effectiveResultCode === "double_play") {
    outsInPlay = Math.min(3, Math.max(2, 1 + runnerOuts));
  } else if (
    isIntrinsicBatterOutResult(
      effectiveResultCode,
      ab.battedDirection,
      ab.resultLabel
    )
  ) {
    outsInPlay = Math.min(3, 1 + runnerOuts);
  } else {
    outsInPlay = Math.min(3, runnerOuts + batterAdvOuts);
  }

  if (outsBefore < 3) {
    outsInPlay = Math.min(3 - outsBefore, outsInPlay);
  }

  const basesAtPlay = computeBasesAtInPlayFromAdvances(
    basesBefore,
    realAdvances
  );
  const occupiedCount = countOccupiedBases(basesBefore);
  const outsAfterPlay = Math.min(3, outsBefore + outsInPlay);
  let runsInPlay = 0;
  let rbi = 0;

  if (outsAfterPlay >= 3 && appealAdj.cancelsThirdOutRuns) {
    runsInPlay = realAdvances.filter(
      (a) =>
        a.from !== "BAT" &&
        !a.isOut &&
        a.to === "HP" &&
        isPrePlayAdvanceMethod(a.method)
    ).length;
    rbi = 0;
  } else if (effectiveResultCode === "home_run") {
    const outRunners = realAdvances.filter(
      (a) => a.isOut && a.from !== "BAT"
    ).length;
    const nonRbiExplicitHp = realAdvances.filter(
      (a) =>
        !a.isOut &&
        a.to === "HP" &&
        a.method !== "other" &&
        !RBI_ELIGIBLE_METHODS.has(a.method)
    ).length;
    runsInPlay = Math.max(1, 1 + Math.max(0, occupiedCount - outRunners));
    rbi = Math.max(1, runsInPlay - nonRbiExplicitHp);
  } else {
    const explicitSafeHp = realAdvances.filter(
      (a) => !a.isOut && a.to === "HP"
    );
    const isAwardedFirst = isAwardedFirstBaseResult(effectiveResultCode);
    const isBasesLoadedAtPlay = Boolean(
      basesAtPlay["1B"] && basesAtPlay["2B"] && basesAtPlay["3B"]
    );
    const hasExplicitInPlay3BMove = realAdvances.some(
      (a) => a.from === "3B" && !isPrePlayAdvanceMethod(a.method)
    );

    let implicitRbiHp = 0;
    if (isAwardedFirst) {
      if (isBasesLoadedAtPlay && !hasExplicitInPlay3BMove) {
        implicitRbiHp = 1;
      }
    } else if (outsAfterPlay < 3 && effectiveResultCode === "triple") {
      for (const bKey of ["3B", "2B", "1B"] as const) {
        if (
          basesAtPlay[bKey] &&
          !realAdvances.some(
            (a) => a.from === bKey && !isPrePlayAdvanceMethod(a.method)
          )
        ) {
          implicitRbiHp += 1;
        }
      }
    } else if (outsAfterPlay < 3 && effectiveResultCode === "double") {
      if (
        basesAtPlay["3B"] &&
        !realAdvances.some(
          (a) => a.from === "3B" && !isPrePlayAdvanceMethod(a.method)
        )
      ) {
        implicitRbiHp = 1;
      }
    }

    runsInPlay = explicitSafeHp.length + implicitRbiHp;

    if (isZeroDefaultRbiPlay({ ...ab, resultCode: effectiveResultCode })) {
      rbi = 0;
    } else if (isAwardedFirst) {
      rbi = isBasesLoadedAtPlay && runsInPlay >= 1 ? 1 : 0;
    } else {
      const rbiFromExplicit = explicitSafeHp.filter(
        (a) => RBI_ELIGIBLE_METHODS.has(a.method) || a.method === "other"
      ).length;
      rbi = Math.max(0, Math.min(runsInPlay, rbiFromExplicit + implicitRbiHp));
    }
  }

  return {
    outsInPlay,
    runsInPlay,
    rbi,
    ...(appealAdj.downgradedResultCode &&
    appealAdj.downgradedResultCode !== ab.resultCode
      ? { downgradedResultCode: appealAdj.downgradedResultCode }
      : {}),
  };
}

/**
 * モーダルで先行走者カードのボタン（そのまま / →2塁 / →3塁 / →本塁 / アウト）をタップした際の更新ヘルパー
 */
export function applyPrecedingRunnerSelection(params: {
  ab: ScorebookV2AtBat;
  summary: PrecedingRunnerSummary;
  allSummaries?: PrecedingRunnerSummary[];
  targetBase: OccupiedBaseKey | "HP";
  isOut: boolean;
  preferredMethod?: AdvanceMethodCode;
  outsBefore: number;
  basesBefore: BaseRunnerMap;
}): Pick<ScorebookV2AtBat, "advances" | "outsInPlay" | "runsInPlay" | "rbi"> {
  const {
    ab,
    summary,
    allSummaries = [],
    targetBase,
    isOut,
    preferredMethod,
    outsBefore,
    basesBefore,
  } = params;

  const inPlayStartBase: OccupiedBaseKey =
    summary.baseAtInPlay && summary.baseAtInPlay !== "HP"
      ? summary.baseAtInPlay
      : summary.startBase;

  const existingInPlayId = summary.inPlayExplicitMove?.id || null;
  const existingInPlayIds = new Set(
    (summary.inPlayExplicitMoves || []).map((m) => m.id)
  );
  if (existingInPlayId) existingInPlayIds.add(existingInPlayId);

  // この走者の既存インプレー進塁（複数段階分すべて含む）以外の advances を保持
  const preserved: ScorebookV2Advance[] = ab.advances.filter((a) => {
    if (existingInPlayIds.has(a.id)) return false;
    if (
      !isPrePlayAdvanceMethod(a.method) &&
      a.method !== "tiebreak" &&
      a.from === inPlayStartBase &&
      (!a.runnerName || namesLikelyMatch(a.runnerName, summary.runner.name))
    ) {
      return false;
    }
    return true;
  });

  // 他の塁にいた走者で暗黙推論中だった移動（例: 3塁走者の暗黙生還や1塁走者の暗黙二進）が消えないよう同時に実体化する
  for (const other of allSummaries) {
    if (other.startBase === summary.startBase) continue;
    if (!other.isImplicit || other.isOutPrePlay || !other.baseAtInPlay || other.baseAtInPlay === "HP") {
      continue;
    }
    if (!other.isOut && other.finalBase === other.baseAtInPlay) {
      continue;
    }
    const alreadyExists = preserved.some(
      (p) =>
        !isPrePlayAdvanceMethod(p.method) &&
        p.from === other.baseAtInPlay &&
        (!p.runnerName || namesLikelyMatch(p.runnerName, other.runner.name))
    );
    if (!alreadyExists) {
      preserved.push({
        id: crypto.randomUUID(),
        runnerName: other.runner.name,
        from: other.baseAtInPlay,
        to: other.finalBase,
        method: other.effectiveMethod,
        isOut: other.isOut,
      });
    }
  }

  let nextAdvances: ScorebookV2Advance[];

  if (!isOut && targetBase === inPlayStartBase) {
    // 「そのまま（元塁残留）」を明示選択した場合
    const holdMarker: ScorebookV2Advance = {
      id: existingInPlayId || crypto.randomUUID(),
      runnerName: summary.runner.name,
      from: inPlayStartBase,
      to: inPlayStartBase,
      method: "other",
      isOut: false,
    };
    nextAdvances = [...preserved, holdMarker];
  } else {
    const resolvedMethod: AdvanceMethodCode =
      preferredMethod ||
      (summary.inPlayExplicitMove &&
      summary.inPlayExplicitMove.isOut === isOut &&
      !isNoOpHoldAdvance(summary.inPlayExplicitMove)
        ? summary.inPlayExplicitMove.method
        : getDefaultInPlayMethodForResult(ab.resultCode, isOut));

    const preservedThrowChain =
      summary.inPlayExplicitMove &&
      summary.inPlayExplicitMove.isOut === isOut &&
      summary.inPlayExplicitMove.to === targetBase &&
      (isOut || resolvedMethod === "error" || resolvedMethod === "obstruction")
        ? normalizeThrowChainToken(summary.inPlayExplicitMove.throwChain)
        : undefined;

    const updatedAdv: ScorebookV2Advance = {
      id: existingInPlayId || crypto.randomUUID(),
      runnerName: summary.runner.name,
      from: inPlayStartBase,
      to: targetBase,
      method: resolvedMethod,
      isOut,
      ...(preservedThrowChain ? { throwChain: preservedThrowChain } : {}),
    };
    nextAdvances = [...preserved, updatedAdv];
  }

  // 複数走者間で「追い越し」や「同一ベース重複」が生じないよう前後走者の明示到達塁を連動補正
  if (!isOut) {
    const curFromRank = getBaseClosestToHomeRank(inPlayStartBase);
    const curToRank = getBaseClosestToHomeRank(targetBase);
    const rankToBase = (rk: number): OccupiedBaseKey | "HP" =>
      rk >= 5 ? "HP" : rk === 4 ? "3B" : rk === 3 ? "2B" : "1B";
    const defaultSafeMethod = getDefaultInPlayMethodForResult(
      ab.resultCode,
      false
    );

    // 1) よりホームに近い前方の走者（fromRank > curFromRank）が後続走者の到達塁以下に留まっていたら前へ押し出す
    let aheadFloorRank = curToRank;
    const sortedForCascade = sortAdvancesClosestToHomeFirst(nextAdvances);
    for (let k = sortedForCascade.length - 1; k >= 0; k--) {
      const item = sortedForCascade[k];
      if (
        item.from === "BAT" ||
        item.isOut ||
        item.method === "tiebreak" ||
        isPrePlayAdvanceMethod(item.method)
      ) {
        continue;
      }
      const fRank = getBaseClosestToHomeRank(item.from);
      if (fRank <= curFromRank) continue;
      const tRank = getBaseClosestToHomeRank(item.to);
      if (tRank < 5 && tRank <= aheadFloorRank) {
        const nextRk = Math.min(5, aheadFloorRank + 1);
        const nextTo = rankToBase(nextRk);
        sortedForCascade[k] = {
          ...item,
          to: nextTo,
          method: isNoOpHoldAdvance(item) ? defaultSafeMethod : item.method,
        };
        aheadFloorRank = Math.max(aheadFloorRank, nextRk);
      } else {
        aheadFloorRank = Math.max(aheadFloorRank, tRank);
      }
    }

    // 2) より後ろの走者（fromRank < curFromRank）が前方走者の停止塁（HP以外）以上へ進んでいたら手前へクランプ
    if (curToRank < 5) {
      let behindCeilingRank = curToRank;
      for (let k = 0; k < sortedForCascade.length; k++) {
        const item = sortedForCascade[k];
        if (
          item.from === "BAT" ||
          item.isOut ||
          item.method === "tiebreak" ||
          isPrePlayAdvanceMethod(item.method)
        ) {
          continue;
        }
        const fRank = getBaseClosestToHomeRank(item.from);
        if (fRank >= curFromRank) continue;
        const tRank = getBaseClosestToHomeRank(item.to);
        if (tRank >= behindCeilingRank) {
          const clampedRk = Math.max(fRank, behindCeilingRank - 1);
          const clampedTo = rankToBase(clampedRk);
          sortedForCascade[k] = {
            ...item,
            to: clampedTo,
            method: clampedTo === item.from ? "other" : item.method,
          };
          behindCeilingRank = clampedRk;
        } else {
          behindCeilingRank = Math.min(behindCeilingRank, tRank);
        }
      }
    }

    nextAdvances = sortedForCascade;
  } else {
    nextAdvances = sortAdvancesClosestToHomeFirst(nextAdvances);
  }

  const synced = computeSyncedStatsFromAdvances(
    ab,
    nextAdvances,
    outsBefore,
    basesBefore
  );

  return {
    advances: nextAdvances,
    outsInPlay: synced.outsInPlay,
    runsInPlay: synced.runsInPlay,
    rbi: synced.rbi,
  };
}

/**
 * 同一打席内で先行走者に「追加段階のインプレー進塁（例: 1塁→2塁(打撃) に続けて 2塁→本塁(悪送球E)）」を追加する。
 * 清書シート上で各段階の区間にそれぞれの記号（例: 右上(3) ＋ 左下3E）を描き分けるための単一情報源ヘルパー。
 */
export function applyPrecedingRunnerAdditionalStep(params: {
  ab: ScorebookV2AtBat;
  summary: PrecedingRunnerSummary;
  allSummaries?: PrecedingRunnerSummary[];
  nextBase: OccupiedBaseKey | "HP";
  isOut: boolean;
  method: AdvanceMethodCode;
  throwChain?: string;
  outsBefore: number;
  basesBefore: BaseRunnerMap;
}): Pick<ScorebookV2AtBat, "advances" | "outsInPlay" | "runsInPlay" | "rbi"> {
  const {
    ab,
    summary,
    allSummaries = [],
    nextBase,
    isOut,
    method,
    throwChain,
    outsBefore,
    basesBefore,
  } = params;

  const inPlayStartBase: OccupiedBaseKey | "HP" | null = summary.baseAtInPlay;
  if (
    summary.isOut ||
    summary.isOutPrePlay ||
    !inPlayStartBase ||
    inPlayStartBase === "HP" ||
    summary.finalBase === "HP"
  ) {
    const synced = computeSyncedStatsFromAdvances(
      ab,
      ab.advances,
      outsBefore,
      basesBefore
    );
    return {
      advances: ab.advances,
      outsInPlay: synced.outsInPlay,
      runsInPlay: synced.runsInPlay,
      rbi: synced.rbi,
    };
  }

  const nextAdvances: ScorebookV2Advance[] = [...ab.advances];

  // 他の暗黙走者の進塁が消えないよう同時に実体化（applyPrecedingRunnerSelection と同一規約）
  for (const other of allSummaries) {
    if (other.startBase === summary.startBase) continue;
    if (
      !other.isImplicit ||
      other.isOutPrePlay ||
      !other.baseAtInPlay ||
      other.baseAtInPlay === "HP"
    ) {
      continue;
    }
    if (!other.isOut && other.finalBase === other.baseAtInPlay) continue;
    const alreadyExists = nextAdvances.some(
      (p) =>
        !isPrePlayAdvanceMethod(p.method) &&
        p.from === other.baseAtInPlay &&
        (!p.runnerName || namesLikelyMatch(p.runnerName, other.runner.name))
    );
    if (!alreadyExists) {
      nextAdvances.push({
        id: crypto.randomUUID(),
        runnerName: other.runner.name,
        from: other.baseAtInPlay,
        to: other.finalBase,
        method: other.effectiveMethod,
        isOut: other.isOut,
      });
    }
  }

  // 1段階目がまだ暗黙進塁なら明示化する
  const hasExplicitStep = (summary.inPlayExplicitMoves || []).length > 0;
  if (!hasExplicitStep && summary.finalBase !== inPlayStartBase) {
    nextAdvances.push({
      id: crypto.randomUUID(),
      runnerName: summary.runner.name,
      from: inPlayStartBase,
      to: summary.finalBase,
      method: summary.effectiveMethod,
      isOut: false,
    });
  }

  const normChain = normalizeThrowChainToken(throwChain);
  nextAdvances.push({
    id: crypto.randomUUID(),
    runnerName: summary.runner.name,
    from: summary.finalBase,
    to: nextBase,
    method,
    isOut,
    ...(normChain ? { throwChain: normChain } : {}),
  });

  const sortedAdvances = sortAdvancesClosestToHomeFirst(nextAdvances);
  const synced = computeSyncedStatsFromAdvances(
    ab,
    sortedAdvances,
    outsBefore,
    basesBefore
  );

  return {
    advances: sortedAdvances,
    outsInPlay: synced.outsInPlay,
    runsInPlay: synced.runsInPlay,
    rbi: synced.rbi,
  };
}

/**
 * 同一打席内の複数段階インプレー進塁から最終段階（末尾の1ステップ）を削除する。
 */
export function removePrecedingRunnerLastStep(params: {
  ab: ScorebookV2AtBat;
  summary: PrecedingRunnerSummary;
  outsBefore: number;
  basesBefore: BaseRunnerMap;
}): Pick<ScorebookV2AtBat, "advances" | "outsInPlay" | "runsInPlay" | "rbi"> {
  const { ab, summary, outsBefore, basesBefore } = params;
  const moves = summary.inPlayExplicitMoves || [];
  if (moves.length < 2) {
    const synced = computeSyncedStatsFromAdvances(
      ab,
      ab.advances,
      outsBefore,
      basesBefore
    );
    return {
      advances: ab.advances,
      outsInPlay: synced.outsInPlay,
      runsInPlay: synced.runsInPlay,
      rbi: synced.rbi,
    };
  }

  const lastId = moves[moves.length - 1]!.id;
  const nextAdvances = ab.advances.filter((a) => a.id !== lastId);
  const synced = computeSyncedStatsFromAdvances(
    ab,
    nextAdvances,
    outsBefore,
    basesBefore
  );

  return {
    advances: nextAdvances,
    outsInPlay: synced.outsInPlay,
    runsInPlay: synced.runsInPlay,
    rbi: synced.rbi,
  };
}

/**
 * 同一打席内の打者走者追加進塁（例: 単打1B→2B送球間→3B悪送球/本塁憤死）の末尾へ1ステップ追加する。
 */
export function applyBatterAdditionalStep(params: {
  ab: ScorebookV2AtBat;
  summary: BatterRunnerSummary;
  outsBefore: number;
  basesBefore: BaseRunnerMap;
  targetBase: OccupiedBaseKey | "HP";
  isOut: boolean;
  method: AdvanceMethodCode;
  throwChain?: string;
}): Pick<ScorebookV2AtBat, "advances" | "outsInPlay" | "runsInPlay" | "rbi"> {
  const {
    ab,
    summary,
    outsBefore,
    basesBefore,
    targetBase,
    isOut,
    method,
    throwChain,
  } = params;
  const fromBase = summary.finalBase;
  if (!fromBase || fromBase === "HP" || summary.isOutOnBases) {
    const synced = computeSyncedStatsFromAdvances(
      ab,
      ab.advances,
      outsBefore,
      basesBefore
    );
    return {
      advances: ab.advances,
      outsInPlay: synced.outsInPlay,
      runsInPlay: synced.runsInPlay,
      rbi: synced.rbi,
    };
  }
  const rank = (b: OccupiedBaseKey | "HP") =>
    b === "1B" ? 1 : b === "2B" ? 2 : b === "3B" ? 3 : 4;
  if (!isOut && rank(targetBase) <= rank(fromBase)) {
    const synced = computeSyncedStatsFromAdvances(
      ab,
      ab.advances,
      outsBefore,
      basesBefore
    );
    return {
      advances: ab.advances,
      outsInPlay: synced.outsInPlay,
      runsInPlay: synced.runsInPlay,
      rbi: synced.rbi,
    };
  }
  const normChain = normalizeThrowChainToken(throwChain);
  const nextAdvances = sortAdvancesClosestToHomeFirst([
    ...ab.advances,
    {
      id: crypto.randomUUID(),
      runnerName: ab.batterName,
      from: fromBase,
      to: targetBase,
      method,
      isOut,
      ...(normChain ? { throwChain: normChain } : {}),
    },
  ]);
  const synced = computeSyncedStatsFromAdvances(
    ab,
    nextAdvances,
    outsBefore,
    basesBefore
  );
  return {
    advances: nextAdvances,
    outsInPlay: synced.outsInPlay,
    runsInPlay: synced.runsInPlay,
    rbi: synced.rbi,
  };
}

/**
 * 同一打席内の打者走者の複数段階追加進塁から末尾の1ステップを削除する。
 */
export function removeBatterLastExtraStep(params: {
  ab: ScorebookV2AtBat;
  summary: BatterRunnerSummary;
  outsBefore: number;
  basesBefore: BaseRunnerMap;
}): Pick<ScorebookV2AtBat, "advances" | "outsInPlay" | "runsInPlay" | "rbi"> {
  const { ab, summary, outsBefore, basesBefore } = params;
  const moves = summary.extraExplicitMoves || [];
  if (moves.length === 0) {
    const synced = computeSyncedStatsFromAdvances(
      ab,
      ab.advances,
      outsBefore,
      basesBefore
    );
    return {
      advances: ab.advances,
      outsInPlay: synced.outsInPlay,
      runsInPlay: synced.runsInPlay,
      rbi: synced.rbi,
    };
  }
  const lastId = moves[moves.length - 1]!.id;
  const nextAdvances = ab.advances.filter((a) => a.id !== lastId);
  const synced = computeSyncedStatsFromAdvances(
    ab,
    nextAdvances,
    outsBefore,
    basesBefore
  );
  return {
    advances: nextAdvances,
    outsInPlay: synced.outsInPlay,
    runsInPlay: synced.runsInPlay,
    rbi: synced.rbi,
  };
}

/**
 * 打撃結果プリセット変更時（単打・二塁打・三塁打・本塁打・四球・犠打・犠飛・野選・併殺等）に、
 * 塁上走者状況と矛盾しない進塁・アウト・得点をスマート初期化する
 */
export function buildSmartAdvancesForResultChange(params: {
  prevAb: ScorebookV2AtBat;
  nextResultCode: CanonicalAtBatResult;
  nextBattedDirection: string;
  nextResultLabel: string;
  defaultPresetOuts: number;
  outsBefore: number;
  basesBefore: BaseRunnerMap;
}): Pick<ScorebookV2AtBat, "advances" | "outsInPlay" | "runsInPlay" | "rbi"> {
  const {
    prevAb,
    nextResultCode,
    nextBattedDirection,
    nextResultLabel,
    defaultPresetOuts,
    outsBefore,
    basesBefore,
  } = params;

  // 盗塁やタイブレーク等の投球間イベントは保持し、旧打撃結果に依存していたインプレー自動進塁を再構築
  const keptPrePlay = prevAb.advances.filter(
    (a) => a.method === "tiebreak" || isPrePlayAdvanceMethod(a.method)
  );

  const generated: ScorebookV2Advance[] = [...keptPrePlay];

  // 投球間進塁を反映したインプレー開始ベースを計算
  const activeAtPlay = cloneBaseMap(basesBefore);
  for (const pre of keptPrePlay) {
    if (pre.method === "tiebreak") continue;
    if (pre.from !== "BAT") {
      const moving = activeAtPlay[pre.from];
      activeAtPlay[pre.from] = null;
      if (
        !pre.isOut &&
        moving &&
        (pre.to === "1B" || pre.to === "2B" || pre.to === "3B")
      ) {
        activeAtPlay[pre.to] = moving;
      }
    }
  }

  const r3 = activeAtPlay["3B"];
  const r2 = activeAtPlay["2B"];
  const r1 = activeAtPlay["1B"];

  if (nextResultCode === "home_run" || nextResultCode === "triple") {
    if (r3) {
      generated.push({
        id: crypto.randomUUID(),
        runnerName: r3.name,
        from: "3B",
        to: "HP",
        method: "hit",
        isOut: false,
      });
    }
    if (r2) {
      generated.push({
        id: crypto.randomUUID(),
        runnerName: r2.name,
        from: "2B",
        to: "HP",
        method: "hit",
        isOut: false,
      });
    }
    if (r1) {
      generated.push({
        id: crypto.randomUUID(),
        runnerName: r1.name,
        from: "1B",
        to: "HP",
        method: "hit",
        isOut: false,
      });
    }
  } else if (nextResultCode === "double") {
    if (r3) {
      generated.push({
        id: crypto.randomUUID(),
        runnerName: r3.name,
        from: "3B",
        to: "HP",
        method: "hit",
        isOut: false,
      });
    }
    if (r2) {
      generated.push({
        id: crypto.randomUUID(),
        runnerName: r2.name,
        from: "2B",
        to: "HP",
        method: "hit",
        isOut: false,
      });
    }
    if (r1) {
      generated.push({
        id: crypto.randomUUID(),
        runnerName: r1.name,
        from: "1B",
        to: "3B",
        method: "hit",
        isOut: false,
      });
    }
  } else if (
    nextResultCode === "walk" ||
    nextResultCode === "intentional_walk" ||
    nextResultCode === "hit_by_pitch" ||
    nextResultCode === "interference"
  ) {
    if (r1 && r2 && r3) {
      generated.push({
        id: crypto.randomUUID(),
        runnerName: r3.name,
        from: "3B",
        to: "HP",
        method: "walk",
        isOut: false,
      });
    }
    if (r1 && r2) {
      generated.push({
        id: crypto.randomUUID(),
        runnerName: r2.name,
        from: "2B",
        to: "3B",
        method: "walk",
        isOut: false,
      });
    }
    if (r1) {
      generated.push({
        id: crypto.randomUUID(),
        runnerName: r1.name,
        from: "1B",
        to: "2B",
        method: "walk",
        isOut: false,
      });
    }
  } else if (nextResultCode === "sac_fly" && outsBefore < 2 && r3) {
    generated.push({
      id: crypto.randomUUID(),
      runnerName: r3.name,
      from: "3B",
      to: "HP",
      method: "sac",
      isOut: false,
    });
  } else if (nextResultCode === "sac_bunt" && outsBefore < 2) {
    if (r3) {
      generated.push({
        id: crypto.randomUUID(),
        runnerName: r3.name,
        from: "3B",
        to: "HP",
        method: "sac",
        isOut: false,
      });
    }
    if (r2) {
      generated.push({
        id: crypto.randomUUID(),
        runnerName: r2.name,
        from: "2B",
        to: "3B",
        method: "sac",
        isOut: false,
      });
    }
    if (r1) {
      generated.push({
        id: crypto.randomUUID(),
        runnerName: r1.name,
        from: "1B",
        to: "2B",
        method: "sac",
        isOut: false,
      });
    }
  } else if (nextResultCode === "dropped_third_strike") {
    const dtsCls = classifyDroppedThirdStrikeReach(
      nextBattedDirection,
      nextResultLabel
    );
    const dtsMethod: AdvanceMethodCode =
      dtsCls.kind === "pb" ? "pb" : dtsCls.kind === "wp" ? "wp" : "error";
    if (outsBefore >= 2 && r1) {
      if (r2 && r3) {
        generated.push({
          id: crypto.randomUUID(),
          runnerName: r3.name,
          from: "3B",
          to: "HP",
          method: dtsMethod,
          isOut: false,
        });
      }
      if (r2) {
        generated.push({
          id: crypto.randomUUID(),
          runnerName: r2.name,
          from: "2B",
          to: "3B",
          method: dtsMethod,
          isOut: false,
        });
      }
      generated.push({
        id: crypto.randomUUID(),
        runnerName: r1.name,
        from: "1B",
        to: "2B",
        method: dtsMethod,
        isOut: false,
      });
    }
  } else if (nextResultCode === "single" || nextResultCode === "error") {
    const m: AdvanceMethodCode =
      nextResultCode === "error" ? "error" : "hit";
    if (r1 && r2 && r3) {
      generated.push({
        id: crypto.randomUUID(),
        runnerName: r3.name,
        from: "3B",
        to: "HP",
        method: m,
        isOut: false,
      });
    }
    if (r1 && r2) {
      generated.push({
        id: crypto.randomUUID(),
        runnerName: r2.name,
        from: "2B",
        to: "3B",
        method: m,
        isOut: false,
      });
    }
    if (r1) {
      generated.push({
        id: crypto.randomUUID(),
        runnerName: r1.name,
        from: "1B",
        to: "2B",
        method: m,
        isOut: false,
      });
    }
  } else if (
    nextResultCode === "double_play" &&
    outsBefore < 2 &&
    (r1 || r2 || r3)
  ) {
    const targetOutRunner = r1 || r2 || r3;
    const fromBase: OccupiedBaseKey = r1 ? "1B" : r2 ? "2B" : "3B";
    const toBase: OccupiedBaseKey | "HP" =
      fromBase === "1B" ? "2B" : fromBase === "2B" ? "3B" : "HP";
    if (targetOutRunner) {
      generated.push({
        id: crypto.randomUUID(),
        runnerName: targetOutRunner.name,
        from: fromBase,
        to: toBase,
        method: "fc",
        isOut: true,
      });
    }
  } else if (
    (nextResultCode === "fc" ||
      isForceOutGroundout(
        nextResultCode,
        nextBattedDirection,
        nextResultLabel
      )) &&
    (r1 || r2 || r3)
  ) {
    if (
      isForceOutGroundout(nextResultCode, nextBattedDirection, nextResultLabel)
    ) {
      if (
        (/^[1-9]-2|^[1-9]H$/i.test(nextBattedDirection) ||
          nextResultLabel.includes("本封")) &&
        r3
      ) {
        generated.push({
          id: crypto.randomUUID(),
          runnerName: r3.name,
          from: "3B",
          to: "HP",
          method: "fc",
          isOut: true,
        });
      } else if (
        (/^[1-9]-5|^[1-9]C$/i.test(nextBattedDirection) ||
          nextResultLabel.includes("三封")) &&
        r2
      ) {
        generated.push({
          id: crypto.randomUUID(),
          runnerName: r2.name,
          from: "2B",
          to: "3B",
          method: "fc",
          isOut: true,
        });
      } else if (r1) {
        generated.push({
          id: crypto.randomUUID(),
          runnerName: r1.name,
          from: "1B",
          to: "2B",
          method: "fc",
          isOut: true,
        });
      }
    } else if (nextResultCode === "fc") {
      // 野選出塁（FC6-2, FC5-2, FC4-6, FC1-5, FC6 等）: 送球先（本塁 -2 / 三塁 -5 / 二塁 -4,-6）に応じてホームに近い走者順に進塁を生成
      const fcThrowMatch =
        nextBattedDirection.match(/FC[1-9]-([1-9])/i) ||
        nextBattedDirection.match(/^[1-9]-([1-9])$/);
      const fcTarget = fcThrowMatch ? fcThrowMatch[1] : "";
      const makeForceOut = false;

      if (fcTarget === "2" && r3) {
        generated.push({
          id: crypto.randomUUID(),
          runnerName: r3.name,
          from: "3B",
          to: "HP",
          method: "fc",
          isOut: makeForceOut,
        });
        if (r2 && r1) {
          generated.push({
            id: crypto.randomUUID(),
            runnerName: r2.name,
            from: "2B",
            to: "3B",
            method: "fc",
            isOut: false,
          });
        }
        if (r1) {
          generated.push({
            id: crypto.randomUUID(),
            runnerName: r1.name,
            from: "1B",
            to: "2B",
            method: "fc",
            isOut: false,
          });
        }
      } else if (fcTarget === "5" && r2) {
        if (r3) {
          generated.push({
            id: crypto.randomUUID(),
            runnerName: r3.name,
            from: "3B",
            to: "HP",
            method: "fc",
            isOut: false,
          });
        }
        generated.push({
          id: crypto.randomUUID(),
          runnerName: r2.name,
          from: "2B",
          to: "3B",
          method: "fc",
          isOut: makeForceOut,
        });
        if (r1) {
          generated.push({
            id: crypto.randomUUID(),
            runnerName: r1.name,
            from: "1B",
            to: "2B",
            method: "fc",
            isOut: false,
          });
        }
      } else {
        if (r1 && r2 && r3) {
          generated.push({
            id: crypto.randomUUID(),
            runnerName: r3.name,
            from: "3B",
            to: "HP",
            method: "fc",
            isOut: false,
          });
        }
        if (r1 && r2) {
          generated.push({
            id: crypto.randomUUID(),
            runnerName: r2.name,
            from: "2B",
            to: "3B",
            method: "fc",
            isOut: false,
          });
        }
        if (r1) {
          generated.push({
            id: crypto.randomUUID(),
            runnerName: r1.name,
            from: "1B",
            to: "2B",
            method: "fc",
            isOut: makeForceOut,
          });
        } else if (r3 && fcTarget === "") {
          generated.push({
            id: crypto.randomUUID(),
            runnerName: r3.name,
            from: "3B",
            to: "HP",
            method: "fc",
            isOut: makeForceOut,
          });
        } else if (r2 && fcTarget === "") {
          generated.push({
            id: crypto.randomUUID(),
            runnerName: r2.name,
            from: "2B",
            to: "3B",
            method: "fc",
            isOut: makeForceOut,
          });
        }
      }
    }
  }

  const sortedGenerated = sortAdvancesClosestToHomeFirst(generated);

  const candidateAb: ScorebookV2AtBat = {
    ...prevAb,
    resultCode: nextResultCode,
    battedDirection: nextBattedDirection,
    resultLabel: nextResultLabel,
    outsInPlay: defaultPresetOuts,
    advances: sortedGenerated,
  };

  const synced = computeSyncedStatsFromAdvances(
    candidateAb,
    sortedGenerated,
    outsBefore,
    basesBefore
  );

  return {
    advances: sortedGenerated,
    outsInPlay:
      sortedGenerated.length === 0 && defaultPresetOuts > 0
        ? Math.min(Math.max(0, 3 - outsBefore), defaultPresetOuts)
        : synced.outsInPlay,
    runsInPlay: synced.runsInPlay,
    rbi: synced.rbi,
  };
}

export interface DeferredPersonalRunInfo {
  scorerAtBatId: string;
  scorerBattingOrder: number;
  scorerName: string;
  scorerResultLabel: string;
  scoredFromBase: OccupiedBaseKey;
  scoredMethod: AdvanceMethodCode;
}

/**
 * 早稲田式・成美堂式スコアブックで出塁打者マスの中央に「●（個人得点）」が書かれるケースに対応し、
 * 「この打席で出塁した走者が、同イニング後続の誰の打席で本塁生還したか」を逆引きマップとして返す
 */
export function resolveDeferredPersonalRunsMap(
  atBats: ScorebookV2AtBat[],
  snapshots: Map<string, AtBatRunnerSnapshot>
): Map<string, DeferredPersonalRunInfo> {
  const result = new Map<string, DeferredPersonalRunInfo>();
  if (atBats.length === 0) return result;

  const byInning = new Map<number, ScorebookV2AtBat[]>();
  for (const ab of atBats) {
    const arr = byInning.get(ab.inning) || [];
    arr.push(ab);
    byInning.set(ab.inning, arr);
  }

  for (const [, innList] of byInning) {
    for (let j = 1; j < innList.length; j++) {
      const scorerAb = innList[j];
      const scorerSnap = snapshots.get(scorerAb.id);
      if (!scorerSnap) continue;

      for (const pr of scorerSnap.precedingRunners) {
        if (pr.isOut || pr.finalBase !== "HP") continue;

        // j より前の同一イニング打席のうち、該当走者が出塁した直近の打席を特定
        for (let i = j - 1; i >= 0; i--) {
          const priorAb = innList[i];
          const priorSnap = snapshots.get(priorAb.id);
          if (!priorSnap) continue;
          const bSum = priorSnap.batterSummary;
          const reachedBaseSafely =
            !bSum.isOutOnBases &&
            (bSum.finalBase === "1B" ||
              bSum.finalBase === "2B" ||
              bSum.finalBase === "3B");
          if (!reachedBaseSafely) continue;

          const orderMatches =
            pr.runner.battingOrder > 0 &&
            priorAb.battingOrder === pr.runner.battingOrder;
          const nameMatches =
            pr.runner.battingOrder <= 0 &&
            Boolean(pr.runner.name) &&
            namesLikelyMatch(pr.runner.name, priorAb.batterName);

          if (orderMatches || nameMatches) {
            if (!result.has(priorAb.id)) {
              result.set(priorAb.id, {
                scorerAtBatId: scorerAb.id,
                scorerBattingOrder: scorerAb.battingOrder,
                scorerName: scorerAb.batterName || "打者",
                scorerResultLabel: scorerAb.resultLabel,
                scoredFromBase: pr.startBase,
                scoredMethod: pr.effectiveMethod,
              });
            }
            break;
          }
        }
      }
    }
  }

  return result;
}

function scoreDownstreamRunCandidate(
  ab: ScorebookV2AtBat,
  snap: AtBatRunnerSnapshot,
  pr: PrecedingRunnerSummary,
  isDeferredMarkedOrder: boolean
): { score: number; method: AdvanceMethodCode; startFrom: OccupiedBaseKey } | null {
  if (pr.isOut || pr.finalBase === "HP") return null;
  const inPlayBase: OccupiedBaseKey =
    pr.baseAtInPlay && pr.baseAtInPlay !== "HP"
      ? pr.baseAtInPlay
      : pr.startBase;

  const baseBonus =
    inPlayBase === "3B" ? 32 : inPlayBase === "2B" ? 22 : 12;
  const deferredBonus = isDeferredMarkedOrder ? 45 : 0;
  const rc = ab.resultCode;

  // 3アウト到達打席では投球間（暴投等）以外のインプレー得点は不可
  if (snap.outsAfter >= 3) {
    if (snap.outsBefore < 3 && inPlayBase === "3B") {
      return {
        score: 14 + deferredBonus,
        method: "wp",
        startFrom: pr.startBase,
      };
    }
    return null;
  }

  if (isAwardedFirstBaseResult(rc)) {
    const basesAtPlay = computeBasesAtInPlayFromAdvances(
      snap.basesBefore,
      ab.advances
    );
    const isLoaded = Boolean(
      basesAtPlay["1B"] && basesAtPlay["2B"] && basesAtPlay["3B"]
    );
    if (isLoaded && inPlayBase === "3B") {
      return {
        score: 88 + baseBonus + deferredBonus,
        method: "walk",
        startFrom: inPlayBase,
      };
    }
    if (inPlayBase === "3B") {
      return {
        score: 20 + deferredBonus,
        method: "wp",
        startFrom: pr.startBase,
      };
    }
    return null;
  }

  switch (rc) {
    case "home_run":
    case "triple":
      return {
        score: 105 + baseBonus + deferredBonus,
        method: "hit",
        startFrom: inPlayBase,
      };
    case "double":
      return {
        score: 95 + baseBonus + deferredBonus,
        method: "hit",
        startFrom: inPlayBase,
      };
    case "sac_fly":
      if (inPlayBase !== "3B") return null;
      return {
        score: 96 + baseBonus + deferredBonus,
        method: "sac",
        startFrom: inPlayBase,
      };
    case "single":
      return {
        score:
          (inPlayBase === "1B" ? 60 : 86) + baseBonus + deferredBonus,
        method: "hit",
        startFrom: inPlayBase,
      };
    case "error":
      return {
        score: 74 + baseBonus + deferredBonus,
        method: "error",
        startFrom: inPlayBase,
      };
    case "fc":
      return {
        score:
          (inPlayBase === "3B" ? 72 : 52) + baseBonus + deferredBonus,
        method: "fc",
        startFrom: inPlayBase,
      };
    case "sac_bunt":
      if (inPlayBase !== "3B") return null;
      return {
        score: 70 + baseBonus + deferredBonus,
        method: "sac",
        startFrom: inPlayBase,
      };
    case "groundout":
      if (inPlayBase === "1B") return null;
      return {
        score:
          (inPlayBase === "3B" ? 66 : 42) + baseBonus + deferredBonus,
        method: "fc",
        startFrom: inPlayBase,
      };
    case "double_play":
      if (snap.outsBefore > 0 || inPlayBase !== "3B") return null;
      return {
        score: 54 + baseBonus + deferredBonus,
        method: isAerialMultiOutAtBat(
          ab.resultCode,
          ab.battedDirection,
          ab.resultLabel
        )
          ? "sac"
          : "fc",
        startFrom: inPlayBase,
      };
    case "flyout":
      if (inPlayBase !== "3B") return null;
      return {
        score: 48 + baseBonus + deferredBonus,
        method: "sac",
        startFrom: inPlayBase,
      };
    case "dropped_third_strike": {
      if (inPlayBase !== "3B") return null;
      const dtsCls = classifyDroppedThirdStrikeReach(
        ab.battedDirection,
        ab.resultLabel
      );
      return {
        score: 36 + baseBonus + deferredBonus,
        method:
          dtsCls.kind === "pb" ? "pb" : dtsCls.kind === "wp" ? "wp" : "error",
        startFrom: pr.startBase,
      };
    }
    case "strikeout":
    case "dropped_third_strike_out":
    case "infield_fly":
      if (inPlayBase !== "3B") return null;
      return {
        score: 22 + deferredBonus,
        method: "wp",
        startFrom: pr.startBase,
      };
    default:
      return null;
  }
}

/**
 * AI解析直後のイニング打席リストに対し、以下の野球規則・早稲田式記法補正を決定論的（0ms）に適用する:
 * 1. 先頭打者の四球や無走者単打など、物理的にその打席では入り得ない「●（後続打席での個人得点マーク）」由来の
 *    過剰な runsInPlay / rbi / 幻覚 HP 進塁をクランプ・除去し、出塁走者を正しく塁上に残す
 * 2. 失策・併殺打・三振・非満塁四死球・暴投/捕逸での生還に対する打点（rbi）を公認野球規則どおり 0（満塁四死球のみ 1）に厳密補正
 * 3. クランプされた「●（個人得点）」やスコアボード確定得点（structure.innings[].runs）との差分を、
 *    実際にその走者を還した同イニング後続の適時打・犠飛・内野ゴロ・失策等の打席へ自動再配分する
 */
export function reconcileSheetRunsAndRbi(
  atBats: ScorebookV2AtBat[],
  structure?: ScorebookSheetStructure | null
): { atBats: ScorebookV2AtBat[]; changed: boolean } {
  if (atBats.length === 0) {
    return { atBats, changed: false };
  }

  const byInning = new Map<number, ScorebookV2AtBat[]>();
  for (const ab of atBats) {
    const arr = byInning.get(ab.inning) || [];
    arr.push({
      ...ab,
      advances: ab.advances.map((adv) => ({ ...adv })),
    });
    byInning.set(ab.inning, arr);
  }

  const sortedInnings = Array.from(byInning.keys()).sort((a, b) => a - b);
  let changed = false;

  for (const inn of sortedInnings) {
    const innList = byInning.get(inn) || [];
    if (innList.length === 0) continue;

    const deferredScoreOrders = new Set<number>();
    const minGuaranteedRunsByIdx: number[] = new Array(innList.length).fill(0);

    // =========================================================================
    // Pass A: 打席順に沿った物理的生還上限クランプ ＆ 早稲田式「●」混入の分離 ＆ 打点厳密化
    // =========================================================================
    for (let i = 0; i < innList.length; i++) {
      const ab = innList[i];

      // i番目開始時点の正確な塁状況・アウト数を直前までの確定済打席から取得
      let outsBefore = 0;
      let effectiveBasesBefore = createEmptyBaseMap();
      if (i > 0) {
        const prefixSnaps = simulateSheetRunners(innList.slice(0, i), structure);
        const prevSnap = prefixSnaps.get(innList[i - 1].id);
        if (prevSnap) {
          outsBefore = prevSnap.outsAfter;
          effectiveBasesBefore = prevSnap.isInningOver
            ? createEmptyBaseMap()
            : cloneBaseMap(prevSnap.basesForNextBatter);
        }
      }
      for (const adv of ab.advances) {
        if (
          adv.method === "tiebreak" &&
          !adv.isOut &&
          (adv.to === "1B" || adv.to === "2B" || adv.to === "3B") &&
          !effectiveBasesBefore[adv.to]
        ) {
          effectiveBasesBefore[adv.to] = resolveRunnerFromStructureByName(
            adv.runnerName,
            inn,
            structure
          );
        }
      }

      const appealAdj = resolveAppealOutPlayAdjustment(
        ab.resultCode,
        ab.advances,
        {
          "1B": effectiveBasesBefore["1B"]?.name || null,
          "2B": effectiveBasesBefore["2B"]?.name || null,
          "3B": effectiveBasesBefore["3B"]?.name || null,
        }
      );
      if (
        appealAdj.downgradedResultCode &&
        appealAdj.downgradedResultCode !== ab.resultCode
      ) {
        ab.resultCode = appealAdj.downgradedResultCode;
        changed = true;
      }
      if (appealAdj.hasAppealOut) {
        const appealOutCount = ab.advances.filter(
          (a) => a.isOut && a.method === "appeal_out"
        ).length;
        const hasBatAppealOut = ab.advances.some(
          (a) => a.from === "BAT" && a.isOut && a.method === "appeal_out"
        );
        const intrinsicBatOut =
          !hasBatAppealOut &&
          isIntrinsicBatterOutResult(
            ab.resultCode,
            ab.battedDirection,
            ab.resultLabel
          )
            ? 1
            : 0;
        const syncedAppealOuts = Math.min(
          Math.max(0, 3 - outsBefore),
          Math.max(ab.outsInPlay, intrinsicBatOut + appealOutCount)
        );
        if (syncedAppealOuts !== ab.outsInPlay) {
          ab.outsInPlay = syncedAppealOuts;
          ab.endingOuts = Math.min(3, outsBefore + syncedAppealOuts);
          changed = true;
        }
      }

      const occupiedBeforeCount = countOccupiedBases(effectiveBasesBefore);
      const initSafeBase = getBatterInitialSafeBase(ab, ab.outsInPlay >= 1);
      const reachablePreceding = new Set<OccupiedBaseKey>();
      for (const bKey of ["3B", "2B", "1B"] as const) {
        if (effectiveBasesBefore[bKey]) {
          reachablePreceding.add(bKey);
        }
      }

      // A-1. 物理的にあり得ない advances（後続打席での進塁線・●生還の混入）をクレンジング
      const prelimAdvances: ScorebookV2Advance[] = [];
      let advModified = false;

      for (const adv of ab.advances) {
        if (adv.method === "tiebreak" || isNoOpHoldAdvance(adv)) {
          prelimAdvances.push(adv);
          continue;
        }

        if (adv.from === "BAT") {
          if (ab.resultCode === "home_run") {
            if (adv.to !== "HP" || adv.isOut) {
              prelimAdvances.push({
                ...adv,
                to: "HP",
                method: "hit",
                isOut: false,
              });
              advModified = true;
            } else {
              prelimAdvances.push(adv);
            }
            continue;
          }

          if (initSafeBase === null) {
            // 凡退打者の安全な出塁・本塁生還は物理的に不可
            if (!adv.isOut) {
              advModified = true;
              continue;
            }
            prelimAdvances.push(adv);
            continue;
          }

          // 出塁打者（四死球・単打・二塁打・三塁打・失策・野選・振り逃げ等）
          if (!adv.isOut && adv.to === "HP") {
            const isExplicitMultiBaseError =
              (ab.resultCode === "single" ||
                ab.resultCode === "double" ||
                ab.resultCode === "triple" ||
                ab.resultCode === "error") &&
              adv.method === "error";
            if (!isExplicitMultiBaseError) {
              // スコアブック中央の「●（後続打席での個人得点）」をこの打席の BAT->HP と誤読したケース
              deferredScoreOrders.add(ab.battingOrder);
              prelimAdvances.push({
                ...adv,
                to: initSafeBase,
                method: getDefaultInPlayMethodForResult(ab.resultCode, false),
              });
              advModified = true;
              continue;
            }
          }

          if (
            !adv.isOut &&
            isAwardedFirstBaseResult(ab.resultCode) &&
            adv.to !== "1B"
          ) {
            const canAdvanceOnBallFour =
              ab.resultCode === "walk" &&
              (adv.method === "wp" ||
                adv.method === "pb" ||
                adv.method === "error" ||
                adv.method === "throw_advance");
            if (!canAdvanceOnBallFour) {
              prelimAdvances.push({
                ...adv,
                to: "1B",
                method: "walk",
              });
              advModified = true;
              continue;
            }
          }

          // 単打・失策・野選・二塁打で、後続打席での進塁線（1B->2B / 1B->3B / 2B->3B）をこの打席の BAT->2B/3B（method: "hit" 等）と誤読した場合は基本出塁塁へ戻す
          if (
            !adv.isOut &&
            !isAwardedFirstBaseResult(ab.resultCode) &&
            initSafeBase !== "HP" &&
            getBaseClosestToHomeRank(adv.to) >
              getBaseClosestToHomeRank(initSafeBase) &&
            adv.method !== "throw_advance" &&
            adv.method !== "error"
          ) {
            prelimAdvances.push({
              ...adv,
              to: initSafeBase,
              method: getDefaultInPlayMethodForResult(ab.resultCode, false),
            });
            advModified = true;
            continue;
          }

          prelimAdvances.push(adv);
          continue;
        }

        // adv.from === "1B" | "2B" | "3B"
        const occupantBefore = effectiveBasesBefore[adv.from];
        const isExplicitBatterNamedStretch =
          !isAwardedFirstBaseResult(ab.resultCode) &&
          initSafeBase === adv.from &&
          (adv.method === "throw_advance" ||
            adv.method === "error" ||
            adv.isOut) &&
          (adv.to !== "HP" || adv.isOut || adv.method === "error") &&
          Boolean(adv.runnerName.trim()) &&
          Boolean(ab.batterName.trim()) &&
          namesLikelyMatch(adv.runnerName, ab.batterName) &&
          (!occupantBefore?.name.trim() ||
            !namesLikelyMatch(adv.runnerName, occupantBefore.name));
        if (isExplicitBatterNamedStretch) {
          prelimAdvances.push(adv);
          continue;
        }

        if (reachablePreceding.has(adv.from)) {
          prelimAdvances.push(adv);
          if (
            !adv.isOut &&
            (adv.to === "1B" || adv.to === "2B" || adv.to === "3B")
          ) {
            reachablePreceding.add(adv.to);
          }
          continue;
        }

        // 該当塁に先行走者が存在しない場合
        const isSamePlayBatterStretch =
          !isAwardedFirstBaseResult(ab.resultCode) &&
          initSafeBase === adv.from &&
          (adv.method === "throw_advance" ||
            adv.method === "error" ||
            adv.isOut) &&
          (adv.to !== "HP" || adv.isOut || adv.method === "error");

        if (isSamePlayBatterStretch) {
          prelimAdvances.push(adv);
          continue;
        }

        if (occupiedBeforeCount === 0) {
          // 無走者打席での 1B/2B/3B からの移動は 100% 後続打席の進塁線・●マーク
          if (!adv.isOut && adv.to === "HP" && initSafeBase !== null) {
            deferredScoreOrders.add(ab.battingOrder);
          }
          advModified = true;
          continue;
        }

        // 他塁に先行走者がいるのに開始塁だけ誤読された本塁生還なら、最上位の占有塁へスナップ補正
        if (
          !adv.isOut &&
          adv.to === "HP" &&
          !isAwardedFirstBaseResult(ab.resultCode)
        ) {
          const fallbackBase = (["3B", "2B", "1B"] as const).find(
            (bKey) =>
              reachablePreceding.has(bKey) &&
              !prelimAdvances.some((p) => p.from === bKey)
          );
          if (fallbackBase) {
            prelimAdvances.push({
              ...adv,
              from: fallbackBase,
              runnerName:
                effectiveBasesBefore[fallbackBase]?.name || adv.runnerName,
            });
            advModified = true;
            continue;
          }
        }

        advModified = true;
      }

      // A-2. 非満塁時の四死球における不可能な押し出し生還と、3アウト成立打席での無効インプレー生還（公認野球規則 5.08(a)）を除去
      const basesAtPlay = computeBasesAtInPlayFromAdvances(
        effectiveBasesBefore,
        prelimAdvances
      );
      const isBasesLoadedAtPlay = Boolean(
        basesAtPlay["1B"] && basesAtPlay["2B"] && basesAtPlay["3B"]
      );
      const outsAfter = Math.min(3, outsBefore + Math.max(0, ab.outsInPlay));
      const isForcedRunnerBaseAtPlay = (fromBase: OccupiedBaseKey): boolean => {
        if (fromBase === "1B") return true;
        if (fromBase === "2B") return Boolean(basesAtPlay["1B"]);
        return Boolean(basesAtPlay["1B"] && basesAtPlay["2B"]);
      };
      const hasForceOutAmongInPlayRunners = prelimAdvances.some(
        (a) =>
          a.isOut &&
          a.from !== "BAT" &&
          !isPrePlayAdvanceMethod(a.method) &&
          (a.method === "fc" ||
            ((ab.resultCode === "fc" ||
              ab.resultCode === "groundout" ||
              ab.resultCode === "double_play" ||
              ab.resultCode === "triple_play") &&
              isForcedRunnerBaseAtPlay(a.from)))
      );
      const isAerialDp = isAerialMultiOutAtBat(
        ab.resultCode,
        ab.battedDirection,
        ab.resultLabel
      );
      const invalidatesInPlayRunsOnThirdOut =
        outsAfter >= 3 &&
        (ab.resultCode === "triple_play" ||
          (ab.resultCode === "double_play" && !isAerialDp) ||
          isForceOutGroundout(
            ab.resultCode,
            ab.battedDirection,
            ab.resultLabel
          ) ||
          hasForceOutAmongInPlayRunners ||
          appealAdj.cancelsThirdOutRuns ||
          (outsBefore >= 2 &&
            isIntrinsicBatterOutResult(
              ab.resultCode,
              ab.battedDirection,
              ab.resultLabel
            )));

      const cleanedAdvances = sortAdvancesClosestToHomeFirst(
        prelimAdvances.filter((adv) => {
          if (adv.method === "tiebreak" || isNoOpHoldAdvance(adv)) return true;

          if (
            invalidatesInPlayRunsOnThirdOut &&
            !adv.isOut &&
            adv.to === "HP" &&
            !isPrePlayAdvanceMethod(adv.method)
          ) {
            advModified = true;
            return false;
          }

          if (isAwardedFirstBaseResult(ab.resultCode) && adv.from !== "BAT") {
            if (
              !adv.isOut &&
              adv.to === "HP" &&
              !isPrePlayAdvanceMethod(adv.method) &&
              adv.method !== "error" &&
              adv.method !== "obstruction" &&
              !isBasesLoadedAtPlay
            ) {
              if (initSafeBase !== null) {
                deferredScoreOrders.add(ab.battingOrder);
              }
              advModified = true;
              return false;
            }
            if (
              !adv.isOut &&
              adv.method === "walk" &&
              adv.from === "2B" &&
              adv.to === "3B" &&
              !(basesAtPlay["1B"] && basesAtPlay["2B"])
            ) {
              advModified = true;
              return false;
            }
          }

          return true;
        })
      );

      // A-3. この打席で物理的に成立し得る最小得点・最大得点を算出
      const realClean = cleanedAdvances.filter(
        (a) => !isNoOpHoldAdvance(a) && a.method !== "tiebreak"
      );
      const validPrePlayHp = realClean.filter(
        (a) =>
          a.from !== "BAT" &&
          !a.isOut &&
          a.to === "HP" &&
          isPrePlayAdvanceMethod(a.method)
      ).length;
      const inPlayOccupied = countOccupiedBases(basesAtPlay);
      const inPlayRunnerOuts = realClean.filter(
        (a) =>
          a.from !== "BAT" && a.isOut && !isPrePlayAdvanceMethod(a.method)
      ).length;
      const maxInPlayRunnerHp = Math.max(0, inPlayOccupied - inPlayRunnerOuts);
      const explicitBatErrorHp = realClean.filter(
        (a) =>
          a.from === "BAT" &&
          !a.isOut &&
          a.to === "HP" &&
          a.method === "error"
      ).length;
      const explicitSafeHp = realClean.filter(
        (a) => !a.isOut && a.to === "HP"
      ).length;
      const isWalkOffFinalBottomPlay =
        structure?.isTop === false &&
        inn === sortedInnings[sortedInnings.length - 1] &&
        i === innList.length - 1 &&
        outsAfter < 3 &&
        ab.runsInPlay >= 1 &&
        ab.resultCode !== "home_run";
      const inningMeta = structure?.innings.find((m) => m.inning === inn);
      const confirmedInningRuns =
        typeof inningMeta?.runs === "number"
          ? Math.max(0, inningMeta.runs)
          : null;
      const runsScoredBeforeIdx = innList
        .slice(0, i)
        .reduce((s, x) => s + Math.max(0, x.runsInPlay), 0);

      let minRuns = 0;
      let maxRuns = 0;

      if (outsBefore >= 3) {
        minRuns = 0;
        maxRuns = 0;
      } else if (ab.resultCode === "home_run") {
        const hrRuns = Math.max(1, 1 + maxInPlayRunnerHp + validPrePlayHp);
        minRuns = hrRuns;
        maxRuns = hrRuns;
      } else if (invalidatesInPlayRunsOnThirdOut) {
        minRuns = validPrePlayHp;
        maxRuns = validPrePlayHp;
      } else if (isAwardedFirstBaseResult(ab.resultCode)) {
        const forcedHp = isBasesLoadedAtPlay ? 1 : 0;
        const explicitNonForceHp = realClean.filter(
          (a) =>
            a.from !== "BAT" &&
            !a.isOut &&
            a.to === "HP" &&
            !isPrePlayAdvanceMethod(a.method) &&
            (a.method === "error" || a.method === "obstruction")
        ).length;
        minRuns = validPrePlayHp + forcedHp;
        maxRuns = Math.min(
          occupiedBeforeCount,
          validPrePlayHp + forcedHp + explicitNonForceHp
        );
      } else if (
        ab.resultCode === "strikeout" ||
        ab.resultCode === "dropped_third_strike_out" ||
        ab.resultCode === "infield_fly" ||
        ab.resultCode === "interference_out" ||
        ab.resultCode === "other"
      ) {
        minRuns = explicitSafeHp;
        maxRuns = Math.min(occupiedBeforeCount, explicitSafeHp);
      } else if (ab.resultCode === "triple") {
        minRuns = validPrePlayHp + maxInPlayRunnerHp;
        if (isWalkOffFinalBottomPlay) {
          const walkOffAllowed =
            confirmedInningRuns !== null
              ? Math.max(1, confirmedInningRuns - runsScoredBeforeIdx)
              : Math.max(1, ab.runsInPlay);
          minRuns = Math.min(minRuns, Math.max(explicitSafeHp, walkOffAllowed));
        }
        maxRuns = validPrePlayHp + maxInPlayRunnerHp + explicitBatErrorHp;
      } else if (ab.resultCode === "double") {
        const safe3B =
          basesAtPlay["3B"] &&
          !realClean.some(
            (a) =>
              a.from === "3B" && a.isOut && !isPrePlayAdvanceMethod(a.method)
          )
            ? 1
            : 0;
        minRuns = Math.max(explicitSafeHp, validPrePlayHp + safe3B);
        if (isWalkOffFinalBottomPlay) {
          const walkOffAllowed =
            confirmedInningRuns !== null
              ? Math.max(1, confirmedInningRuns - runsScoredBeforeIdx)
              : Math.max(1, ab.runsInPlay);
          minRuns = Math.min(minRuns, Math.max(explicitSafeHp, walkOffAllowed));
        }
        maxRuns = validPrePlayHp + maxInPlayRunnerHp + explicitBatErrorHp;
      } else {
        minRuns = explicitSafeHp;
        maxRuns = validPrePlayHp + maxInPlayRunnerHp + explicitBatErrorHp;
      }

      minGuaranteedRunsByIdx[i] = minRuns;

      if (ab.runsInPlay > maxRuns && initSafeBase !== null) {
        deferredScoreOrders.add(ab.battingOrder);
      }

      const clampedRuns = Math.max(minRuns, Math.min(maxRuns, ab.runsInPlay));
      const defaultRbi = computeDefaultRbiForAtBat(
        {
          resultCode: ab.resultCode,
          battedDirection: ab.battedDirection,
          resultLabel: ab.resultLabel,
          advances: cleanedAdvances,
        },
        clampedRuns,
        effectiveBasesBefore
      );

      let nextRbi = defaultRbi;
      if (
        ab.resultCode === "error" &&
        outsBefore < 2 &&
        outsAfter < 3 &&
        Boolean(basesAtPlay["3B"]) &&
        clampedRuns >= 1 &&
        ab.rbi === 1
      ) {
        // 公認野球規則 9.04(b)(2): 無死・一死で三塁走者があり、失策がなくても本塁生還できたと記録員が判断した rbi === 1 を保持
        nextRbi = 1;
      } else if (
        clampedRuns > 0 &&
        !isZeroDefaultRbiPlay(ab) &&
        !isAwardedFirstBaseResult(ab.resultCode) &&
        ab.resultCode !== "home_run" &&
        clampedRuns === ab.runsInPlay &&
        ab.rbi >= 0 &&
        ab.rbi <= defaultRbi
      ) {
        const mentionsErrorOrBatteryMiss =
          /[Ee失]|暴投|捕逸|ボーク/.test(
            `${ab.battedDirection || ""} ${ab.resultLabel || ""}`
          ) ||
          realClean.some(
            (a) =>
              !a.isOut &&
              a.to === "HP" &&
              (a.method === "error" ||
                (a.method !== "other" && !RBI_ELIGIBLE_METHODS.has(a.method)))
          );
        nextRbi =
          ab.rbi === 0 && !mentionsErrorOrBatteryMiss ? defaultRbi : ab.rbi;
      }

      // 公認野球規則 9.08(d): 無死・一死での非バント外野飛球（ファウルフライ含む）で捕球後インプレー生還＆打点成立時は犠飛（sac_fly）へ自動昇格
      let nextResultCode = ab.resultCode;
      let nextResultLabel = ab.resultLabel;
      const inPlayRbiHpCount = realClean.filter(
        (a) =>
          a.from !== "BAT" &&
          !a.isOut &&
          a.to === "HP" &&
          !isPrePlayAdvanceMethod(a.method) &&
          (RBI_ELIGIBLE_METHODS.has(a.method) || a.method === "other")
      ).length;
      const isBuntFly = /バント|^B/i.test(
        `${ab.battedDirection || ""} ${ab.resultLabel || ""}`
      );
      if (
        ab.resultCode === "flyout" &&
        outsBefore < 2 &&
        (outsAfter < 3 || !invalidatesInPlayRunsOnThirdOut) &&
        !isBuntFly &&
        clampedRuns >= 1 &&
        nextRbi >= 1 &&
        (inPlayRbiHpCount >= 1 || validPrePlayHp === 0)
      ) {
        nextResultCode = "sac_fly";
        if (nextResultLabel && !nextResultLabel.includes("犠飛")) {
          nextResultLabel = nextResultLabel.endsWith("飛")
            ? `${nextResultLabel.slice(0, -1)}犠飛`
            : "犠飛";
        }
      }

      if (
        advModified ||
        clampedRuns !== ab.runsInPlay ||
        nextRbi !== ab.rbi ||
        nextResultCode !== ab.resultCode ||
        nextResultLabel !== ab.resultLabel
      ) {
        innList[i] = {
          ...ab,
          resultCode: nextResultCode,
          resultLabel: nextResultLabel,
          advances: cleanedAdvances,
          runsInPlay: clampedRuns,
          rbi: nextRbi,
        };
        changed = true;
      }
    }

    // =========================================================================
    // Pass B: クランプされた「●（個人得点）」や確定イニング得点との不足分を後続の適時打・失策等へ再配分
    // =========================================================================
    const meta = structure?.innings.find((m) => m.inning === inn);
    const confirmedRuns =
      typeof meta?.runs === "number" ? Math.max(0, meta.runs) : null;
    let currentInningRuns = innList.reduce(
      (sum, x) => sum + Math.max(0, x.runsInPlay),
      0
    );
    const targetRuns =
      confirmedRuns !== null
        ? confirmedRuns
        : currentInningRuns + deferredScoreOrders.size;

    let assignGuard = 0;
    while (currentInningRuns < targetRuns && assignGuard < 8) {
      assignGuard += 1;
      const snaps = simulateSheetRunners(innList, structure);
      let bestPick: {
        idx: number;
        runnerName: string;
        runnerOrder: number;
        startFrom: OccupiedBaseKey;
        method: AdvanceMethodCode;
        score: number;
      } | null = null;

      for (let j = 1; j < innList.length; j++) {
        const candAb = innList[j];
        const snap = snaps.get(candAb.id);
        if (!snap || snap.precedingRunners.length === 0) continue;

        for (const pr of snap.precedingRunners) {
          // この走者がさらに後続の打席で明示的にアウト（盗塁死・封殺等）になっていないか確認
          let explicitlyOutLater = false;
          for (let k = j + 1; k < innList.length; k++) {
            const laterSnap = snaps.get(innList[k].id);
            if (!laterSnap) continue;
            const laterPr = laterSnap.precedingRunners.find(
              (lp) =>
                (pr.runner.battingOrder > 0 &&
                  lp.runner.battingOrder === pr.runner.battingOrder) ||
                (pr.runner.battingOrder <= 0 &&
                  namesLikelyMatch(lp.runner.name, pr.runner.name))
            );
            if (laterPr && laterPr.isOut && !laterPr.isImplicit) {
              explicitlyOutLater = true;
              break;
            }
          }
          if (explicitlyOutLater) continue;

          const evalRes = scoreDownstreamRunCandidate(
            candAb,
            snap,
            pr,
            deferredScoreOrders.has(pr.runner.battingOrder)
          );
          if (!evalRes) continue;

          if (!bestPick || evalRes.score > bestPick.score) {
            bestPick = {
              idx: j,
              runnerName: pr.runner.name,
              runnerOrder: pr.runner.battingOrder,
              startFrom: evalRes.startFrom,
              method: evalRes.method,
              score: evalRes.score,
            };
          }
        }
      }

      if (!bestPick) break;

      const targetAb = innList[bestPick.idx];
      const targetSnap = snaps.get(targetAb.id);
      if (!targetSnap) break;

      const filteredExisting = targetAb.advances.filter(
        (a) =>
          !(
            !a.isOut &&
            a.from === bestPick.startFrom &&
            (!a.runnerName ||
              namesLikelyMatch(a.runnerName, bestPick.runnerName))
          )
      );
      const nextAdvances: ScorebookV2Advance[] =
        sortAdvancesClosestToHomeFirst([
          ...filteredExisting,
          {
            id: crypto.randomUUID(),
            runnerName: bestPick.runnerName,
            from: bestPick.startFrom,
            to: "HP",
            method: bestPick.method,
            isOut: false,
          },
        ]);
      const synced = computeSyncedStatsFromAdvances(
        targetAb,
        nextAdvances,
        targetSnap.outsBefore,
        targetSnap.basesBefore
      );
      const nextRunsInPlay = Math.max(targetAb.runsInPlay + 1, synced.runsInPlay);
      let promotedCode = targetAb.resultCode;
      let promotedLabel = targetAb.resultLabel;
      if (
        promotedCode === "flyout" &&
        targetSnap.outsBefore < 2 &&
        bestPick.method === "sac" &&
        !/バント|^B/i.test(
          `${targetAb.battedDirection || ""} ${targetAb.resultLabel || ""}`
        )
      ) {
        promotedCode = "sac_fly";
        if (promotedLabel && !promotedLabel.includes("犠飛")) {
          promotedLabel = promotedLabel.endsWith("飛")
            ? `${promotedLabel.slice(0, -1)}犠飛`
            : "犠飛";
        }
      }
      const nextRbi = computeDefaultRbiForAtBat(
        {
          resultCode: promotedCode,
          battedDirection: targetAb.battedDirection,
          resultLabel: promotedLabel,
          advances: nextAdvances,
        },
        nextRunsInPlay,
        targetSnap.basesBefore
      );

      innList[bestPick.idx] = {
        ...targetAb,
        resultCode: promotedCode,
        resultLabel: promotedLabel,
        advances: nextAdvances,
        runsInPlay: nextRunsInPlay,
        rbi: nextRbi,
      };
      deferredScoreOrders.delete(bestPick.runnerOrder);
      // この打席で本塁生還が確定した走者の古い進塁行が後続打席に残っていれば即座に除去
      const midPruned = pruneStaleSheetRunnerAdvances(innList, structure);
      if (midPruned.changed) {
        innList.splice(0, innList.length, ...midPruned.atBats);
      }
      currentInningRuns = innList.reduce(
        (sum, x) => sum + Math.max(0, x.runsInPlay),
        0
      );
      changed = true;
    }

    // =========================================================================
    // Pass C: スコアボード確定得点を上回る二重計上（塁上走者ありで出塁した打者自身の「●」も加算されたケース）の解消
    // =========================================================================
    if (confirmedRuns !== null && currentInningRuns > confirmedRuns) {
      for (let i = 0; i < innList.length - 1; i++) {
        if (currentInningRuns <= confirmedRuns) break;
        const ab = innList[i];
        const minReq = minGuaranteedRunsByIdx[i] ?? 0;
        if (ab.runsInPlay <= minReq) continue;

        const isOnBaseBatter =
          ab.resultCode === "single" ||
          ab.resultCode === "double" ||
          ab.resultCode === "error" ||
          ab.resultCode === "fc" ||
          ab.resultCode === "dropped_third_strike";
        const hasDownstreamScorer = innList
          .slice(i + 1)
          .some(
            (later) =>
              later.runsInPlay > 0 ||
              later.resultCode === "home_run" ||
              later.resultCode === "triple" ||
              later.resultCode === "double"
          );
        if (!isOnBaseBatter || !hasDownstreamScorer) continue;

        const excessHere = Math.min(
          ab.runsInPlay - minReq,
          currentInningRuns - confirmedRuns
        );
        if (excessHere <= 0) continue;

        const curSnaps = simulateSheetRunners(innList.slice(0, i + 1), structure);
        const curSnap = curSnaps.get(ab.id);

        const nextRuns = ab.runsInPlay - excessHere;
        const syncedManual = syncAtBatAdvancesForManualRuns(
          ab,
          nextRuns,
          curSnap
        );
        innList[i] = {
          ...ab,
          advances: syncedManual.advances,
          runsInPlay: syncedManual.runsInPlay,
          rbi: syncedManual.rbi,
        };
        currentInningRuns -= excessHere;
        changed = true;
      }
    }

    const finalInningPruned = pruneStaleSheetRunnerAdvances(innList, structure);
    if (finalInningPruned.changed) {
      innList.splice(0, innList.length, ...finalInningPruned.atBats);
      changed = true;
    }

    byInning.set(inn, innList);
  }

  if (!changed) {
    return { atBats, changed: false };
  }

  const rebuilt: ScorebookV2AtBat[] = [];
  for (const inn of sortedInnings) {
    rebuilt.push(...(byInning.get(inn) || []));
  }
  return { atBats: rebuilt, changed: true };
}

/**
 * 手動で「打席得点（runsInPlay）」を変更した際、先行走者の進塁配列（to: "HP" 等）も矛盾なく自動昇格・降格同期する
 */
export function syncAtBatAdvancesForManualRuns(
  ab: ScorebookV2AtBat,
  rawNextRuns: number,
  snapshot?: AtBatRunnerSnapshot
): Pick<ScorebookV2AtBat, "advances" | "runsInPlay" | "rbi"> {
  const nextRuns = Math.max(0, Math.min(4, rawNextRuns));
  const basesBefore = snapshot?.basesBefore ?? createEmptyBaseMap();

  if (ab.resultCode === "home_run" || !snapshot) {
    return {
      advances: ab.advances,
      runsInPlay: nextRuns,
      rbi: computeDefaultRbiForAtBat(ab, nextRuns, basesBefore),
    };
  }

  let workingAdvances = ab.advances.map((a) => ({ ...a }));
  const batterSafeHp =
    !snapshot.batterSummary.isOutOnBases &&
    snapshot.batterSummary.finalBase === "HP"
      ? 1
      : 0;
  const activeScoredRunners = snapshot.precedingRunners.filter(
    (pr) => !pr.isOut && pr.finalBase === "HP"
  );
  const currentSafeHp = activeScoredRunners.length + batterSafeHp;

  if (nextRuns > currentSafeHp) {
    let toPromote = nextRuns - currentSafeHp;
    const basesAtPlay = computeBasesAtInPlayFromAdvances(
      basesBefore,
      workingAdvances
    );
    const isLoaded = Boolean(
      basesAtPlay["1B"] && basesAtPlay["2B"] && basesAtPlay["3B"]
    );

    // ホームに近い走者順（3B ➔ 2B ➔ 1B）で本塁生還へ昇格
    for (const pr of snapshot.precedingRunners) {
      if (toPromote <= 0) break;
      if (pr.isOut || pr.finalBase === "HP") continue;
      const startFrom: OccupiedBaseKey =
        pr.baseAtInPlay && pr.baseAtInPlay !== "HP"
          ? pr.baseAtInPlay
          : pr.startBase;
      const method: AdvanceMethodCode = isAwardedFirstBaseResult(ab.resultCode)
        ? isLoaded && startFrom === "3B"
          ? "walk"
          : "wp"
        : getDefaultInPlayMethodForResult(ab.resultCode, false);

      const existingInPlayId = pr.inPlayExplicitMove?.id || null;
      workingAdvances = workingAdvances.filter((a) => {
        if (existingInPlayId && a.id === existingInPlayId) return false;
        if (
          !isPrePlayAdvanceMethod(a.method) &&
          a.method !== "tiebreak" &&
          a.from === startFrom &&
          (!a.runnerName || namesLikelyMatch(a.runnerName, pr.runner.name))
        ) {
          return false;
        }
        return true;
      });
      workingAdvances.push({
        id: existingInPlayId || crypto.randomUUID(),
        runnerName: pr.runner.name,
        from: startFrom,
        to: "HP",
        method,
        isOut: false,
      });
      toPromote -= 1;
    }
  } else if (nextRuns < currentSafeHp) {
    let toDemote = currentSafeHp - nextRuns;
    // 後方の走者順（1B ➔ 2B ➔ 3B）から本塁生還を取り下げて手前の塁へ戻す
    const scoredReversed = [...activeScoredRunners].reverse();
    const defaultSafeMethod = getDefaultInPlayMethodForResult(
      ab.resultCode,
      false
    );

    for (const pr of scoredReversed) {
      if (toDemote <= 0) break;
      const startFrom: OccupiedBaseKey =
        pr.baseAtInPlay && pr.baseAtInPlay !== "HP"
          ? pr.baseAtInPlay
          : pr.startBase;
      const stopBase: OccupiedBaseKey =
        startFrom === "3B" || startFrom === "2B" || ab.resultCode === "double"
          ? "3B"
          : "2B";

      if (pr.baseAtInPlay === "HP") {
        // 投球間（本盗・暴投等）で生還していた場合は該当 HP 行を除去
        workingAdvances = workingAdvances.filter(
          (a) =>
            !(
              !a.isOut &&
              a.to === "HP" &&
              (!a.runnerName || namesLikelyMatch(a.runnerName, pr.runner.name))
            )
        );
      } else {
        const existingInPlayId = pr.inPlayExplicitMove?.id || null;
        workingAdvances = workingAdvances.filter((a) => {
          if (existingInPlayId && a.id === existingInPlayId) return false;
          if (
            !isPrePlayAdvanceMethod(a.method) &&
            a.method !== "tiebreak" &&
            (a.from === startFrom || a.to === "HP") &&
            (!a.runnerName || namesLikelyMatch(a.runnerName, pr.runner.name))
          ) {
            return false;
          }
          return true;
        });

        const isHoldAt3B = stopBase === startFrom;
        workingAdvances.push({
          id: existingInPlayId || crypto.randomUUID(),
          runnerName: pr.runner.name,
          from: startFrom,
          to: stopBase,
          method: isHoldAt3B ? "other" : defaultSafeMethod,
          isOut: false,
        });
      }
      toDemote -= 1;
    }
  }

  const sorted = sortAdvancesClosestToHomeFirst(workingAdvances);
  return {
    advances: sorted,
    runsInPlay: nextRuns,
    rbi: computeDefaultRbiForAtBat(
      {
        resultCode: ab.resultCode,
        battedDirection: ab.battedDirection,
        resultLabel: ab.resultLabel,
        advances: sorted,
      },
      nextRuns,
      basesBefore
    ),
  };
}

/**
 * 同一イニング内で「すでに前の打席で本塁生還（HP）またはアウト退場した走者」の古い進塁行・残留マーカーや、
 * 該当塁に走者が存在しない幽霊進塁行を後続打席から決定論的にクレンジングし、得点・打点・アウト数を整合同期する。
 * （※打者一巡でその打者が再び安全に出塁した場合は新しい走者として正常に追跡を再開する）
 */
export function pruneStaleSheetRunnerAdvances(
  atBats: ScorebookV2AtBat[],
  structure?: ScorebookSheetStructure | null
): { atBats: ScorebookV2AtBat[]; changed: boolean } {
  if (atBats.length === 0) {
    return { atBats, changed: false };
  }

  const byInning = new Map<number, ScorebookV2AtBat[]>();
  for (const ab of atBats) {
    const inn = Math.max(1, ab.inning || 1);
    const arr = byInning.get(inn) || [];
    arr.push({
      ...ab,
      inning: inn,
      advances: ab.advances.map((a) => ({ ...a })),
    });
    byInning.set(inn, arr);
  }

  const sortedInnings = Array.from(byInning.keys()).sort((a, b) => a - b);
  let changed = false;

  for (const inn of sortedInnings) {
    const innList = byInning.get(inn) || [];
    if (innList.length === 0) continue;

    const retiredOrScoredOrders = new Set<number>();
    const retiredOrScoredNames = new Set<string>();

    const isRetiredOrScored = (order: number, rawName: string): boolean => {
      if (order > 0 && retiredOrScoredOrders.has(order)) {
        return true;
      }
      const clean = rawName.replace(/\s+/g, "").trim();
      if (!clean) return false;
      for (const prevName of retiredOrScoredNames) {
        if (namesLikelyMatch(clean, prevName)) {
          return true;
        }
      }
      return false;
    };

    let inningSnaps = simulateSheetRunners(innList, structure);

    for (let j = 0; j < innList.length; j++) {
      const ab = innList[j];

      if (j > 0) {
        const prevSnap = inningSnaps.get(innList[j - 1].id);
        const outsBefore =
          prevSnap && !prevSnap.isInningOver ? prevSnap.outsAfter : 0;
        if (prevSnap?.isInningOver) {
          retiredOrScoredOrders.clear();
          retiredOrScoredNames.clear();
        }
        const abSnapBefore = inningSnaps.get(ab.id);
        const validBases: BaseRunnerMap = abSnapBefore
          ? cloneBaseMap(abSnapBefore.basesBefore)
          : prevSnap && !prevSnap.isInningOver
          ? cloneBaseMap(prevSnap.basesForNextBatter)
          : createEmptyBaseMap();

        if (!abSnapBefore) {
          for (const adv of ab.advances) {
            if (
              adv.method === "tiebreak" &&
              !adv.isOut &&
              (adv.to === "1B" || adv.to === "2B" || adv.to === "3B") &&
              !validBases[adv.to]
            ) {
              validBases[adv.to] = resolveRunnerFromStructureByName(
                adv.runnerName,
                inn,
                structure
              );
            }
          }
        }
        if (Array.isArray(ab.pinchRunners)) {
          for (const prEntry of ab.pinchRunners) {
            const cleanPrName = prEntry.name.trim();
            if (!cleanPrName) continue;
            for (const prevName of Array.from(retiredOrScoredNames)) {
              if (namesLikelyMatch(prevName, cleanPrName)) {
                retiredOrScoredNames.delete(prevName);
              }
            }
          }
        }

        const activeOnBases: Array<{
          base: OccupiedBaseKey;
          runner: RunnerOnBase;
        }> = [];
        const reachableFromBases = new Set<OccupiedBaseKey>();
        for (const bKey of ["3B", "2B", "1B"] as const) {
          const r = validBases[bKey];
          if (r) {
            activeOnBases.push({ base: bKey, runner: r });
            reachableFromBases.add(bKey);
          }
        }

        const initSafeBase = getBatterInitialSafeBase(ab, ab.outsInPlay >= 1);
        const nextAdvances: ScorebookV2Advance[] = [];
        let abModified = false;
        let prunedSafeHpCount = 0;
        let prunedRunnerOutCount = 0;

        const recordPruned = (prunedAdv: ScorebookV2Advance) => {
          abModified = true;
          if (!prunedAdv.isOut && prunedAdv.to === "HP") {
            prunedSafeHpCount += 1;
          }
          if (prunedAdv.isOut && prunedAdv.from !== "BAT") {
            prunedRunnerOutCount += 1;
          }
        };

        for (const adv of ab.advances) {
          if (adv.method === "tiebreak" || adv.from === "BAT") {
            nextAdvances.push(adv);
            continue;
          }

          const fromBase = adv.from;
          const rName = adv.runnerName.trim();
          const batterTrimmed = ab.batterName.trim();
          const occupantAtFrom = validBases[fromBase];
          const isExplicitBatterNamedOnOccupiedBase =
            Boolean(occupantAtFrom) &&
            Boolean(rName) &&
            Boolean(batterTrimmed) &&
            namesLikelyMatch(rName, batterTrimmed) &&
            (!occupantAtFrom!.name.trim() ||
              !namesLikelyMatch(rName, occupantAtFrom!.name));
          const isUnnamedSecondMoveFromOccupiedHitBase =
            Boolean(occupantAtFrom) &&
            !rName &&
            adv.isOut &&
            adv.method === "out_on_base" &&
            ab.advances.some(
              (other) =>
                other.id !== adv.id &&
                !isNoOpHoldAdvance(other) &&
                other.from === fromBase &&
                !isPrePlayAdvanceMethod(other.method) &&
                other.method !== "tiebreak"
            );

          // 打者自身の同一プレー内オーバーラン・進塁（1B->2B 送球間・タッチアウト等。先行1塁走者がいた場合も打者名一致なら保護）
          const isSamePlayBatterStretch =
            !isNoOpHoldAdvance(adv) &&
            !isAwardedFirstBaseResult(ab.resultCode) &&
            initSafeBase === fromBase &&
            ((!occupantAtFrom &&
              (!rName ||
                (Boolean(batterTrimmed) &&
                  namesLikelyMatch(rName, batterTrimmed)))) ||
              isExplicitBatterNamedOnOccupiedBase ||
              isUnnamedSecondMoveFromOccupiedHitBase) &&
            (adv.method === "throw_advance" ||
              adv.method === "error" ||
              adv.isOut);
          if (isSamePlayBatterStretch) {
            if (batterTrimmed && adv.runnerName !== batterTrimmed) {
              nextAdvances.push({
                ...adv,
                runnerName: batterTrimmed,
              });
              abModified = true;
            } else {
              nextAdvances.push(adv);
            }
            continue;
          }

          // 1. 走者名が入っており、現在の塁上走者のいずれかに一致する場合
          const matchedActive = rName
            ? activeOnBases.find(
                (entry) =>
                  Boolean(entry.runner.name.trim()) &&
                  namesLikelyMatch(rName, entry.runner.name)
              )
            : undefined;

          if (matchedActive) {
            if (reachableFromBases.has(fromBase)) {
              nextAdvances.push(adv);
              if (
                !adv.isOut &&
                (adv.to === "1B" || adv.to === "2B" || adv.to === "3B")
              ) {
                reachableFromBases.add(adv.to);
              }
              continue;
            }
            // 実際の在塁位置（例: 2Bや3B）と adv.from（例: 1B）がズレている場合
            const actualBase = matchedActive.base;
            if (isNoOpHoldAdvance(adv)) {
              nextAdvances.push({
                ...adv,
                from: actualBase,
                to: actualBase,
                runnerName: matchedActive.runner.name || adv.runnerName,
              });
              abModified = true;
              continue;
            }
            if (
              adv.isOut ||
              adv.to === "HP" ||
              getBaseClosestToHomeRank(adv.to) >
                getBaseClosestToHomeRank(actualBase)
            ) {
              const normalized: ScorebookV2Advance = {
                ...adv,
                from: actualBase,
                runnerName: matchedActive.runner.name || adv.runnerName,
              };
              nextAdvances.push(normalized);
              if (
                !normalized.isOut &&
                (normalized.to === "1B" ||
                  normalized.to === "2B" ||
                  normalized.to === "3B")
              ) {
                reachableFromBases.add(normalized.to);
              }
              abModified = true;
              continue;
            }
            // 既に3Bにいるのに古い 1B->2B が残っている等の矛盾行は除去
            recordPruned(adv);
            continue;
          }

          // 2. 走者名が現在の塁上走者にも打者にも一致せず、既に本塁生還・アウト退場済みの走者である場合は確実に除去
          if (rName && (!ab.batterName.trim() || !namesLikelyMatch(rName, ab.batterName))) {
            const resolved = resolveRunnerFromStructureByName(
              rName,
              inn,
              structure
            );
            if (isRetiredOrScored(resolved.battingOrder, rName)) {
              recordPruned(adv);
              continue;
            }
          }

          // 3. 該当塁に実際に走者が到達可能であれば維持（代走等で走者名が切り替わっていれば最新走者名へ同期）
          if (reachableFromBases.has(fromBase)) {
            const occupant = validBases[fromBase];
            if (
              occupant &&
              occupant.name.trim() !== "" &&
              adv.runnerName !== occupant.name
            ) {
              nextAdvances.push({
                ...adv,
                runnerName: occupant.name,
              });
              abModified = true;
            } else {
              nextAdvances.push(adv);
            }
            if (
              !adv.isOut &&
              (adv.to === "1B" || adv.to === "2B" || adv.to === "3B")
            ) {
              reachableFromBases.add(adv.to);
            }
            continue;
          }

          // 4. 該当塁は空だが他塁に先行走者がおり、本塁生還の開始塁だけズレていた場合は最上位占有塁へスナップ
          if (
            activeOnBases.length > 0 &&
            !isNoOpHoldAdvance(adv) &&
            !adv.isOut &&
            adv.to === "HP" &&
            !isAwardedFirstBaseResult(ab.resultCode)
          ) {
            const fallbackEntry = activeOnBases.find(
              (entry) => !nextAdvances.some((na) => na.from === entry.base)
            );
            if (fallbackEntry) {
              nextAdvances.push({
                ...adv,
                from: fallbackEntry.base,
                runnerName:
                  fallbackEntry.runner.name || adv.runnerName,
              });
              abModified = true;
              continue;
            }
          }

          // それ以外の幽霊進塁・古い残留マーカーは除去
          recordPruned(adv);
        }

        if (abModified) {
          const sortedNextAdvances =
            sortAdvancesClosestToHomeFirst(nextAdvances);
          const synced = computeSyncedStatsFromAdvances(
            ab,
            sortedNextAdvances,
            outsBefore,
            validBases
          );
          const nextOutsInPlay =
            prunedRunnerOutCount > 0
              ? synced.outsInPlay
              : Math.min(
                  Math.max(0, 3 - outsBefore),
                  Math.max(ab.outsInPlay, synced.outsInPlay)
                );

          let nextRunsInPlay = ab.runsInPlay;
          let nextRbi = ab.rbi;
          const maxPossibleRunsHere =
            ab.resultCode === "home_run"
              ? 1 + activeOnBases.length
              : activeOnBases.length;

          if (prunedSafeHpCount > 0 || ab.runsInPlay > maxPossibleRunsHere) {
            const adjustedPrevRuns = Math.max(
              0,
              ab.runsInPlay - prunedSafeHpCount
            );
            const outsAfterHere = Math.min(3, outsBefore + nextOutsInPlay);
            if (
              outsAfterHere >= 3 &&
              ab.resultCode !== "home_run" &&
              isIntrinsicBatterOutResult(
                ab.resultCode,
                ab.battedDirection,
                ab.resultLabel
              ) &&
              synced.runsInPlay === 0
            ) {
              nextRunsInPlay = 0;
            } else {
              nextRunsInPlay = Math.min(
                maxPossibleRunsHere,
                Math.max(synced.runsInPlay, adjustedPrevRuns)
              );
            }
            nextRbi = computeDefaultRbiForAtBat(
              {
                resultCode: ab.resultCode,
                battedDirection: ab.battedDirection,
                resultLabel: ab.resultLabel,
                advances: sortedNextAdvances,
              },
              nextRunsInPlay,
              validBases
            );
          }

          innList[j] = {
            ...ab,
            advances: sortedNextAdvances,
            outsInPlay: nextOutsInPlay,
            runsInPlay: nextRunsInPlay,
            rbi: nextRbi,
          };
          inningSnaps = simulateSheetRunners(innList, structure);
          changed = true;
        }
      }

      const syncSnap = inningSnaps.get(innList[j].id);
      const snapOutsDelta = syncSnap
        ? Math.max(0, syncSnap.outsAfter - syncSnap.outsBefore)
        : 0;
      if (snapOutsDelta > innList[j].outsInPlay) {
        innList[j] = {
          ...innList[j],
          outsInPlay: snapOutsDelta,
        };
        inningSnaps = simulateSheetRunners(innList, structure);
        changed = true;
      }

      // j番目終了時点の生還・アウト退場走者を更新
      const curSnap = inningSnaps.get(innList[j].id);
      if (curSnap) {
        for (const pr of curSnap.precedingRunners) {
          if (pr.isOut || pr.finalBase === "HP") {
            if (pr.runner.battingOrder > 0) {
              retiredOrScoredOrders.add(pr.runner.battingOrder);
            }
            if (pr.runner.name.trim()) {
              retiredOrScoredNames.add(pr.runner.name.trim());
            }
          }
        }
        const batterIdentity = resolveBatterRunnerIdentity(
          innList[j],
          structure
        );
        const stayedOnBase =
          !curSnap.isInningOver &&
          !curSnap.batterSummary.isOutOnBases &&
          (curSnap.batterSummary.finalBase === "1B" ||
            curSnap.batterSummary.finalBase === "2B" ||
            curSnap.batterSummary.finalBase === "3B");
        if (stayedOnBase) {
          if (batterIdentity.battingOrder > 0) {
            retiredOrScoredOrders.delete(batterIdentity.battingOrder);
          }
          if (batterIdentity.name.trim()) {
            for (const prevName of Array.from(retiredOrScoredNames)) {
              if (namesLikelyMatch(prevName, batterIdentity.name)) {
                retiredOrScoredNames.delete(prevName);
              }
            }
          }
        } else {
          if (batterIdentity.battingOrder > 0) {
            retiredOrScoredOrders.add(batterIdentity.battingOrder);
          }
          if (batterIdentity.name.trim()) {
            retiredOrScoredNames.add(batterIdentity.name.trim());
          }
        }
      }
    }

    byInning.set(inn, innList);
  }

  if (!changed) {
    return { atBats, changed: false };
  }

  const rebuilt: ScorebookV2AtBat[] = [];
  for (const inn of sortedInnings) {
    rebuilt.push(...(byInning.get(inn) || []));
  }
  return { atBats: rebuilt, changed: true };
}
