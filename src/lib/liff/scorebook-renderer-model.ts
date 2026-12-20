// filepath: src/lib/liff/scorebook-renderer-model.ts
import {
  classifyAtBatResultToken,
  classifyDroppedThirdStrikeReach,
  evaluateHalfInningEarnedRunDetails,
  evaluateMatchPitcherDecisions,
  extractFieldingCreditsForAtBat,
  formatOfficialBaseballRate,
  formatOfficialEra,
  hasCompanionCaughtStealingOnSameStealAttempt,
  isAerialMultiOutAtBat,
  isMidAtBatStrikeoutChargedToPriorBatter,
  isMidAtBatWalkChargedToPriorPitcher,
  mapSnapshotAdvancesToPitchingEvents,
  normalizeRegulationInnings,
  type HalfInningAdvanceEventInput,
  type HalfInningAtBatPitchingInput,
  type MatchDefenseInningChronologyInput,
  type OfficialEarnedRunExplanation,
  type OfficialPitcherDecisionExplanation,
  type RegulationInningsCount,
} from "@/lib/liff/baseball-official-rules";
import {
  extractRelayChainFromHitDirection,
  normalizeLegacyForceOutAtBat,
  normalizeThrowChainToken,
} from "@/lib/liff/scorebook-fielding";
import {
  isPrePlayAdvanceMethod,
  simulateSheetRunners,
  type AtBatRunnerSnapshot,
  type OccupiedBaseKey,
} from "@/lib/liff/scorebook-runners";
import { resolveEffectiveBattingCycleLength } from "@/lib/liff/scorebook-validator";
import {
  isNonPitchMoundEvent,
  type AdvanceMethodCode,
  type CanonicalAtBatResult,
  type CanonicalPitchResult,
  type OfficialPitcherDecision,
  type ScorebookBatterSlot,
  type ScorebookPitcherStint,
  type ScorebookSheetStructure,
  type ScorebookSubstitution,
  type ScorebookV2AtBat,
} from "@/types/scorebook-v2";

export interface ScorebookMatchHeaderMeta {
  matchId: string;
  date: string;
  startTime?: string;
  matchTypeLabel: string;
  tournamentName?: string | null;
  venueName?: string | null;
  topTeamName: string;
  bottomTeamName: string;
  scheduledInnings: number;
  topInningScores: number[];
  bottomInningScores: number[];
  topTotalRuns: number;
  bottomTotalRuns: number;
  topTotalHits: number;
  bottomTotalHits: number;
  topTotalErrors: number;
  bottomTotalErrors: number;
  /** 試合進行中（未終了）のライブ表示か。true の場合は途中の勝敗/完投/完封自動判定や途中回「x」表記を抑止 */
  isMatchLive?: boolean;
}

export type BaseSegmentIndex = 1 | 2 | 3 | 4;

export interface CompiledDiamondSegment {
  /** 1: HP->1B, 2: 1B->2B, 3: 2B->3B, 4: 3B->HP */
  segment: BaseSegmentIndex;
  status: "safe" | "out";
  /** 打者自身の安打によって到達した区間か */
  isBatterHit: boolean;
  /** 安打時の塁打数 (1=単打, 2=二塁打, 3=三塁打, 4=本塁打, 0=安打以外) */
  hitBases: 0 | 1 | 2 | 3 | 4;
  method: AdvanceMethodCode;
  /** 後続打者の打撃・四球等で進塁した場合の打順番号（例: 3番打者で進塁 → 3 → "(3)" 表示） */
  drivingBatterOrder?: number;
  /** 投球間進塁（盗塁・暴投・捕逸・ボーク等）か */
  isPrePlay: boolean;
  /** アウト時のフォースプレイ（封殺）判定 */
  isForceOut?: boolean;
  /** 送球・守備番号チェーン（例: "6-4", "5", "1-3", "6"） */
  throwChain?: string;
  /** ダブルスチール（重盗）か */
  isDoubleSteal?: boolean;
  /** 公認野球規則 9.07(d) により、同一盗塁企画の他走者が盗塁刺となったため盗塁記録が不成立（野手選択進塁扱い）となった区間か */
  nullifiedStealByCompanionCs?: boolean;
  /** 特殊表記の上書きラベル（早見表の "(ー)" 等） */
  customLabelOverride?: string;
  /** 一気進塁（例: 2塁→本塁、1塁→3塁）で通過した中間区間か（通過矢印 ↖ / ↙ 表示判定用） */
  isPassThrough?: boolean;
  /** 早稲田式（塁線波線）モード用の代走選手名 */
  pinchRunnerName?: string;
  /** 投球間・投球外イベント時の発生タイミング（1以上＝1始まりの正式投球番号、0＝投球外［牽制・返球間等］） */
  pitchNumber?: number;
}

export interface CompiledCellSubMark {
  name: string;
  subType: "PH" | "PR" | "TR" | "DEF";
}

export interface CompiledCellBasePresence {
  "1B": boolean;
  "2B": boolean;
  "3B": boolean;
}

export interface CompiledCellSituation {
  outsBefore: number;
  outsAfter: number;
  basesBefore: CompiledCellBasePresence;
  basesAfterPlay: CompiledCellBasePresence;
  isInningOver: boolean;
  runsInPlay: number;
}

export interface CompiledScorebookCell {
  cellKey: string;
  inning: number;
  columnIndex: number;
  battingOrder: number;
  atBat: ScorebookV2AtBat | null;
  isTiebreakRunnerOnly: boolean;
  tiebreakStartBase?: OccupiedBaseKey;
  /** 打席前後のアウト数・塁上走者・得点状況スナップショット（タイムライン等で使用） */
  situation?: CompiledCellSituation;
  /** セグメント 1(HP->1B), 2(1B->2B), 3(2B->3B), 4(3B->HP) */
  segments: Record<BaseSegmentIndex, CompiledDiamondSegment | null>;
  /** このマス（打者または走者）が記録したアウト番号 (1〜3) */
  outNumber: 1 | 2 | 3 | null;
  /** 本塁生還（得点）したか */
  runScored: boolean;
  /** 非自責点（失策・捕逸・2死後失策絡み等による得点）か */
  isUnearnedRun?: boolean;
  /** 公認野球規則 9.16 に基づく自責点・非自責点の理由解説（本塁生還マスに設定） */
  earnedRunExplanation?: OfficialEarnedRunExplanation;
  /** イニング終了時点で塁上に残った残塁走者か */
  isResidual: boolean;
  residualBase?: OccupiedBaseKey;
  /** このイニングの最終打席（イニング終了斜線「／」を引くマス）か */
  isInningEndCell: boolean;
  /** この打席から相手投手が交代したか（マス上辺に投手交代赤波線を引く） */
  hasPitcherChangeBefore: boolean;
  newPitcherName?: string;
  newPitcherUniformNumber?: string;
  /** 打席途中での投手交代位置（0始まりの投球インデックス、指定時は階段状赤波線を描画） */
  pitcherChangeAtPitchIndex?: number;
  /** 打席途中の代打（規則 9.15(b)）交代直前の正式投球数 */
  midAtBatBatterSplitAfterPitch?: number;
  /** 打席途中の代打三振が前打者帰属となるか（規則 9.15(b)） */
  midAtBatStrikeoutToPriorBatter?: boolean;
  /** 打席途中の投手交代（規則 9.16(h)）交代直前の正式投球数 */
  midAtBatPitcherSplitAfterPitch?: number;
  /** 打席途中の投手交代四球が前任投手帰属となるか（規則 9.16(h)） */
  midAtBatWalkToPriorPitcher?: boolean;
  /** この打席中に盗塁が発生した投球インデックス配列（BSOの○′表記用） */
  stealPitchIndices?: number[];
  /** この打席中に盗塁・盗塁死が明示指定された1始まりの正式投球番号配列 */
  stealPitchNumbers?: number[];
  /** 代打(PH)：このマスの左境界に赤縦波線＋縦書き選手名を描画 */
  leftOutsideSub?: CompiledCellSubMark;
  /** 代走(PR/TR)・守備交代(DEF)：このマスの右内に赤縦波線＋縦書き選手名を描画 */
  rightInsideSub?: CompiledCellSubMark;
}

export interface CompiledDoublePlayLink {
  id: string;
  inning: number;
  outCellKeys: string[];
  batterCellKey: string;
  isTriplePlay: boolean;
}

export interface CompiledGridColumn {
  colKey: string;
  inning: number;
  columnIndex: number;
  totalColumnsInInning: number;
}

export interface CompiledInningSummary {
  inning: number;
  runs: number;
  hits: number;
  errors: number;
  walksHbp: number;
  leftOnBase: number;
  plateAppearances: number;
  hasData: boolean;
  /** 攻撃進行中（3アウト未到達・試合未終了）のイニングか */
  isInProgress?: boolean;
}

export interface CompiledBatterStatValues {
  plateAppearances: number;
  atBats: number;
  hits: number;
  singles: number;
  doubles: number;
  triples: number;
  homeRuns: number;
  rbi: number;
  runs: number;
  walks: number;
  intentionalWalks: number;
  hitByPitch: number;
  walksHbp: number;
  strikeouts: number;
  sacBunts: number;
  sacFlies: number;
  stolenBases: number;
  caughtStealing: number;
  leftOnBase: number;
  doublePlays: number;
  errors: number;
  assists: number;
  putouts: number;
  passedBalls: number;
  avg: string;
}

export interface CompiledBatterSubRowStats extends CompiledBatterStatValues {
  subRowIndex: 0 | 1 | 2;
  hasPlayer: boolean;
  name: string;
  uniformNumber: string;
}

export interface CompiledBatterRowStats extends CompiledBatterStatValues {
  battingOrder: number;
  slot: ScorebookBatterSlot;
  subRows: [
    CompiledBatterSubRowStats,
    CompiledBatterSubRowStats,
    CompiledBatterSubRowStats,
  ];
}

export interface CompiledPitcherRowStats {
  order: number;
  name: string;
  uniformNumber: string;
  fromInning: number;
  toInning: number;
  /** 投手再登板時の不連続イニング表示（例: "1〜2, 5〜6回"） */
  stintDisplay?: string;
  outsRecorded: number;
  ipDisplay: string;
  pitchesCount: number;
  battersFaced: number;
  hitsAllowed: number;
  homeRunsAllowed: number;
  sacBuntsAllowed: number;
  sacFliesAllowed: number;
  strikeouts: number;
  walks: number;
  intentionalWalks: number;
  hitByPitch: number;
  walksHbp: number;
  wildPitches: number;
  balks: number;
  runsAllowed: number;
  earnedRuns: number;
  eraDisplay: string;
  decision?: OfficialPitcherDecision;
  completeGame?: boolean;
  shutout?: boolean;
  isManualDecision?: boolean;
  decisionExplanation?: OfficialPitcherDecisionExplanation;
}

export interface CompiledPitcherTotals {
  outsRecorded: number;
  ipDisplay: string;
  pitchesCount: number;
  battersFaced: number;
  hitsAllowed: number;
  homeRunsAllowed: number;
  sacBuntsAllowed: number;
  sacFliesAllowed: number;
  strikeouts: number;
  walks: number;
  intentionalWalks: number;
  hitByPitch: number;
  walksHbp: number;
  wildPitches: number;
  passedBalls: number;
  balks: number;
  runsAllowed: number;
  earnedRuns: number;
  individualEarnedRunsSum?: number;
  teamShutout?: boolean;
  teamShutoutExplanation?: OfficialPitcherDecisionExplanation;
  eraRegulationInnings?: RegulationInningsCount;
  eraDisplay: string;
}

export interface ScorebookDefenseContext {
  opponentAtBats: ScorebookV2AtBat[];
  opponentStructure?: ScorebookSheetStructure | null;
  /** 試合進行中でまだ3アウト未到達のイニング番号一覧（該当回が3アウト未満の間は残塁マーク・残塁数を付与しない） */
  inProgressInnings?: ReadonlyArray<number>;
}

export interface CompiledScorebookSheetModel {
  isTop: boolean;
  battingTeamName: string;
  fieldingTeamName: string;
  columns: CompiledGridColumn[];
  batterRows: CompiledBatterRowStats[];
  cellsByKey: Record<string, CompiledScorebookCell>;
  doublePlayLinks: CompiledDoublePlayLink[];
  inningSummaries: CompiledInningSummary[];
  totals: CompiledBatterStatValues & {
    opponentErrors: number;
    opponentPassedBalls: number;
  };
  pitcherRows: CompiledPitcherRowStats[];
  pitcherTotals: CompiledPitcherTotals;
  /** 公認野球規則 9.03(c) 三者均衡（打席＋タイブレーク配置走者 ＝ 得点＋相手刺殺＋残塁）が一致しているか */
  paBalanceVerified: boolean;
}

function formatBattingAvg(hits: number, atBats: number): string {
  return formatOfficialBaseballRate(hits, atBats, ".000");
}

function isUnfinishedAtBatCode(
  rc: CanonicalAtBatResult | string | null | undefined
): boolean {
  const s = String(rc || "").trim();
  return !s || s === "other" || s === "runner_out";
}

function formatRegulationEra(
  earnedRuns: number,
  outs: number,
  regulationInnings?: number | null
): string {
  return formatOfficialEra(earnedRuns, outs, regulationInnings, "0.00");
}

function normalizeFieldingPosCode(raw: string | null | undefined): string {
  const s = (raw || "").trim().toUpperCase();
  if (!s) return "";
  if (/^[1-9]$/.test(s)) return s;
  if (
    s === "1/D" ||
    s === "1/DH" ||
    s === "P/DH" ||
    s === "P/D" ||
    s === "投/DH" ||
    s === "投/D" ||
    s === "投D" ||
    s.includes("投手兼DH")
  ) {
    return "1";
  }
  if (s === "投" || s === "P") return "1";
  if (s === "捕" || s === "C") return "2";
  if (s === "一" || s === "1B") return "3";
  if (s === "二" || s === "2B") return "4";
  if (s === "三" || s === "3B") return "5";
  if (s === "遊" || s === "SS") return "6";
  if (s === "左" || s === "LF") return "7";
  if (s === "中" || s === "CF") return "8";
  if (s === "右" || s === "RF") return "9";
  return "";
}

function countPassedBallsInAtBat(ab: ScorebookV2AtBat): number {
  const pbKeys = new Set<string>();
  let hasTerminalPb = false;
  for (const adv of ab.advances) {
    if (adv.method === "pb") {
      const pbKey =
        typeof adv.pitchNumber === "number" ? `p:${adv.pitchNumber}` : "ab";
      pbKeys.add(pbKey);
      if (adv.from === "BAT" || typeof adv.pitchNumber !== "number") {
        hasTerminalPb = true;
      }
    }
  }
  if (
    ab.resultCode === "dropped_third_strike" &&
    classifyDroppedThirdStrikeReach(ab.battedDirection, ab.resultLabel).kind ===
      "pb" &&
    !hasTerminalPb
  ) {
    pbKeys.add("dts:pb");
  }
  return pbKeys.size;
}

function baseToLevel(base: OccupiedBaseKey | "HP" | "BAT"): 0 | 1 | 2 | 3 | 4 {
  if (base === "1B") return 1;
  if (base === "2B") return 2;
  if (base === "3B") return 3;
  if (base === "HP") return 4;
  return 0;
}

function getHitBasesForResult(rc: CanonicalAtBatResult): 0 | 1 | 2 | 3 | 4 {
  if (rc === "single") return 1;
  if (rc === "double") return 2;
  if (rc === "triple") return 3;
  if (rc === "home_run") return 4;
  return 0;
}

function isOfficialAtBatResult(rc: CanonicalAtBatResult): boolean {
  if (isUnfinishedAtBatCode(rc)) return false;
  return (
    rc !== "walk" &&
    rc !== "intentional_walk" &&
    rc !== "hit_by_pitch" &&
    rc !== "interference" &&
    rc !== "sac_bunt" &&
    rc !== "sac_fly"
  );
}

function isWalkOrHbpResult(rc: CanonicalAtBatResult): boolean {
  return (
    rc === "walk" ||
    rc === "intentional_walk" ||
    rc === "hit_by_pitch"
  );
}

function isStrikeoutResult(rc: CanonicalAtBatResult): boolean {
  return (
    rc === "strikeout" ||
    rc === "dropped_third_strike_out" ||
    rc === "dropped_third_strike"
  );
}

function isIntrinsicBatterOutCode(rc: CanonicalAtBatResult): boolean {
  const s = String(rc || "").trim();
  return (
    rc === "groundout" ||
    rc === "flyout" ||
    s === "lineout" ||
    rc === "infield_fly" ||
    rc === "strikeout" ||
    rc === "dropped_third_strike_out" ||
    rc === "sac_bunt" ||
    rc === "sac_fly" ||
    rc === "double_play" ||
    rc === "triple_play" ||
    rc === "interference_out"
  );
}

function formatOutsToIp(outs: number): string {
  const full = Math.floor(outs / 3);
  const rem = outs % 3;
  return rem === 0 ? `${full}.0` : `${full}.${rem}`;
}

function makeEmptyCell(
  inning: number,
  columnIndex: number,
  battingOrder: number,
  atBat: ScorebookV2AtBat | null
): CompiledScorebookCell {
  return {
    cellKey: `${inning}-${columnIndex}-${battingOrder}`,
    inning,
    columnIndex,
    battingOrder,
    atBat,
    isTiebreakRunnerOnly: false,
    segments: { 1: null, 2: null, 3: null, 4: null },
    outNumber: null,
    runScored: false,
    isResidual: false,
    isInningEndCell: false,
    hasPitcherChangeBefore: false,
  };
}

function applyRunnerStepSegments(
  cell: CompiledScorebookCell,
  fromBase: OccupiedBaseKey | "BAT",
  toBase: OccupiedBaseKey | "HP",
  isOut: boolean,
  options: {
    isBatterHit: boolean;
    hitBases: 0 | 1 | 2 | 3 | 4;
    method: AdvanceMethodCode;
    drivingBatterOrder?: number;
    isPrePlay: boolean;
    isForceOut?: boolean;
    throwChain?: string;
    isDoubleSteal?: boolean;
    nullifiedStealByCompanionCs?: boolean;
    pitchNumber?: number;
  }
): void {
  const startLv = baseToLevel(fromBase);
  const endLv = baseToLevel(toBase);

  // 牽制死（1B→1B 等）やフライ・ライナー飛び出し帰塁アウト（1B→1B 等）は次区間（1Bなら右上seg2）にアウト表記を記録
  if (
    isOut &&
    fromBase !== "BAT" &&
    endLv === startLv &&
    startLv >= 1 &&
    startLv <= 3
  ) {
    const segIdx = (startLv + 1) as BaseSegmentIndex;
    cell.segments[segIdx] = {
      segment: segIdx,
      status: "out",
      isBatterHit: false,
      hitBases: 0,
      method: options.method,
      drivingBatterOrder: options.drivingBatterOrder,
      isPrePlay: options.isPrePlay,
      isForceOut: false,
      throwChain: options.throwChain,
      pitchNumber: options.pitchNumber,
    };
    return;
  }

  if (endLv <= startLv) return;

  const suppressBatterSamePlayDup =
    fromBase === "BAT" &&
    !isOut &&
    (options.method === "error" || options.method === "fc");

  for (let lv = startLv + 1; lv <= endLv; lv++) {
    const segIdx = lv as BaseSegmentIndex;
    const isFinalStep = lv === endLv;
    cell.segments[segIdx] = {
      segment: segIdx,
      status: isFinalStep && isOut ? "out" : "safe",
      isBatterHit: options.isBatterHit,
      hitBases: options.isBatterHit ? options.hitBases : 0,
      method: options.method,
      drivingBatterOrder: isFinalStep ? options.drivingBatterOrder : undefined,
      isPrePlay: options.isPrePlay,
      isForceOut: isFinalStep ? options.isForceOut : undefined,
      throwChain: isFinalStep ? options.throwChain : undefined,
      isDoubleSteal: isFinalStep ? options.isDoubleSteal : undefined,
      nullifiedStealByCompanionCs: isFinalStep
        ? options.nullifiedStealByCompanionCs
        : undefined,
      customLabelOverride:
        !isFinalStep || (suppressBatterSamePlayDup && segIdx === 1)
          ? ""
          : undefined,
      isPassThrough:
        !isFinalStep && !options.isBatterHit && (segIdx === 2 || segIdx === 3)
          ? true
          : undefined,
      pitchNumber: isFinalStep ? options.pitchNumber : undefined,
    };
  }
}

function inferRunnerOutThrowChain(
  ab: ScorebookV2AtBat,
  targetLv: BaseSegmentIndex,
  isForceOut: boolean,
  explicitThrowChain?: string
): string {
  const normalizedExplicit = normalizeThrowChainToken(explicitThrowChain);
  const outOnly = normalizedExplicit?.replace(/E/gi, "");
  if (outOnly && /^[1-9](?:-[1-9])*$/.test(outOnly)) {
    return outOnly;
  }

  const raw = (ab.battedDirection || "").trim();
  const digits = raw.match(/[1-9]/g) || [];
  if (digits.length === 0) return "";

  if (digits.length === 1) {
    const solo = digits[0]!;
    if (isForceOut) {
      return solo;
    }
    // 非フォースアウト（タッチアウト・飛球/ライナー帰塁アウト等）:
    // 外野手（7/8/9）単独の無補殺タッチアウト（"8TO" 等）は打球方向 "8" からの誤推論であるため自動付与しない
    if (solo === "7" || solo === "8" || solo === "9") {
      return "";
    }
    // 内野手（1〜6）単独も、明示的に "3TO"/"6TO" や「無補殺」と書かれている場合のみ採用する
    if (
      new RegExp(`^${solo}\\s*T\\.?O\\.?$`, "i").test(raw) ||
      /無補殺/.test(ab.resultLabel || "")
    ) {
      return solo;
    }
    return "";
  }

  // 外野間ギャップ表記（左中間 "7-8" / 右中間 "8-9"）は中継送球ではないため除外
  const compactChain = digits.join("-");
  if (compactChain === "7-8" || compactChain === "8-9") {
    return "";
  }

  if (isForceOut) {
    if (targetLv === 3 && digits[0] === "5") {
      return "5";
    }
    if (
      targetLv === 2 &&
      (digits[0] === "4" || digits[0] === "6") &&
      digits[1] === "3"
    ) {
      return digits[0]!;
    }
    if (digits.length >= 3) {
      return `${digits[0]}-${digits[1]}`;
    }
    return digits.slice(0, 2).join("-");
  }

  // タッチアウトで安打・外野飛球・犠飛の3連中継（例: 8-6-2 本塁タッチアウト、9-4-5 三塁タッチアウト）は全経路を保持
  if (
    digits.length >= 3 &&
    (ab.resultCode === "single" ||
      ab.resultCode === "double" ||
      ab.resultCode === "triple" ||
      ab.resultCode === "sac_fly" ||
      ab.resultCode === "flyout") &&
    /[1-6]$/.test(compactChain)
  ) {
    return compactChain;
  }

  const twoDigit = digits.slice(0, 2).join("-");
  if (!/[1-6]$/.test(twoDigit)) {
    return "";
  }
  return twoDigit;
}

function isOriginCellReachedByErrorOrUncharged(
  originCell: CompiledScorebookCell | undefined
): boolean {
  if (!originCell) return false;
  if (originCell.isTiebreakRunnerOnly) return true;
  const ab = originCell.atBat;
  const rc = ab?.resultCode;
  if (rc === "error" || rc === "interference") {
    return true;
  }
  if (rc === "dropped_third_strike") {
    const dts = classifyDroppedThirdStrikeReach(
      ab?.battedDirection,
      ab?.resultLabel
    );
    return dts.kind !== "wp";
  }
  return false;
}

/**
 * 保存済みのシート骨格＋打席配列から、早稲田・成美堂式デジタルスコアブックの全マス座標・進塁線・集計値を決定論的にコンパイルする
 */
export function compileScorebookSheetModel(
  structure: ScorebookSheetStructure,
  rawAtBats: ScorebookV2AtBat[],
  matchMeta: ScorebookMatchHeaderMeta,
  defenseContext?: ScorebookDefenseContext
): CompiledScorebookSheetModel {
  const atBats = rawAtBats.map((ab) => normalizeLegacyForceOutAtBat(ab));
  const isTop = structure.isTop;
  const battingTeamName = isTop
    ? matchMeta.topTeamName
    : matchMeta.bottomTeamName;
  const fieldingTeamName = isTop
    ? matchMeta.bottomTeamName
    : matchMeta.topTeamName;
  const inProgressInningSet = new Set<number>(
    defenseContext?.inProgressInnings ?? []
  );

  // 1. 打順行（標準紙面に合わせて最低10番まで表示、全員打ち等で11人以上なら自動拡張）を構築
  const maxOrder = Math.max(
    10,
    ...structure.batters.map((b) => b.battingOrder),
    ...atBats.map((a) => a.battingOrder || 1)
  );

  const slotMap = new Map<number, ScorebookBatterSlot>();
  for (const slot of structure.batters) {
    slotMap.set(slot.battingOrder, slot);
  }

  const normalizedSlots: ScorebookBatterSlot[] = [];
  for (let order = 1; order <= maxOrder; order++) {
    const existing = slotMap.get(order);
    if (existing) {
      normalizedSlots.push(existing);
    } else {
      const sampleAb = atBats.find((a) => a.battingOrder === order);
      normalizedSlots.push({
        battingOrder: order,
        name: sampleAb?.batterName || "",
        uniformNumber: "",
        position: "",
        playerId: sampleAb?.batterPlayerId ?? null,
        substitutions: [],
      });
    }
  }

  // 2. イニングごとに打席を割り当て、サブ列（打者一巡・折り返し時の2列目・3列目）を衝突ゼロで確定
  // 清書シート紙面は基本「9列（標準9回分）」を維持し、複数列イニングや延長戦で実使用列数が9列を超える場合のみ動的に列追加する
  const MIN_SHEET_COLUMNS = 9;
  const maxPlayedInning =
    atBats.length > 0 ? Math.max(1, ...atBats.map((a) => a.inning || 1)) : 0;
  const sideInningScores = isTop
    ? matchMeta.topInningScores
    : matchMeta.bottomInningScores;
  const maxNonZeroScoreInning = sideInningScores.reduce(
    (mx, score, idx) => (typeof score === "number" && score > 0 ? idx + 1 : mx),
    0
  );
  const maxNonZeroMetaInning = structure.innings.reduce(
    (mx, m) =>
      (m.runs ?? 0) > 0 || (m.hits ?? 0) > 0 ? Math.max(mx, m.inning) : mx,
    0
  );
  const activeMaxInning =
    atBats.length > 0
      ? Math.max(
          1,
          maxPlayedInning,
          maxNonZeroScoreInning,
          maxNonZeroMetaInning
        )
      : Math.max(1, sideInningScores.length, maxNonZeroMetaInning);

  const atBatsByInning = new Map<number, ScorebookV2AtBat[]>();
  for (const ab of atBats) {
    const inn = Math.max(1, ab.inning || 1);
    const list = atBatsByInning.get(inn) || [];
    list.push(ab);
    atBatsByInning.set(inn, list);
  }

  // 2. 走者スナップショットを先に計算し、タイブレーク配置走者の1列目枠も衝突ゼロで予約する
  const runnerSnapshots = simulateSheetRunners(atBats, structure);
  const assignedColByAtBatId = new Map<string, number>();
  const columnCountByInning = new Map<number, number>();
  let totalAllocatedCols = 0;

  for (let inn = 1; inn <= activeMaxInning; inn++) {
    const innAbs = atBatsByInning.get(inn) || [];
    let maxCol = 1;
    const usedInInning = new Set<string>();
    let runningMinCol = 1;

    if (innAbs.length > 0) {
      const firstSnap = runnerSnapshots.get(innAbs[0]!.id);
      if (firstSnap) {
        for (const bKey of ["3B", "2B", "1B"] as const) {
          const beforeRunner = firstSnap.basesBefore[bKey];
          if (
            beforeRunner &&
            beforeRunner.battingOrder >= 1 &&
            beforeRunner.battingOrder <= maxOrder
          ) {
            usedInInning.add(`1-${beforeRunner.battingOrder}`);
          }
        }
      }
    }

    for (const ab of innAbs) {
      let col = Math.max(runningMinCol, ab.columnIndex || 1);
      while (usedInInning.has(`${col}-${ab.battingOrder}`)) {
        col += 1;
      }
      runningMinCol = col;
      usedInInning.add(`${col}-${ab.battingOrder}`);
      assignedColByAtBatId.set(ab.id, col);
      if (col > maxCol) maxCol = col;
    }

    columnCountByInning.set(inn, maxCol);
    totalAllocatedCols += maxCol;
  }

  let maxInning = activeMaxInning;
  while (totalAllocatedCols < MIN_SHEET_COLUMNS) {
    maxInning += 1;
    columnCountByInning.set(maxInning, 1);
    totalAllocatedCols += 1;
  }

  const columns: CompiledGridColumn[] = [];
  for (let inn = 1; inn <= maxInning; inn++) {
    const totalCols = columnCountByInning.get(inn) || 1;
    for (let cIdx = 1; cIdx <= totalCols; cIdx++) {
      columns.push({
        colKey: `${inn}-${cIdx}`,
        inning: inn,
        columnIndex: cIdx,
        totalColumnsInInning: totalCols,
      });
    }
  }

  // 3. 各打席・先行走者マスの進塁セグメント・得点・アウト・残塁を紐づけ
  const cellsByKey: Record<string, CompiledScorebookCell> = {};

  const normalizeBatterIdentity = (
    playerId: string | null | undefined,
    name: string | null | undefined
  ): string | null => {
    if (playerId && playerId.trim()) return `id:${playerId.trim()}`;
    const clean = (name || "").replace(/\s+/g, "");
    return clean ? `name:${clean}` : null;
  };

  const makeEmptyStatValues = (): CompiledBatterStatValues => ({
    plateAppearances: 0,
    atBats: 0,
    hits: 0,
    singles: 0,
    doubles: 0,
    triples: 0,
    homeRuns: 0,
    rbi: 0,
    runs: 0,
    walks: 0,
    intentionalWalks: 0,
    hitByPitch: 0,
    walksHbp: 0,
    strikeouts: 0,
    sacBunts: 0,
    sacFlies: 0,
    stolenBases: 0,
    caughtStealing: 0,
    leftOnBase: 0,
    doublePlays: 0,
    errors: 0,
    assists: 0,
    putouts: 0,
    passedBalls: 0,
    avg: ".000",
  });

  interface SlotParticipantMeta {
    subRowIndex: 0 | 1 | 2;
    playerId: string | null;
    cleanName: string;
    inningEntered: number;
    enteredFromBatterOrder?: number | null;
    enteredColumnIndex?: number;
    enteredAtBatId?: string;
    subType: "STARTER" | "PH" | "PR" | "TR" | "DEF";
    position: string;
  }

  const slotParticipantsMap = new Map<number, SlotParticipantMeta[]>();

  // 打順別＋3段サブ行別集計アキュムレータ
  const batterStatsMap = new Map<number, CompiledBatterRowStats>();
  for (const slot of normalizedSlots) {
    const starterName = slot.name.trim();
    const starterNum = slot.uniformNumber.trim();
    const subRows: [
      CompiledBatterSubRowStats,
      CompiledBatterSubRowStats,
      CompiledBatterSubRowStats,
    ] = [
      {
        ...makeEmptyStatValues(),
        subRowIndex: 0,
        hasPlayer: Boolean(starterName),
        name: starterName,
        uniformNumber: starterNum,
      },
      {
        ...makeEmptyStatValues(),
        subRowIndex: 1,
        hasPlayer: false,
        name: "",
        uniformNumber: "",
      },
      {
        ...makeEmptyStatValues(),
        subRowIndex: 2,
        hasPlayer: false,
        name: "",
        uniformNumber: "",
      },
    ];

    const participants: SlotParticipantMeta[] = [
      {
        subRowIndex: 0,
        playerId: slot.playerId || null,
        cleanName: starterName.replace(/\s+/g, ""),
        inningEntered: 1,
        subType: "STARTER",
        position: normalizeFieldingPosCode(slot.position),
      },
    ];

    let activeRowIdx: 0 | 1 | 2 = 0;
    let activePlayerId = slot.playerId || null;
    let activeCleanName = starterName.replace(/\s+/g, "");

    for (const sub of slot.substitutions) {
      if (sub.subType === "TR") {
        continue;
      }
      const cleanSubName = sub.name.replace(/\s+/g, "");
      const cleanSubPos = sub.position.trim();
      const cleanSubNum = sub.uniformNumber.trim();
      if (!cleanSubName && !cleanSubPos && !cleanSubNum) {
        continue;
      }

      const isSamePlayer =
        (Boolean(sub.playerId) &&
          Boolean(activePlayerId) &&
          sub.playerId === activePlayerId) ||
        ((!sub.playerId || !activePlayerId) &&
          cleanSubName !== "" &&
          activeCleanName !== "" &&
          cleanSubName === activeCleanName) ||
        (cleanSubName === "" && sub.subType === "DEF");

      if (isSamePlayer) {
        const normPos = normalizeFieldingPosCode(cleanSubPos);
        if (normPos) {
          participants.push({
            subRowIndex: activeRowIdx,
            playerId: sub.playerId || activePlayerId,
            cleanName: cleanSubName || activeCleanName,
            inningEntered: sub.inningEntered || 1,
            enteredFromBatterOrder: sub.enteredFromBatterOrder ?? null,
            enteredColumnIndex: sub.enteredColumnIndex,
            enteredAtBatId: sub.enteredAtBatId,
            subType: sub.subType,
            position: normPos,
          });
        }
        if (cleanSubNum && !subRows[activeRowIdx].uniformNumber) {
          subRows[activeRowIdx].uniformNumber = cleanSubNum;
        }
        continue;
      }

      // 学童・特別ルールのリエントリー（A → B → A）時は既存 subRowIndex を再利用して空の重複行を防ぐ
      const reenteredParticipant = participants.find(
        (pt) =>
          (Boolean(sub.playerId) &&
            Boolean(pt.playerId) &&
            sub.playerId === pt.playerId) ||
          ((!sub.playerId || !pt.playerId) &&
            cleanSubName !== "" &&
            pt.cleanName !== "" &&
            cleanSubName === pt.cleanName)
      );

      if (reenteredParticipant) {
        activeRowIdx = reenteredParticipant.subRowIndex;
        activePlayerId = sub.playerId || reenteredParticipant.playerId;
        activeCleanName = cleanSubName || reenteredParticipant.cleanName;
        if (cleanSubNum && !subRows[activeRowIdx].uniformNumber) {
          subRows[activeRowIdx].uniformNumber = cleanSubNum;
        }
        participants.push({
          subRowIndex: activeRowIdx,
          playerId: activePlayerId,
          cleanName: activeCleanName,
          inningEntered: sub.inningEntered || 1,
          enteredFromBatterOrder: sub.enteredFromBatterOrder ?? null,
          enteredColumnIndex: sub.enteredColumnIndex,
          enteredAtBatId: sub.enteredAtBatId,
          subType: sub.subType,
          position: normalizeFieldingPosCode(cleanSubPos),
        });
        continue;
      }

      if (activeRowIdx < 2) {
        activeRowIdx = (activeRowIdx + 1) as 1 | 2;
        subRows[activeRowIdx].hasPlayer = true;
        subRows[activeRowIdx].name = sub.name.trim();
        subRows[activeRowIdx].uniformNumber = cleanSubNum;
      } else {
        subRows[2].hasPlayer = true;
        subRows[2].name = subRows[2].name
          ? `${subRows[2].name}/${sub.name.trim()}`
          : sub.name.trim();
        subRows[2].uniformNumber = cleanSubNum || subRows[2].uniformNumber;
      }

      activePlayerId = sub.playerId || null;
      activeCleanName = cleanSubName;

      participants.push({
        subRowIndex: activeRowIdx,
        playerId: activePlayerId,
        cleanName: activeCleanName,
        inningEntered: sub.inningEntered || 1,
        enteredFromBatterOrder: sub.enteredFromBatterOrder ?? null,
        enteredColumnIndex: sub.enteredColumnIndex,
        enteredAtBatId: sub.enteredAtBatId,
        subType: sub.subType,
        position: normalizeFieldingPosCode(cleanSubPos),
      });
    }

    slotParticipantsMap.set(slot.battingOrder, participants);
    batterStatsMap.set(slot.battingOrder, {
      battingOrder: slot.battingOrder,
      slot,
      ...makeEmptyStatValues(),
      subRows,
    });
  }

  const resolveSubRowIdxForPlayer = (
    order: number,
    playerId: string | null | undefined,
    name: string | null | undefined,
    inning: number
  ): 0 | 1 | 2 => {
    const participants = slotParticipantsMap.get(order);
    if (!participants || participants.length <= 1) return 0;

    const cleanTarget = (name || "").replace(/\s+/g, "");
    if (playerId && playerId.trim()) {
      const byId = participants.find((p) => p.playerId === playerId.trim());
      if (byId) return byId.subRowIndex;
    }
    if (cleanTarget) {
      const byName = participants.find(
        (p) => p.cleanName !== "" && p.cleanName === cleanTarget
      );
      if (byName) return byName.subRowIndex;
    }

    let fallbackIdx: 0 | 1 | 2 = 0;
    for (const p of participants) {
      if (p.subType === "TR") continue;
      if (p.inningEntered <= inning) {
        fallbackIdx = p.subRowIndex;
      }
    }
    return fallbackIdx;
  };

  const applyStatMutation = (
    order: number,
    subIdx: 0 | 1 | 2,
    mutator: (target: CompiledBatterStatValues) => void
  ) => {
    const row = batterStatsMap.get(order);
    if (!row) return;
    mutator(row);
    const subRow = row.subRows[subIdx];
    subRow.hasPlayer = true;
    mutator(subRow);
  };

  const addRunToRunner = (
    order: number,
    playerId: string | null | undefined,
    name: string | null | undefined,
    inning: number
  ) => {
    if (order <= 0) return;
    const subIdx = resolveSubRowIdxForPlayer(order, playerId, name, inning);
    applyStatMutation(order, subIdx, (t) => {
      t.runs += 1;
    });
  };

  const addStealToRunner = (
    order: number,
    playerId: string | null | undefined,
    name: string | null | undefined,
    inning: number
  ) => {
    if (order <= 0) return;
    const subIdx = resolveSubRowIdxForPlayer(order, playerId, name, inning);
    applyStatMutation(order, subIdx, (t) => {
      t.stolenBases += 1;
    });
  };

  const addCaughtStealingToRunner = (
    order: number,
    playerId: string | null | undefined,
    name: string | null | undefined,
    inning: number
  ) => {
    if (order <= 0) return;
    const subIdx = resolveSubRowIdxForPlayer(order, playerId, name, inning);
    applyStatMutation(order, subIdx, (t) => {
      t.caughtStealing += 1;
    });
  };

  let totalTiebreakPlacedRunners = 0;
  let totalOpponentPassedBalls = 0;
  let unslottedSb = 0;
  let unslottedCs = 0;

  let prevPitcherKey: string | null = null;
  const doublePlayLinks: CompiledDoublePlayLink[] = [];
  const prOriginCellByAtBatAndOrder = new Map<string, string>();
  const prOriginCellByInningAndOrder = new Map<string, string>();
  const explicitPinchRunnerRecords: Array<{
    cellKey: string;
    battingOrder: number;
    name: string;
    playerId: string | null;
    subType: "PR" | "TR";
  }> = [];
  const inningSummaries: CompiledInningSummary[] = [];

  for (let inn = 1; inn <= maxInning; inn++) {
    const innAbs = atBatsByInning.get(inn) || [];
    const innMeta = structure.innings.find((m) => m.inning === inn);

    if (innAbs.length === 0) {
      const fallbackScore = isTop
        ? matchMeta.topInningScores[inn - 1]
        : matchMeta.bottomInningScores[inn - 1];
      const hasNonZeroMeta = Boolean(
        innMeta && ((innMeta.runs ?? 0) > 0 || (innMeta.hits ?? 0) > 0)
      );
      const hasData =
        (typeof fallbackScore === "number" && fallbackScore >= 0) ||
        inn <= maxPlayedInning ||
        hasNonZeroMeta;
      inningSummaries.push({
        inning: inn,
        runs:
          innMeta?.runs ??
          (typeof fallbackScore === "number" && fallbackScore >= 0
            ? fallbackScore
            : 0),
        hits: innMeta?.hits ?? 0,
        errors: 0,
        walksHbp: 0,
        leftOnBase: 0,
        plateAppearances: 0,
        hasData,
        ...(hasData && inProgressInningSet.has(inn)
          ? { isInProgress: true }
          : {}),
      });
      continue;
    }

    let originByBase: Record<OccupiedBaseKey, string | null> = {
      "1B": null,
      "2B": null,
      "3B": null,
    };
    let outsTracker = 0;
    const assignedOutCellKeysInInning = new Set<string>();
    const countedTiebreakStartBases = new Set<OccupiedBaseKey>();
    let inningLobAndSummaryRecorded = false;
    let virtualErrorSavedOuts = 0;
    let innRuns = 0;
    let innHits = 0;
    let innErrors = 0;
    let innWalksHbp = 0;
    let innPa = 0;

    // このイニングの1列目で実際に打席に入る打順集合（タイブレーク走者専用マスの安全判定用）
    const col1BatterOrders = new Set<number>(
      innAbs
        .filter((a) => (assignedColByAtBatId.get(a.id) || 1) === 1)
        .map((a) => a.battingOrder)
    );

    for (let idx = 0; idx < innAbs.length; idx++) {
      const ab = innAbs[idx];
      const col = assignedColByAtBatId.get(ab.id) || 1;
      const cellKey = `${inn}-${col}-${ab.battingOrder}`;
      const cell = makeEmptyCell(inn, col, ab.battingOrder, ab);
      cellsByKey[cellKey] = cell;

      // 投手交代検出（背番号も structure.pitchers から照合・初回先頭打者の打席途中交代にも対応）
      const curPitcherKey = (
        ab.pitcherPlayerId ||
        ab.pitcherName ||
        ""
      ).trim();
      const hasMidAtBatPitcherChange = Boolean(
        ab.midAtBatPriorPitcher &&
          (ab.midAtBatPriorPitcher.playerId ||
            ab.midAtBatPriorPitcher.name.trim())
      );
      if (curPitcherKey || hasMidAtBatPitcherChange) {
        if (
          (prevPitcherKey !== null && prevPitcherKey !== curPitcherKey) ||
          hasMidAtBatPitcherChange
        ) {
          cell.hasPitcherChangeBefore = true;
          if (hasMidAtBatPitcherChange && ab.midAtBatPriorPitcher) {
            const priorPitches =
              typeof ab.midAtBatPriorPitcher.pitchesThrownInAtBat ===
                "number" && ab.midAtBatPriorPitcher.pitchesThrownInAtBat >= 0
                ? ab.midAtBatPriorPitcher.pitchesThrownInAtBat
                : Math.max(
                    0,
                    (ab.midAtBatPriorPitcher.ballsBeforeChange || 0) +
                      (ab.midAtBatPriorPitcher.strikesBeforeChange || 0)
                  );
            cell.pitcherChangeAtPitchIndex = priorPitches;
            cell.midAtBatPitcherSplitAfterPitch = priorPitches;
            cell.midAtBatWalkToPriorPitcher =
              isMidAtBatWalkChargedToPriorPitcher(
                ab.midAtBatPriorPitcher,
                ab.resultCode === "walk" || ab.resultCode === "intentional_walk"
              );
          }
          const matchedPitcher = structure.pitchers.find(
            (st) =>
              (ab.pitcherPlayerId &&
                st.playerId &&
                st.playerId === ab.pitcherPlayerId) ||
              (ab.pitcherName &&
                st.name.replace(/\s+/g, "") ===
                  ab.pitcherName.replace(/\s+/g, ""))
          );
          const rawAbPitcherName = (ab.pitcherName || "").trim();
          const hasRealAbName =
            Boolean(rawAbPitcherName) &&
            rawAbPitcherName !== "相手投手" &&
            rawAbPitcherName !== "投手";
          cell.newPitcherName = hasRealAbName
            ? rawAbPitcherName
            : matchedPitcher?.name || rawAbPitcherName || undefined;
          if (matchedPitcher?.uniformNumber) {
            cell.newPitcherUniformNumber = matchedPitcher.uniformNumber;
          }
        }
        if (curPitcherKey) {
          prevPitcherKey = curPitcherKey;
        }
      }

      // 打者個人成績の加算（走塁死による打席途中断 other / runner_out は打席・打数に含めない）
      if (!isUnfinishedAtBatCode(ab.resultCode)) {
        innPa += 1;
        const hb = getHitBasesForResult(ab.resultCode);
        if (hb > 0) {
          innHits += 1;
        }
        if (isWalkOrHbpResult(ab.resultCode)) {
          innWalksHbp += 1;
        }
        const clsAb = classifyAtBatResultToken(ab.resultCode, ab);
        // 公認野球規則 9.15(b): 2ストライク後に代打が出場して三振した場合、打席・打数・三振は前打者に記録
        const hasMidAtBatBatterChange = Boolean(
          ab.midAtBatPriorBatter &&
            (ab.midAtBatPriorBatter.name.trim() ||
              ab.midAtBatPriorBatter.playerId)
        );
        const chargeSoToPriorBatter = isMidAtBatStrikeoutChargedToPriorBatter(
          ab.midAtBatPriorBatter,
          isStrikeoutResult(ab.resultCode)
        );
        if (hasMidAtBatBatterChange && ab.midAtBatPriorBatter) {
          cell.midAtBatBatterSplitAfterPitch = Math.max(
            0,
            (ab.midAtBatPriorBatter.ballsBeforeSub || 0) +
              (ab.midAtBatPriorBatter.strikesBeforeSub || 0)
          );
          cell.midAtBatStrikeoutToPriorBatter = chargeSoToPriorBatter;
        }
        const batterSubIdx =
          chargeSoToPriorBatter && ab.midAtBatPriorBatter
            ? resolveSubRowIdxForPlayer(
                ab.battingOrder,
                ab.midAtBatPriorBatter.playerId,
                ab.midAtBatPriorBatter.name,
                inn
              )
            : resolveSubRowIdxForPlayer(
                ab.battingOrder,
                ab.batterPlayerId,
                ab.batterName,
                inn
              );
        applyStatMutation(ab.battingOrder, batterSubIdx, (t) => {
          t.plateAppearances += 1;
          if (isOfficialAtBatResult(ab.resultCode)) {
            t.atBats += 1;
          }
          if (hb === 1) {
            t.hits += 1;
            t.singles += 1;
          } else if (hb === 2) {
            t.hits += 1;
            t.doubles += 1;
          } else if (hb === 3) {
            t.hits += 1;
            t.triples += 1;
          } else if (hb === 4) {
            t.hits += 1;
            t.homeRuns += 1;
          }
          t.rbi += Math.max(0, ab.rbi || 0);
          if (
            ab.resultCode === "walk" ||
            ab.resultCode === "intentional_walk"
          ) {
            t.walks += 1;
            t.walksHbp += 1;
            if (ab.resultCode === "intentional_walk") {
              t.intentionalWalks += 1;
            }
          } else if (ab.resultCode === "hit_by_pitch") {
            t.hitByPitch += 1;
            t.walksHbp += 1;
          }
          if (isStrikeoutResult(ab.resultCode)) {
            t.strikeouts += 1;
          }
          if (ab.resultCode === "sac_bunt") {
            t.sacBunts += 1;
          } else if (ab.resultCode === "sac_fly") {
            t.sacFlies += 1;
          }
          // 公認野球規則 9.02(a)(16): 併殺打はゴロ併殺のみ計上（飛球・ライナー・三振併殺を除外）
          if (clsAb.isGroundedIntoDoublePlay) {
            t.doublePlays += 1;
          }
        });
      }

      // 相手チーム失策数（打撃妨害失策を含み、1悪送球での複数走者進塁は1失策に集約、WP/PB振り逃げは0失策）
      const playErrCredits = extractFieldingCreditsForAtBat(ab);
      innErrors += playErrCredits.teamErrorCount;
      totalOpponentPassedBalls += countPassedBallsInAtBat(ab);

      const snap = runnerSnapshots.get(ab.id);
      if (!snap) {
        if (ab.resultCode === "error") {
          virtualErrorSavedOuts += 1;
        } else if (ab.resultCode === "dropped_third_strike") {
          const dts = classifyDroppedThirdStrikeReach(
            ab.battedDirection,
            ab.resultLabel
          );
          if (dts.kind !== "wp") {
            virtualErrorSavedOuts += 1;
          }
        }
        continue;
      }

      const errorSavedOutThisPlay = !snap.batterSummary.isOutOnBases
        ? ab.resultCode === "error"
          ? 1
          : ab.resultCode === "dropped_third_strike" &&
            classifyDroppedThirdStrikeReach(ab.battedDirection, ab.resultLabel)
              .kind !== "wp"
          ? 1
          : 0
        : 0;

      const innRunsBeforePlay = innRuns;
      if (idx === 0 && outsTracker === 0 && snap.outsBefore > 0) {
        outsTracker = Math.min(2, snap.outsBefore);
      }

      // タイブレーク等で打席開始前にベースへ配置された先行走者の起点マスを確保
      for (const bKey of ["3B", "2B", "1B"] as const) {
        const beforeRunner = snap.basesBefore[bKey];
        if (beforeRunner && !originByBase[bKey]) {
          if (!countedTiebreakStartBases.has(bKey)) {
            countedTiebreakStartBases.add(bKey);
            totalTiebreakPlacedRunners += 1;
          }
          const rOrder = beforeRunner.battingOrder;
          if (rOrder >= 1 && rOrder <= maxOrder && !col1BatterOrders.has(rOrder)) {
            const tbKey = `${inn}-1-${rOrder}`;
            if (!cellsByKey[tbKey]) {
              const tbCell = makeEmptyCell(inn, 1, rOrder, null);
              tbCell.isTiebreakRunnerOnly = true;
              tbCell.tiebreakStartBase = bKey;
              tbCell.situation = {
                outsBefore: 0,
                outsAfter: 0,
                basesBefore: { "1B": false, "2B": false, "3B": false },
                basesAfterPlay: {
                  "1B": Boolean(snap.basesBefore["1B"]),
                  "2B": Boolean(snap.basesBefore["2B"]),
                  "3B": Boolean(snap.basesBefore["3B"]),
                },
                isInningOver: false,
                runsInPlay: 0,
              };
              applyRunnerStepSegments(tbCell, "BAT", bKey, false, {
                isBatterHit: false,
                hitBases: 0,
                method: "tiebreak",
                isPrePlay: true,
              });
              cellsByKey[tbKey] = tbCell;
            }
            originByBase[bKey] = tbKey;
          }
        }
      }

      // 代走・臨時代走の起点マス（出塁したマス）を記録
      if (Array.isArray(ab.pinchRunners)) {
        for (const prEntry of ab.pinchRunners) {
          const originKey = originByBase[prEntry.base];
          const resolvedOrder =
            prEntry.battingOrder > 0
              ? prEntry.battingOrder
              : originKey
              ? cellsByKey[originKey]?.battingOrder || 0
              : 0;
          const resolvedKey =
            originKey ||
            (resolvedOrder > 0 ? `${inn}-${col}-${resolvedOrder}` : null);
          if (resolvedKey && resolvedOrder > 0) {
            prOriginCellByAtBatAndOrder.set(
              `${ab.id}:${resolvedOrder}`,
              resolvedKey
            );
            prOriginCellByInningAndOrder.set(
              `${inn}:${resolvedOrder}`,
              resolvedKey
            );
            if (prEntry.name.trim()) {
              explicitPinchRunnerRecords.push({
                cellKey: resolvedKey,
                battingOrder: resolvedOrder,
                name: prEntry.name.trim(),
                playerId: prEntry.playerId ?? null,
                subType: prEntry.subType,
              });
              const prTargetCell = cellsByKey[resolvedKey];
              const prLv = baseToLevel(prEntry.base);
              if (prTargetCell && prLv >= 1 && prLv <= 3) {
                const seg = prTargetCell.segments[prLv as BaseSegmentIndex];
                if (seg) {
                  seg.pinchRunnerName = prEntry.name.trim();
                }
              }
            }
          }
        }
      }

      const playOutCellKeys: string[] = [];
      const recordPlayOutCell = (outKey: string) => {
        if (!playOutCellKeys.includes(outKey)) {
          playOutCellKeys.push(outKey);
        }
      };

      const assignInningOutOrdinal = (
        targetCell?: CompiledScorebookCell,
        recordForPlayLink = false
      ): 1 | 2 | 3 | null => {
        if (targetCell) {
          if (assignedOutCellKeysInInning.has(targetCell.cellKey)) {
            if (recordForPlayLink && targetCell.outNumber) {
              recordPlayOutCell(targetCell.cellKey);
            }
            return targetCell.outNumber;
          }
          if (outsTracker >= 3) {
            return null;
          }
          outsTracker += 1;
          const ord = outsTracker as 1 | 2 | 3;
          targetCell.outNumber = ord;
          assignedOutCellKeysInInning.add(targetCell.cellKey);
          if (recordForPlayLink) {
            recordPlayOutCell(targetCell.cellKey);
          }
          return ord;
        }

        if (outsTracker >= 3) {
          return null;
        }
        outsTracker += 1;
        return outsTracker as 1 | 2 | 3;
      };

      // 同一打席中の有効盗塁数（重盗時に盗塁死を伴うものは規則 9.07(d) により除外）および発生球数タイミングの抽出
      let stealRunnersInAtBat = 0;
      const explicitStealPitchNums: number[] = [];
      let hasExplicitNonPitchSteal = false;
      for (const pr of snap.precedingRunners) {
        if (
          pr.prePlayMoves.some(
            (pm) =>
              !pm.isOut &&
              pm.method === "steal" &&
              !hasCompanionCaughtStealingOnSameStealAttempt(pm, ab.advances)
          )
        ) {
          stealRunnersInAtBat += 1;
        }
        for (const pm of pr.prePlayMoves) {
          if (pm.method === "steal" || pm.method === "caught_stealing") {
            if (typeof pm.pitchNumber === "number" && pm.pitchNumber >= 1) {
              explicitStealPitchNums.push(pm.pitchNumber);
            } else if (pm.pitchNumber === 0) {
              hasExplicitNonPitchSteal = true;
            }
          }
        }
      }
      const visiblePitches = ab.pitches.filter(
        (p) => p !== "in_play" && p !== "hit" && p !== "hbp"
      );
      if (explicitStealPitchNums.length > 0) {
        const uniqueNums = Array.from(new Set(explicitStealPitchNums)).sort(
          (a, b) => a - b
        );
        cell.stealPitchNumbers = uniqueNums;
        if (visiblePitches.length > 0) {
          const matchedIndices: number[] = [];
          let formalSeq = 0;
          visiblePitches.forEach((p, vIdx) => {
            if (!isNonPitchMoundEvent(p)) {
              formalSeq += 1;
              if (uniqueNums.includes(formalSeq)) {
                matchedIndices.push(vIdx);
              }
            }
          });
          if (matchedIndices.length > 0) {
            cell.stealPitchIndices = matchedIndices;
          }
        }
      } else if (stealRunnersInAtBat > 0 && !hasExplicitNonPitchSteal) {
        if (visiblePitches.length > 0) {
          cell.stealPitchIndices = [0];
        }
      }

      // A) 投球間（盗塁・暴投・捕逸・牽制死・盗塁死）の反映
      for (const pr of snap.precedingRunners) {
        const originKey = originByBase[pr.startBase];
        const originCell = originKey ? cellsByKey[originKey] : undefined;

        for (const pm of pr.prePlayMoves) {
          const isPrePlayNullifiedSteal =
            !pm.isOut &&
            pm.method === "steal" &&
            hasCompanionCaughtStealingOnSameStealAttempt(pm, ab.advances);
          if (!pm.isOut && pm.method === "steal" && !isPrePlayNullifiedSteal) {
            if (pr.runner.battingOrder > 0) {
              addStealToRunner(
                pr.runner.battingOrder,
                pr.runner.playerId,
                pr.runner.name,
                inn
              );
            } else {
              unslottedSb += 1;
            }
          } else if (
            (pm.isOut && pm.method === "steal") ||
            pm.method === "caught_stealing"
          ) {
            if (pr.runner.battingOrder > 0) {
              addCaughtStealingToRunner(
                pr.runner.battingOrder,
                pr.runner.playerId,
                pr.runner.name,
                inn
              );
            } else {
              unslottedCs += 1;
            }
          }
          if (originCell && pm.from !== "BAT") {
            const explicitPreChain = normalizeThrowChainToken(pm.throwChain);
            const defaultPickoffChain =
              pm.isOut && pm.method === "pickoff_out"
                ? pm.from === "1B"
                  ? "1-3"
                  : pm.from === "2B"
                  ? "1-6"
                  : pm.from === "3B"
                  ? "1-5"
                  : undefined
                : undefined;
            applyRunnerStepSegments(originCell, pm.from, pm.to, pm.isOut, {
              isBatterHit: false,
              hitBases: 0,
              method: pm.method,
              isPrePlay: true,
              isForceOut: false,
              throwChain: explicitPreChain || defaultPickoffChain,
              isDoubleSteal:
                !pm.isOut &&
                pm.method === "steal" &&
                stealRunnersInAtBat >= 2 &&
                !isPrePlayNullifiedSteal,
              nullifiedStealByCompanionCs: isPrePlayNullifiedSteal || undefined,
              pitchNumber: pm.pitchNumber,
            });
          }
          if (!pm.isOut && pm.to === "HP") {
            innRuns += 1;
            if (pr.runner.battingOrder > 0) {
              addRunToRunner(
                pr.runner.battingOrder,
                pr.runner.playerId,
                pr.runner.name,
                inn
              );
            }
            const isUnearnedPrePlay =
              pm.method === "error" ||
              pm.method === "pb" ||
              pm.method === "pickoff_error" ||
              pm.method === "tiebreak" ||
              isOriginCellReachedByErrorOrUncharged(originCell) ||
              (virtualErrorSavedOuts > 0 &&
                outsTracker + virtualErrorSavedOuts >= 3);
            if (originCell) {
              originCell.runScored = true;
              if (isUnearnedPrePlay) {
                originCell.isUnearnedRun = true;
              }
            }
          }
        }

        if (pr.isOutPrePlay) {
          const isStrikeoutCsDp =
            (ab.resultCode === "strikeout" ||
              ab.resultCode === "dropped_third_strike_out") &&
            pr.prePlayMoves.some(
              (pm) => pm.isOut && pm.method === "caught_stealing"
            );
          assignInningOutOrdinal(originCell, isStrikeoutCsDp);
        }
      }

      // B) インプレーアウト順序の決定（フライ・ライナー併殺および一塁ベース先踏み3-6/3-4逆順併殺は打者先アウト、通常ゴロ封殺・併殺は先行走者先アウト）
      const isAerialDpOrTp =
        (ab.resultCode === "double_play" || ab.resultCode === "triple_play") &&
        isAerialMultiOutAtBat(
          ab.resultCode,
          ab.battedDirection,
          ab.resultLabel
        );
      // 公認野球規則 5.09(b)(6): 一塁手が先に一塁を踏んでから二塁へ送球した逆順併殺（3-6, 3-4, 3A-6 等 ※3-6-3/3-6-1は除く）は打者先アウト＆一塁走者のフォース解除（タッチアウト 3-6TO）
      const isReverseFirstBaseDp =
        (ab.resultCode === "double_play" ||
          (ab.resultCode === "groundout" && ab.outsInPlay >= 2)) &&
        /^(?:3|3A)-[46]$/i.test((ab.battedDirection || "").trim());

      const batterFirstOut =
        ab.resultCode === "flyout" ||
        String(ab.resultCode) === "lineout" ||
        ab.resultCode === "sac_fly" ||
        ab.resultCode === "infield_fly" ||
        ab.resultCode === "strikeout" ||
        ab.resultCode === "dropped_third_strike_out" ||
        isAerialDpOrTp ||
        isReverseFirstBaseDp;

      const isBatterIntrinsicOut =
        isIntrinsicBatterOutCode(ab.resultCode) &&
        snap.batterSummary.initialBase === null;

      // 公認野球規則 9.16(a): ゴロ・犠飛・併殺打等の打者アウトにより仮想3アウトに達する場合、そのプレー中の生還も非自責（○）とする
      const outsBeforeInPlay = outsTracker;
      const prePlayOutsInAb = snap.precedingRunners.filter(
        (r) => r.isOutPrePlay
      ).length;
      const intrinsicInPlayOutsForVirtual = isBatterIntrinsicOut
        ? Math.max(1, (ab.outsInPlay || 1) - prePlayOutsInAb)
        : 0;
      const virtualOutsForInPlayScoring =
        outsBeforeInPlay + intrinsicInPlayOutsForVirtual + virtualErrorSavedOuts;

      const assignBatterOutIfApplicable = () => {
        if (isBatterIntrinsicOut || snap.batterSummary.isOutOnBases) {
          assignInningOutOrdinal(cell, true);
        }
      };

      const assignInPlayPrecedingRunners = () => {
        for (const pr of snap.precedingRunners) {
          if (pr.isOutPrePlay) continue;
          const originKey = originByBase[pr.startBase];
          const originCell = originKey ? cellsByBaseLookup(cellsByKey, originKey) : undefined;
          const inPlayFrom = pr.baseAtInPlay;
          if (!inPlayFrom || inPlayFrom === "HP") continue;

          if (pr.isOut) {
            if (pr.effectiveMethod === "caught_stealing") {
              if (pr.runner.battingOrder > 0) {
                addCaughtStealingToRunner(
                  pr.runner.battingOrder,
                  pr.runner.playerId,
                  pr.runner.name,
                  inn
                );
              } else {
                unslottedCs += 1;
              }
            }
            if (originCell) {
              const endLv = baseToLevel(pr.finalBase) as BaseSegmentIndex;
              const isNonFlyPlay =
                ab.resultCode !== "flyout" &&
                String(ab.resultCode) !== "lineout" &&
                ab.resultCode !== "sac_fly" &&
                ab.resultCode !== "infield_fly" &&
                ab.resultCode !== "strikeout" &&
                !isAerialDpOrTp;
              const isExplicitNonForceOut =
                pr.inPlayExplicitMove?.isOut === true &&
                pr.inPlayExplicitMove.method !== "fc";
              const isRunnerForced =
                !isExplicitNonForceOut &&
                isNonFlyPlay &&
                ((inPlayFrom === "1B" &&
                  pr.finalBase === "2B" &&
                  !isReverseFirstBaseDp) ||
                  (inPlayFrom === "2B" &&
                    pr.finalBase === "3B" &&
                    Boolean(snap.basesBefore["1B"]) &&
                    !isReverseFirstBaseDp) ||
                  (inPlayFrom === "3B" &&
                    pr.finalBase === "HP" &&
                    Boolean(snap.basesBefore["1B"]) &&
                    Boolean(snap.basesBefore["2B"]) &&
                    !isReverseFirstBaseDp));
              const runnerThrowChain = inferRunnerOutThrowChain(
                ab,
                endLv,
                isRunnerForced,
                pr.inPlayExplicitMove?.throwChain
              );
              if (pr.inPlayExplicitMoves.length >= 2) {
                for (let mIdx = 0; mIdx < pr.inPlayExplicitMoves.length; mIdx++) {
                  const mv = pr.inPlayExplicitMoves[mIdx]!;
                  if (!mv.isOut && mv.from === mv.to) continue;
                  const isLast = mIdx === pr.inPlayExplicitMoves.length - 1;
                  applyRunnerStepSegments(
                    originCell,
                    mv.from as OccupiedBaseKey,
                    mv.to,
                    mv.isOut,
                    {
                      isBatterHit: false,
                      hitBases: 0,
                      method: mv.method,
                      drivingBatterOrder: isPrePlayAdvanceMethod(mv.method)
                        ? undefined
                        : ab.battingOrder,
                      isPrePlay: isPrePlayAdvanceMethod(mv.method),
                      isForceOut: mv.isOut ? isRunnerForced : false,
                      throwChain:
                        mv.isOut && isLast
                          ? runnerThrowChain || undefined
                          : normalizeThrowChainToken(mv.throwChain),
                    }
                  );
                }
              } else {
                applyRunnerStepSegments(
                  originCell,
                  inPlayFrom,
                  pr.finalBase,
                  true,
                  {
                    isBatterHit: false,
                    hitBases: 0,
                    method: pr.effectiveMethod,
                    drivingBatterOrder: ab.battingOrder,
                    isPrePlay: false,
                    isForceOut: isRunnerForced,
                    throwChain: runnerThrowChain || undefined,
                  }
                );
              }
              assignInningOutOrdinal(originCell, true);
            } else {
              assignInningOutOrdinal(undefined, false);
            }
          } else if (baseToLevel(pr.finalBase) > baseToLevel(inPlayFrom)) {
            const isInPlayNullifiedSteal =
              pr.effectiveMethod === "steal" &&
              hasCompanionCaughtStealingOnSameStealAttempt(
                { method: "steal", isOut: false },
                ab.advances
              );
            if (
              pr.effectiveMethod === "steal" &&
              !pr.prePlayMoves.some((pm) => !pm.isOut && pm.method === "steal") &&
              !isInPlayNullifiedSteal
            ) {
              if (pr.runner.battingOrder > 0) {
                addStealToRunner(
                  pr.runner.battingOrder,
                  pr.runner.playerId,
                  pr.runner.name,
                  inn
                );
              } else {
                unslottedSb += 1;
              }
            }
            if (originCell) {
              if (pr.inPlayExplicitMoves.length >= 2) {
                for (const mv of pr.inPlayExplicitMoves) {
                  if (!mv.isOut && mv.from === mv.to) continue;
                  applyRunnerStepSegments(
                    originCell,
                    mv.from as OccupiedBaseKey,
                    mv.to,
                    false,
                    {
                      isBatterHit: false,
                      hitBases: 0,
                      method: mv.method,
                      drivingBatterOrder: isPrePlayAdvanceMethod(mv.method)
                        ? undefined
                        : ab.battingOrder,
                      isPrePlay: isPrePlayAdvanceMethod(mv.method),
                      nullifiedStealByCompanionCs:
                        mv.method === "steal" && isInPlayNullifiedSteal
                          ? true
                          : undefined,
                      throwChain: normalizeThrowChainToken(mv.throwChain),
                    }
                  );
                }
              } else {
                applyRunnerStepSegments(
                  originCell,
                  inPlayFrom,
                  pr.finalBase,
                  false,
                  {
                    isBatterHit: false,
                    hitBases: 0,
                    method: pr.effectiveMethod,
                    drivingBatterOrder: isPrePlayAdvanceMethod(pr.effectiveMethod)
                      ? undefined
                      : ab.battingOrder,
                    isPrePlay: isPrePlayAdvanceMethod(pr.effectiveMethod),
                    nullifiedStealByCompanionCs:
                      isInPlayNullifiedSteal || undefined,
                    throwChain: normalizeThrowChainToken(
                      pr.inPlayExplicitMove?.throwChain
                    ),
                  }
                );
              }
            }
            if (pr.finalBase === "HP") {
              innRuns += 1;
              if (pr.runner.battingOrder > 0) {
                addRunToRunner(
                  pr.runner.battingOrder,
                  pr.runner.playerId,
                  pr.runner.name,
                  inn
                );
              }
              const hasUnearnedStepMethod = pr.inPlayExplicitMoves.some(
                (m) => m.method === "error" || m.method === "pb"
              );
              const isUnearnedInPlay =
                pr.effectiveMethod === "error" ||
                pr.effectiveMethod === "pb" ||
                hasUnearnedStepMethod ||
                pr.effectiveMethod === "tiebreak" ||
                ab.resultCode === "error" ||
                isOriginCellReachedByErrorOrUncharged(originCell) ||
                (virtualErrorSavedOuts > 0 &&
                  virtualOutsForInPlayScoring >= 3);
              if (originCell) {
                originCell.runScored = true;
                if (isUnearnedInPlay) {
                  originCell.isUnearnedRun = true;
                }
              }
            }
          }
        }
      };

      if (batterFirstOut) {
        assignBatterOutIfApplicable();
        assignInPlayPrecedingRunners();
      } else {
        assignInPlayPrecedingRunners();
        assignBatterOutIfApplicable();
      }

      const isGenuineDoubleOrTriplePlay =
        ab.resultCode === "double_play" ||
        ab.resultCode === "triple_play" ||
        (playOutCellKeys.length >= 2 && ab.resultCode !== "other");

      if (isGenuineDoubleOrTriplePlay) {
        const resolvedOutCellKeys = [...playOutCellKeys];
        if (
          resolvedOutCellKeys.length === 1 &&
          (ab.resultCode === "double_play" ||
            ab.resultCode === "triple_play" ||
            ab.outsInPlay >= 2)
        ) {
          const fallbackRunnerKey =
            originByBase["1B"] ?? originByBase["2B"] ?? originByBase["3B"];
          if (fallbackRunnerKey && !resolvedOutCellKeys.includes(fallbackRunnerKey)) {
            resolvedOutCellKeys.unshift(fallbackRunnerKey);
          }
        }
        doublePlayLinks.push({
          id: `dp-${ab.id}`,
          inning: inn,
          outCellKeys:
            resolvedOutCellKeys.length >= 2
              ? resolvedOutCellKeys
              : [cell.cellKey],
          batterCellKey: cell.cellKey,
          isTriplePlay:
            ab.resultCode === "triple_play" ||
            ab.outsInPlay >= 3 ||
            resolvedOutCellKeys.length >= 3,
        });
      }

      // C) 打者自身のベース進塁セグメント反映
      const initBase = snap.batterSummary.initialBase;
      const finalBase = snap.batterSummary.finalBase;
      const hitBases = getHitBasesForResult(ab.resultCode);

      if (initBase) {
        const explicitExtraChain = normalizeThrowChainToken(
          snap.batterSummary.extraExplicitMove?.throwChain
        );
        const inferredHitRelayChain = snap.batterSummary.isOutOnBases
          ? extractRelayChainFromHitDirection(ab.resultCode, ab.battedDirection)
          : undefined;
        const batterExtraChain = explicitExtraChain || inferredHitRelayChain;
        const isDirectOutWithoutSafeInit =
          snap.batterSummary.isOutOnBases && finalBase === initBase;
        applyRunnerStepSegments(
          cell,
          "BAT",
          initBase,
          isDirectOutWithoutSafeInit,
          {
            isBatterHit: hitBases > 0,
            hitBases,
            method:
              hitBases > 0
                ? "hit"
                : snap.batterSummary.effectiveMethod,
            isPrePlay: false,
            isForceOut: isDirectOutWithoutSafeInit ? false : undefined,
            throwChain: isDirectOutWithoutSafeInit
              ? batterExtraChain
              : undefined,
          }
        );

        const extraMove = snap.batterSummary.extraExplicitMove;
        const extraMoves = snap.batterSummary.extraExplicitMoves || [];
        const isBatterExtraNullifiedSteal = Boolean(
          extraMove &&
            !extraMove.isOut &&
            extraMove.method === "steal" &&
            hasCompanionCaughtStealingOnSameStealAttempt(extraMove, ab.advances)
        );

        if (extraMoves.length >= 2) {
          for (let mIdx = 0; mIdx < extraMoves.length; mIdx++) {
            const mv = extraMoves[mIdx]!;
            if (mv.from === "BAT") continue;
            if (!mv.isOut && mv.from === mv.to) continue;
            const isLast = mIdx === extraMoves.length - 1;
            const mvChain =
              normalizeThrowChainToken(mv.throwChain) ||
              (isLast && mv.isOut ? inferredHitRelayChain : undefined);
            applyRunnerStepSegments(
              cell,
              mv.from as OccupiedBaseKey,
              mv.to,
              mv.isOut,
              {
                isBatterHit: false,
                hitBases: 0,
                method: mv.method,
                isPrePlay: false,
                isForceOut: mv.isOut ? false : undefined,
                throwChain: mvChain,
              }
            );
          }
        } else if (
          finalBase &&
          initBase !== "HP" &&
          baseToLevel(finalBase) > baseToLevel(initBase)
        ) {
          applyRunnerStepSegments(
            cell,
            initBase,
            finalBase,
            snap.batterSummary.isOutOnBases,
            {
              isBatterHit: false,
              hitBases: 0,
              method: snap.batterSummary.effectiveMethod,
              isPrePlay: false,
              isForceOut: snap.batterSummary.isOutOnBases ? false : undefined,
              nullifiedStealByCompanionCs:
                isBatterExtraNullifiedSteal || undefined,
              throwChain: batterExtraChain,
            }
          );
        }

        if (extraMove) {
          if (
            !extraMove.isOut &&
            extraMove.method === "steal" &&
            !isBatterExtraNullifiedSteal
          ) {
            addStealToRunner(
              ab.battingOrder,
              ab.batterPlayerId,
              ab.batterName,
              inn
            );
          } else if (
            (extraMove.isOut && extraMove.method === "steal") ||
            extraMove.method === "caught_stealing"
          ) {
            addCaughtStealingToRunner(
              ab.battingOrder,
              ab.batterPlayerId,
              ab.batterName,
              inn
            );
          }
        }

        if (!snap.batterSummary.isOutOnBases && finalBase === "HP") {
          cell.runScored = true;
          const isBatterRunUnearned =
            snap.batterSummary.effectiveMethod === "error" ||
            snap.batterSummary.effectiveMethod === "pb" ||
            isOriginCellReachedByErrorOrUncharged(cell) ||
            (virtualErrorSavedOuts > 0 &&
              virtualOutsForInPlayScoring >= 3);
          if (isBatterRunUnearned) {
            cell.isUnearnedRun = true;
          }
          innRuns += 1;
          addRunToRunner(
            ab.battingOrder,
            ab.batterPlayerId,
            ab.batterName,
            inn
          );
        }
      }

      // D) 次打席に向けた塁上起点セルの更新
      const simRunsInPlay = innRuns - innRunsBeforePlay;
      const resolvedPlayRuns = Math.max(ab.runsInPlay || 0, simRunsInPlay);

      cell.situation = {
        outsBefore: snap.outsBefore,
        outsAfter: snap.outsAfter,
        basesBefore: {
          "1B": Boolean(snap.basesBefore["1B"]),
          "2B": Boolean(snap.basesBefore["2B"]),
          "3B": Boolean(snap.basesBefore["3B"]),
        },
        basesAfterPlay: {
          "1B": Boolean(snap.basesAfterPlay["1B"]),
          "2B": Boolean(snap.basesAfterPlay["2B"]),
          "3B": Boolean(snap.basesAfterPlay["3B"]),
        },
        isInningOver: snap.isInningOver,
        runsInPlay: resolvedPlayRuns,
      };

      const nextOrigins: Record<OccupiedBaseKey, string | null> = {
        "1B": null,
        "2B": null,
        "3B": null,
      };
      for (const pr of snap.precedingRunners) {
        if (
          !pr.isOut &&
          (pr.finalBase === "1B" ||
            pr.finalBase === "2B" ||
            pr.finalBase === "3B")
        ) {
          nextOrigins[pr.finalBase] = originByBase[pr.startBase];
        }
      }
      if (
        !snap.batterSummary.isOutOnBases &&
        (finalBase === "1B" || finalBase === "2B" || finalBase === "3B")
      ) {
        nextOrigins[finalBase] = cellKey;
      }

      const isLastPaOfInning = idx === innAbs.length - 1;
      const isWalkOffFinalInningCell =
        !isTop &&
        !matchMeta.isMatchLive &&
        isLastPaOfInning &&
        inn === maxPlayedInning &&
        matchMeta.bottomTotalRuns > matchMeta.topTotalRuns &&
        (matchMeta.bottomInningScores[inn - 1] ?? 0) > 0 &&
        !inProgressInningSet.has(inn);
      if (snap.isInningOver || isLastPaOfInning) {
        if (snap.isInningOver || isWalkOffFinalInningCell) {
          cell.isInningEndCell = true;
        }
        const isLiveUnfinishedHalf =
          !snap.isInningOver && inProgressInningSet.has(inn);
        if (!inningLobAndSummaryRecorded) {
          inningLobAndSummaryRecorded = true;
          // 残塁走者マーク (ℓ) 付与 ＆ 個人残塁 (leftOnBase) 計上（進行中の3アウト未満イニングは保留）
          let lobCount = 0;
          if (!isLiveUnfinishedHalf) {
            for (const bKey of ["3B", "2B", "1B"] as const) {
              const strandedKey = nextOrigins[bKey];
              const strandedRunner = snap.basesAfterPlay[bKey];
              if (strandedKey && cellsByKey[strandedKey]) {
                cellsByKey[strandedKey].isResidual = true;
                cellsByKey[strandedKey].residualBase = bKey;
                lobCount += 1;
                const lobOrder =
                  strandedRunner?.battingOrder ||
                  cellsByKey[strandedKey].battingOrder;
                if (lobOrder > 0) {
                  const lobSubIdx = resolveSubRowIdxForPlayer(
                    lobOrder,
                    strandedRunner?.playerId,
                    strandedRunner?.name,
                    inn
                  );
                  applyStatMutation(lobOrder, lobSubIdx, (t) => {
                    t.leftOnBase += 1;
                  });
                }
              } else if (strandedRunner) {
                lobCount += 1;
                if (strandedRunner.battingOrder > 0) {
                  const lobSubIdx = resolveSubRowIdxForPlayer(
                    strandedRunner.battingOrder,
                    strandedRunner.playerId,
                    strandedRunner.name,
                    inn
                  );
                  applyStatMutation(
                    strandedRunner.battingOrder,
                    lobSubIdx,
                    (t) => {
                      t.leftOnBase += 1;
                    }
                  );
                }
              }
            }
          }

          const resolvedRuns =
            innMeta && typeof innMeta.runs === "number"
              ? Math.max(innRuns, innMeta.runs)
              : innRuns;
          inningSummaries.push({
            inning: inn,
            runs: resolvedRuns,
            hits: innHits,
            errors: innErrors,
            walksHbp: innWalksHbp,
            leftOnBase: lobCount,
            plateAppearances: innPa,
            hasData: true,
            ...(isLiveUnfinishedHalf ? { isInProgress: true } : {}),
          });
        }

        originByBase = { "1B": null, "2B": null, "3B": null };
      } else {
        originByBase = nextOrigins;
      }
      virtualErrorSavedOuts += errorSavedOutThisPlay;
    }
  }

  // 3B. 代打(マス左外)・代走/守備交代(マス右内)の配置解決
  const ensureGridCell = (
    inn: number,
    colIdx: number,
    ord: number
  ): CompiledScorebookCell => {
    const k = `${inn}-${colIdx}-${ord}`;
    if (!cellsByKey[k]) {
      cellsByKey[k] = makeEmptyCell(inn, colIdx, ord, null);
    }
    return cellsByKey[k];
  };

  const findColumnArrayIndex = (inn: number, colIdx: number): number =>
    columns.findIndex((c) => c.inning === inn && c.columnIndex === colIdx);

  const findFirstColOfInning = (inn: number, preferredCol = 1): CompiledGridColumn | undefined => {
    const exact = columns.find(
      (c) => c.inning === inn && c.columnIndex === preferredCol
    );
    if (exact) return exact;
    return columns.find((c) => c.inning === inn);
  };

  const findLastColOfInning = (inn: number): CompiledGridColumn | undefined => {
    for (let i = columns.length - 1; i >= 0; i--) {
      if (columns[i]!.inning === inn) return columns[i];
    }
    return undefined;
  };

  const handledIdentitiesByOrder = new Map<number, Set<string>>();

  for (const slot of normalizedSlots) {
    const order = slot.battingOrder;
    let activeIdentity = normalizeBatterIdentity(slot.playerId, slot.name);
    const seen = new Set<string>();
    if (activeIdentity) seen.add(activeIdentity);
    handledIdentitiesByOrder.set(order, seen);

    for (const sub of slot.substitutions) {
      const subName = sub.name.trim();
      const subIdentity = normalizeBatterIdentity(sub.playerId, subName);
      const isSamePlayer =
        (subIdentity !== null &&
          activeIdentity !== null &&
          subIdentity === activeIdentity) ||
        (!subName && sub.subType === "DEF");
      if (isSamePlayer) {
        continue;
      }
      if (!subName) {
        continue;
      }

      if (subIdentity && sub.subType !== "TR") {
        activeIdentity = subIdentity;
        seen.add(subIdentity);
      }

      const enteredInn = Math.min(maxInning, Math.max(1, sub.inningEntered || 1));

      if (sub.subType === "PH") {
        // 代打：該当打席マスの左境界に赤波線＋縦書き選手名（実際の打席が存在するマスに紐づける）
        const explicitAb = sub.enteredAtBatId
          ? atBats.find(
              (a) => a.id === sub.enteredAtBatId && a.battingOrder === order
            )
          : undefined;
        const inningAb =
          explicitAb ||
          atBats.find(
            (a) =>
              a.battingOrder === order &&
              a.inning === enteredInn &&
              (sub.enteredColumnIndex
                ? (assignedColByAtBatId.get(a.id) || 1) === sub.enteredColumnIndex
                : true)
          ) ||
          atBats.find(
            (a) =>
              a.battingOrder === order &&
              a.inning >= enteredInn &&
              subIdentity !== null &&
              normalizeBatterIdentity(a.batterPlayerId, a.batterName) ===
                subIdentity
          );
        if (inningAb) {
          const cIdx = assignedColByAtBatId.get(inningAb.id) || 1;
          ensureGridCell(inningAb.inning, cIdx, order).leftOutsideSub = {
            name: subName,
            subType: "PH",
          };
        }
        continue;
      }

      if (sub.subType === "PR" || sub.subType === "TR") {
        // 代走・臨時代走：出塁したマスの「右内」に赤波線＋縦書き選手名（＋早稲田式用に到達セグメントへも名前付与）
        const attachPrSegmentName = (targetCell: CompiledScorebookCell) => {
          const hb = targetCell.atBat
            ? getHitBasesForResult(targetCell.atBat.resultCode)
            : 0;
          const prefSeg = (
            hb >= 1 && hb <= 3 ? hb : targetCell.segments[1] ? 1 : 2
          ) as BaseSegmentIndex;
          const seg =
            targetCell.segments[prefSeg] ||
            targetCell.segments[1] ||
            targetCell.segments[2] ||
            targetCell.segments[3];
          if (seg && !seg.pinchRunnerName) {
            seg.pinchRunnerName = subName;
          }
        };

        const mappedKey =
          (sub.enteredAtBatId
            ? prOriginCellByAtBatAndOrder.get(`${sub.enteredAtBatId}:${order}`)
            : undefined) ||
          prOriginCellByInningAndOrder.get(`${enteredInn}:${order}`);

        if (mappedKey && cellsByKey[mappedKey]) {
          cellsByKey[mappedKey].rightInsideSub = {
            name: subName,
            subType: sub.subType,
          };
          attachPrSegmentName(cellsByKey[mappedKey]);
        } else {
          const reachAb = atBats.find(
            (a) => a.battingOrder === order && a.inning === enteredInn
          );
          if (reachAb) {
            const cIdx = assignedColByAtBatId.get(reachAb.id) || 1;
            const tCell = ensureGridCell(reachAb.inning, cIdx, order);
            tCell.rightInsideSub = {
              name: subName,
              subType: sub.subType,
            };
            attachPrSegmentName(tCell);
          } else {
            const targetCol =
              findFirstColOfInning(enteredInn, sub.enteredColumnIndex || 1) ||
              columns[0];
            if (targetCol) {
              const tCell = ensureGridCell(
                targetCol.inning,
                targetCol.columnIndex,
                order
              );
              tCell.rightInsideSub = {
                name: subName,
                subType: sub.subType,
              };
              attachPrSegmentName(tCell);
            }
          }
        }
        continue;
      }

      // sub.subType === "DEF"（守備交代：交代が発生したイニングマスの「右内」に赤波線＋その左に上詰め黒字で名前）
      if (sub.enteredAtBatId) {
        const targetAb = atBats.find((a) => a.id === sub.enteredAtBatId);
        if (targetAb) {
          const abCol = assignedColByAtBatId.get(targetAb.id) || 1;
          const arrIdx = findColumnArrayIndex(targetAb.inning, abCol);
          if (arrIdx > 0) {
            const prevCol = columns[arrIdx - 1]!;
            ensureGridCell(
              prevCol.inning,
              prevCol.columnIndex,
              order
            ).rightInsideSub = {
              name: subName,
              subType: "DEF",
            };
            continue;
          }
          if (arrIdx === 0) {
            ensureGridCell(
              columns[0]!.inning,
              columns[0]!.columnIndex,
              order
            ).leftOutsideSub = {
              name: subName,
              subType: "DEF",
            };
            continue;
          }
        }
      }

      const alreadyBattedInEnteredInning = atBats.some(
        (a) =>
          a.battingOrder === order &&
          a.inning === enteredInn &&
          subIdentity !== null &&
          normalizeBatterIdentity(a.batterPlayerId, a.batterName) === subIdentity
      );

      if ((!isTop || alreadyBattedInEnteredInning) && enteredInn > 1) {
        const prevInnCol = findLastColOfInning(enteredInn - 1);
        if (prevInnCol) {
          ensureGridCell(
            prevInnCol.inning,
            prevInnCol.columnIndex,
            order
          ).rightInsideSub = {
            name: subName,
            subType: "DEF",
          };
          continue;
        }
      }

      const curInnCol = findLastColOfInning(enteredInn) || columns[0];
      if (curInnCol) {
        if (!isTop && enteredInn === 1) {
          ensureGridCell(
            curInnCol.inning,
            curInnCol.columnIndex,
            order
          ).leftOutsideSub = {
            name: subName,
            subType: "DEF",
          };
        } else {
          ensureGridCell(
            curInnCol.inning,
            curInnCol.columnIndex,
            order
          ).rightInsideSub = {
            name: subName,
            subType: "DEF",
          };
        }
      }
    }
  }

  // pinchRunners 配列のみに記録されている代走の補完
  for (const prRec of explicitPinchRunnerRecords) {
    const prKey = normalizeBatterIdentity(prRec.playerId, prRec.name);
    const seen = handledIdentitiesByOrder.get(prRec.battingOrder);
    if (cellsByKey[prRec.cellKey] && !cellsByKey[prRec.cellKey].rightInsideSub) {
      if (!prKey || !seen || !seen.has(prKey)) {
        cellsByKey[prRec.cellKey].rightInsideSub = {
          name: prRec.name,
          subType: prRec.subType,
        };
        if (prKey && seen && prRec.subType !== "TR") {
          seen.add(prKey);
        }
      }
    }
  }

  // 打席データ上で直接選手名が変わっている未登録代打の補完
  const lastSeenAtBatBatterByOrder = new Map<number, string>();
  for (const slot of normalizedSlots) {
    const k = normalizeBatterIdentity(slot.playerId, slot.name);
    if (k) lastSeenAtBatBatterByOrder.set(slot.battingOrder, k);
  }
  for (const ab of atBats) {
    const curKey = normalizeBatterIdentity(ab.batterPlayerId, ab.batterName);
    if (!curKey || !ab.batterName.trim()) continue;
    const prevKey = lastSeenAtBatBatterByOrder.get(ab.battingOrder);
    const seen = handledIdentitiesByOrder.get(ab.battingOrder);
    if (prevKey && curKey !== prevKey && (!seen || !seen.has(curKey))) {
      const cIdx = assignedColByAtBatId.get(ab.id) || 1;
      const target = ensureGridCell(ab.inning, cIdx, ab.battingOrder);
      if (!target.leftOutsideSub) {
        target.leftOutsideSub = {
          name: ab.batterName.trim(),
          subType: "PH",
        };
      }
      if (seen) seen.add(curKey);
    }
    lastSeenAtBatBatterByOrder.set(ab.battingOrder, curKey);
  }

  // 3C. 守備回データ（反対ハーフイニング）からの個人守備成績（失策・捕殺・刺殺）集計
  const oppAtBats = (defenseContext?.opponentAtBats ?? []).map((ab) =>
    normalizeLegacyForceOutAtBat(ab)
  );
  const oppPitchers = defenseContext?.opponentStructure?.pitchers ?? [];
  if (oppAtBats.length > 0) {
    const findLineupSlotForPitcher = (
      oppAb: ScorebookV2AtBat
    ): { order: number; subIdx: 0 | 1 | 2 } | null => {
      const cleanAbPitcher = (oppAb.pitcherName || "").replace(/\s+/g, "");
      const matchedStint = oppPitchers.find(
        (st) =>
          (oppAb.pitcherPlayerId &&
            st.playerId &&
            st.playerId === oppAb.pitcherPlayerId) ||
          (cleanAbPitcher &&
            st.name.replace(/\s+/g, "") === cleanAbPitcher)
      );
      const targetPlayerId =
        oppAb.pitcherPlayerId || matchedStint?.playerId || null;
      const targetCleanName =
        cleanAbPitcher &&
        cleanAbPitcher !== "相手投手" &&
        cleanAbPitcher !== "投手" &&
        cleanAbPitcher !== "不明"
          ? cleanAbPitcher
          : (matchedStint?.name || "").replace(/\s+/g, "");

      if (!targetPlayerId && !targetCleanName) return null;

      for (const [order, participants] of slotParticipantsMap) {
        for (const pt of participants) {
          if (
            (targetPlayerId && pt.playerId && pt.playerId === targetPlayerId) ||
            (targetCleanName && pt.cleanName && pt.cleanName === targetCleanName)
          ) {
            return { order, subIdx: pt.subRowIndex };
          }
        }
      }
      return null;
    };

    const oppIndexById = new Map<string, number>();
    const oppLeadOffByInning = new Map<number, number>();
    oppAtBats.forEach((oAb, oIdx) => {
      oppIndexById.set(oAb.id, oIdx);
      if (!oppLeadOffByInning.has(oAb.inning)) {
        oppLeadOffByInning.set(oAb.inning, oAb.battingOrder);
      }
    });

    const isMidInningDefActiveAtOppAtBat = (
      pt: SlotParticipantMeta,
      oppAb: ScorebookV2AtBat
    ): boolean => {
      const oppIdx = oppIndexById.get(oppAb.id) ?? -1;
      if (pt.enteredAtBatId && oppIndexById.has(pt.enteredAtBatId)) {
        const atBatCutoffIdx = oppIndexById.get(pt.enteredAtBatId)!;
        if (oppIdx !== -1) {
          return oppIdx >= atBatCutoffIdx;
        }
      }
      const thresholdOrder = pt.enteredFromBatterOrder!;
      let cutoffIdx = -1;
      if (typeof pt.enteredColumnIndex === "number" && pt.enteredColumnIndex >= 1) {
        cutoffIdx = oppAtBats.findIndex(
          (a) =>
            a.inning === oppAb.inning &&
            (a.columnIndex || 1) === pt.enteredColumnIndex &&
            a.battingOrder === thresholdOrder
        );
      }
      if (cutoffIdx === -1) {
        cutoffIdx = oppAtBats.findIndex(
          (a) =>
            a.inning === oppAb.inning &&
            a.battingOrder === thresholdOrder
        );
      }
      if (oppIdx !== -1 && cutoffIdx !== -1) {
        return oppIdx >= cutoffIdx;
      }
      const leadOff =
        oppLeadOffByInning.get(oppAb.inning) ?? (oppAb.inning === 1 ? 1 : null);
      const cycle = Math.max(
        resolveEffectiveBattingCycleLength(
          defenseContext?.opponentStructure,
          oppAtBats
        ),
        oppAb.battingOrder,
        thresholdOrder
      );
      if (typeof leadOff === "number" && leadOff >= 1 && leadOff <= cycle) {
        const tOff = (((oppAb.battingOrder - leadOff) % cycle) + cycle) % cycle;
        const thOff = (((thresholdOrder - leadOff) % cycle) + cycle) % cycle;
        return tOff >= thOff;
      }
      return oppAb.battingOrder >= thresholdOrder;
    };

    const resolveFielderAtInning = (
      posCode: string,
      oppAb: ScorebookV2AtBat
    ): { order: number; subIdx: 0 | 1 | 2 } | null => {
      if (posCode === "1") {
        const pitcherTarget = findLineupSlotForPitcher(oppAb);
        if (pitcherTarget) return pitcherTarget;
        // 登板投手がベンチ専任（打順外）で明示されている場合は、旧投手の打順枠へ誤計上しない
        const cleanAbPitcher = (oppAb.pitcherName || "").replace(/\s+/g, "");
        if (
          oppAb.pitcherPlayerId ||
          (cleanAbPitcher &&
            cleanAbPitcher !== "相手投手" &&
            cleanAbPitcher !== "相手先発" &&
            cleanAbPitcher !== "投手" &&
            cleanAbPitcher !== "不明")
        ) {
          return null;
        }
      }

      for (const slot of normalizedSlots) {
        const participants = slotParticipantsMap.get(slot.battingOrder);
        if (!participants || participants.length === 0) continue;

        let activeSubIdx: 0 | 1 | 2 = 0;
        let activePos = participants[0]!.position;
        let hasValidParticipant = Boolean(
          participants[0]!.playerId || participants[0]!.cleanName
        );

        for (let i = 1; i < participants.length; i++) {
          const pt = participants[i]!;
          if (pt.subType === "TR") continue;
          // 後攻チーム（!isTop）の代打・代走はN回裏攻撃から出場するため、N回表の守備にはまだ就いていない
          let effectiveInDefense = isTop
            ? pt.inningEntered <= oppAb.inning
            : pt.subType === "DEF"
            ? pt.inningEntered <= oppAb.inning
            : pt.inningEntered < oppAb.inning;
          if (
            effectiveInDefense &&
            pt.inningEntered === oppAb.inning &&
            pt.subType === "DEF" &&
            typeof pt.enteredFromBatterOrder === "number" &&
            pt.enteredFromBatterOrder >= 1
          ) {
            effectiveInDefense = isMidInningDefActiveAtOppAtBat(pt, oppAb);
          }
          if (effectiveInDefense) {
            activeSubIdx = pt.subRowIndex;
            if (pt.position) activePos = pt.position;
            hasValidParticipant = true;
          }
        }

        if (hasValidParticipant && activePos === posCode) {
          return { order: slot.battingOrder, subIdx: activeSubIdx };
        }
      }
      return null;
    };

    const creditFielderStat = (
      posCode: string,
      oppAb: ScorebookV2AtBat,
      kind: "errors" | "assists" | "putouts" | "passedBalls",
      delta = 1
    ) => {
      const target = resolveFielderAtInning(posCode, oppAb);
      if (!target) return;
      applyStatMutation(target.order, target.subIdx, (t) => {
        t[kind] += delta;
      });
    };

    for (const oppAb of oppAtBats) {
      const credits = extractFieldingCreditsForAtBat(oppAb);
      for (const pos of credits.errors) {
        creditFielderStat(pos, oppAb, "errors");
      }
      for (const pos of credits.assists) {
        creditFielderStat(pos, oppAb, "assists");
      }
      for (const pos of credits.putouts) {
        creditFielderStat(pos, oppAb, "putouts");
      }
      const oppPbCount = countPassedBallsInAtBat(oppAb);
      if (oppPbCount > 0) {
        creditFielderStat("2", oppAb, "passedBalls", oppPbCount);
      }
    }
  }

  // 4. 相手（守備側）投手ごとの登板成績集計 ＆ 公認野球規則 9.16〜9.19（自責点・勝敗・完封・セーブ・ホールド）の完全同期
  const {
    pitcherRows,
    pitcherTotals: rawPitcherTotals,
    earnedOriginAtBatIds,
    unearnedOriginAtBatIds,
    runExplanationsByAtBatId,
  } = compilePitcherRows(
    structure.pitchers,
    atBats,
    Math.max(1, maxPlayedInning),
    inningSummaries,
    runnerSnapshots,
    matchMeta,
    isTop
  );
  const pitcherTotals: CompiledPitcherTotals = {
    ...rawPitcherTotals,
    passedBalls: totalOpponentPassedBalls,
  };

  for (const c of Object.values(cellsByKey)) {
    if (!c.runScored) continue;
    if (c.isTiebreakRunnerOnly) {
      c.isUnearnedRun = true;
      const startBaseJa =
        c.tiebreakStartBase === "1B"
          ? "一塁"
          : c.tiebreakStartBase === "2B"
          ? "二塁"
          : c.tiebreakStartBase === "3B"
          ? "三塁"
          : "塁上";
      c.earnedRunExplanation = {
        isEarned: false,
        isTeamEarned: false,
        reasonCode: "tiebreak_runner",
        ruleClause: "公認野球規則 9.16（タイブレーク規定）",
        headline: `タイブレーク開始時の配置走者（${startBaseJa}）による生還`,
        detail: `タイブレーク規定によりイニング開始時点から${startBaseJa}に配置された走者のため、投手が許した出塁ではなく、後続の安打等で生還しても常に非自責点となります。`,
      };
    } else if (c.atBat) {
      const exp = runExplanationsByAtBatId.get(c.atBat.id);
      if (exp) {
        c.earnedRunExplanation = exp;
        c.isUnearnedRun = !exp.isEarned;
      } else if (earnedOriginAtBatIds.has(c.atBat.id)) {
        c.isUnearnedRun = false;
      } else if (unearnedOriginAtBatIds.has(c.atBat.id)) {
        c.isUnearnedRun = true;
      }
    }
  }

  const batterRows = normalizedSlots.map((s) => {
    const row = batterStatsMap.get(s.battingOrder)!;
    row.avg = formatBattingAvg(row.hits, row.atBats);
    for (const sr of row.subRows) {
      sr.avg = formatBattingAvg(sr.hits, sr.atBats);
    }
    return row;
  });

  const totalPa = batterRows.reduce((s, r) => s + r.plateAppearances, 0);
  const totalAb = batterRows.reduce((s, r) => s + r.atBats, 0);
  const totalHits = batterRows.reduce((s, r) => s + r.hits, 0);
  const totalSingles = batterRows.reduce((s, r) => s + r.singles, 0);
  const totalDoubles = batterRows.reduce((s, r) => s + r.doubles, 0);
  const totalTriples = batterRows.reduce((s, r) => s + r.triples, 0);
  const totalHomeRuns = batterRows.reduce((s, r) => s + r.homeRuns, 0);
  const totalRbi = batterRows.reduce((s, r) => s + r.rbi, 0);
  const computedRuns = inningSummaries.reduce((s, i) => s + i.runs, 0);
  const totalRuns = Math.max(
    batterRows.reduce((s, r) => s + r.runs, 0),
    structure.totalRuns || 0,
    computedRuns
  );
  const totalWalks = batterRows.reduce((s, r) => s + r.walks, 0);
  const totalIntentionalWalks = batterRows.reduce(
    (s, r) => s + r.intentionalWalks,
    0
  );
  const totalHbp = batterRows.reduce((s, r) => s + r.hitByPitch, 0);
  const totalWalksHbp = batterRows.reduce((s, r) => s + r.walksHbp, 0);
  const totalSo = batterRows.reduce((s, r) => s + r.strikeouts, 0);
  const totalSacBunts = batterRows.reduce((s, r) => s + r.sacBunts, 0);
  const totalSacFlies = batterRows.reduce((s, r) => s + r.sacFlies, 0);
  const totalSb =
    batterRows.reduce((s, r) => s + r.stolenBases, 0) + unslottedSb;
  const totalCs =
    batterRows.reduce((s, r) => s + r.caughtStealing, 0) + unslottedCs;
  const totalLob = Math.max(
    batterRows.reduce((s, r) => s + r.leftOnBase, 0),
    inningSummaries.reduce((s, i) => s + i.leftOnBase, 0)
  );
  const totalDp = batterRows.reduce((s, r) => s + r.doublePlays, 0);
  const totalOwnErrors = batterRows.reduce((s, r) => s + r.errors, 0);
  const totalAssists = batterRows.reduce((s, r) => s + r.assists, 0);
  const totalPutouts = batterRows.reduce((s, r) => s + r.putouts, 0);
  const totalOwnPassedBalls = batterRows.reduce((s, r) => s + r.passedBalls, 0);
  const totalOpponentErrors = Math.max(
    structure.totalErrors || 0,
    inningSummaries.reduce((s, i) => s + i.errors, 0)
  );

  // 公認野球規則 9.03(c) 三者均衡検証：打席数（＋タイブレーク配置走者数）＝ 得点 ＋ 相手刺殺（投手記録アウト数）＋ 残塁
  const paBalanceSupply = totalPa + totalTiebreakPlacedRunners;
  const paBalanceDemand = totalRuns + pitcherTotals.outsRecorded + totalLob;
  const paBalanceVerified = totalPa > 0 && paBalanceSupply === paBalanceDemand;

  return {
    isTop,
    battingTeamName,
    fieldingTeamName,
    columns,
    batterRows,
    cellsByKey,
    doublePlayLinks,
    inningSummaries,
    totals: {
      plateAppearances: totalPa,
      atBats: totalAb,
      hits: totalHits,
      singles: totalSingles,
      doubles: totalDoubles,
      triples: totalTriples,
      homeRuns: totalHomeRuns,
      rbi: totalRbi,
      runs: totalRuns,
      walks: totalWalks,
      intentionalWalks: totalIntentionalWalks,
      hitByPitch: totalHbp,
      walksHbp: totalWalksHbp,
      strikeouts: totalSo,
      sacBunts: totalSacBunts,
      sacFlies: totalSacFlies,
      stolenBases: totalSb,
      caughtStealing: totalCs,
      leftOnBase: totalLob,
      doublePlays: totalDp,
      errors: totalOwnErrors,
      assists: totalAssists,
      putouts: totalPutouts,
      passedBalls: totalOwnPassedBalls,
      avg: formatBattingAvg(totalHits, totalAb),
      opponentErrors: totalOpponentErrors,
      opponentPassedBalls: totalOpponentPassedBalls,
    },
    pitcherRows,
    pitcherTotals,
    paBalanceVerified,
  };
}

function cellsByBaseLookup(
  map: Record<string, CompiledScorebookCell>,
  key: string
): CompiledScorebookCell | undefined {
  return map[key];
}

function buildPitchingEventsFromRunnerSnapshot(
  ab: ScorebookV2AtBat,
  snap: AtBatRunnerSnapshot | undefined,
  isFirstAtBatOfInning: boolean
): HalfInningAdvanceEventInput[] {
  if (!snap) {
    return mapSnapshotAdvancesToPitchingEvents(ab.advances, ab.batterName);
  }

  const events: HalfInningAdvanceEventInput[] = [];
  const placedTiebreakBases = new Set<OccupiedBaseKey>();

  for (const a of ab.advances) {
    if (
      a.method === "tiebreak" &&
      !a.isOut &&
      (a.to === "1B" || a.to === "2B" || a.to === "3B")
    ) {
      placedTiebreakBases.add(a.to);
      events.push({
        fromBase: 0,
        toBase: baseToLevel(a.to) as 1 | 2 | 3,
        isOut: false,
        reason: "tiebreak",
        runnerName: a.runnerName || undefined,
      });
    }
  }

  if (isFirstAtBatOfInning) {
    for (const bKey of ["3B", "2B", "1B"] as const) {
      const tbRunner = snap.basesBefore[bKey];
      if (tbRunner && !placedTiebreakBases.has(bKey)) {
        events.push({
          fromBase: 0,
          toBase: baseToLevel(bKey) as 1 | 2 | 3,
          isOut: false,
          reason: "tiebreak",
          runnerName: tbRunner.name || undefined,
        });
      }
    }
  }

  for (const m of snap.precedingRunnerMoves) {
    if (m.from !== "BAT" && !m.isOut && m.from === m.to) continue;
    events.push({
      fromBase: baseToLevel(m.from) as 0 | 1 | 2 | 3,
      toBase: baseToLevel(m.to) as 1 | 2 | 3 | 4,
      isOut: m.isOut,
      reason: m.method,
      pitchNumber: m.pitchNumber,
      runnerName: m.runnerName || undefined,
    });
  }

  if (snap.batterSummary.finalBase !== null) {
    const cleanInit =
      snap.batterSummary.initialBase &&
      snap.batterSummary.initialBase !== "HP"
        ? (baseToLevel(snap.batterSummary.initialBase) as 1 | 2 | 3)
        : undefined;
    events.push({
      fromBase: 0,
      toBase: baseToLevel(snap.batterSummary.finalBase) as 1 | 2 | 3 | 4,
      isOut: snap.batterSummary.isOutOnBases,
      reason: snap.batterSummary.effectiveMethod,
      runnerName: ab.batterName || undefined,
      batterCleanBase: cleanInit,
    });
  }

  return events;
}

function compilePitcherRows(
  stints: ScorebookPitcherStint[],
  atBats: ScorebookV2AtBat[],
  maxInning: number,
  inningSummaries: ReadonlyArray<CompiledInningSummary>,
  runnerSnapshots: ReadonlyMap<string, AtBatRunnerSnapshot>,
  matchMeta: ScorebookMatchHeaderMeta,
  isTopSheet: boolean
): {
  pitcherRows: CompiledPitcherRowStats[];
  pitcherTotals: CompiledPitcherTotals;
  earnedOriginAtBatIds: Set<string>;
  unearnedOriginAtBatIds: Set<string>;
  runExplanationsByAtBatId: Map<string, OfficialEarnedRunExplanation>;
} {
  interface MutablePitcherAcc {
    order: number;
    playerId: string | null;
    name: string;
    uniformNumber: string;
    fromInning: number;
    toInning: number;
    pitchedInnings: Set<number>;
    manualDecision: OfficialPitcherDecision | null;
    outsRecorded: number;
    pitchesCount: number;
    battersFaced: number;
    hitsAllowed: number;
    homeRunsAllowed: number;
    sacBuntsAllowed: number;
    sacFliesAllowed: number;
    strikeouts: number;
    walks: number;
    intentionalWalks: number;
    hitByPitch: number;
    walksHbp: number;
    wildPitches: number;
    balks: number;
    runsAllowed: number;
    earnedRuns: number;
  }

  const formatPitcherInningRanges = (
    inningsSet: Set<number>,
    fallbackFrom: number,
    fallbackTo: number
  ): string => {
    const sorted = Array.from(inningsSet)
      .filter((n) => Number.isFinite(n) && n >= 1)
      .sort((a, b) => a - b);
    if (sorted.length === 0) {
      return fallbackFrom === fallbackTo
        ? `${fallbackFrom}回`
        : `${fallbackFrom}〜${fallbackTo}回`;
    }
    const ranges: string[] = [];
    let start = sorted[0]!;
    let prev = start;
    for (let i = 1; i < sorted.length; i++) {
      const cur = sorted[i]!;
      if (cur === prev + 1) {
        prev = cur;
      } else {
        ranges.push(start === prev ? `${start}` : `${start}〜${prev}`);
        start = cur;
        prev = cur;
      }
    }
    ranges.push(start === prev ? `${start}` : `${start}〜${prev}`);
    return `${ranges.join(", ")}回`;
  };

  const createEmptyAcc = (
    order: number,
    playerId: string | null,
    name: string,
    uniformNumber: string,
    fromInning: number,
    toInning: number,
    manualDecision: OfficialPitcherDecision | null = null
  ): MutablePitcherAcc => ({
    order,
    playerId,
    name,
    uniformNumber,
    fromInning,
    toInning,
    pitchedInnings: new Set<number>(),
    manualDecision,
    outsRecorded: 0,
    pitchesCount: 0,
    battersFaced: 0,
    hitsAllowed: 0,
    homeRunsAllowed: 0,
    sacBuntsAllowed: 0,
    sacFliesAllowed: 0,
    strikeouts: 0,
    walks: 0,
    intentionalWalks: 0,
    hitByPitch: 0,
    walksHbp: 0,
    wildPitches: 0,
    balks: 0,
    runsAllowed: 0,
    earnedRuns: 0,
  });

  // 投手再登板（A → B → A）は同一投手ID／正規化氏名で1行に統合する
  const accList: MutablePitcherAcc[] = [];
  for (let idx = 0; idx < stints.length; idx++) {
    const st = stints[idx]!;
    const stPlayerId = st.playerId || null;
    const stName = st.name || `投手 ${idx + 1}`;
    const stCleanName = stName.replace(/\s+/g, "");
    const stFrom = st.fromInning || 1;
    const stTo = st.toInning || maxInning;
    const existing = accList.find(
      (p) =>
        (Boolean(stPlayerId) && Boolean(p.playerId) && p.playerId === stPlayerId) ||
        (stCleanName !== "" && p.name.replace(/\s+/g, "") === stCleanName)
    );
    if (existing) {
      existing.fromInning = Math.min(existing.fromInning, stFrom);
      existing.toInning = Math.max(existing.toInning, stTo);
      if (!existing.uniformNumber && st.uniformNumber) {
        existing.uniformNumber = st.uniformNumber;
      }
      if (existing.manualDecision === null && st.manualDecision) {
        existing.manualDecision = st.manualDecision;
      }
      continue;
    }
    accList.push(
      createEmptyAcc(
        st.order || accList.length + 1,
        stPlayerId,
        stName,
        st.uniformNumber || "",
        stFrom,
        stTo,
        st.manualDecision ?? null
      )
    );
  }

  const findOrCreatePitcherByIdentity = (
    playerId: string | null | undefined,
    rawName: string | null | undefined,
    inning: number
  ): number => {
    if (playerId) {
      const byIdIdx = accList.findIndex((p) => p.playerId === playerId);
      if (byIdIdx >= 0) {
        const byId = accList[byIdIdx]!;
        byId.fromInning = Math.min(byId.fromInning, inning);
        byId.toInning = Math.max(byId.toInning, inning);
        return byIdIdx;
      }
    }
    const pName = (rawName || "").trim();
    if (pName) {
      const exactIdx = accList.findIndex(
        (p) => p.name.replace(/\s+/g, "") === pName.replace(/\s+/g, "")
      );
      if (exactIdx >= 0) {
        const exact = accList[exactIdx]!;
        exact.fromInning = Math.min(exact.fromInning, inning);
        exact.toInning = Math.max(exact.toInning, inning);
        return exactIdx;
      }
    }
    const byInningIdx = accList.findIndex(
      (p) => inning >= p.fromInning && inning <= p.toInning
    );
    if (byInningIdx >= 0 && !pName) return byInningIdx;

    if (accList.length > 0 && !pName) {
      return accList.length - 1;
    }

    const created = createEmptyAcc(
      accList.length + 1,
      playerId || null,
      pName || "相手投手",
      "",
      inning,
      inning
    );
    accList.push(created);
    return accList.length - 1;
  };

  const findOrCreatePitcherIndex = (ab: ScorebookV2AtBat): number =>
    findOrCreatePitcherByIdentity(ab.pitcherPlayerId, ab.pitcherName, ab.inning);

  // ハーフイニング単位で公認野球規則 9.16（イニング再構成・救援登板時の前任責任走者帰属・カウント途中救援四球 9.16(h)・チーム自責点 9.16(i)）を評価
  const absByInning = new Map<number, ScorebookV2AtBat[]>();
  for (const ab of atBats) {
    const arr = absByInning.get(ab.inning) || [];
    arr.push(ab);
    absByInning.set(ab.inning, arr);
  }

  const earnedOriginAtBatIds = new Set<string>();
  const unearnedOriginAtBatIds = new Set<string>();
  const runExplanationsByAtBatId = new Map<
    string,
    OfficialEarnedRunExplanation
  >();
  const defenseInningsChronology: MatchDefenseInningChronologyInput[] = [];
  let totalTeamEarnedRuns = 0;
  let lastChronologicalInning = -1;
  let lastChronologicalPitcherKey: string | null = null;

  for (const [inn, innAbs] of absByInning.entries()) {
    const halfInningPlays: HalfInningAtBatPitchingInput[] = [];
    let lastPitcherIdxInInn = 0;

    for (let abIdx = 0; abIdx < innAbs.length; abIdx++) {
      const ab = innAbs[abIdx]!;
      const pIdx = findOrCreatePitcherIndex(ab);
      lastPitcherIdxInInn = pIdx;
      const target = accList[pIdx]!;
      target.pitchedInnings.add(inn);
      if (inn >= lastChronologicalInning) {
        lastChronologicalInning = inn;
        lastChronologicalPitcherKey = String(pIdx);
      }

      const priorPitcherInfo = ab.midAtBatPriorPitcher || null;
      const priorPIdx =
        priorPitcherInfo &&
        (priorPitcherInfo.playerId || priorPitcherInfo.name.trim())
          ? findOrCreatePitcherByIdentity(
              priorPitcherInfo.playerId,
              priorPitcherInfo.name,
              ab.inning
            )
          : null;
      if (priorPIdx !== null && accList[priorPIdx]) {
        accList[priorPIdx]!.pitchedInnings.add(inn);
      }

      const realPitchCount = ab.pitches.filter(
        (p) => !isNonPitchMoundEvent(p)
      ).length;
      const countFromBallsStrikes = Math.max(
        0,
        (ab.balls || 0) + (ab.strikes || 0)
      );
      const totalAbPitches =
        ab.resultCode === "intentional_walk" && realPitchCount === 0
          ? 0
          : realPitchCount > 0
          ? realPitchCount
          : countFromBallsStrikes;
      const resolvedPriorThrown =
        priorPIdx !== null && priorPIdx !== pIdx && priorPitcherInfo
          ? typeof priorPitcherInfo.pitchesThrownInAtBat === "number" &&
            priorPitcherInfo.pitchesThrownInAtBat > 0
            ? priorPitcherInfo.pitchesThrownInAtBat
            : Math.max(
                0,
                (priorPitcherInfo.ballsBeforeChange || 0) +
                  (priorPitcherInfo.strikesBeforeChange || 0)
              )
          : 0;
      if (
        priorPIdx !== null &&
        priorPIdx !== pIdx &&
        resolvedPriorThrown > 0
      ) {
        const priorThrown = Math.min(totalAbPitches, resolvedPriorThrown);
        accList[priorPIdx]!.pitchesCount += priorThrown;
        target.pitchesCount += Math.max(0, totalAbPitches - priorThrown);
      } else {
        target.pitchesCount += totalAbPitches;
      }

      const isWalkAb =
        ab.resultCode === "walk" || ab.resultCode === "intentional_walk";
      const chargeWalkToPrior =
        priorPIdx !== null &&
        priorPIdx !== pIdx &&
        isMidAtBatWalkChargedToPriorPitcher(priorPitcherInfo, isWalkAb);

      if (getHitBasesForResult(ab.resultCode) > 0) {
        target.hitsAllowed += 1;
      }
      if (ab.resultCode === "home_run") {
        target.homeRunsAllowed += 1;
      }
      if (ab.resultCode === "sac_bunt") {
        target.sacBuntsAllowed += 1;
      } else if (ab.resultCode === "sac_fly") {
        target.sacFliesAllowed += 1;
      }
      if (isStrikeoutResult(ab.resultCode)) {
        target.strikeouts += 1;
      }
      if (isWalkAb) {
        const walkOwner =
          chargeWalkToPrior && priorPIdx !== null ? accList[priorPIdx]! : target;
        walkOwner.walks += 1;
        walkOwner.walksHbp += 1;
        if (ab.resultCode === "intentional_walk") {
          walkOwner.intentionalWalks += 1;
        }
      } else if (ab.resultCode === "hit_by_pitch") {
        target.hitByPitch += 1;
        target.walksHbp += 1;
      }

      // 暴投（同一打席・同一投球での複数走者進塁は1回として計上＋振り逃げ暴投の補完＋打席途中交代時の帰属分離）
      const priorWpKeys = new Set<string>();
      const targetWpKeys = new Set<string>();
      let hasTerminalAdvWp = false;
      for (const adv of ab.advances) {
        if (adv.method === "wp") {
          const wpKey =
            typeof adv.pitchNumber === "number" ? `p:${adv.pitchNumber}` : "ab";
          const belongsToPrior =
            priorPIdx !== null &&
            priorPIdx !== pIdx &&
            resolvedPriorThrown > 0 &&
            typeof adv.pitchNumber === "number" &&
            adv.pitchNumber > 0 &&
            adv.pitchNumber <= resolvedPriorThrown;
          if (belongsToPrior) {
            priorWpKeys.add(wpKey);
          } else {
            targetWpKeys.add(wpKey);
          }
          if (adv.from === "BAT" || typeof adv.pitchNumber !== "number") {
            hasTerminalAdvWp = true;
          }
        }
      }
      if (
        ab.resultCode === "dropped_third_strike" &&
        classifyDroppedThirdStrikeReach(ab.battedDirection, ab.resultLabel)
          .kind === "wp" &&
        !hasTerminalAdvWp
      ) {
        targetWpKeys.add("dts:wp");
      }
      if (priorPIdx !== null && priorPIdx !== pIdx && priorWpKeys.size > 0) {
        accList[priorPIdx]!.wildPitches += priorWpKeys.size;
      }
      target.wildPitches += targetWpKeys.size;

      // ボーク（投球配列の balk を優先し、未記録時のみ進塁記録から重複除外計上＋打席途中交代時の帰属分離）
      const pitchBalkCount = ab.pitches.filter((p) => p === "balk").length;
      if (pitchBalkCount > 0) {
        let formalSeen = 0;
        for (const p of ab.pitches) {
          if (!isNonPitchMoundEvent(p)) {
            formalSeen += 1;
          } else if (p === "balk") {
            const belongsToPrior =
              priorPIdx !== null &&
              priorPIdx !== pIdx &&
              resolvedPriorThrown > 0 &&
              formalSeen < resolvedPriorThrown;
            if (belongsToPrior) {
              accList[priorPIdx]!.balks += 1;
            } else {
              target.balks += 1;
            }
          }
        }
      } else {
        const priorBalkKeys = new Set<string>();
        const targetBalkKeys = new Set<string>();
        for (const adv of ab.advances) {
          if (adv.method === "balk") {
            const bkKey =
              typeof adv.pitchNumber === "number"
                ? `p:${adv.pitchNumber}`
                : "ab";
            const belongsToPrior =
              priorPIdx !== null &&
              priorPIdx !== pIdx &&
              resolvedPriorThrown > 0 &&
              typeof adv.pitchNumber === "number" &&
              adv.pitchNumber > 0 &&
              adv.pitchNumber <= resolvedPriorThrown;
            if (belongsToPrior) {
              priorBalkKeys.add(bkKey);
            } else {
              targetBalkKeys.add(bkKey);
            }
          }
        }
        if (
          priorPIdx !== null &&
          priorPIdx !== pIdx &&
          priorBalkKeys.size > 0
        ) {
          accList[priorPIdx]!.balks += priorBalkKeys.size;
        }
        target.balks += targetBalkKeys.size;
      }

      const snap = runnerSnapshots.get(ab.id);
      const simRunsOnAb = snap
        ? snap.precedingRunners.filter(
            (pr) =>
              (!pr.isOut && pr.finalBase === "HP") ||
              pr.prePlayMoves.some((pm) => !pm.isOut && pm.to === "HP")
          ).length +
          (!snap.batterSummary.isOutOnBases &&
          snap.batterSummary.finalBase === "HP"
            ? 1
            : 0)
        : 0;

      halfInningPlays.push({
        atBatId: ab.id,
        pitcherKey: String(pIdx),
        priorPitcherKey:
          priorPIdx !== null && priorPIdx !== pIdx
            ? String(priorPIdx)
            : undefined,
        rawResult: ab.resultCode,
        runsInPlay: Math.max(ab.runsInPlay || 0, simRunsOnAb),
        snapAb: ab,
        advances: buildPitchingEventsFromRunnerSnapshot(
          ab,
          snap,
          abIdx === 0
        ),
      });
    }

    const inningDetails = evaluateHalfInningEarnedRunDetails(halfInningPlays);
    for (const id of inningDetails.earnedOriginAtBatIds) {
      earnedOriginAtBatIds.add(id);
    }
    for (const id of inningDetails.unearnedOriginAtBatIds) {
      unearnedOriginAtBatIds.add(id);
    }
    for (const [abId, exp] of inningDetails.runExplanationsByAtBatId.entries()) {
      const respIdx =
        exp.responsiblePitcherKey !== undefined
          ? Number(exp.responsiblePitcherKey)
          : NaN;
      const respName = Number.isFinite(respIdx)
        ? (accList[respIdx]?.name || "").trim()
        : "";
      const inheritedNote =
        exp.inheritedFromPriorPitcher && respName
          ? `公認野球規則 9.16(g)・(h) により、投手交代を挟んで生還したこの得点の失点・自責責任は前任投手「${respName}」に記録されます。`
          : undefined;
      const combinedNote = [inheritedNote, exp.note].filter(Boolean).join(" ");
      runExplanationsByAtBatId.set(abId, {
        ...exp,
        responsiblePitcherName: respName || undefined,
        note: combinedNote || undefined,
      });
    }

    let chargedRunsInInn = 0;
    for (const [pKey, ch] of inningDetails.pitcherCharges.entries()) {
      const idxNum = Number(pKey);
      const target = accList[idxNum];
      if (!target) continue;
      target.outsRecorded += ch.outs;
      target.battersFaced += ch.battersFaced;
      target.runsAllowed += ch.runs;
      target.earnedRuns += ch.earnedRuns;
      chargedRunsInInn += ch.runs;
    }

    let inningTeamEr = inningDetails.teamEarnedRuns;
    const chronRuns = [...inningDetails.scoredRunsInOrder];
    const summaryRuns =
      inningSummaries.find((s) => s.inning === inn)?.runs ?? 0;
    if (summaryRuns > chargedRunsInInn && accList[lastPitcherIdxInInn]) {
      const diffRuns = summaryRuns - chargedRunsInInn;
      accList[lastPitcherIdxInInn]!.runsAllowed += diffRuns;
      const innErrs =
        inningSummaries.find((s) => s.inning === inn)?.errors ?? 0;
      const isDiffEarned = innErrs === 0;
      if (isDiffEarned) {
        accList[lastPitcherIdxInInn]!.earnedRuns += diffRuns;
        inningTeamEr += diffRuns;
      }
      for (let d = 0; d < diffRuns; d++) {
        chronRuns.push({
          responsiblePitcherKey: String(lastPitcherIdxInInn),
          isEarned: isDiffEarned,
          cellAtBatId: null,
        });
      }
    }
    totalTeamEarnedRuns += inningTeamEr;
    defenseInningsChronology.push({
      inning: inn,
      scoredRunsInOrder: chronRuns,
      pitcherEntrySnapshots: inningDetails.pitcherEntrySnapshots,
    });
  }

  const activeAccEntries = accList
    .map((p, origIdx) => ({ p, origIdx }))
    .filter(
      ({ p }) => p.battersFaced > 0 || p.outsRecorded > 0 || accList.length === 1
    );

  // 公認野球規則 9.17〜9.19 勝敗・完投・完封・セーブ・ホールド判定（守備側チーム視点）
  const pitchingSideIsBatFirst = !isTopSheet;
  const pitchingSideInningScores = isTopSheet
    ? matchMeta.bottomInningScores
    : matchMeta.topInningScores;
  const battingSideInningScores = inningSummaries.map((s) => s.runs);
  const pitchingSideFinalScore = isTopSheet
    ? matchMeta.bottomTotalRuns
    : matchMeta.topTotalRuns;
  const battingSideFinalScore = Math.max(
    isTopSheet ? matchMeta.topTotalRuns : matchMeta.bottomTotalRuns,
    activeAccEntries.reduce((s, e) => s + e.p.runsAllowed, 0)
  );

  const suppressLiveDecisions = Boolean(matchMeta.isMatchLive);
  const decisionEval = suppressLiveDecisions
    ? null
    : evaluateMatchPitcherDecisions({
        isMyTeamBatFirst: pitchingSideIsBatFirst,
        scheduledInnings: matchMeta.scheduledInnings || 7,
        myFinalScore: pitchingSideFinalScore,
        opponentFinalScore: battingSideFinalScore,
        myInningScores: pitchingSideInningScores,
        opponentInningScores: battingSideInningScores,
        pitchers: activeAccEntries.map(({ p, origIdx }, idx) => ({
          pitcherKey: String(origIdx),
          pitcherName: p.name,
          order: idx + 1,
          outsRecorded: p.outsRecorded,
          runsAllowed: p.runsAllowed,
          earnedRunsAllowed: p.earnedRuns,
          hitsAllowed: p.hitsAllowed,
          walksAllowed: p.walks,
          manualDecision: p.manualDecision,
        })),
        defenseInnings: defenseInningsChronology,
        finalPitcherKey: lastChronologicalPitcherKey,
      });

  const pitcherRows: CompiledPitcherRowStats[] = activeAccEntries.map(
    ({ p, origIdx }, idx) => {
      const dec = decisionEval?.byPitcherKey.get(String(origIdx));
      return {
        order: idx + 1,
        name: p.name,
        uniformNumber: p.uniformNumber,
        fromInning: p.fromInning,
        toInning: p.toInning,
        stintDisplay: formatPitcherInningRanges(
          p.pitchedInnings,
          p.fromInning,
          p.toInning
        ),
        outsRecorded: p.outsRecorded,
        ipDisplay: formatOutsToIp(p.outsRecorded),
        pitchesCount: p.pitchesCount,
        battersFaced: p.battersFaced,
        hitsAllowed: p.hitsAllowed,
        homeRunsAllowed: p.homeRunsAllowed,
        sacBuntsAllowed: p.sacBuntsAllowed,
        sacFliesAllowed: p.sacFliesAllowed,
        strikeouts: p.strikeouts,
        walks: p.walks,
        intentionalWalks: p.intentionalWalks,
        hitByPitch: p.hitByPitch,
        walksHbp: p.walksHbp,
        wildPitches: p.wildPitches,
        balks: p.balks,
        runsAllowed: p.runsAllowed,
        earnedRuns: p.earnedRuns,
        eraDisplay: formatRegulationEra(
          p.earnedRuns,
          p.outsRecorded,
          matchMeta.scheduledInnings
        ),
        decision: dec?.decision ?? "none",
        completeGame: dec?.completeGame ?? false,
        shutout: dec?.shutout ?? false,
        isManualDecision: dec?.isManualOverride ?? false,
        decisionExplanation: dec?.decisionExplanation,
      };
    }
  );

  const totOuts = pitcherRows.reduce((s, p) => s + p.outsRecorded, 0);
  const totIndividualEarned = pitcherRows.reduce((s, p) => s + p.earnedRuns, 0);
  const eraRegulationInnings = normalizeRegulationInnings(
    matchMeta.scheduledInnings,
    7
  );
  // 公認野球規則 9.16(i) 注: 失策後のイニング途中交代で個人自責点合計がチーム自責点を上回る場合、チーム成績は再構成後のチーム自責点を採用
  const effectiveTeamEarned =
    absByInning.size > 0
      ? Math.min(totIndividualEarned, totalTeamEarnedRuns)
      : totIndividualEarned;

  const pitcherTotals: CompiledPitcherTotals = {
    outsRecorded: totOuts,
    ipDisplay: formatOutsToIp(totOuts),
    pitchesCount: pitcherRows.reduce((s, p) => s + p.pitchesCount, 0),
    battersFaced: pitcherRows.reduce((s, p) => s + p.battersFaced, 0),
    hitsAllowed: pitcherRows.reduce((s, p) => s + p.hitsAllowed, 0),
    homeRunsAllowed: pitcherRows.reduce((s, p) => s + p.homeRunsAllowed, 0),
    sacBuntsAllowed: pitcherRows.reduce((s, p) => s + p.sacBuntsAllowed, 0),
    sacFliesAllowed: pitcherRows.reduce((s, p) => s + p.sacFliesAllowed, 0),
    strikeouts: pitcherRows.reduce((s, p) => s + p.strikeouts, 0),
    walks: pitcherRows.reduce((s, p) => s + p.walks, 0),
    intentionalWalks: pitcherRows.reduce((s, p) => s + p.intentionalWalks, 0),
    hitByPitch: pitcherRows.reduce((s, p) => s + p.hitByPitch, 0),
    walksHbp: pitcherRows.reduce((s, p) => s + p.walksHbp, 0),
    wildPitches: pitcherRows.reduce((s, p) => s + p.wildPitches, 0),
    passedBalls: 0,
    balks: pitcherRows.reduce((s, p) => s + p.balks, 0),
    runsAllowed: pitcherRows.reduce((s, p) => s + p.runsAllowed, 0),
    earnedRuns: effectiveTeamEarned,
    individualEarnedRunsSum: totIndividualEarned,
    teamShutout: decisionEval?.teamShutout ?? false,
    teamShutoutExplanation: decisionEval?.teamShutoutExplanation,
    eraRegulationInnings,
    eraDisplay: formatRegulationEra(
      effectiveTeamEarned,
      totOuts,
      eraRegulationInnings
    ),
  };

  return {
    pitcherRows,
    pitcherTotals,
    earnedOriginAtBatIds,
    unearnedOriginAtBatIds,
    runExplanationsByAtBatId,
  };
}

export function formatSubstitutionRoleShort(
  sub: ScorebookSubstitution
): string {
  if (sub.subType === "PH") return "代打";
  if (sub.subType === "PR") return "代走";
  if (sub.subType === "TR") return "臨走";
  return "守備";
}

/**
 * デモモード用：試合情報ページで「デジタルスコアブック清書」と「標準 ⇄ チーム記号ルール切替」をすぐ体験できるサンプルデータを生成
 */
export function buildDemoScorebookSavedBundle(params: {
  matchId: string;
  isMyTeamFirst: boolean;
  myTeamName: string;
  opponentName: string;
}): {
  topStructure: ScorebookSheetStructure;
  bottomStructure: ScorebookSheetStructure;
  topAtBats: ScorebookV2AtBat[];
  bottomAtBats: ScorebookV2AtBat[];
} {
  const { isMyTeamFirst } = params;

  const mkAb = (
    id: string,
    isTop: boolean,
    inning: number,
    battingOrder: number,
    batterName: string,
    pitcherName: string,
    resultCode: CanonicalAtBatResult,
    resultLabel: string,
    battedDirection: string,
    pitches: CanonicalPitchResult[],
    outsInPlay: number,
    endingOuts: number,
    runsInPlay = 0,
    rbi = 0,
    advances: ScorebookV2AtBat["advances"] = []
  ): ScorebookV2AtBat => ({
    id,
    inning,
    isTop,
    columnIndex: 1,
    battingOrder,
    batterName,
    batterPlayerId: null,
    pitcherName,
    pitcherPlayerId: null,
    resultCode,
    resultLabel,
    battedDirection,
    rbi,
    outsInPlay,
    endingOuts,
    runsInPlay,
    balls: pitches.filter((p) => p === "ball").length,
    strikes: pitches.filter(
      (p) =>
        p === "strike" ||
        p === "swinging_strike" ||
        p === "foul" ||
        p === "bunt_foul"
    ).length,
    pitches,
    advances,
    confidence: "high",
  });

  const myBatters: ScorebookBatterSlot[] = [
    { battingOrder: 1, name: "田中 健太", uniformNumber: "6", position: "6", playerId: "demo-p-6", bats: "L", substitutions: [] },
    {
      battingOrder: 2,
      name: "渡辺 陽向",
      uniformNumber: "4",
      position: "4",
      playerId: "demo-p-4",
      bats: "R",
      substitutions: [
        {
          id: "demo-shift-2",
          inningEntered: 5,
          subType: "DEF",
          name: "渡辺 陽向",
          uniformNumber: "4",
          position: "9",
          playerId: "demo-p-4",
          bats: "R",
        },
      ],
    },
    { battingOrder: 3, name: "山下 颯太", uniformNumber: "8", position: "8", playerId: "demo-p-8", bats: "L", substitutions: [] },
    { battingOrder: 4, name: "山田 翔太", uniformNumber: "10", position: "2", playerId: "demo-p-10", bats: "R", substitutions: [] },
    { battingOrder: 5, name: "鈴木 蓮", uniformNumber: "1", position: "1", playerId: "demo-p-1", bats: "R", substitutions: [] },
    { battingOrder: 6, name: "高橋 陸", uniformNumber: "3", position: "3", playerId: "demo-p-3", bats: "L", substitutions: [] },
    {
      battingOrder: 7,
      name: "山本 大翔",
      uniformNumber: "5",
      position: "5",
      playerId: "demo-p-5",
      bats: "R",
      substitutions: [
        {
          id: "demo-sub-1",
          inningEntered: 5,
          subType: "PH",
          name: "伊藤 蒼真",
          uniformNumber: "12",
          position: "5",
          playerId: "demo-p-12",
          bats: "L",
        },
      ],
    },
    { battingOrder: 8, name: "中村 颯", uniformNumber: "7", position: "7", playerId: "demo-p-7", bats: "R", substitutions: [] },
    {
      battingOrder: 9,
      name: "小林 樹",
      uniformNumber: "9",
      position: "9",
      playerId: "demo-p-9",
      bats: "R",
      substitutions: [
        {
          id: "demo-sub-9",
          inningEntered: 5,
          subType: "DEF",
          name: "小西 湊",
          uniformNumber: "14",
          position: "4",
          playerId: "demo-p-14",
          bats: "R",
        },
      ],
    },
  ];

  const myIsTop = isMyTeamFirst;
  const oppPitcher1 = "高橋 颯真";
  const oppPitcher2 = "佐々木 翼";

  const myAtBats: ScorebookV2AtBat[] = [
    // 1回 (2点)
    mkAb("dm-1", myIsTop, 1, 1, "田中 健太", oppPitcher1, "double", "左二塁打", "7", ["ball", "strike", "hit"], 0, 0),
    mkAb("dm-2", myIsTop, 1, 2, "渡辺 陽向", oppPitcher1, "sac_bunt", "投犠打", "1-3", ["in_play"], 1, 1, 0, 0, [
      { id: "adv-1", runnerName: "田中 健太", from: "2B", to: "3B", method: "sac", isOut: false },
    ]),
    mkAb("dm-3", myIsTop, 1, 3, "山下 颯太", oppPitcher1, "double", "右中間二塁打", "89", ["ball", "foul", "hit"], 0, 1, 1, 1, [
      { id: "adv-2", runnerName: "田中 健太", from: "3B", to: "HP", method: "hit", isOut: false },
    ]),
    mkAb("dm-4", myIsTop, 1, 4, "山田 翔太", oppPitcher1, "single", "中安打", "8", ["strike", "hit"], 0, 1, 1, 1, [
      { id: "adv-3", runnerName: "山下 颯太", from: "2B", to: "HP", method: "hit", isOut: false },
    ]),
    mkAb("dm-5", myIsTop, 1, 5, "鈴木 蓮", oppPitcher1, "strikeout", "見逃し三振", "", ["strike", "ball", "foul", "strike"], 1, 2),
    mkAb("dm-6", myIsTop, 1, 6, "高橋 陸", oppPitcher1, "flyout", "中飛", "8", ["ball", "in_play"], 1, 3),

    // 2回 (0点)
    mkAb("dm-7", myIsTop, 2, 7, "山本 大翔", oppPitcher1, "walk", "四球", "", ["ball", "strike", "ball", "ball", "ball"], 0, 0),
    mkAb("dm-8", myIsTop, 2, 8, "中村 颯", oppPitcher1, "double_play", "遊ゴロ併殺", "6-4-3", ["strike", "in_play"], 2, 2),
    mkAb("dm-9", myIsTop, 2, 9, "小林 樹", oppPitcher1, "strikeout", "空振り三振", "", ["swinging_strike", "ball", "foul", "swinging_strike"], 1, 3),

    // 3回 (1点)
    mkAb("dm-10", myIsTop, 3, 1, "田中 健太", oppPitcher1, "single", "中安打", "8", ["ball", "hit"], 0, 0),
    mkAb("dm-11", myIsTop, 3, 2, "渡辺 陽向", oppPitcher1, "groundout", "二ゴロ", "4-3", ["ball", "strike", "in_play"], 1, 1, 0, 0, [
      { id: "adv-4", runnerName: "田中 健太", from: "1B", to: "2B", method: "steal", isOut: false },
      { id: "adv-5", runnerName: "田中 健太", from: "2B", to: "3B", method: "other", isOut: false },
    ]),
    mkAb("dm-12", myIsTop, 3, 3, "山下 颯太", oppPitcher1, "walk", "四球", "", ["ball", "ball", "strike", "ball", "ball"], 0, 1),
    mkAb("dm-13", myIsTop, 3, 4, "山田 翔太", oppPitcher1, "sac_fly", "中犠飛", "8", ["foul", "in_play"], 1, 2, 1, 1, [
      { id: "adv-6", runnerName: "田中 健太", from: "3B", to: "HP", method: "sac", isOut: false },
    ]),
    mkAb("dm-14", myIsTop, 3, 5, "鈴木 蓮", oppPitcher1, "groundout", "遊ゴロ", "6-3", ["in_play"], 1, 3),

    // 4回 (2点)
    mkAb("dm-15", myIsTop, 4, 6, "高橋 陸", oppPitcher1, "single", "右安打", "9", ["strike", "ball", "hit"], 0, 0),
    mkAb("dm-16", myIsTop, 4, 7, "山本 大翔", oppPitcher1, "flyout", "三直", "5L", ["ball", "in_play"], 1, 1),
    mkAb("dm-17", myIsTop, 4, 8, "中村 颯", oppPitcher1, "strikeout", "見逃し三振", "", ["ball", "strike", "foul", "strike"], 1, 2),
    mkAb("dm-18", myIsTop, 4, 9, "小林 樹", oppPitcher1, "error", "遊失策", "6E", ["in_play"], 0, 2, 0, 0, [
      { id: "adv-7", runnerName: "高橋 陸", from: "1B", to: "2B", method: "error", isOut: false },
    ]),
    mkAb("dm-19", myIsTop, 4, 1, "田中 健太", oppPitcher2, "single", "左安打", "7", ["strike", "hit"], 0, 2, 1, 1, [
      { id: "adv-8", runnerName: "高橋 陸", from: "2B", to: "HP", method: "hit", isOut: false },
      { id: "adv-9", runnerName: "小林 樹", from: "1B", to: "3B", method: "hit", isOut: false },
    ]),
    mkAb("dm-20", myIsTop, 4, 2, "渡辺 陽向", oppPitcher2, "single", "中安打", "8", ["ball", "hit"], 0, 2, 1, 1, [
      { id: "adv-10", runnerName: "小林 樹", from: "3B", to: "HP", method: "hit", isOut: false },
      { id: "adv-11", runnerName: "田中 健太", from: "1B", to: "2B", method: "steal", isOut: false },
      { id: "adv-12", runnerName: "田中 健太", from: "2B", to: "3B", method: "hit", isOut: false },
    ]),
    mkAb("dm-21", myIsTop, 4, 3, "山下 颯太", oppPitcher2, "flyout", "右飛", "9", ["ball", "in_play"], 1, 3),

    // 5回 (2点)
    mkAb("dm-22", myIsTop, 5, 4, "山田 翔太", oppPitcher2, "hit_by_pitch", "死球", "", ["ball", "hbp"], 0, 0),
    mkAb("dm-23", myIsTop, 5, 5, "鈴木 蓮", oppPitcher2, "flyout", "左飛", "7", ["strike", "in_play"], 1, 1),
    mkAb("dm-24", myIsTop, 5, 6, "高橋 陸", oppPitcher2, "groundout", "一ゴロ", "3", ["in_play"], 1, 2, 0, 0, [
      { id: "adv-13", runnerName: "山田 翔太", from: "1B", to: "2B", method: "other", isOut: false },
    ]),
    mkAb("dm-25", myIsTop, 5, 7, "伊藤 蒼真", oppPitcher2, "home_run", "左越本塁打", "7", ["ball", "ball", "swinging_strike", "hit"], 0, 2, 2, 2, [
      { id: "adv-14", runnerName: "山田 翔太", from: "2B", to: "HP", method: "hit", isOut: false },
    ]),
    mkAb("dm-26", myIsTop, 5, 8, "中村 颯", oppPitcher2, "groundout", "三ゴロ", "5-3", ["strike", "in_play"], 1, 3),

    // 6回 (0点)
    mkAb("dm-27", myIsTop, 6, 9, "小西 湊", oppPitcher2, "groundout", "二ゴロ", "4-3", ["ball", "in_play"], 1, 1),
    mkAb("dm-28", myIsTop, 6, 1, "田中 健太", oppPitcher2, "flyout", "遊飛", "6", ["foul", "in_play"], 1, 2),
    mkAb("dm-29", myIsTop, 6, 2, "渡辺 陽向", oppPitcher2, "groundout", "遊ゴロ", "6-3", ["strike", "in_play"], 1, 3),

    // 7回 (0点)
    mkAb("dm-30", myIsTop, 7, 3, "山下 颯太", oppPitcher2, "single", "中安打", "8", ["ball", "hit"], 0, 0),
    mkAb("dm-31", myIsTop, 7, 4, "山田 翔太", oppPitcher2, "flyout", "中飛", "8", ["in_play"], 1, 1),
    mkAb("dm-32", myIsTop, 7, 5, "鈴木 蓮", oppPitcher2, "strikeout", "空振り三振", "", ["swinging_strike", "foul", "swinging_strike"], 1, 2),
    mkAb("dm-33", myIsTop, 7, 6, "高橋 陸", oppPitcher2, "groundout", "二ゴロ", "4-3", ["ball", "in_play"], 1, 3),
  ];

  const myStructure: ScorebookSheetStructure = {
    isTop: myIsTop,
    isMyTeamBatting: true,
    batters: myBatters,
    pitchers: [
      { id: "dp-1", order: 1, name: oppPitcher1, uniformNumber: "1", playerId: null, fromInning: 1, toInning: 4 },
      { id: "dp-2", order: 2, name: oppPitcher2, uniformNumber: "11", playerId: null, fromInning: 4, toInning: 7 },
    ],
    innings: [
      { inning: 1, columnCount: 1, runs: 2, hits: 3 },
      { inning: 2, columnCount: 1, runs: 0, hits: 0 },
      { inning: 3, columnCount: 1, runs: 1, hits: 1 },
      { inning: 4, columnCount: 1, runs: 2, hits: 3 },
      { inning: 5, columnCount: 1, runs: 2, hits: 1 },
      { inning: 6, columnCount: 1, runs: 0, hits: 0 },
      { inning: 7, columnCount: 1, runs: 0, hits: 1 },
    ],
    totalRuns: 7,
    totalHits: 9,
    totalErrors: 1,
  };

  const oppIsTop = !myIsTop;
  const oppBatters: ScorebookBatterSlot[] = Array.from({ length: 9 }, (_, i) => ({
    battingOrder: i + 1,
    name: `相手打者 ${i + 1}`,
    uniformNumber: String(i + 1),
    position: String(((i + 5) % 9) + 1),
    playerId: null,
    substitutions: [],
  }));

  const oppAtBats: ScorebookV2AtBat[] = [
    mkAb("do-1", oppIsTop, 1, 1, "相手打者 1", "鈴木 蓮", "groundout", "遊ゴロ", "6-3", ["strike", "in_play"], 1, 1),
    mkAb("do-2", oppIsTop, 1, 2, "相手打者 2", "鈴木 蓮", "strikeout", "見逃し三振", "", ["ball", "strike", "foul", "strike"], 1, 2),
    mkAb("do-3", oppIsTop, 1, 3, "相手打者 3", "鈴木 蓮", "flyout", "中飛", "8", ["in_play"], 1, 3),

    mkAb("do-4", oppIsTop, 2, 4, "相手打者 4", "鈴木 蓮", "double", "左二塁打", "7", ["ball", "hit"], 0, 0),
    mkAb("do-5", oppIsTop, 2, 5, "相手打者 5", "鈴木 蓮", "sac_bunt", "投犠打", "1-4", ["in_play"], 1, 1, 0, 0, [
      { id: "oa-1", runnerName: "相手打者 4", from: "2B", to: "3B", method: "sac", isOut: false },
    ]),
    mkAb("do-6", oppIsTop, 2, 6, "相手打者 6", "鈴木 蓮", "single", "中安打", "8", ["strike", "hit"], 0, 1, 1, 1, [
      { id: "oa-2", runnerName: "相手打者 4", from: "3B", to: "HP", method: "hit", isOut: false },
    ]),
    mkAb("do-7", oppIsTop, 2, 7, "相手打者 7", "鈴木 蓮", "strikeout", "空振り三振", "", ["swinging_strike", "foul", "swinging_strike"], 1, 2),
    mkAb("do-8", oppIsTop, 2, 8, "相手打者 8", "鈴木 蓮", "groundout", "二ゴロ", "4-3", ["in_play"], 1, 3),

    mkAb("do-9", oppIsTop, 3, 9, "相手打者 9", "鈴木 蓮", "flyout", "右飛", "9", ["ball", "in_play"], 1, 1),
    mkAb("do-10", oppIsTop, 3, 1, "相手打者 1", "鈴木 蓮", "walk", "四球", "", ["ball", "ball", "strike", "ball", "ball"], 0, 1),
    mkAb("do-11", oppIsTop, 3, 2, "相手打者 2", "鈴木 蓮", "double_play", "二ゴロ併殺", "4-6-3", ["in_play"], 2, 3),

    mkAb("do-12", oppIsTop, 4, 3, "相手打者 3", "鈴木 蓮", "single", "右安打", "9", ["hit"], 0, 0),
    mkAb("do-13", oppIsTop, 4, 4, "相手打者 4", "鈴木 蓮", "double", "左中間二塁打", "78", ["ball", "hit"], 0, 0, 1, 1, [
      { id: "oa-3", runnerName: "相手打者 3", from: "1B", to: "HP", method: "hit", isOut: false },
    ]),
    mkAb("do-14", oppIsTop, 4, 5, "相手打者 5", "鈴木 蓮", "groundout", "三ゴロ", "5-3", ["in_play"], 1, 1, 0, 0, [
      { id: "oa-4", runnerName: "相手打者 4", from: "2B", to: "3B", method: "other", isOut: false },
    ]),
    mkAb("do-15", oppIsTop, 4, 6, "相手打者 6", "鈴木 蓮", "sac_fly", "右犠飛", "9", ["ball", "in_play"], 1, 2, 1, 1, [
      { id: "oa-5", runnerName: "相手打者 4", from: "3B", to: "HP", method: "sac", isOut: false },
    ]),
    mkAb("do-16", oppIsTop, 4, 7, "相手打者 7", "鈴木 蓮", "strikeout", "空振り三振", "", ["strike", "swinging_strike", "swinging_strike"], 1, 3),

    mkAb("do-17", oppIsTop, 5, 8, "相手打者 8", "鈴木 蓮", "groundout", "遊ゴロ", "6-3", ["in_play"], 1, 1),
    mkAb("do-18", oppIsTop, 5, 9, "相手打者 9", "鈴木 蓮", "strikeout", "見逃し三振", "", ["strike", "ball", "strike", "strike"], 1, 2),
    mkAb("do-19", oppIsTop, 5, 1, "相手打者 1", "鈴木 蓮", "flyout", "左飛", "7", ["in_play"], 1, 3),

    mkAb("do-20", oppIsTop, 6, 2, "相手打者 2", "佐藤 陽太", "single", "中安打", "8", ["ball", "hit"], 0, 0),
    mkAb("do-21", oppIsTop, 6, 3, "相手打者 3", "佐藤 陽太", "double", "右二塁打", "9", ["strike", "hit"], 0, 0, 1, 1, [
      { id: "oa-6", runnerName: "相手打者 2", from: "1B", to: "HP", method: "hit", isOut: false },
    ]),
    mkAb("do-22", oppIsTop, 6, 4, "相手打者 4", "佐藤 陽太", "strikeout", "空振り三振", "", ["swinging_strike", "ball", "swinging_strike", "swinging_strike"], 1, 1),
    mkAb("do-23", oppIsTop, 6, 5, "相手打者 5", "佐藤 陽太", "flyout", "二飛", "4", ["in_play"], 1, 2),
    mkAb("do-24", oppIsTop, 6, 6, "相手打者 6", "佐藤 陽太", "groundout", "遊ゴロ", "6-3", ["in_play"], 1, 3),

    mkAb("do-25", oppIsTop, 7, 7, "相手打者 7", "佐藤 陽太", "groundout", "三ゴロ", "5-3", ["in_play"], 1, 1),
    mkAb("do-26", oppIsTop, 7, 8, "相手打者 8", "佐藤 陽太", "flyout", "中飛", "8", ["ball", "in_play"], 1, 2),
    mkAb("do-27", oppIsTop, 7, 9, "相手打者 9", "佐藤 陽太", "strikeout", "空振り三振", "", ["strike", "foul", "ball", "swinging_strike"], 1, 3),
  ];

  const oppStructure: ScorebookSheetStructure = {
    isTop: oppIsTop,
    isMyTeamBatting: false,
    batters: oppBatters,
    pitchers: [
      { id: "mp-1", order: 1, name: "鈴木 蓮", uniformNumber: "1", playerId: "demo-p-1", fromInning: 1, toInning: 5 },
      { id: "mp-2", order: 2, name: "佐藤 陽太", uniformNumber: "11", playerId: "demo-p-11", fromInning: 6, toInning: 7 },
    ],
    innings: [
      { inning: 1, columnCount: 1, runs: 0, hits: 0 },
      { inning: 2, columnCount: 1, runs: 1, hits: 2 },
      { inning: 3, columnCount: 1, runs: 0, hits: 0 },
      { inning: 4, columnCount: 1, runs: 2, hits: 2 },
      { inning: 5, columnCount: 1, runs: 0, hits: 0 },
      { inning: 6, columnCount: 1, runs: 1, hits: 2 },
      { inning: 7, columnCount: 1, runs: 0, hits: 0 },
    ],
    totalRuns: 4,
    totalHits: 6,
    totalErrors: 0,
  };

  return myIsTop
    ? {
        topStructure: myStructure,
        bottomStructure: oppStructure,
        topAtBats: myAtBats,
        bottomAtBats: oppAtBats,
      }
    : {
        topStructure: oppStructure,
        bottomStructure: myStructure,
        topAtBats: oppAtBats,
        bottomAtBats: myAtBats,
      };
}

/**
 * コンパイル済みシートモデルから、打席ID（優先）または `(inning, battingOrder, columnIndex)` で
 * 該当する1マス（打者一巡の2列目やタイブレーク配置走者マスを含む）を取得する純粋ヘルパー
 */
export function findCompiledScorebookCell(
  model: CompiledScorebookSheetModel | null | undefined,
  target: {
    atBatId?: string | null;
    inning: number;
    battingOrder: number;
    columnIndex?: number;
  }
): CompiledScorebookCell | null {
  if (!model) return null;
  const cells = Object.values(model.cellsByKey);
  if (target.atBatId) {
    const byId = cells.find((c) => c.atBat?.id === target.atBatId);
    if (byId) return byId;
  }
  const targetCol =
    target.columnIndex && target.columnIndex >= 1 ? target.columnIndex : 1;
  const byExactSlot = cells.find(
    (c) =>
      c.inning === target.inning &&
      c.battingOrder === target.battingOrder &&
      c.columnIndex === targetCol
  );
  if (byExactSlot) return byExactSlot;
  return (
    cells.find(
      (c) =>
        c.inning === target.inning && c.battingOrder === target.battingOrder
    ) ?? null
  );
}

