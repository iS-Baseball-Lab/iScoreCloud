// filepath: src/lib/liff/scorebook-validator.ts
import {
  hasCompanionCaughtStealingOnSameStealAttempt,
  isAerialMultiOutAtBat,
} from "@/lib/liff/baseball-official-rules";
import {
  harmonizeOcrFieldingAndLabel,
  normalizeLegacyForceOutAtBat,
} from "@/lib/liff/scorebook-fielding";
import {
  getCellQuadInStructure,
  quadToBoundingBox,
} from "@/lib/liff/scorebook-grid";
import { detectLiveAnchorDiscrepancies } from "@/lib/liff/scorebook-live-hybrid";
import {
  advanceSimpleOccupiedBases,
  applyTiebreakToSimpleBases,
  computeBasesAtInPlayFromAdvances,
  createEmptyBaseMap,
  isForceOutGroundout,
  reconcileSheetRunsAndRbi,
  resolveReachableBasesForOutCheck,
  simulateSheetRunners,
  type SimpleOccupiedBases,
} from "@/lib/liff/scorebook-runners";
import {
  isPickoffPitch,
  type CanonicalAtBatResult,
  type CanonicalPitchResult,
  type ExcessOutInningSpec,
  type FlaggedAtBatPrecedingRunnerSpec,
  type FlaggedAtBatReconcileItemSpec,
  type MissingOrderGapSpec,
  type ReconciledFlaggedAtBatItem,
  type ResolvedMissingAtBatItem,
  type ScorebookBatterSlot,
  type ScorebookRosterPlayer,
  type ScorebookSheetStructure,
  type ScorebookV2AtBat,
  type ScorebookValidationIssue,
} from "@/types/scorebook-v2";

/**
 * 1球ごとの投球履歴からボールカウント・ストライクカウントを厳密計算する
 * - バントファウル (bunt_foul) は 2ストライク後でもスリーバント失敗として 3ストライクに到達する
 * - 死球 (hbp)・牽制球 (pickoff_*)・ボーク (balk) は B/S カウントを増やさない（公認野球規則 5.05(b)(2)）
 */
export function computeCountFromPitches(pitches: CanonicalPitchResult[]): {
  balls: number;
  strikes: number;
} {
  let balls = 0;
  let strikes = 0;

  for (const p of pitches) {
    if (p === "ball") {
      balls = Math.min(4, balls + 1);
    } else if (
      p === "strike" ||
      p === "swinging_strike" ||
      p === "bunt_swinging" ||
      p === "bunt_foul"
    ) {
      strikes = Math.min(3, strikes + 1);
    } else if (p === "foul") {
      if (strikes < 2) {
        strikes += 1;
      }
    } else if (p === "hbp" || isPickoffPitch(p) || p === "balk") {
      // 死球・牽制・ボークは B/S カウントを増やさない
    }
    // in_play / hit も事前 B/S カウントを増やさない
  }

  return { balls, strikes };
}

/**
 * 自由記述の日本語結果ラベルから正規のDB集計コード(CanonicalAtBatResult)を推定・補完する
 */
export function inferCanonicalResultCode(
  rawCode: string | undefined | null,
  rawLabel: string | undefined | null
): CanonicalAtBatResult {
  const validCodes: Set<CanonicalAtBatResult> = new Set([
    "single",
    "double",
    "triple",
    "home_run",
    "walk",
    "intentional_walk",
    "hit_by_pitch",
    "interference",
    "sac_bunt",
    "sac_fly",
    "groundout",
    "flyout",
    "infield_fly",
    "strikeout",
    "dropped_third_strike_out",
    "dropped_third_strike",
    "double_play",
    "triple_play",
    "interference_out",
    "error",
    "fc",
    "other",
  ]);

  const label = (rawLabel || "").trim();
  const upper = label.toUpperCase();

  if (rawCode === "groundout" || rawCode === "flyout") {
    if (
      label.includes("三重殺") ||
      label.includes("トリプルプレー") ||
      /\bTP\b/i.test(upper)
    ) {
      return "triple_play";
    }
    if (
      label.includes("併殺") ||
      label.includes("ダブルプレー") ||
      label.includes("ゲッツー") ||
      /\bDP\b/i.test(upper)
    ) {
      return "double_play";
    }
    if (
      rawCode === "flyout" &&
      !label.includes("妨害") &&
      (label.includes("インフィールド") ||
        /\bIFF\b/i.test(upper) ||
        /^(?:[⌒︵︶∩^傘()\s]*)(?:[1-9]\s*)?I\.?F\.?F?(?:\s*\))?$/i.test(upper) ||
        /\((?:[1-9]\s*)?I\.?F\.?F?\)/i.test(upper))
    ) {
      return "infield_fly";
    }
  }

  if (rawCode && validCodes.has(rawCode as CanonicalAtBatResult)) {
    return rawCode as CanonicalAtBatResult;
  }

  if (upper.includes("HR") || label.includes("本塁打") || label.includes("ホームラン")) {
    return "home_run";
  }
  if (upper.includes("3B") || label.includes("三塁打")) {
    return "triple";
  }
  if (upper.includes("2B") || label.includes("二塁打")) {
    return "double";
  }
  if (
    upper === "1B" ||
    /^BH(?:[1-9](?:-[1-9])?)?$/i.test(upper) ||
    /^[1-9]BH$/i.test(upper) ||
    label.includes("単打") ||
    label.includes("安打") ||
    label.includes("ヒット") ||
    label.includes("内安")
  ) {
    return "single";
  }
  if (
    upper.includes("HBP") ||
    upper === "D" ||
    upper === "DB" ||
    /\bDB\b/.test(upper) ||
    label.includes("死球") ||
    label.includes("デッド")
  ) {
    return "hit_by_pitch";
  }
  if (upper === "IBB" || label.includes("申告敬遠") || label.includes("敬遠")) {
    return "intentional_walk";
  }
  if (upper === "BB" || upper === "B" || label.includes("四球")) {
    return "walk";
  }
  // インターフェア（打撃妨害 vs 守備妨害・反則打球）
  if (
    label.includes("守備妨害") ||
    label.includes("守妨") ||
    label.includes("反則打球") ||
    ((upper.includes("INT") || label.includes("インターフェア")) &&
      (label.includes("アウト") || label.includes("死")))
  ) {
    return "interference_out";
  }
  if (
    label.includes("打撃妨害") ||
    label.includes("打妨") ||
    upper === "INT" ||
    upper === "CI" ||
    label.includes("インターフェア")
  ) {
    return "interference";
  }
  // 振り逃げアウト vs 振り逃げセーフ（出塁）
  if (
    ((label.includes("振逃") || label.includes("振り逃げ")) &&
      (label.includes("アウト") ||
        label.includes("死") ||
        label.includes("失敗") ||
        /[1-9]-[1-9]/.test(upper))) ||
    /^K\s*2-3/i.test(upper) ||
    /^SO\s*2-3/i.test(upper)
  ) {
    return "dropped_third_strike_out";
  }
  if (
    label.includes("振逃") ||
    label.includes("振り逃げ") ||
    /^K\s*[-－ー]?\s*(?:E2|2E(?:-3)?)$/i.test(upper)
  ) {
    return "dropped_third_strike";
  }
  if (
    upper === "K" ||
    upper === "SO" ||
    label.includes("三振") ||
    label.includes("スリーバント失敗") ||
    label.includes("3バント失敗") ||
    label.includes("３バント失敗")
  ) {
    return "strikeout";
  }
  if (upper === "SF" || label.includes("犠飛")) {
    return "sac_fly";
  }
  if (upper.includes("TP") || label.includes("三重殺") || label.includes("トリプルプレー")) {
    return "triple_play";
  }
  if (
    upper.includes("DP") ||
    label.includes("併殺") ||
    label.includes("ゲッツー")
  ) {
    return "double_play";
  }
  if (
    label.includes("バント") &&
    !label.includes("犠打") &&
    !label.includes("送り")
  ) {
    if (label.includes("野選") || upper.includes("FC")) {
      return "fc";
    }
    if (
      label.includes("飛") ||
      label.includes("フライ") ||
      label.includes("直") ||
      label.includes("ライナー")
    ) {
      return "flyout";
    }
    if (
      label.includes("ゴロ") ||
      label.includes("封") ||
      label.includes("凡退")
    ) {
      return "groundout";
    }
  }
  if (upper === "SAC" || upper === "SH" || label.includes("犠打") || label.includes("バント")) {
    return "sac_bunt";
  }
  if (
    label.includes("インフィールド") ||
    upper.includes("IFF") ||
    /\bI\.?F\.?\b/.test(upper) ||
    /^[1-9]I\.?F\.?$/i.test(upper)
  ) {
    return "infield_fly";
  }
  const normErrToken = upper
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[Ａ-Ｚａ-ｚ]/g, (c) =>
      String.fromCharCode(c.charCodeAt(0) - 0xfee0)
    )
    .replace(/\s+/g, "")
    .replace(/[－ー―‐=＝→⇒➡]/g, "-");
  if (
    normErrToken.startsWith("E") ||
    /^[1-9]E(?:-[1-9])?$/.test(normErrToken) ||
    (/^[1-9]-E?[1-9]E?$/.test(normErrToken) && normErrToken.includes("E")) ||
    /\((?:E[1-9](?:-[1-9])?|[1-9]E(?:-[1-9])?)\)/.test(normErrToken) ||
    label.includes("失策") ||
    label.includes("悪送球") ||
    label.includes("エラー") ||
    /[投捕一二三遊左中右]失/.test(label)
  ) {
    return "error";
  }
  if (
    upper.includes("FC") ||
    upper === "OB" ||
    upper === "O.B." ||
    label.includes("野選")
  ) {
    return "fc";
  }
  if (
    label.includes("飛") ||
    label.includes("フライ") ||
    label.includes("直") ||
    label.includes("ライナー") ||
    label.includes("邪飛") ||
    upper === "L" ||
    upper === "F" ||
    /[1-9][FL]$/i.test(upper) ||
    /[⌒︵︶∩^]\s*[1-9]/.test(label) ||
    /[1-9]\s*[⌒︵︶∩^￣\u0304\u0305]/.test(label) ||
    /^[△▲(（][1-9][)）]?$/.test(label) ||
    /^[1-9][ー\-]$/.test(label)
  ) {
    return "flyout";
  }
  if (
    label.includes("ゴロ") ||
    label.includes("封殺") ||
    label.includes("二封") ||
    label.includes("三封") ||
    label.includes("本封") ||
    label.includes("タッチアウト") ||
    /^[1-9]-[1-9]/.test(upper) ||
    /^(?:[1-9]-)?[1-9](?:A|B|C|H|TO)$/i.test(normErrToken) ||
    /^[~〜][1-9]$/.test(label)
  ) {
    return "groundout";
  }
  if (/^[1-9]$/.test(upper)) {
    return "flyout";
  }

  return "other";
}

const KANJI_VARIANT_MAP: ReadonlyArray<readonly [RegExp, string]> = [
  [/髙/g, "高"],
  [/[﨑嵜]/g, "崎"],
  [/[齋齊]/g, "斎"],
  [/[邊邉]/g, "辺"],
  [/澤/g, "沢"],
  [/[濱濵]/g, "浜"],
  [/廣/g, "広"],
  [/櫻/g, "桜"],
  [/國/g, "国"],
  [/德/g, "徳"],
  [/栁/g, "柳"],
  [/[嶋嶌]/g, "島"],
  [/峯/g, "峰"],
  [/渡部/g, "渡部"],
];

function normalizePlayerNameForMatch(raw: string): string {
  let s = raw
    .replace(/[\s　・.()（）[\]【】#＃背番号選手代打代走守備投手]+/g, "")
    .trim()
    .toLowerCase();
  for (const [pattern, replacement] of KANJI_VARIANT_MAP) {
    s = s.replace(pattern, replacement);
  }
  // カタカナをひらがなに統一（よみがな比較用）
  s = s.replace(/[\u30a1-\u30f6]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60)
  );
  return s;
}

function countOrderedCharOverlap(a: string, b: string): number {
  if (!a || !b) return 0;
  let bIdx = 0;
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    const ch = a[i];
    const foundAt = b.indexOf(ch, bIdx);
    if (foundAt !== -1) {
      matches += 1;
      bIdx = foundAt + 1;
    }
  }
  return matches;
}

/**
 * 守備位置の表記揺れ（漢字・英語略称・数字）を UI/DB 共通コード（"1"〜"9" | "D" | ""）へ正規化する
 */
export function normalizePositionCode(
  rawPos: string | undefined | null
): string {
  const s = (rawPos || "").trim();
  if (!s) return "";
  const u = s.toUpperCase();

  if (
    /^(?:1\/D|1\/DH|P\/DH|P\/D|投\/DH|投\/D|投D)$/i.test(u) ||
    s.includes("投手兼DH")
  ) {
    return "1/D";
  }
  if (/^(?:D|DH|DP|EH|EP|EDH)[1-9]?$/i.test(u) || s.includes("指")) return "D";
  if (u === "1" || u === "P" || s.startsWith("投") || s.includes("ピッチャー")) {
    return "1";
  }
  if (u === "2" || u === "C" || s.startsWith("捕") || s.includes("キャッチャー")) {
    return "2";
  }
  if (u === "3" || u === "1B" || s.startsWith("一") || s.includes("ファースト")) {
    return "3";
  }
  if (u === "4" || u === "2B" || s.startsWith("二") || s.includes("セカンド")) {
    return "4";
  }
  if (u === "5" || u === "3B" || s.startsWith("三") || s.includes("サード")) {
    return "5";
  }
  if (u === "6" || u === "SS" || s.startsWith("遊") || s.includes("ショート")) {
    return "6";
  }
  if (u === "7" || u === "LF" || s.startsWith("左") || s.includes("レフト")) {
    return "7";
  }
  if (u === "8" || u === "CF" || s.startsWith("中") || s.includes("センター")) {
    return "8";
  }
  if (u === "9" || u === "RF" || s.startsWith("右") || s.includes("ライト")) {
    return "9";
  }

  const digitMatch = u.match(/^([1-9])\b/);
  if (digitMatch) return digitMatch[1];

  return "";
}

/**
 * 10行目以降（または order=0）の打順枠が「打席に立たない枠（DH制の10枠目・専任投手欄、または未記入の10行目）」か判定する。
 * - 該当打順の実打席データが1件でも存在する場合は常に false（全員打ち等の実打者を優先）
 * - slot.nonBatting が明示されていればそれを優先（完全空欄の10行目以降を除く）
 * - 未指定の既存データでも、1〜9番にDH（または既に投手）がいて10枠目が投手(position="1")の場合は自動的に true と判定する
 */
export function isNonBattingBatterSlot(
  slot: Pick<
    ScorebookBatterSlot,
    | "battingOrder"
    | "name"
    | "uniformNumber"
    | "position"
    | "playerId"
    | "nonBatting"
    | "substitutions"
  >,
  allBatters: ReadonlyArray<
    Pick<
      ScorebookBatterSlot,
      | "battingOrder"
      | "name"
      | "uniformNumber"
      | "position"
      | "playerId"
      | "nonBatting"
      | "substitutions"
    >
  >,
  atBats?: ReadonlyArray<Pick<ScorebookV2AtBat, "battingOrder">>
): boolean {
  const order = slot.battingOrder;
  if (order >= 1 && order <= 9) {
    return false;
  }
  if (order <= 0) {
    return true;
  }
  if (atBats && atBats.some((ab) => ab.battingOrder === order)) {
    return false;
  }
  if (slot.nonBatting === true) {
    return true;
  }

  const hasStarterIdentity = Boolean(
    (slot.name || "").trim() ||
      (slot.uniformNumber || "").trim() ||
      slot.playerId
  );
  const hasSubIdentity = (slot.substitutions || []).some((s) =>
    Boolean(
      (s.name || "").trim() || (s.uniformNumber || "").trim() || s.playerId
    )
  );
  if (!hasStarterIdentity && !hasSubIdentity) {
    return true;
  }

  if (slot.nonBatting === false) {
    return false;
  }

  const batters1to9 = allBatters.filter(
    (b) => b.battingOrder >= 1 && b.battingOrder <= 9
  );
  const hasDhIn1to9 = batters1to9.some((b) => {
    const pos = normalizePositionCode(b.position);
    return pos === "D" || pos === "1/D";
  });
  const hasPitcherIn1to9 = batters1to9.some((b) => {
    const pos = normalizePositionCode(b.position);
    return pos === "1" || pos === "1/D";
  });
  const slotPos = normalizePositionCode(slot.position);
  const slotSubHasPitcher = (slot.substitutions || []).some(
    (s) => normalizePositionCode(s.position) === "1"
  );

  // DH制（1〜9番にDHが入り、10枠目に守備専任の先発・救援投手 P/1 が書かれているケース）
  // または 1〜9番に既に投手がいるのに10枠目にも投手が書かれているブルペン・継投欄ケース
  if (
    (slotPos === "1" || slotSubHasPitcher) &&
    (hasDhIn1to9 || hasPitcherIn1to9)
  ) {
    return true;
  }

  // 1〜9番にDHがおり投手が不在で、10枠目の守備位置が未読取("")のまま10人だけ書かれている場合もDH専任投手枠とみなす
  if (
    order === 10 &&
    allBatters.length === 10 &&
    slotPos === "" &&
    hasDhIn1to9 &&
    !hasPitcherIn1to9
  ) {
    return true;
  }

  return false;
}

/**
 * 実際に打席へ入る有効打順の循環人数（通常9、DH制10人表記も9、全員打ちで10番以降が打つ場合のみ10以上）を算出する
 */
export function resolveEffectiveBattingCycleFromBatters(
  batters: ReadonlyArray<
    Pick<
      ScorebookBatterSlot,
      | "battingOrder"
      | "name"
      | "uniformNumber"
      | "position"
      | "playerId"
      | "nonBatting"
      | "substitutions"
    >
  >,
  atBats?: ReadonlyArray<Pick<ScorebookV2AtBat, "battingOrder">>
): number {
  let maxActiveOrder = 9;
  for (const b of batters) {
    if (
      b.battingOrder > maxActiveOrder &&
      !isNonBattingBatterSlot(b, batters, atBats)
    ) {
      maxActiveOrder = b.battingOrder;
    }
  }
  if (atBats) {
    for (const ab of atBats) {
      if ((ab.battingOrder || 0) > maxActiveOrder) {
        maxActiveOrder = ab.battingOrder;
      }
    }
  }
  return maxActiveOrder;
}

export function resolveEffectiveBattingCycleLength(
  structure?: Pick<ScorebookSheetStructure, "batters"> | null,
  atBats?: ReadonlyArray<Pick<ScorebookV2AtBat, "battingOrder">>
): number {
  return resolveEffectiveBattingCycleFromBatters(
    structure?.batters ?? [],
    atBats
  );
}

/**
 * 選手名・背番号からチーム登録選手IDを高精度ファジーマッチングする
 * ※重要: 手書き守備番号と背番号の取り違えで別人の名前に誤変換される事故を防ぐため、
 *   名前が明記されているのに1文字も一致しない選手へ背番号だけで強制置換しない安全設計。
 */
export function matchRosterPlayer(
  rawName: string | undefined | null,
  rawNumber: string | undefined | null,
  roster: ScorebookRosterPlayer[]
): ScorebookRosterPlayer | null {
  if (roster.length === 0) return null;

  const cleanNum = (rawNumber || "").replace(/[^0-9]/g, "").trim();
  const cleanName = normalizePlayerNameForMatch(rawName || "");

  let bestPlayer: ScorebookRosterPlayer | null = null;
  let bestScore = 0;

  for (const p of roster) {
    const pNum = p.uniformNumber.replace(/[^0-9]/g, "").trim();
    const pName = normalizePlayerNameForMatch(p.name);
    const pKana = p.nameKana ? normalizePlayerNameForMatch(p.nameKana) : "";

    const isExactNum = Boolean(cleanNum && pNum && cleanNum === pNum);
    let score = 0;

    if (cleanName && pName) {
      if (cleanName === pName || (pKana && cleanName === pKana)) {
        // フルネームまたはよみがな完全一致
        score = isExactNum ? 100 : 92;
      } else if (
        (cleanName.length >= 2 && pName.startsWith(cleanName)) ||
        (pName.length >= 2 && cleanName.startsWith(pName)) ||
        (cleanName.length >= 2 && pKana && pKana.startsWith(cleanName))
      ) {
        // 苗字（2文字以上）前方一致
        score = isExactNum ? 96 : 82;
      } else if (cleanName.length === 1 && pName.startsWith(cleanName)) {
        // 1文字苗字（森・林・原など）前方一致
        score = isExactNum ? 90 : 68;
      } else {
        // 手書き1文字誤読の救済（例: 3〜4文字中 length-1 文字以上が順序一致）
        const overlap = Math.max(
          countOrderedCharOverlap(cleanName, pName),
          countOrderedCharOverlap(pName, cleanName)
        );
        const minLen = Math.min(cleanName.length, pName.length);
        if (minLen >= 3 && overlap >= minLen - 1) {
          score = isExactNum ? 88 : 74;
        } else if (minLen >= 2 && overlap >= 2) {
          score = isExactNum ? 85 : 70;
        } else if (isExactNum && overlap >= 1) {
          // 背番号が完全一致し、かつ最低1文字（苗字の片方など）が一致する場合は高信頼
          score = 84;
        }
      }
    } else if (!cleanName && isExactNum) {
      // 名前が空欄で背番号のみ書かれている場合のみ背番号単独一致を許可
      score = 65;
    }

    if (score > bestScore) {
      bestScore = score;
      bestPlayer = p;
    }
  }

  return bestScore >= 65 ? bestPlayer : null;
}

/**
 * 同一イニング（同じ列）内で、指定された打順(targetOrder)が途中交代・継投の開始打順(thresholdOrder)に到達しているか判定する
 * - inningLeadOffOrder（そのイニングの先頭打順 1〜9等）が判明している場合は、先頭打者からの巡目オフセットで厳密比較
 * - 未指定の場合は、単純比較にフォールバック
 */
export function isBatterReachedInInningOrder(
  targetOrder: number,
  thresholdOrder: number,
  inningLeadOffOrder?: number | null,
  maxOrder = 9
): boolean {
  if (!thresholdOrder || thresholdOrder <= 0) return true;
  const cycle = Math.max(9, maxOrder, targetOrder, thresholdOrder);
  if (
    typeof inningLeadOffOrder === "number" &&
    inningLeadOffOrder >= 1 &&
    inningLeadOffOrder <= cycle
  ) {
    const targetOffset =
      (((targetOrder - inningLeadOffOrder) % cycle) + cycle) % cycle;
    const thresholdOffset =
      (((thresholdOrder - inningLeadOffOrder) % cycle) + cycle) % cycle;
    return targetOffset >= thresholdOffset;
  }
  return targetOrder >= thresholdOrder;
}

/**
 * 確定したシート骨格(打順・途中交代・継投)から、指定イニング時点の打者・投手を解決する
 * - イニング途中の投手交代（fromBatterOrder指定時）は先頭打順からの順序で厳密に切り替え
 * - fromBatterOrder未指定で同一イニングに複数投手が重なるケースでは、AIが打席横の交代線から読み取った投手名ヒント(ocrPitcherHint)も照合して割り当てる
 */
export function resolveActiveMatchupFromStructure(
  structure: ScorebookSheetStructure,
  inning: number,
  battingOrder: number,
  ocrPitcherHint?: string,
  columnIndex?: number,
  inningLeadOffOrder?: number | null
): {
  batterName: string;
  batterPlayerId: string | null;
  pitcherName: string;
  pitcherPlayerId: string | null;
} {
  const maxOrder = resolveEffectiveBattingCycleLength(structure);
  const effectiveLeadOff =
    typeof inningLeadOffOrder === "number" && inningLeadOffOrder >= 1
      ? inningLeadOffOrder
      : inning === 1
      ? 1
      : null;
  const colIdx = Math.max(1, columnIndex ?? 1);

  const slot = structure.batters.find((b) => b.battingOrder === battingOrder);
  let batterName = slot?.name || "";
  let batterPlayerId = slot?.playerId || null;

  if (slot && slot.substitutions.length > 0) {
    const applicableSubs = slot.substitutions
      .filter((s) => {
        if (s.subType === "TR" || s.name.trim() === "") return false;
        if (s.inningEntered < inning) return true;
        if (s.inningEntered > inning) return false;
        const subCol =
          typeof s.enteredColumnIndex === "number" && s.enteredColumnIndex >= 1
            ? s.enteredColumnIndex
            : 1;
        if (colIdx < subCol) {
          return false;
        }
        // 代走(PR)はその回の出塁後に入るため、同一イニング内は打者一巡の次列以降のみ打席に立つ
        if (s.subType === "PR") {
          return colIdx > subCol;
        }
        if (
          typeof s.enteredFromBatterOrder === "number" &&
          s.enteredFromBatterOrder >= 1 &&
          colIdx === subCol
        ) {
          return isBatterReachedInInningOrder(
            battingOrder,
            s.enteredFromBatterOrder,
            effectiveLeadOff,
            maxOrder
          );
        }
        return true;
      })
      .sort((a, b) => a.inningEntered - b.inningEntered);
    if (applicableSubs.length > 0) {
      const latest = applicableSubs[applicableSubs.length - 1];
      batterName = latest.name;
      batterPlayerId = latest.playerId;
    }
  }

  let pitcherName = "";
  let pitcherPlayerId: string | null = null;
  if (structure.pitchers.length > 0) {
    const isMidInningStint = (
      p: ScorebookSheetStructure["pitchers"][number]
    ) =>
      (typeof p.fromBatterOrder === "number" && p.fromBatterOrder >= 1) ||
      (typeof p.fromColumnIndex === "number" && p.fromColumnIndex >= 2);

    const hasExplicitMidInningChangeInInning = structure.pitchers.some(
      (p, pIdx) => pIdx > 0 && p.fromInning === inning && isMidInningStint(p)
    );

    if (hasExplicitMidInningChangeInInning) {
      const inningMetaForPitcher = structure.innings.find(
        (m) => m.inning === inning
      );
      let chosenStint = structure.pitchers[0];
      for (let pIdx = 0; pIdx < structure.pitchers.length; pIdx++) {
        const p = structure.pitchers[pIdx];
        const nextP = structure.pitchers[pIdx + 1];
        const effectiveToInning = Math.max(
          p.toInning,
          nextP && nextP.fromInning === inning && isMidInningStint(nextP)
            ? inning
            : p.toInning
        );
        if (inning < p.fromInning || inning > effectiveToInning) {
          continue;
        }
        if (pIdx === 0 || inning > p.fromInning) {
          chosenStint = p;
          continue;
        }
        // p.fromInning === inning
        const pCol =
          typeof p.fromColumnIndex === "number" && p.fromColumnIndex >= 1
            ? p.fromColumnIndex
            : 1;
        if (colIdx < pCol) {
          continue;
        }
        const colEffectiveLeadOff =
          colIdx >= 2 && inningMetaForPitcher?.wrapStyle === "bottom_wrap"
            ? 1
            : effectiveLeadOff;
        if (
          colIdx === pCol &&
          typeof p.fromBatterOrder === "number" &&
          p.fromBatterOrder >= 1 &&
          !isBatterReachedInInningOrder(
            battingOrder,
            p.fromBatterOrder,
            colEffectiveLeadOff,
            maxOrder
          )
        ) {
          continue;
        }
        chosenStint = p;
      }
      pitcherName = chosenStint.name;
      pitcherPlayerId = chosenStint.playerId;
    } else {
      const matchingStints = structure.pitchers.filter(
        (p) => inning >= p.fromInning && inning <= p.toInning
      );
      let chosenStint =
        matchingStints[0] || structure.pitchers[structure.pitchers.length - 1];

      // 同一イニング途中の継投で複数投手が重なる場合（matchingStints.length > 1）や
      // 該当イニングが全スパン外の場合（matchingStints.length === 0）のみ投手名ヒントで照合する。
      // ※matchingStints.length === 1 のときに旧投手名ヒントで交代前の投手へ先祖返りする不具合を防ぐ。
      const cleanHint = normalizePlayerNameForMatch(ocrPitcherHint || "");
      if (cleanHint && matchingStints.length !== 1) {
        const pool =
          matchingStints.length > 1 ? matchingStints : structure.pitchers;
        const hintMatched = pool.find((p) => {
          const cleanP = normalizePlayerNameForMatch(p.name);
          if (!cleanP) return false;
          return (
            cleanP === cleanHint ||
            cleanP.includes(cleanHint) ||
            cleanHint.includes(cleanP)
          );
        });
        if (hintMatched) {
          chosenStint = hintMatched;
        }
      }

      pitcherName = chosenStint.name;
      pitcherPlayerId = chosenStint.playerId;
    }
  }

  return {
    batterName,
    batterPlayerId,
    pitcherName,
    pitcherPlayerId,
  };
}

/**
 * シート骨格（スタメン・代打PH・代走PR・守備交代DEF・継投投手）の変更を既存の打席リストおよび塁上走者名へ精密同期する
 * - enteredAtBatId / enteredFromBatterOrder が記録されている交代は、回途中・打者一巡・タイブレークを問わずその起点打席以降に厳密適用
 * - 代走(PR)は同一イニングの出塁打席（1打席目）を上書きせず、後続の走塁および次回以降の打席へ適用
 * - 回途中の投手交代（fromBatterOrder指定時、または同一回に複数スティントが重なるケース）も各打席へ正確に反映
 */
export function syncSheetAtBatsWithStructure(
  atBats: ScorebookV2AtBat[],
  structure: ScorebookSheetStructure
): ScorebookV2AtBat[] {
  if (atBats.length === 0) return atBats;

  const maxOrder = resolveEffectiveBattingCycleLength(structure, atBats);
  const atBatIndexById = new Map<string, number>();
  const leadOffByInning = new Map<number, number>();
  atBats.forEach((ab, idx) => {
    atBatIndexById.set(ab.id, idx);
    if (!leadOffByInning.has(ab.inning)) {
      leadOffByInning.set(ab.inning, ab.battingOrder);
    }
  });

  const hasReachedInningThresholdAt = (
    targetIdx: number,
    targetAb: ScorebookV2AtBat,
    thresholdInning: number,
    thresholdOrder?: number | null,
    thresholdCol?: number | null
  ): boolean => {
    if (targetAb.inning > thresholdInning) return true;
    if (targetAb.inning < thresholdInning) return false;
    const tCol =
      typeof thresholdCol === "number" && thresholdCol >= 1 ? thresholdCol : 1;
    const abCol = Math.max(1, targetAb.columnIndex || 1);
    if (abCol < tCol) return false;
    if (abCol > tCol) return true;
    if (typeof thresholdOrder !== "number" || thresholdOrder < 1) return true;

    const exactIdx = atBats.findIndex(
      (a) =>
        a.inning === thresholdInning &&
        Math.max(1, a.columnIndex || 1) === tCol &&
        a.battingOrder === thresholdOrder
    );
    if (exactIdx !== -1) {
      return targetIdx >= exactIdx;
    }

    const leadOff =
      leadOffByInning.get(thresholdInning) ??
      (thresholdInning === 1 ? 1 : null);
    const fallbackLeadOff =
      abCol >= 2 &&
      structure.innings.find((m) => m.inning === thresholdInning)?.wrapStyle ===
        "bottom_wrap"
        ? 1
        : leadOff;
    return isBatterReachedInInningOrder(
      targetAb.battingOrder,
      thresholdOrder,
      fallbackLeadOff,
      maxOrder
    );
  };

  const firstPass = atBats.map((ab, idx) => {
    const slot = structure.batters.find(
      (b) => b.battingOrder === ab.battingOrder
    );

    let resolvedBatterName = slot?.name || "";
    let resolvedBatterPlayerId = slot?.playerId || null;

    if (slot && slot.substitutions.length > 0) {
      const activeSubs = slot.substitutions
        .map((sub, subOrderIdx) => ({ sub, subOrderIdx }))
        .filter(({ sub }) => {
          if (sub.subType === "TR" || sub.name.trim() === "") return false;
          if (sub.enteredAtBatId && atBatIndexById.has(sub.enteredAtBatId)) {
            const enteredIdx =
              atBatIndexById.get(sub.enteredAtBatId) ?? Number.MAX_SAFE_INTEGER;
            return idx >= enteredIdx;
          }
          if (sub.inningEntered < ab.inning) return true;
          if (sub.inningEntered > ab.inning) return false;

          const colIdx = Math.max(1, ab.columnIndex || 1);
          const subCol =
            typeof sub.enteredColumnIndex === "number" &&
            sub.enteredColumnIndex >= 1
              ? sub.enteredColumnIndex
              : 1;
          if (colIdx < subCol) {
            return false;
          }
          if (sub.subType === "PR") {
            if (colIdx > subCol) return true;
            const hasPriorSameOrderInInning = atBats
              .slice(0, idx)
              .some(
                (prev) =>
                  prev.inning === ab.inning &&
                  prev.battingOrder === ab.battingOrder
              );
            return hasPriorSameOrderInInning;
          }
          if (
            typeof sub.enteredFromBatterOrder === "number" &&
            sub.enteredFromBatterOrder >= 1
          ) {
            return hasReachedInningThresholdAt(
              idx,
              ab,
              sub.inningEntered,
              sub.enteredFromBatterOrder,
              subCol
            );
          }
          return true;
        })
        .sort((a, b) => {
          if (a.sub.inningEntered !== b.sub.inningEntered) {
            return a.sub.inningEntered - b.sub.inningEntered;
          }
          const idxA =
            a.sub.enteredAtBatId && atBatIndexById.has(a.sub.enteredAtBatId)
              ? (atBatIndexById.get(a.sub.enteredAtBatId) ?? -1)
              : -1;
          const idxB =
            b.sub.enteredAtBatId && atBatIndexById.has(b.sub.enteredAtBatId)
              ? (atBatIndexById.get(b.sub.enteredAtBatId) ?? -1)
              : -1;
          if (idxA !== idxB) return idxA - idxB;
          return a.subOrderIdx - b.subOrderIdx;
        });

      if (activeSubs.length > 0) {
        const latest = activeSubs[activeSubs.length - 1].sub;
        resolvedBatterName = latest.name;
        resolvedBatterPlayerId = latest.playerId;
      }
    }

    const inningLeadOff =
      leadOffByInning.get(ab.inning) ?? (ab.inning === 1 ? 1 : null);
    let resolvedPitcherName = "";
    let resolvedPitcherPlayerId: string | null = null;

    const isMidInningPitcherStint = (
      p: ScorebookSheetStructure["pitchers"][number]
    ) =>
      (typeof p.fromBatterOrder === "number" && p.fromBatterOrder >= 1) ||
      (typeof p.fromColumnIndex === "number" && p.fromColumnIndex >= 2);

    const hasExplicitMidInningPitcherInAbInning = structure.pitchers.some(
      (p, pIdx) =>
        pIdx > 0 && p.fromInning === ab.inning && isMidInningPitcherStint(p)
    );

    if (hasExplicitMidInningPitcherInAbInning && structure.pitchers.length > 0) {
      let chosenStint = structure.pitchers[0];
      for (let pIdx = 0; pIdx < structure.pitchers.length; pIdx++) {
        const p = structure.pitchers[pIdx];
        const nextP = structure.pitchers[pIdx + 1];
        const effectiveToInning = Math.max(
          p.toInning,
          nextP && nextP.fromInning === ab.inning && isMidInningPitcherStint(nextP)
            ? ab.inning
            : p.toInning
        );
        if (ab.inning < p.fromInning || ab.inning > effectiveToInning) {
          continue;
        }
        if (
          pIdx === 0 ||
          hasReachedInningThresholdAt(
            idx,
            ab,
            p.fromInning,
            p.fromBatterOrder,
            p.fromColumnIndex
          )
        ) {
          chosenStint = p;
        }
      }
      resolvedPitcherName = chosenStint.name;
      resolvedPitcherPlayerId = chosenStint.playerId;
    } else {
      const matchup = resolveActiveMatchupFromStructure(
        structure,
        ab.inning,
        ab.battingOrder,
        ab.pitcherName,
        ab.columnIndex,
        inningLeadOff
      );
      resolvedPitcherName = matchup.pitcherName;
      resolvedPitcherPlayerId = matchup.pitcherPlayerId;
    }

    const nextBatterName = ab.manualBatterOverride
      ? ab.batterName
      : resolvedBatterName || ab.batterName;
    const nextBatterPlayerId = ab.manualBatterOverride
      ? ab.batterPlayerId
      : resolvedBatterName
      ? resolvedBatterPlayerId
      : ab.batterPlayerId;

    const nextPitcherName = ab.manualPitcherOverride
      ? ab.pitcherName
      : resolvedPitcherName || ab.pitcherName;
    const nextPitcherPlayerId = ab.manualPitcherOverride
      ? ab.pitcherPlayerId
      : resolvedPitcherName
      ? resolvedPitcherPlayerId
      : ab.pitcherPlayerId;

    const nextAdvances = ab.advances.map((adv) => {
      if (adv.from === "BAT" && nextBatterName.trim() !== "") {
        return { ...adv, runnerName: nextBatterName };
      }
      return adv;
    });

    return {
      ...ab,
      batterName: nextBatterName,
      batterPlayerId: nextBatterPlayerId,
      pitcherName: nextPitcherName,
      pitcherPlayerId: nextPitcherPlayerId,
      advances: nextAdvances,
    };
  });

  // 2パス目: シミュレーション結果を用いて後続打席の明示進塁(runnerName)も新しい打者名・代走名へ同期
  const snapshots = simulateSheetRunners(firstPass, structure);
  return firstPass.map((ab) => {
    const snap = snapshots.get(ab.id);
    if (!snap || ab.advances.length === 0) return ab;

    let advChanged = false;
    const syncedAdvances = ab.advances.map((adv) => {
      if (adv.from === "BAT" || adv.method === "tiebreak") return adv;
      const byExplicitId = snap.precedingRunners.find(
        (pr) =>
          pr.inPlayExplicitMove?.id === adv.id ||
          pr.inPlayExplicitMoves.some((m) => m.id === adv.id) ||
          pr.prePlayMoves.some((pm) => pm.id === adv.id)
      );
      if (byExplicitId && byExplicitId.runner.name.trim() !== "") {
        if (adv.runnerName !== byExplicitId.runner.name) {
          advChanged = true;
          return { ...adv, runnerName: byExplicitId.runner.name };
        }
        return adv;
      }
      const byStartBase = snap.basesBefore[adv.from];
      if (byStartBase && byStartBase.name.trim() !== "") {
        if (adv.runnerName !== byStartBase.name) {
          advChanged = true;
          return { ...adv, runnerName: byStartBase.name };
        }
      }
      return adv;
    });

    return advChanged ? { ...ab, advances: syncedAdvances } : ab;
  });
}

export interface ValidateScorebookSheetOptions {
  anchorAtBats?: ReadonlyArray<ScorebookV2AtBat> | null;
  confirmedLiveDiffIds?: ReadonlySet<string>;
}

/**
 * 1シート分（先攻または後攻）の打席イベント配列に対して、野球ルール状態機械による多角検算を実行する
 */
export function validateScorebookSheet(
  atBats: ScorebookV2AtBat[],
  structure?: ScorebookSheetStructure | null,
  isTopOverride?: boolean,
  options?: ValidateScorebookSheetOptions
): ScorebookValidationIssue[] {
  const issues: ScorebookValidationIssue[] = [];
  if (
    atBats.length === 0 &&
    (!structure || !Array.isArray(structure.innings) || structure.innings.length === 0)
  ) {
    return issues;
  }

  const isTop =
    typeof isTopOverride === "boolean"
      ? isTopOverride
      : atBats.length > 0
      ? atBats[0].isTop
      : true;
  const sideLabel = isTop ? "表" : "裏";

  const lineupCycle = resolveEffectiveBattingCycleLength(structure, atBats);

  // イニング別に整列（イニング昇順 -> columnIndex昇順 -> 元の出現順）
  const inningsMap = new Map<number, ScorebookV2AtBat[]>();
  for (const rawAb of atBats) {
    const ab = normalizeLegacyForceOutAtBat(rawAb);
    const list = inningsMap.get(ab.inning) || [];
    list.push(ab);
    inningsMap.set(ab.inning, list);
  }

  const allInningsSet = new Set<number>(inningsMap.keys());
  if (structure?.innings) {
    for (const meta of structure.innings) {
      if (typeof meta.inning === "number" && meta.inning >= 1) {
        allInningsSet.add(meta.inning);
      }
    }
  }

  const sortedInnings = Array.from(allInningsSet).sort((a, b) => a - b);
  let expectedNextBatterOrder: number | null = 1;

  for (let idx = 0; idx < sortedInnings.length; idx++) {
    const inning = sortedInnings[idx];
    const inningEvents = inningsMap.get(inning) || [];
    const isLastRecordedInning = idx === sortedInnings.length - 1;

    if (inningEvents.length === 0) {
      const emptyMeta = structure?.innings.find((m) => m.inning === inning);
      const maybeSkippedFinalBottom =
        !isTop &&
        isLastRecordedInning &&
        inning >= 3 &&
        (emptyMeta?.runs ?? 0) === 0 &&
        (emptyMeta?.hits ?? 0) === 0 &&
        (emptyMeta?.columnCount ?? 1) <= 1;

      if (!maybeSkippedFinalBottom) {
        issues.push({
          id: `empty-inning-${isTop ? "t" : "b"}-${inning}`,
          severity: "error",
          inning,
          isTop,
          category: "outs",
          message: `${inning}回${sideLabel}の打席データが0件になっています（試合が行われたイニングで0打席はあり得ません）。該当回の「AI再解析」または「打席追加」を行ってください。`,
        });
      }
      expectedNextBatterOrder = null;
      continue;
    }

    // 1. 先頭打者の打順連続性チェック（列ズレ検知の要！）
    const firstAb = inningEvents[0];
    if (
      expectedNextBatterOrder !== null &&
      firstAb.battingOrder !== expectedNextBatterOrder
    ) {
      issues.push({
        id: `order-${isTop ? "t" : "b"}-${inning}-${firstAb.id}`,
        severity: "error",
        atBatId: firstAb.id,
        inning,
        isTop,
        battingOrder: firstAb.battingOrder,
        category: "order",
        message: `${inning}回${sideLabel}の先頭打者が${firstAb.battingOrder}番になっています（前イニング終了順からは${expectedNextBatterOrder}番のはずです）。列ズレまたは前イニングの盗塁死・牽制死を確認してください。`,
      });
    }

    const initialTiebreakOuts = Math.min(
      2,
      Math.max(0, firstAb.tiebreakInitialOuts || 0)
    );
    const inningSnapshots = simulateSheetRunners(inningEvents, structure);
    const resolveEffectiveAtBatOuts = (
      targetAb: ScorebookV2AtBat,
      targetSnap?: ReturnType<typeof simulateSheetRunners> extends Map<
        string,
        infer V
      >
        ? V
        : never
    ): number => {
      const rawOuts = Math.max(0, targetAb.outsInPlay);
      const snapDelta = targetSnap
        ? Math.max(0, targetSnap.outsAfter - targetSnap.outsBefore)
        : 0;
      return Math.max(rawOuts, snapDelta);
    };
    const preTotalOuts =
      initialTiebreakOuts +
      inningEvents.reduce(
        (sum, x) => sum + resolveEffectiveAtBatOuts(x, inningSnapshots.get(x.id)),
        0
      );
    const preTotalRuns = inningEvents.reduce(
      (sum, x) => sum + Math.max(0, x.runsInPlay),
      0
    );
    const preMeta = structure?.innings.find((m) => m.inning === inning);
    const inningOutsCorroborated =
      preTotalOuts === 3 ||
      (isLastRecordedInning && !isTop && preTotalOuts <= 3 && preTotalRuns > 0);
    const inningRunsCorroborated =
      !preMeta || preMeta.runs === preTotalRuns;
    const inningLeadOffCorroborated =
      expectedNextBatterOrder === null ||
      firstAb.battingOrder === expectedNextBatterOrder;

    let inningOuts = initialTiebreakOuts;
    let inningRuns = 0;

    for (let i = 0; i < inningEvents.length; i++) {
      const ab = inningEvents[i];
      const snap = inningSnapshots.get(ab.id);
      const snapBasesBefore = snap?.basesBefore;
      let hasRowOrderJump = false;

      // 打順の1打席ごとの連続チェック
      if (i > 0) {
        const prevAb = inningEvents[i - 1];
        const expectedInInning = (prevAb.battingOrder % lineupCycle) + 1;
        if (ab.battingOrder !== expectedInInning) {
          hasRowOrderJump = true;
          issues.push({
            id: `seq-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "order",
            message: `${inning}回${sideLabel}で${prevAb.battingOrder}番の次に${ab.battingOrder}番が記録されています（通常は${expectedInInning}番）。空きマスの読み飛ばしがないか確認してください。`,
          });
        }
      }

      const needsFieldingPos =
        ab.resultCode === "groundout" ||
        ab.resultCode === "flyout" ||
        ab.resultCode === "single" ||
        ab.resultCode === "double" ||
        ab.resultCode === "triple" ||
        ab.resultCode === "sac_bunt" ||
        ab.resultCode === "sac_fly" ||
        ab.resultCode === "error" ||
        ab.resultCode === "double_play";
      const hasFieldingDigit = /[1-9]/.test(ab.battedDirection || "");

      if (needsFieldingPos && !hasFieldingDigit) {
        issues.push({
          id: `dir-missing-${ab.id}`,
          severity: "warning",
          atBatId: ab.id,
          inning,
          isTop,
          battingOrder: ab.battingOrder,
          category: "confidence",
          message: `インプレー打球（${ab.resultLabel}）の守備位置番号（1〜9）が未設定です。右下の数字を確認して選択してください。`,
        });
      } else if (
        ab.resultCode === "groundout" &&
        /^[789]-3$/.test((ab.battedDirection || "").trim())
      ) {
        issues.push({
          id: `dir-rare-ofg-${ab.id}`,
          severity: "warning",
          atBatId: ab.id,
          inning,
          isTop,
          battingOrder: ab.battingOrder,
          category: "confidence",
          message: `外野ゴロ一塁送球（${ab.battedDirection}）になっています。手書きの『4-3（二ゴロ）』や『6-3（遊ゴロ）』のにじみ誤読でないか確認してください。`,
        });
      }

      // 2. AI確信度チェック（イニングの3アウト・確定得点・打順連続・守備位置番号がすべて整合している単なるペンにじみマスでは過剰警告を抑止）
      const hasExplicitConfReason = Boolean(
        ab.confidenceReason && ab.confidenceReason.trim().length > 0
      );
      const isStructurallyCorroborated =
        inningOutsCorroborated &&
        inningRunsCorroborated &&
        inningLeadOffCorroborated &&
        !hasRowOrderJump &&
        ab.resultCode !== "other" &&
        (!needsFieldingPos || hasFieldingDigit);

      if (
        ab.confidence === "low" &&
        (hasExplicitConfReason || !isStructurallyCorroborated)
      ) {
        issues.push({
          id: `conf-${ab.id}`,
          severity: "warning",
          atBatId: ab.id,
          inning,
          isTop,
          battingOrder: ab.battingOrder,
          category: "confidence",
          message: `AIが手書き文字の判読に迷ったマスです${ab.confidenceReason ? `（${ab.confidenceReason}）` : ""}。拡大画像と照らし合わせて確認してください。`,
        });
      }

      // 3. 1球履歴(必須要件)の整合性チェック
      const isIntentionalWalk =
        ab.resultCode === "intentional_walk" ||
        ab.resultLabel.includes("敬遠") ||
        ab.resultLabel.toUpperCase().includes("IBB");
      const isZeroPitchAllowed =
        isIntentionalWalk ||
        (ab.resultCode === "other" &&
          ab.advances.some((a) => a.isOut && a.from !== "BAT"));

      const prePlayRunnerOuts = ab.advances.filter(
        (a) =>
          a.isOut &&
          a.from !== "BAT" &&
          (a.method === "caught_stealing" || a.method === "pickoff_out")
      ).length;
      const outsAtPitch = Math.min(3, inningOuts + prePlayRunnerOuts);
      const basesAtPlay = computeBasesAtInPlayFromAdvances(
        snapBasesBefore || createEmptyBaseMap(),
        ab.advances
      );
      const had1B =
        Boolean(snapBasesBefore?.["1B"]) ||
        ab.advances.some(
          (a) => a.from === "1B" || (a.from !== "BAT" && a.to === "1B")
        );
      const had2B =
        Boolean(snapBasesBefore?.["2B"]) ||
        ab.advances.some(
          (a) => a.from === "2B" || (a.from !== "BAT" && a.to === "2B")
        );
      const had3B =
        Boolean(snapBasesBefore?.["3B"]) ||
        ab.advances.some(
          (a) => a.from === "3B" || (a.from !== "BAT" && a.to === "3B")
        );

      if ((!ab.pitches || ab.pitches.length === 0) && !isZeroPitchAllowed) {
        issues.push({
          id: `pitch-empty-${ab.id}`,
          severity: "warning",
          atBatId: ab.id,
          inning,
          isTop,
          battingOrder: ab.battingOrder,
          category: "count",
          message: `1球ごとの投球順序が空になっています。BSO欄の投球記号を確認して追加してください。`,
        });
      } else if (ab.pitches && ab.pitches.length > 0) {
        const calc = computeCountFromPitches(ab.pitches);
        if (ab.resultCode === "walk" && !isIntentionalWalk && calc.balls < 4) {
          issues.push({
            id: `pitch-bb-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "count",
            message: `打席結果が「四球」ですが、投球履歴のボール数が${calc.balls}球です（申告敬遠の場合は「敬遠四球」を選択するかボール4球を確認してください）。`,
          });
        }
        if (
          calc.balls >= 4 &&
          ab.resultCode !== "walk" &&
          ab.resultCode !== "intentional_walk" &&
          ab.resultCode !== "other"
        ) {
          issues.push({
            id: `pitch-4balls-nonbb-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "count",
            message: `投球履歴がボール4球に達していますが、打席結果が「四球」以外（${ab.resultLabel}）になっています。`,
          });
        }
        if (
          (ab.resultCode === "strikeout" ||
            ab.resultCode === "dropped_third_strike_out" ||
            ab.resultCode === "dropped_third_strike") &&
          calc.strikes < 3
        ) {
          issues.push({
            id: `pitch-so-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "count",
            message: `打席結果が三振・振り逃げですが、投球履歴のストライク数が${calc.strikes}球です。見逃し/空振り/バントファウルの抜けを確認してください。`,
          });
        }
        if (
          calc.strikes >= 3 &&
          ab.resultCode !== "strikeout" &&
          ab.resultCode !== "dropped_third_strike_out" &&
          ab.resultCode !== "dropped_third_strike" &&
          ab.resultCode !== "other"
        ) {
          issues.push({
            id: `pitch-3strikes-nonso-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "count",
            message: `投球履歴が3ストライクに達していますが、打席結果が三振・振り逃げ以外（${ab.resultLabel}）になっています。`,
          });
        }

        // 2ストライク後のバントファウル（スリーバント失敗）および決着後余剰投球チェック
        let runningBalls = 0;
        let runningStrikes = 0;
        let hasThreeBuntFoul = false;
        let terminalReached = false;
        let hasExtraPitchAfterTerminal = false;
        for (const p of ab.pitches) {
          if (terminalReached) {
            hasExtraPitchAfterTerminal = true;
          }
          if (p === "bunt_foul" && runningStrikes >= 2) {
            hasThreeBuntFoul = true;
          }
          if (p === "ball") {
            runningBalls = Math.min(4, runningBalls + 1);
            if (runningBalls >= 4) terminalReached = true;
          } else if (
            p === "strike" ||
            p === "swinging_strike" ||
            p === "bunt_swinging" ||
            p === "bunt_foul"
          ) {
            runningStrikes = Math.min(3, runningStrikes + 1);
            if (runningStrikes >= 3) terminalReached = true;
          } else if (p === "foul" && runningStrikes < 2) {
            runningStrikes += 1;
          } else if (p === "hbp" || p === "in_play" || p === "hit") {
            terminalReached = true;
          }
        }
        if (hasThreeBuntFoul && ab.resultCode !== "strikeout") {
          issues.push({
            id: `pitch-3bunt-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "count",
            message: `2ストライク後に「バントファウル」が記録されています（公認野球規則 5.09(a)(4) によりボールデッドでスリーバント失敗＝三振となり、振り逃げもできません）。通常のファウルか打席結果を確認してください。`,
          });
        }
        if (hasExtraPitchAfterTerminal) {
          issues.push({
            id: `pitch-after-terminal-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "count",
            message: `打席決着（4ボール・3ストライク・死球・インプレー）の後に余分な投球履歴が記録されています。投球順序を確認してください。`,
          });
        }

        // 牽制球と塁上走者の整合チェック（1塁牽制 / 2塁牽制 / 3塁牽制）
        if (ab.pitches.some((p) => p === "pickoff")) {
          issues.push({
            id: `pitch-po-generic-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "runner",
            message: `塁未指定の「牽制」が含まれています。1塁牽制・2塁牽制・3塁牽制のいずれかを選択してください。`,
          });
        }
        if (ab.pitches.includes("pickoff_1b") && !had1B) {
          issues.push({
            id: `pitch-po1-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "runner",
            message: `1塁走者がいない場面で「1塁牽制」が記録されています。ボール記号（ー）や他塁牽制との見間違いがないか確認してください。`,
          });
        }
        if (ab.pitches.includes("pickoff_2b") && !had2B) {
          issues.push({
            id: `pitch-po2-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "runner",
            message: `2塁走者がいない場面で「2塁牽制」が記録されています。1塁牽制やボール記号との見間違いがないか確認してください。`,
          });
        }
        if (ab.pitches.includes("pickoff_3b") && !had3B) {
          issues.push({
            id: `pitch-po3-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "runner",
            message: `3塁走者がいない場面で「3塁牽制」が記録されています。他塁牽制やボール記号との見間違いがないか確認してください。`,
          });
        }
      }

      // ボーク（公認野球規則 6.02(a)）の走者有無および全走者一斉進塁チェック
      const hasBalkPitch = Boolean(ab.pitches?.includes("balk"));
      const balkAdvances = ab.advances.filter(
        (a) => a.method === "balk" && !a.isOut && a.from !== "BAT"
      );
      if (hasBalkPitch || balkAdvances.length > 0) {
        const initialActiveCount =
          (snapBasesBefore?.["1B"] ||
          ab.advances.some((a) => a.method === "tiebreak" && a.to === "1B")
            ? 1
            : 0) +
          (snapBasesBefore?.["2B"] ||
          ab.advances.some((a) => a.method === "tiebreak" && a.to === "2B")
            ? 1
            : 0) +
          (snapBasesBefore?.["3B"] ||
          ab.advances.some((a) => a.method === "tiebreak" && a.to === "3B")
            ? 1
            : 0);
        if (!had1B && !had2B && !had3B) {
          issues.push({
            id: `pitch-balk-empty-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "runner",
            message: `無走者の場面で「ボーク」が記録されています（無走者時の反則投球はボールになります）。`,
          });
        } else if (hasBalkPitch && balkAdvances.length === 0) {
          issues.push({
            id: `pitch-balk-adv-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "runner",
            message: `「ボーク」が記録されていますが、走者のボーク進塁（BK）が未登録です。走者進塁を確認してください。`,
          });
        } else if (
          balkAdvances.length > 0 &&
          initialActiveCount - prePlayRunnerOuts > balkAdvances.length &&
          ab.pitches?.filter((p) => p === "balk").length === 1
        ) {
          issues.push({
            id: `balk-partial-runners-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "runner",
            message: `ボーク時は公認野球規則 6.02(a) により塁上の全走者が1つずつ進塁します。未進塁の走者がいないか確認してください。`,
          });
        }
      }

      // 振り逃げ成立条件チェック（公認野球規則 5.05(a)(2) / 5.09(a)(2): 無死・一死で一塁走者ありの場面では不成立）
      if (
        (ab.resultCode === "dropped_third_strike" ||
          ab.resultCode === "dropped_third_strike_out") &&
        outsAtPitch < 2 &&
        Boolean(basesAtPlay["1B"])
      ) {
        issues.push({
          id: `dts-ineligible-${ab.id}`,
          severity: "warning",
          atBatId: ab.id,
          inning,
          isTop,
          battingOrder: ab.battingOrder,
          category: "outs",
          message: `無死または一死で一塁走者がいる場面では振り逃げは成立しません（捕球の有無にかかわらず打者は三振アウトになります）。`,
        });
      }

      // インフィールドフライの宣告条件チェック（無死または一死、かつ一・二塁または満塁、バント・ライナー除外）
      if (ab.resultCode === "infield_fly") {
        const isBuntOrLiner = /バント|^B|ライナー|直|[1-9]L/i.test(
          `${ab.battedDirection || ""} ${ab.resultLabel || ""}`
        );
        if (
          outsAtPitch >= 2 ||
          !basesAtPlay["1B"] ||
          !basesAtPlay["2B"] ||
          isBuntOrLiner
        ) {
          issues.push({
            id: `iff-cond-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "outs",
            message: `インフィールドフライは無死または一死で走者一・二塁（または満塁）の非バント・非ライナー飛球でのみ成立します。通常の内野フライ/ライナーでないか確認してください。`,
          });
        }
      }

      // 犠打（送りバント / スクイズ）・犠飛の成立条件チェック（公認野球規則 9.08）
      if (ab.resultCode === "sac_bunt") {
        const hasRunnerAtPlay = Boolean(
          basesAtPlay["1B"] || basesAtPlay["2B"] || basesAtPlay["3B"]
        );
        const hasInPlayRunnerOut = ab.advances.some(
          (a) =>
            a.isOut &&
            a.from !== "BAT" &&
            a.method !== "caught_stealing" &&
            a.method !== "pickoff_out"
        );
        const hasSafeInPlayAdvance = snap
          ? snap.precedingRunnerMoves.some(
              (m) =>
                !m.isOut &&
                m.from !== m.to &&
                m.method !== "steal" &&
                m.method !== "wp" &&
                m.method !== "pb" &&
                m.method !== "balk" &&
                m.method !== "indifference"
            )
          : ab.advances.some(
              (a) => !a.isOut && a.from !== "BAT" && a.from !== a.to
            );
        if (outsAtPitch >= 2 || !hasRunnerAtPlay) {
          issues.push({
            id: `sac-bunt-cond-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "outs",
            message: `犠打（送りバント）は無死または一死で走者がいる場面でのみ記録されます（2死または無走者のバントアウトは通常のゴロ/飛球アウトになります）。`,
          });
        } else if (hasInPlayRunnerOut) {
          issues.push({
            id: `sac-bunt-forceout-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "outs",
            message: `バントで先行走者がアウトになったプレーには犠打は記録されません（野選またはゴロアウトになります）。`,
          });
        } else if (!hasSafeInPlayAdvance) {
          issues.push({
            id: `sac-bunt-noadv-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "runner",
            message: `犠打（送りバント）が選択されていますが、進塁した走者がいません。走者進塁または通常のバントアウトを確認してください。`,
          });
        }
      } else if (ab.resultCode === "sac_fly") {
        const isBuntFly = /バント|^B/i.test(
          `${ab.battedDirection || ""} ${ab.resultLabel || ""}`
        );
        if (
          outsAtPitch >= 2 ||
          isBuntFly ||
          ab.runsInPlay < 1 ||
          ab.rbi < 1
        ) {
          issues.push({
            id: `sac-fly-cond-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "outs",
            message: `犠飛は無死または一死の非バント飛球（ファウルフライ含む）で、捕球後に走者が本塁生還して打点が記録される場合のみ成立します（二塁→三塁のタッチアップのみや失策生還は通常の飛球アウトになります）。`,
          });
        }
      }

      // 重盗時の盗塁死同時発生チェック（公認野球規則 9.07(d)）
      if (
        ab.advances.some(
          (a) =>
            !a.isOut &&
            a.method === "steal" &&
            hasCompanionCaughtStealingOnSameStealAttempt(a, ab.advances)
        )
      ) {
        issues.push({
          id: `steal-companion-cs-${ab.id}`,
          severity: "warning",
          atBatId: ab.id,
          inning,
          isTop,
          battingOrder: ab.battingOrder,
          category: "runner",
          message: `重盗で他の走者が盗塁死になった場合、公認野球規則 9.07(d) によりもう一方の走者の進塁には盗塁は記録されません（成績集計では自動で盗塁除外されますが、進塁理由を「野選/送球間」に変更できます）。`,
        });
      }

      // 4. 得点と本塁生還可能走者数の一致チェック
      const explicitHpAdvances = ab.advances.filter(
        (a) => a.to === "HP" && !a.isOut
      ).length;
      const simulatedHpMoves = snap
        ? snap.precedingRunnerMoves.filter((m) => m.to === "HP" && !m.isOut)
            .length +
          (snap.batterSummary.finalBase === "HP" &&
          !snap.batterSummary.isOutOnBases
            ? 1
            : 0)
        : explicitHpAdvances + (ab.resultCode === "home_run" ? 1 : 0);
      const isHomeRun = ab.resultCode === "home_run";
      if (ab.runsInPlay > 0 && simulatedHpMoves < ab.runsInPlay && !isHomeRun) {
        issues.push({
          id: `hp-mismatch-${ab.id}`,
          severity: "warning",
          atBatId: ab.id,
          inning,
          isTop,
          battingOrder: ab.battingOrder,
          category: "runs",
          message: `この打席で${ab.runsInPlay}点記録されていますが、生還可能な塁上走者が見当たりません（後続打席での個人得点「●」でないか確認してください）。`,
        });
      }

      if (ab.rbi > ab.runsInPlay) {
        issues.push({
          id: `rbi-exceeds-runs-${ab.id}`,
          severity: "warning",
          atBatId: ab.id,
          inning,
          isTop,
          battingOrder: ab.battingOrder,
          category: "runs",
          message: `この打席の打点（${ab.rbi}）が打席得点（${ab.runsInPlay}）を上回っています。打点を確認してください。`,
        });
      } else if (
        ab.rbi > 0 &&
        (ab.resultCode === "walk" ||
          ab.resultCode === "intentional_walk" ||
          ab.resultCode === "hit_by_pitch" ||
          ab.resultCode === "interference")
      ) {
        const isBasesLoaded = Boolean(
          basesAtPlay["1B"] && basesAtPlay["2B"] && basesAtPlay["3B"]
        );
        if (!isBasesLoaded || ab.rbi > 1) {
          issues.push({
            id: `rbi-invalid-walk-${ab.id}`,
            severity: "warning",
            atBatId: ab.id,
            inning,
            isTop,
            battingOrder: ab.battingOrder,
            category: "runs",
            message: `満塁以外の四死球・打撃妨害では打点はつきません（満塁押し出しのみ打点1）。後続打席での個人得点（●）と混同していないか確認してください。`,
          });
        }
      } else if (
        ab.rbi > 0 &&
        ((ab.resultCode === "double_play" &&
          !isAerialMultiOutAtBat(
            ab.resultCode,
            ab.battedDirection,
            ab.resultLabel
          )) ||
          ab.resultCode === "triple_play" ||
          ab.resultCode === "strikeout" ||
          ab.resultCode === "dropped_third_strike" ||
          ab.resultCode === "dropped_third_strike_out")
      ) {
        issues.push({
          id: `rbi-invalid-play-${ab.id}`,
          severity: "warning",
          atBatId: ab.id,
          inning,
          isTop,
          battingOrder: ab.battingOrder,
          category: "runs",
          message: `併殺打（内野ゴロ併殺）・三重殺・三振・振り逃げでの生還には野球規則上、打点は記録されません（打点0を確認してください）。`,
        });
      }

      inningOuts += resolveEffectiveAtBatOuts(ab, snap);
      inningRuns += ab.runsInPlay;

      if (inningOuts > 3) {
        issues.push({
          id: `outs-over-${ab.id}`,
          severity: "error",
          atBatId: ab.id,
          inning,
          isTop,
          battingOrder: ab.battingOrder,
          category: "outs",
          message: `${inning}回${sideLabel}の合計アウト数が${inningOuts}になっています（3アウト超過）。`,
        });
      }

      if (inningOuts === 3 && i < inningEvents.length - 1) {
        issues.push({
          id: `outs-extra-${inningEvents[i + 1].id}`,
          severity: "error",
          atBatId: inningEvents[i + 1].id,
          inning,
          isTop,
          battingOrder: inningEvents[i + 1].battingOrder,
          category: "outs",
          message: `すでに3アウトチェンジした後に後続打席が読み取られています。次イニングの打席が混入していないか確認してください。`,
        });
      }
    }

    // 5. イニング終了時（3アウト未満チェック ※最終裏サヨナラ・コールド除く）
    if (inningOuts < 3 && !(isLastRecordedInning && !isTop)) {
      const lastAb = inningEvents[inningEvents.length - 1];
      issues.push({
        id: `outs-under-${isTop ? "t" : "b"}-${inning}`,
        severity: "error",
        atBatId: lastAb.id,
        inning,
        isTop,
        battingOrder: lastAb.battingOrder,
        category: "outs",
        message: `${inning}回${sideLabel}の合計アウト数が${inningOuts}アウトで終わっています（通常は3アウト）。アウト丸数字（①②③）や盗塁死・併殺の見落としを確認してください。`,
      });
    }

    // 5-B. サヨナラ安打の塁打数上限チェック（公認野球規則 9.06(f)・(g)）
    if (
      !isTop &&
      isLastRecordedInning &&
      inningOuts < 3 &&
      inningRuns > 0 &&
      inningEvents.length > 0
    ) {
      const walkOffAb = inningEvents[inningEvents.length - 1]!;
      const isNonHrExtraBaseWalkOff =
        walkOffAb.resultCode === "double" || walkOffAb.resultCode === "triple";
      const isGroundRuleDoubleWalkOff =
        /(エンタイトル|GRD|ボールデッド)/i.test(
          `${walkOffAb.resultLabel || ""} ${walkOffAb.battedDirection || ""}`
        );
      if (
        isNonHrExtraBaseWalkOff &&
        !isGroundRuleDoubleWalkOff &&
        walkOffAb.runsInPlay === 1
      ) {
        const scoringAdv = walkOffAb.advances.find(
          (a) => !a.isOut && a.to === "HP" && a.from !== "BAT"
        );
        const winningFrom = scoringAdv?.from;
        const exceedsCap =
          (winningFrom === "3B" &&
            (walkOffAb.resultCode === "double" ||
              walkOffAb.resultCode === "triple")) ||
          (winningFrom === "2B" && walkOffAb.resultCode === "triple");
        if (exceedsCap) {
          const capLabel = winningFrom === "3B" ? "単打" : "二塁打";
          issues.push({
            id: `walkoff-hit-cap-${walkOffAb.id}`,
            severity: "warning",
            atBatId: walkOffAb.id,
            inning,
            isTop,
            battingOrder: walkOffAb.battingOrder,
            category: "runner",
            message: `サヨナラ打（決勝走者が${winningFrom === "3B" ? "3塁" : "2塁"}から生還）のため、公認野球規則 9.06(f)・(g) によりエンタイトル二塁打・本塁打を除き打者の記録は決勝走者が進んだ塁数（${capLabel}）が上限となります。`,
            suggestion: `結果コードを「${capLabel}」へ変更するか、エンタイトル二塁打の場合は表記を「エンタイトル2B」にしてください。`,
          });
        }
      }
    }

    // 6. Stage 1で確定したイニングスコアボード得点との完全一致チェック！
    const confirmedInningMeta = structure?.innings.find((m) => m.inning === inning);
    if (confirmedInningMeta && confirmedInningMeta.runs !== inningRuns) {
      const lastAb = inningEvents[inningEvents.length - 1];
      issues.push({
        id: `score-mismatch-${isTop ? "t" : "b"}-${inning}`,
        severity: "error",
        atBatId: lastAb.id,
        inning,
        isTop,
        battingOrder: lastAb.battingOrder,
        category: "runs",
        message: `スコアボード上の${inning}回${sideLabel}の得点（${confirmedInningMeta.runs}点）と、打席データから集計した得点（${inningRuns}点）が一致していません。`,
      });
    }

    // 次イニングの先頭打者を算出
    // ※最終打席で打者自身が完了せず走者盗塁死/牽制死/走塁死のみで3アウトになった場合は同じ打者が次回先頭になる
    const lastAb = inningEvents[inningEvents.length - 1];
    expectedNextBatterOrder = isRunnerOnlyInningEnd(lastAb)
      ? lastAb.battingOrder
      : (lastAb.battingOrder % lineupCycle) + 1;
  }

  // 7. 公認野球規則 5.11(a)(9)〜(12): DH解除（DHが守備位置へ入った際の投手打順組み込み確認）
  if (structure && Array.isArray(structure.batters)) {
    const nonBattingPitcherSlot = structure.batters.find(
      (b) =>
        b.battingOrder >= 10 &&
        isNonBattingBatterSlot(b, structure.batters, atBats) &&
        (normalizePositionCode(b.position) === "1" ||
          b.substitutions.some((s) => normalizePositionCode(s.position) === "1"))
    );
    if (nonBattingPitcherSlot) {
      const dhStarterMovedToField = structure.batters.find(
        (b) =>
          b.battingOrder >= 1 &&
          b.battingOrder <= 9 &&
          normalizePositionCode(b.position) === "D" &&
          b.substitutions.some((s) => {
            const p = normalizePositionCode(s.position);
            return /^[1-9]$/.test(p);
          })
      );
      if (dhStarterMovedToField) {
        const pitcherEnteredOrder1to9 = structure.batters.some(
          (b) =>
            b.battingOrder >= 1 &&
            b.battingOrder <= 9 &&
            b.substitutions.some((s) => {
              const p = normalizePositionCode(s.position);
              const matchesPlayer =
                (Boolean(nonBattingPitcherSlot.playerId) &&
                  s.playerId === nonBattingPitcherSlot.playerId) ||
                (nonBattingPitcherSlot.name.trim() !== "" &&
                  s.name.replace(/\s+/g, "") ===
                    nonBattingPitcherSlot.name.replace(/\s+/g, ""));
              return p === "1" || matchesPlayer;
            })
        );
        if (!pitcherEnteredOrder1to9) {
          const moveSub = dhStarterMovedToField.substitutions.find((s) =>
            /^[1-9]$/.test(normalizePositionCode(s.position))
          );
          issues.push({
            id: `dh-abolition-check-${isTop ? "t" : "b"}-${dhStarterMovedToField.battingOrder}`,
            severity: "warning",
            inning: moveSub?.inningEntered || 1,
            isTop,
            battingOrder: dhStarterMovedToField.battingOrder,
            category: "order",
            message: `${dhStarterMovedToField.battingOrder}番DH（${dhStarterMovedToField.name || "指名打者"}）が守備位置に就いた場合、公認野球規則 5.11(a)(9)〜(12) によりDHは消滅し、投手（${nonBattingPitcherSlot.name || "10枠目投手"}）は退いた野手の打順に入る必要があります。`,
            suggestion: "退いた野手の打順の途中交代に投手を追加してください。",
          });
        }
      }
    }
  }

  if (options?.anchorAtBats && options.anchorAtBats.length > 0) {
    const liveDiffs = detectLiveAnchorDiscrepancies(
      atBats,
      options.anchorAtBats,
      isTop,
      options.confirmedLiveDiffIds
    );
    issues.push(...liveDiffs);
  }

  return issues;
}

export function isRunnerOnlyInningEnd(ab: ScorebookV2AtBat): boolean {
  if (ab.resultCode !== "other") return false;
  if (
    ab.advances.some(
      (a) =>
        a.isOut &&
        (a.method === "caught_stealing" ||
          a.method === "pickoff_out" ||
          a.method === "interference_out" ||
          a.method === "appeal_out" ||
          a.method === "passing_out" ||
          a.method === "out_on_base")
    )
  ) {
    return true;
  }
  const label = (ab.resultLabel || "").trim();
  return /途中断|走塁死|盗塁死|牽制死|アピール|追い越|追越/.test(label);
}

/**
 * Stage 1 で確定済みの打順リスト（1番〜9番/N番）の厳密な循環則を用い、
 * ① 1回の先頭打順抜け（例: 2番から始まっている ➔ 1番抜け）
 * ② 同一イニング内の打順飛び（例: 1→2→4番 ➔ 3番抜け）
 * ③ 連続するイニング間の境界打順抜け（例: 1回が1→2→3→4番で終わり、2回が6番から始まっている ➔ 5番抜け！）
 * を自動検出し、再確認すべき候補マス座標ペア（前イニング末尾 vs 次イニング先頭 等）を生成する。
 */
export function detectMissingOrderGaps(
  atBats: ScorebookV2AtBat[],
  structure: ScorebookSheetStructure | null | undefined
): MissingOrderGapSpec[] {
  if (!structure || atBats.length === 0) return [];

  const lineupCycle = resolveEffectiveBattingCycleLength(structure, atBats);
  const stepOrder = (bo: number): number => (bo % lineupCycle) + 1;
  const gapCount = (expectedBo: number, actualBo: number): number =>
    (actualBo - expectedBo + lineupCycle) % lineupCycle;
  const expandMissingOrders = (expectedBo: number, count: number): number[] => {
    const res: number[] = [];
    let cur = expectedBo;
    for (let k = 0; k < count; k++) {
      res.push(cur);
      cur = stepOrder(cur);
    }
    return res;
  };

  const inningsMap = new Map<number, ScorebookV2AtBat[]>();
  for (const ab of atBats) {
    const arr = inningsMap.get(ab.inning) || [];
    arr.push(ab);
    inningsMap.set(ab.inning, arr);
  }
  const sortedInnings = Array.from(inningsMap.keys()).sort((a, b) => a - b);
  if (sortedInnings.length === 0) return [];

  const gaps: MissingOrderGapSpec[] = [];
  let seqNum = 1;
  const MAX_GAPS = 8;

  const summarizeInning = (inn: number, list: ScorebookV2AtBat[]): string => {
    const outs = list.reduce((s, x) => s + Math.max(0, x.outsInPlay), 0);
    const runs = list.reduce((s, x) => s + Math.max(0, x.runsInPlay), 0);
    const meta = structure.innings.find((m) => m.inning === inn);
    const seqText = list
      .map((x) => `${x.battingOrder}番(${x.resultLabel}, ${x.outsInPlay}死)`)
      .join("→");
    return `${inn}回: [${seqText}] 計${outs}アウト/${runs}点(確定得点:${meta?.runs ?? runs}点)`;
  };

  // 1. 1回の先頭が1番でない場合（例: 2番スタート ➔ 1番抜け）
  if (sortedInnings[0] === 1) {
    const inn1 = inningsMap.get(1) || [];
    if (inn1.length > 0 && inn1[0].battingOrder !== 1) {
      const g = gapCount(1, inn1[0].battingOrder);
      if (g >= 1 && g <= 3) {
        const missingOrders = expandMissingOrders(1, g);
        for (const bo of missingOrders) {
          if (gaps.length >= MAX_GAPS) break;
          const resolved = resolveActiveMatchupFromStructure(structure, 1, bo);
          gaps.push({
            gapId: `G${seqNum++}`,
            battingOrder: bo,
            batterName: resolved.batterName || `${bo}番打者`,
            kind: "lead_off_1st",
            targetInning: 1,
            candidates: [
              {
                inning: 1,
                columnIndex: 1,
                role: "single_inning",
              },
            ],
            contextHint: `1回先頭から${inn1[0].battingOrder}番の前に欠落している${bo}番打者 (${summarizeInning(
              1,
              inn1
            )})`,
          });
        }
      }
    }
  }

  // 2. 各イニング内の途中飛び ＆ 隣接イニング間の境界抜け
  for (let idx = 0; idx < sortedInnings.length; idx++) {
    if (gaps.length >= MAX_GAPS) break;
    const inn = sortedInnings[idx];
    const list = inningsMap.get(inn) || [];
    const innMeta = structure.innings.find((m) => m.inning === inn);
    const maxCols = Math.max(1, innMeta?.columnCount ?? 1);

    // 2-A. 同一イニング内の打順飛び（例: 1→2→4番 ➔ 3番抜け）
    for (let i = 1; i < list.length; i++) {
      if (gaps.length >= MAX_GAPS) break;
      const prev = list[i - 1];
      const cur = list[i];
      const expected = stepOrder(prev.battingOrder);
      const g = gapCount(expected, cur.battingOrder);
      if (g >= 1 && g <= 3) {
        const missingOrders = expandMissingOrders(expected, g);
        for (const bo of missingOrders) {
          if (gaps.length >= MAX_GAPS) break;
          const priorSameBoCount = list
            .slice(0, i)
            .filter((x) => x.battingOrder === bo).length;
          const subCol = Math.max(
            1,
            Math.min(
              Math.max(maxCols, priorSameBoCount + 1, cur.columnIndex || 1),
              Math.max(
                priorSameBoCount + 1,
                bo < prev.battingOrder &&
                  (cur.columnIndex || 1) > (prev.columnIndex || 1)
                  ? cur.columnIndex || 1
                  : prev.columnIndex || 1
              )
            )
          );
          const resolved = resolveActiveMatchupFromStructure(structure, inn, bo);
          gaps.push({
            gapId: `G${seqNum++}`,
            battingOrder: bo,
            batterName: resolved.batterName || `${bo}番打者`,
            kind: "intra_inning",
            targetInning: inn,
            insertAfterAtBatId: prev.id,
            candidates: [
              {
                inning: inn,
                columnIndex: subCol,
                role: "single_inning",
              },
            ],
            contextHint: `${inn}回内の${prev.battingOrder}番と${cur.battingOrder}番の間で読み飛ばされた${bo}番打者 (${summarizeInning(
              inn,
              list
            )})`,
          });
        }
      }
    }

    // 2-B. 隣接する次イニング（inn + 1）との境界抜け（例: 1回が1→2→3→4番で終了し、2回が6番から開始 ➔ 5番抜け！）
    if (idx < sortedInnings.length - 1) {
      const nextInn = sortedInnings[idx + 1];
      if (nextInn === inn + 1) {
        const nextList = inningsMap.get(nextInn) || [];
        if (list.length > 0 && nextList.length > 0) {
          const lastPrev = list[list.length - 1];
          const firstNext = nextList[0];
          const runnerEnd = isRunnerOnlyInningEnd(lastPrev);

          let g = 0;
          let expected = stepOrder(lastPrev.battingOrder);
          if (runnerEnd) {
            if (firstNext.battingOrder === lastPrev.battingOrder) {
              g = 0;
            } else if (firstNext.battingOrder === stepOrder(lastPrev.battingOrder)) {
              // 実は打席完了していたケースなので欠損マス自体は無し
              g = 0;
            } else {
              expected = lastPrev.battingOrder;
              g = gapCount(expected, firstNext.battingOrder);
            }
          } else {
            expected = stepOrder(lastPrev.battingOrder);
            g = gapCount(expected, firstNext.battingOrder);
          }

          if (g >= 1 && g <= 3) {
            const missingOrders = expandMissingOrders(expected, g);
            for (const bo of missingOrders) {
              if (gaps.length >= MAX_GAPS) break;
              const existingCountInPrev = list.filter(
                (x) => x.battingOrder === bo
              ).length;
              const prevTailCol = Math.min(
                maxCols,
                Math.max(lastPrev.columnIndex || 1, existingCountInPrev + 1)
              );
              const resolved = resolveActiveMatchupFromStructure(
                structure,
                inn,
                bo
              );
              gaps.push({
                gapId: `G${seqNum++}`,
                battingOrder: bo,
                batterName: resolved.batterName || `${bo}番打者`,
                kind: "inter_inning",
                prevInning: inn,
                nextInning: nextInn,
                candidates: [
                  {
                    inning: inn,
                    columnIndex: prevTailCol,
                    role: "prev_inning_tail",
                  },
                  {
                    inning: nextInn,
                    columnIndex: 1,
                    role: "next_inning_head",
                  },
                ],
                contextHint: `${inn}回終了(${lastPrev.battingOrder}番)と${nextInn}回先頭(${firstNext.battingOrder}番)の間で抜けている${bo}番打者。${summarizeInning(
                  inn,
                  list
                )} ／ ${summarizeInning(nextInn, nextList)}`,
              });
            }
          }
        }
      }
    }
  }

  return gaps;
}

function rebalanceInningOutsAfterRecovery(
  list: ScorebookV2AtBat[]
): ScorebookV2AtBat[] {
  if (list.length === 0) return list;
  const cloned = list.map((x) => ({
    ...x,
    advances: x.advances.map((a) => ({ ...a })),
  }));

  // イニング途中の安打・四死球・失策等の安全出塁打席で走塁死advancesが0件にもかかわらず
  // 後続打席でのアウト数字(Ⅱ/Ⅲ)が outsInPlay に乗っていた場合は先に0へ正規化し、
  // 逆に同一打席内で盗塁死＋封殺など複数走塁死が明示されている fc/other 打席は実走塁死数を反映する
  for (let i = 0; i < cloned.length; i++) {
    const ab = cloned[i];
    const explicitOutAdvCount = ab.advances.filter((a) => a.isOut).length;
    const isSafeReach =
      ab.resultCode === "single" ||
      ab.resultCode === "double" ||
      ab.resultCode === "triple" ||
      ab.resultCode === "home_run" ||
      ab.resultCode === "walk" ||
      ab.resultCode === "intentional_walk" ||
      ab.resultCode === "hit_by_pitch" ||
      ab.resultCode === "interference" ||
      ab.resultCode === "dropped_third_strike" ||
      ab.resultCode === "error";
    if (i < cloned.length - 1 && isSafeReach && explicitOutAdvCount === 0 && ab.outsInPlay > 0) {
      ab.outsInPlay = 0;
    } else if (
      (ab.resultCode === "fc" || ab.resultCode === "other") &&
      explicitOutAdvCount >= 2 &&
      ab.outsInPlay < explicitOutAdvCount
    ) {
      ab.outsInPlay = Math.min(3, explicitOutAdvCount);
    }
  }

  const initialOuts = Math.min(
    2,
    Math.max(0, cloned[0]?.tiebreakInitialOuts || 0)
  );
  let totalOuts =
    initialOuts + cloned.reduce((s, x) => s + Math.max(0, x.outsInPlay), 0);

  // ケース1: 2アウト＋最終打者が野選/封殺(fc)で outsInPlay=0 になっていた場合 ➔ 1塁走者封殺の1アウトを補完して3アウト化
  const last = cloned[cloned.length - 1];
  if (totalOuts === 2 && last && last.resultCode === "fc" && last.outsInPlay === 0) {
    last.outsInPlay = 1;
    Object.assign(last, normalizeLegacyForceOutAtBat(last));
    totalOuts = 3;
  }

  // ケース2: 補完により合計アウトが4以上になった場合（先行走者マスのⅢが先行打席と後続打席で二重計上されていたケース等を解消）
  if (totalOuts > 3) {
    // 2-A: 単打・四死球・失策等の安全出塁打席なのに後続打席での走塁死分が outsInPlay に乗っていた箇所から優先控除（明示的な isOut 走塁死は保護）
    for (let i = 0; i < cloned.length - 1 && totalOuts > 3; i++) {
      const ab = cloned[i];
      const isSafeReach =
        ab.resultCode === "single" ||
        ab.resultCode === "double" ||
        ab.resultCode === "triple" ||
        ab.resultCode === "home_run" ||
        ab.resultCode === "walk" ||
        ab.resultCode === "intentional_walk" ||
        ab.resultCode === "hit_by_pitch" ||
        ab.resultCode === "interference" ||
        ab.resultCode === "dropped_third_strike" ||
        ab.resultCode === "error";
      if (isSafeReach && ab.outsInPlay > 0) {
        const minExplicitOuts = ab.advances.filter((a) => a.isOut).length;
        const deductible = Math.max(0, ab.outsInPlay - minExplicitOuts);
        if (deductible > 0) {
          const deduct = Math.min(deductible, totalOuts - 3);
          ab.outsInPlay -= deduct;
          totalOuts -= deduct;
        }
      }
    }

    // 2-B: それでも超過しており末尾や途中に野選(fc)または途中断(other)の重複アウトがある場合
    // まず明示的な isOut 走塁死を超える余剰分のみ控除し、それでも4アウト以上の時だけ残りを控除する
    for (let i = 0; i < cloned.length && totalOuts > 3; i++) {
      const ab = cloned[i];
      if ((ab.resultCode === "fc" || ab.resultCode === "other") && ab.outsInPlay > 0) {
        const minExplicitOuts = ab.advances.filter((a) => a.isOut).length;
        const deductible = Math.max(0, ab.outsInPlay - minExplicitOuts);
        if (deductible > 0) {
          const deduct = Math.min(deductible, totalOuts - 3);
          ab.outsInPlay -= deduct;
          totalOuts -= deduct;
        }
      }
    }
    for (let i = 0; i < cloned.length && totalOuts > 3; i++) {
      const ab = cloned[i];
      if ((ab.resultCode === "fc" || ab.resultCode === "other") && ab.outsInPlay > 0) {
        const deduct = Math.min(ab.outsInPlay, totalOuts - 3);
        ab.outsInPlay -= deduct;
        totalOuts -= deduct;
      }
    }
  }

  // endingOuts を先頭から単調増加（1〜3）に整える
  let runningOuts = initialOuts;
  for (const ab of cloned) {
    runningOuts = Math.min(3, runningOuts + Math.max(0, ab.outsInPlay));
    ab.endingOuts = runningOuts;
  }

  return cloned;
}

/**
 * `/reconcile-missing-atbats` で抽出された欠損打順の打席データを、
 * 正しいイニング（1回末尾 or 2回先頭 or イニング途中）の正しい時系列位置へ挿入し、アウト推移を整合化する。
 */
export function applyRecoveredMissingAtBats(
  atBats: ScorebookV2AtBat[],
  resolved: ResolvedMissingAtBatItem[],
  gaps: MissingOrderGapSpec[]
): ScorebookV2AtBat[] {
  if (resolved.length === 0 || gaps.length === 0) return atBats;

  const resolvedByGapId = new Map<string, ScorebookV2AtBat>();
  for (const item of resolved) {
    resolvedByGapId.set(item.gapId, item.atBat);
  }

  const inningsMap = new Map<number, ScorebookV2AtBat[]>();
  for (const ab of atBats) {
    const arr = inningsMap.get(ab.inning) || [];
    arr.push(ab);
    inningsMap.set(ab.inning, arr);
  }

  const touchedInnings = new Set<number>();

  // 1. 1回先頭への先頭挿入 (lead_off_1st)
  const leadOffItems: ScorebookV2AtBat[] = [];
  for (const gap of gaps) {
    if (gap.kind !== "lead_off_1st") continue;
    const item = resolvedByGapId.get(gap.gapId);
    if (!item) continue;
    leadOffItems.push({ ...item, inning: 1 });
  }
  if (leadOffItems.length > 0) {
    const existing1 = inningsMap.get(1) || [];
    inningsMap.set(1, [...leadOffItems, ...existing1]);
    touchedInnings.add(1);
  }

  // 2. 同一イニング途中の挿入 (intra_inning)
  const intraByAfterId = new Map<string, ScorebookV2AtBat[]>();
  for (const gap of gaps) {
    if (gap.kind !== "intra_inning" || !gap.insertAfterAtBatId || !gap.targetInning) {
      continue;
    }
    const item = resolvedByGapId.get(gap.gapId);
    if (!item) continue;
    const queue = intraByAfterId.get(gap.insertAfterAtBatId) || [];
    queue.push({ ...item, inning: gap.targetInning });
    intraByAfterId.set(gap.insertAfterAtBatId, queue);
    touchedInnings.add(gap.targetInning);
  }
  if (intraByAfterId.size > 0) {
    for (const [inn, list] of inningsMap.entries()) {
      let modified = false;
      const rebuilt: ScorebookV2AtBat[] = [];
      for (const ab of list) {
        rebuilt.push(ab);
        const ins = intraByAfterId.get(ab.id);
        if (ins && ins.length > 0) {
          rebuilt.push(...ins);
          modified = true;
        }
      }
      if (modified) {
        inningsMap.set(inn, rebuilt);
      }
    }
  }

  // 3. イニング境界（prevInning 末尾 vs nextInning 先頭）への挿入 (inter_inning)
  const tailQueues = new Map<number, ScorebookV2AtBat[]>();
  const headQueues = new Map<number, ScorebookV2AtBat[]>();

  for (const gap of gaps) {
    if (gap.kind !== "inter_inning" || !gap.prevInning || !gap.nextInning) {
      continue;
    }
    const item = resolvedByGapId.get(gap.gapId);
    if (!item) continue;

    if (item.inning === gap.nextInning) {
      const q = headQueues.get(gap.nextInning) || [];
      q.push({ ...item, inning: gap.nextInning, columnIndex: 1 });
      headQueues.set(gap.nextInning, q);
      touchedInnings.add(gap.nextInning);
    } else {
      const prevTailCand = gap.candidates.find(
        (c) => c.inning === gap.prevInning
      );
      const q = tailQueues.get(gap.prevInning) || [];
      q.push({
        ...item,
        inning: gap.prevInning,
        columnIndex: prevTailCand?.columnIndex ?? item.columnIndex ?? 1,
      });
      tailQueues.set(gap.prevInning, q);
      touchedInnings.add(gap.prevInning);
    }
  }

  for (const [inn, headItems] of headQueues.entries()) {
    const cur = inningsMap.get(inn) || [];
    inningsMap.set(inn, [...headItems, ...cur]);
  }
  for (const [inn, tailItems] of tailQueues.entries()) {
    const cur = inningsMap.get(inn) || [];
    inningsMap.set(inn, [...cur, ...tailItems]);
  }

  // 4. 挿入が行われたイニングのアウト数整合リバランス
  for (const inn of touchedInnings) {
    const list = inningsMap.get(inn);
    if (list && list.length > 0) {
      inningsMap.set(inn, rebalanceInningOutsAfterRecovery(list));
    }
  }

  const allSortedInnings = Array.from(inningsMap.keys()).sort((a, b) => a - b);
  const merged: ScorebookV2AtBat[] = [];
  for (const inn of allSortedInnings) {
    const list = inningsMap.get(inn) || [];
    merged.push(...list);
  }
  return merged;
}

function isSafeBatterReachCode(rc: CanonicalAtBatResult): boolean {
  return (
    rc === "single" ||
    rc === "double" ||
    rc === "triple" ||
    rc === "home_run" ||
    rc === "walk" ||
    rc === "intentional_walk" ||
    rc === "hit_by_pitch" ||
    rc === "interference" ||
    rc === "dropped_third_strike" ||
    rc === "error"
  );
}

function isSingleBatterOutCode(rc: CanonicalAtBatResult): boolean {
  return (
    rc === "groundout" ||
    rc === "flyout" ||
    rc === "infield_fly" ||
    rc === "strikeout" ||
    rc === "dropped_third_strike_out" ||
    rc === "sac_bunt" ||
    rc === "sac_fly" ||
    rc === "interference_out"
  );
}

function estimateSingleItemOutsForRotation(ab: ScorebookV2AtBat): number {
  if (ab.resultCode === "triple_play") return 3;
  if (ab.resultCode === "double_play") return 2;
  if (isSingleBatterOutCode(ab.resultCode)) return 1;
  if (isSafeBatterReachCode(ab.resultCode)) return 0;
  return Math.max(0, Math.min(2, ab.outsInPlay || 0));
}

function isFullEqualLineupCycle(
  list: ScorebookV2AtBat[],
  lineupCycle: number
): boolean {
  if (list.length < lineupCycle || list.length % lineupCycle !== 0) {
    return false;
  }
  const expectedPerSlot = list.length / lineupCycle;
  const counts = new Array<number>(lineupCycle + 1).fill(0);
  for (const ab of list) {
    if (ab.battingOrder < 1 || ab.battingOrder > lineupCycle) return false;
    counts[ab.battingOrder] += 1;
  }
  for (let bo = 1; bo <= lineupCycle; bo++) {
    if (counts[bo] !== expectedPerSlot) return false;
  }
  return true;
}

/**
 * 1イニング9人全員（または18人など打順一巡・二巡ちょうど）が埋まっている場合や、
 * 10人以上の打者一巡イニングで上から「1番→9番」の行順で並んでしまっている場合に、
 *  ① 前のイニング終了打順からの連続則（通常＝次の打順番号 ／ 打席途中の盗塁死・牽制死等での終了時＝同一の打順番号）
 *  ② 次イニング先頭打順との連続則（9人攻撃なら次回先頭も原則同じ打順番号）
 *  ③ イニング内の3アウト完了位置（3アウト目が最終打者に位置し、3アウト後に余剰打席が出ないこと）
 *  ④ 9番下端折り返し式のサブ列境界（c:1 ➔ c:2）および先頭打者の野球物理制約
 * を総合評価し、イニング内の打席配列を正しい先頭打者からの時系列順へ数学的に循環回転（補正）する。
 */
export interface ExcessOutReconcileOptions {
  /** 単一イニング／チャンク解析時など、前イニング配列が含まれていない場合の先頭イニング期待打順 */
  expectedFirstInningLeadOffOrder?: number;
  /** 単一イニング再解析時など、次イニング配列が含まれていない場合の次イニング先頭打順 */
  nextChunkLeadOffOrder?: number;
}

function reconcileCyclicInningLeadOffs(
  inningsMap: Map<number, ScorebookV2AtBat[]>,
  sortedInnings: number[],
  lineupCycle: number,
  structure?: ScorebookSheetStructure | null,
  options?: ExcessOutReconcileOptions
): boolean {
  if (sortedInnings.length === 0) return false;

  const stepOrder = (bo: number): number => (bo % lineupCycle) + 1;
  const prevOrder = (bo: number): number =>
    ((bo - 2 + lineupCycle) % lineupCycle) + 1;

  let anyRotated = false;

  // 連続する2イニング（例: 2回・3回ともに9人攻撃）でも確実に伝播するよう最大2パス走査する
  for (let sweep = 0; sweep < 2; sweep++) {
    let sweepChanged = false;

    for (let idx = 0; idx < sortedInnings.length; idx++) {
      const inn = sortedInnings[idx];
      const list = inningsMap.get(inn) || [];
      if (list.length < lineupCycle) continue;

      const counts = new Array<number>(lineupCycle + 1).fill(0);
      let validOrders = true;
      for (const ab of list) {
        if (ab.battingOrder < 1 || ab.battingOrder > lineupCycle) {
          validOrders = false;
          break;
        }
        counts[ab.battingOrder] += 1;
      }
      if (!validOrders) continue;

      const minCount = Math.min(...counts.slice(1));
      const maxCount = Math.max(...counts.slice(1));
      if (minCount === 0) continue;

      const byBo = new Map<
        number,
        Array<{ ab: ScorebookV2AtBat; origIdx: number }>
      >();
      list.forEach((ab, origIdx) => {
        const arr = byBo.get(ab.battingOrder) || [];
        arr.push({ ab, origIdx });
        byBo.set(ab.battingOrder, arr);
      });
      if (maxCount > 1) {
        for (const arr of byBo.values()) {
          arr.sort((a, b) => {
            const colDiff = (a.ab.columnIndex || 1) - (b.ab.columnIndex || 1);
            return colDiff !== 0 ? colDiff : a.origIdx - b.origIdx;
          });
        }
      }

      const buildCandidateOrder = (startBo: number): ScorebookV2AtBat[] => {
        const seq: ScorebookV2AtBat[] = [];
        for (let lap = 0; lap < maxCount; lap++) {
          for (let offset = 0; offset < lineupCycle; offset++) {
            const bo = ((startBo - 1 + offset) % lineupCycle) + 1;
            const entries = byBo.get(bo) || [];
            if (lap < entries.length) {
              seq.push(entries[lap].ab);
            }
          }
        }
        return seq;
      };

      let targetStartBo: number | null = null;

      const innMetaForCycle = structure?.innings.find((m) => m.inning === inn);
      const lockedLeadOff =
        typeof innMetaForCycle?.batterCount === "number" &&
        innMetaForCycle.batterCount > 0 &&
        typeof innMetaForCycle?.leadOffOrder === "number" &&
        innMetaForCycle.leadOffOrder >= 1 &&
        innMetaForCycle.leadOffOrder <= lineupCycle
          ? innMetaForCycle.leadOffOrder
          : null;

      if (minCount === maxCount) {
        // === ケースA: 1イニング9人（または18人）全員が同数ずつ埋まっている場合 ===
        if (lockedLeadOff !== null) {
          targetStartBo = lockedLeadOff;
        } else if (inn === 1) {
          targetStartBo = 1;
        } else {
          const prevInn = idx > 0 ? sortedInnings[idx - 1] : null;
          const prevList =
            prevInn !== null && prevInn === inn - 1
              ? inningsMap.get(prevInn) || []
              : [];

          const nextInn =
            idx < sortedInnings.length - 1 ? sortedInnings[idx + 1] : null;
          const nextList =
            nextInn !== null && nextInn === inn + 1
              ? inningsMap.get(nextInn) || []
              : [];
          const nextIsAlsoAmbiguousFullCycle = isFullEqualLineupCycle(
            nextList,
            lineupCycle
          );

          const externalExpectedStart =
            idx === 0 &&
            typeof options?.expectedFirstInningLeadOffOrder === "number" &&
            options.expectedFirstInningLeadOffOrder >= 1 &&
            options.expectedFirstInningLeadOffOrder <= lineupCycle
              ? options.expectedFirstInningLeadOffOrder
              : undefined;
          const externalNextLeadOff =
            idx === sortedInnings.length - 1 &&
            typeof options?.nextChunkLeadOffOrder === "number" &&
            options.nextChunkLeadOffOrder >= 1 &&
            options.nextChunkLeadOffOrder <= lineupCycle
              ? options.nextChunkLeadOffOrder
              : undefined;

          const currentFirstBo = list[0].battingOrder;
          let bestBo = currentFirstBo;
          let bestScore = -Infinity;

          for (let candS = 1; candS <= lineupCycle; candS++) {
            let score = 0;
            const seq = buildCandidateOrder(candS);

            // ① 前のイニング終了打順との連続性（次の番号 or 走塁死終了時の同一番号）
            if (prevList.length > 0) {
              const lastPrev = prevList[prevList.length - 1];
              const lastBo = lastPrev.battingOrder;
              const candNext = stepOrder(lastBo);
              const candSame = lastBo;
              const prevRunnerEnd = isRunnerOnlyInningEnd(lastPrev);
              const prevOuts = prevList.reduce(
                (s, x) => s + estimateSingleItemOutsForRotation(x),
                0
              );

              if (prevOuts === 3) {
                if (prevRunnerEnd) {
                  if (candS === candSame) score += 160;
                  else if (candS === candNext) score += 55;
                  else score -= 85;
                } else {
                  if (candS === candNext) score += 160;
                  else if (candS === candSame) score += 60;
                  else score -= 85;
                }
              } else if (prevOuts < 3) {
                // 前イニングの末尾打席に読取漏れ（例: 2アウト止まり）がある可能性も考慮
                if (candS === candNext) score += 45;
                if (candS === candSame) score += 20;
                const maxMiss = Math.min(2, 3 - prevOuts);
                for (let skip = 1; skip <= maxMiss; skip++) {
                  const skippedBo =
                    ((candNext - 1 + skip) % lineupCycle) + 1;
                  if (candS === skippedBo) score += 30;
                }
              } else {
                // 前イニングに余剰打席が含まれている場合は累積3アウト到達打順も参照
                let cPrev = 0;
                let threePrevBo: number | null = null;
                for (const pAb of prevList) {
                  cPrev += estimateSingleItemOutsForRotation(pAb);
                  if (cPrev === 3) {
                    threePrevBo = pAb.battingOrder;
                    break;
                  }
                }
                if (threePrevBo !== null) {
                  if (candS === stepOrder(threePrevBo)) score += 80;
                  else if (candS === threePrevBo) score += 35;
                }
                if (candS === candNext) score += 40;
                else if (candS === candSame) score += 22;
              }
            } else if (externalExpectedStart !== undefined) {
              if (candS === externalExpectedStart) score += 155;
              else if (candS === prevOrder(externalExpectedStart)) score += 42;
              else if (candS === stepOrder(externalExpectedStart)) score += 35;
              else score -= 75;
            }

            // ② 次のイニング先頭打順との連続性（9人ピッタリ攻撃なら次回先頭も原則 candS！）
            const effectiveNextBo =
              nextList.length > 0
                ? nextList[0].battingOrder
                : externalNextLeadOff;
            if (effectiveNextBo !== undefined && seq.length > 0) {
              const nextWeight =
                nextList.length > 0 && nextIsAlsoAmbiguousFullCycle ? 25 : 135;
              const tailItem = seq[seq.length - 1];
              const tailBo = tailItem.battingOrder; // === prevOrder(candS)
              if (isRunnerOnlyInningEnd(tailItem)) {
                if (tailBo === effectiveNextBo) score += nextWeight;
                else if (candS === effectiveNextBo) {
                  score += Math.round(nextWeight * 0.45);
                } else {
                  score -= Math.round(nextWeight * 0.4);
                }
              } else {
                if (candS === effectiveNextBo) score += nextWeight;
                else if (tailBo === effectiveNextBo) {
                  score += Math.round(nextWeight * 0.45);
                } else {
                  score -= Math.round(nextWeight * 0.4);
                }
              }
            }

            // ③ イニング内の3アウト完了位置 ＆ 打者アウトの endingOuts(1→2→3) 単調性
            // ※Pass 1 前の走塁死二重計上（cumOuts > 3）で真の先頭打者が不当減点されないよう厳密分離する
            let cumOuts = 0;
            let battersAfterThreeOuts = 0;
            const batterOutEndings: number[] = [];
            for (let i = 0; i < seq.length; i++) {
              if (cumOuts >= 3) {
                battersAfterThreeOuts += 1;
              }
              const estO = estimateSingleItemOutsForRotation(seq[i]);
              cumOuts += estO;
              if (
                isSingleBatterOutCode(seq[i].resultCode) &&
                (seq[i].endingOuts === 1 ||
                  seq[i].endingOuts === 2 ||
                  seq[i].endingOuts === 3)
              ) {
                batterOutEndings.push(seq[i].endingOuts);
              }
            }
            if (seq.length > 0) {
              const tailItem = seq[seq.length - 1];
              const tailEstO = estimateSingleItemOutsForRotation(tailItem);
              if (cumOuts === 3) {
                if (battersAfterThreeOuts === 0) {
                  score += 95;
                  if (tailEstO >= 1 && tailItem.endingOuts === 3) {
                    score += 40;
                  }
                } else if (
                  battersAfterThreeOuts === 1 &&
                  (tailItem.resultCode === "fc" ||
                    tailItem.resultCode === "other" ||
                    tailItem.outsInPlay === 0)
                ) {
                  score += 45;
                } else {
                  score -= 40 * battersAfterThreeOuts;
                }
              } else if (cumOuts > 3) {
                if (tailEstO >= 1 || isRunnerOnlyInningEnd(tailItem)) {
                  score += 45;
                  if (tailItem.endingOuts === 3) {
                    score += 35;
                  }
                }
              }
            }

            if (batterOutEndings.length >= 2) {
              let nonDecreasing = true;
              let hasThreeBeforeOneOrTwo = false;
              let seenThree = false;
              for (let i = 0; i < batterOutEndings.length; i++) {
                if (i > 0 && batterOutEndings[i] < batterOutEndings[i - 1]) {
                  nonDecreasing = false;
                }
                if (batterOutEndings[i] === 3) {
                  seenThree = true;
                } else if (seenThree && batterOutEndings[i] < 3) {
                  hasThreeBeforeOneOrTwo = true;
                }
              }
              if (nonDecreasing) {
                score += 45;
              } else if (hasThreeBeforeOneOrTwo) {
                score -= 70;
              } else {
                score -= 30;
              }
            }

            // ④ 9番下端折り返し式のサブ列段差（candS..9番が c:1、1番..candS-1が c:2）
            if (minCount === 1 && candS > 1) {
              let cleanTwoColWrap = true;
              for (let bo = 1; bo <= lineupCycle; bo++) {
                const item = byBo.get(bo)?.[0]?.ab;
                if (!item) {
                  cleanTwoColWrap = false;
                  break;
                }
                const expectedCol = bo >= candS ? 1 : 2;
                if ((item.columnIndex || 1) !== expectedCol) {
                  cleanTwoColWrap = false;
                  break;
                }
              }
              if (cleanTwoColWrap) {
                score += 75;
              }
            }

            // ⑤ イニング先頭打者（無死走者なし）として物理的に不自然な結果の減点
            const leadItem = seq[0];
            if (
              leadItem &&
              (leadItem.resultCode === "sac_fly" ||
                leadItem.resultCode === "sac_bunt" ||
                leadItem.resultCode === "double_play" ||
                leadItem.resultCode === "triple_play" ||
                leadItem.resultCode === "infield_fly" ||
                leadItem.resultCode === "fc" ||
                isForceOutGroundout(
                  leadItem.resultCode,
                  leadItem.battedDirection,
                  leadItem.resultLabel
                ))
            ) {
              score -= 30;
            }

            // 完全に同点の場合のみ現在の並びを維持
            if (candS === currentFirstBo) {
              score += 1;
            }

            if (score > bestScore) {
              bestScore = score;
              bestBo = candS;
            }
          }

          targetStartBo = bestBo;
        }
      } else if (maxCount === minCount + 1) {
        // === ケースB: 10〜17人（一巡＋数人）で上から行順に並び打順飛びが発生している場合の整列 ===
        const hasOrderJump = list.some(
          (ab, i) =>
            i > 0 && ab.battingOrder !== stepOrder(list[i - 1].battingOrder)
        );
        if (hasOrderJump) {
          const stepUps: number[] = [];
          for (let bo = 1; bo <= lineupCycle; bo++) {
            if (counts[prevOrder(bo)] < counts[bo]) {
              stepUps.push(bo);
            }
          }
          if (stepUps.length === 1) {
            targetStartBo = stepUps[0];
          }
        }
      }

      if (targetStartBo === null) continue;

      const rotated = buildCandidateOrder(targetStartBo);
      const isDifferentOrder = rotated.some((ab, i) => ab.id !== list[i]?.id);
      if (!isDifferentOrder) continue;

      const normalizedRotated = normalizeInningAtBatColumns(
        rotated,
        inn,
        structure,
        true
      ).atBats;

      inningsMap.set(inn, normalizedRotated);
      sweepChanged = true;
      anyRotated = true;
    }

    if (!sweepChanged) break;
  }

  return anyRotated;
}

/**
 * 1イニング内の時系列順打席リストに対して、
 * - 一巡充填式（10人目＝同一打順2巡目から2列目、19人目＝3巡目から3列目）
 * - 9番下端折り返し式（9番の下端に達した次の1番から2列目、次の9番折り返しから3列目）
 * の両方に対応した正確なサブ列番号 (columnIndex: 1, 2, 3...) と cellBox を決定論的に同期する。
 */
export function normalizeInningAtBatColumns(
  list: ScorebookV2AtBat[],
  inning: number,
  structure?: ScorebookSheetStructure | null,
  forceFirstSegmentToCol1 = true
): { atBats: ScorebookV2AtBat[]; changed: boolean } {
  if (list.length === 0) {
    return { atBats: list, changed: false };
  }

  const lineupCycle = resolveEffectiveBattingCycleLength(structure, list);
  const seenByBo = new Map<number, number>();
  const laps: number[] = [];
  const nineWraps: number[] = [];
  let runningNineWrap = 0;

  for (let i = 0; i < list.length; i++) {
    const bo = Math.max(1, list[i].battingOrder || 1);
    const seen = seenByBo.get(bo) || 0;
    seenByBo.set(bo, seen + 1);
    const lap = Math.max(seen, Math.floor(i / lineupCycle));
    laps.push(lap);
    if (i > 0 && bo < Math.max(1, list[i - 1].battingOrder || 1)) {
      runningNineWrap += 1;
    }
    nineWraps.push(runningNineWrap);
  }

  const maxLap = Math.max(0, ...laps);
  const maxNineWrap = Math.max(0, ...nineWraps);
  const innMeta = structure?.innings.find((m) => m.inning === inning);
  const metaCols = Math.max(1, innMeta?.columnCount ?? 1);
  const useBottomNineWrap =
    innMeta?.wrapStyle === "bottom_wrap"
      ? maxNineWrap > 0
      : innMeta?.wrapStyle === "cycle"
      ? false
      : maxNineWrap > 0 &&
        ((forceFirstSegmentToCol1 && metaCols > maxLap + 1) ||
          list.some(
            (ab, idx) =>
              laps[idx] === 0 &&
              nineWraps[idx] >= 1 &&
              (ab.columnIndex || 1) >= 2
          ));
  const maxAllowedCols = Math.max(
    metaCols,
    maxLap + 1,
    useBottomNineWrap ? maxNineWrap + 1 : 1,
    ...list.map((ab) => ab.columnIndex || 1)
  );

  let changed = false;
  let prevCol = 1;
  const normalized = list.map((ab, i) => {
    const lap = laps[i];
    const nineWrap = nineWraps[i];
    const isFirstLapBeforeNineWrap = lap === 0 && nineWrap === 0;
    const minCol = useBottomNineWrap
      ? Math.max(lap + 1, nineWrap + 1)
      : lap + 1;
    const rawCol =
      forceFirstSegmentToCol1 && isFirstLapBeforeNineWrap
        ? 1
        : Math.max(1, Math.min(maxAllowedCols, ab.columnIndex || 1));
    const safeCol =
      forceFirstSegmentToCol1 && isFirstLapBeforeNineWrap
        ? 1
        : Math.min(maxAllowedCols, Math.max(prevCol, minCol, rawCol));
    prevCol = safeCol;

    const nextQuad = structure
      ? getCellQuadInStructure(structure, inning, safeCol, ab.battingOrder, 0)
      : null;
    const nextBox = nextQuad ? quadToBoundingBox(nextQuad) : ab.cellBox;
    const boxChanged = Boolean(
      nextBox &&
        (!ab.cellBox ||
          ab.cellBox[0] !== nextBox[0] ||
          ab.cellBox[1] !== nextBox[1] ||
          ab.cellBox[2] !== nextBox[2] ||
          ab.cellBox[3] !== nextBox[3])
    );

    if (safeCol !== (ab.columnIndex || 1) || boxChanged) {
      changed = true;
      return {
        ...ab,
        inning,
        columnIndex: safeCol,
        cellBox: nextBox,
      };
    }
    return ab;
  });

  return { atBats: normalized, changed };
}

/**
 * 1イニングが3アウトを超過する（4アウト・5アウト等）および3アウト後の余剰打席混入、
 * ならびに1イニング9人（打者一巡）が埋まっている場合の先頭打者位置ズレについて、
 * 野球規則とイニング間の打順連続性から数学的に100%確定できる矛盾を0msで自動補正する:
 * 0) 1イニング9人（または18人）が埋まっているイニングの先頭打者位置ズレを前後の回＆3アウト位置から循環回転補正
 * 1) 隣接イニングとの境界重複除去（例: 1回末尾4番と2回先頭4番が重複して1回が4アウトになっている場合や、次イニング先頭打順から3アウト終了位置が一意に確定する場合）
 * 2) 累積アウト数字（Ⅱ=2, Ⅲ=3）が単一アウト打席の outsInPlay に混入したケースの1アウト正規化
 * 3) 無走者時・2アウト時の物理的に不可能な併殺打(double_play=2死)の通常凡退(1死)化
 * 4) 早稲田式で出塁打者のダイヤモンド内に後続打席での盗塁死・封殺が記入され二重計上されたケースの解消
 */
export function reconcileSheetExcessOutsDeterministically(
  atBats: ScorebookV2AtBat[],
  structure?: ScorebookSheetStructure | null,
  options?: ExcessOutReconcileOptions
): { atBats: ScorebookV2AtBat[]; changed: boolean } {
  if (atBats.length === 0) {
    return { atBats, changed: false };
  }

  const lineupCycle = resolveEffectiveBattingCycleLength(structure, atBats);
  const stepOrder = (bo: number): number => (bo % lineupCycle) + 1;

  let changed = false;
  const inningsMap = new Map<number, ScorebookV2AtBat[]>();
  for (const ab of atBats) {
    const rawCloned: ScorebookV2AtBat = {
      ...ab,
      pitches: [...ab.pitches],
      advances: ab.advances.map((a) => ({ ...a })),
    };
    const cloned = normalizeLegacyForceOutAtBat(rawCloned);
    if (
      cloned.resultCode !== rawCloned.resultCode ||
      cloned.battedDirection !== rawCloned.battedDirection ||
      cloned.resultLabel !== rawCloned.resultLabel
    ) {
      changed = true;
    }
    const arr = inningsMap.get(ab.inning) || [];
    arr.push(cloned);
    inningsMap.set(ab.inning, arr);
  }

  const sortedInnings = Array.from(inningsMap.keys()).sort((a, b) => a - b);

  // Pass 0: 1イニング9人（打者一巡・二巡）が埋まっているイニングの先頭打者ズレを先に循環回転補正
  // （※これをPass 1/Pass 2の前に実行することで、正しい走者順での併殺判定＆誤トリミング防止を保証！）
  if (
    reconcileCyclicInningLeadOffs(
      inningsMap,
      sortedInnings,
      lineupCycle,
      structure,
      options
    )
  ) {
    changed = true;
  }

  // Pass 1: 各イニング内の1打席ごとの野球物理上限＆後続打席走塁死の二重計上クリーンアップ
  for (const inn of sortedInnings) {
    const list = inningsMap.get(inn) || [];
    if (list.length === 0) continue;

    let activeBases: SimpleOccupiedBases = {
      "1B": false,
      "2B": false,
      "3B": false,
    };
    let runningOuts = 0;

    for (let i = 0; i < list.length; i++) {
      const ab = list[i];
      activeBases = applyTiebreakToSimpleBases(activeBases, ab.advances);
      const reachableBasesForOut = resolveReachableBasesForOutCheck(
        activeBases,
        ab.advances
      );
      const activeRunnersCount =
        (activeBases["1B"] ? 1 : 0) +
        (activeBases["2B"] ? 1 : 0) +
        (activeBases["3B"] ? 1 : 0);
      const reachableRunnersCount =
        (reachableBasesForOut["1B"] ? 1 : 0) +
        (reachableBasesForOut["2B"] ? 1 : 0) +
        (reachableBasesForOut["3B"] ? 1 : 0);

      // 出塁打席に「打席開始時に存在しなかった塁からの盗塁死・牽制死・封殺」が入っている場合は後続打席の記録（二重計上）なので除去
      if (isSafeBatterReachCode(ab.resultCode) && ab.advances.length > 0) {
        const filteredAdv = ab.advances.filter((adv) => {
          if (!adv.isOut || adv.from === "BAT") return true;
          const baseOccupiedBefore = reachableBasesForOut[adv.from];
          if (
            !baseOccupiedBefore &&
            (adv.method === "caught_stealing" ||
              adv.method === "pickoff_out" ||
              adv.method === "fc" ||
              adv.method === "appeal_out")
          ) {
            return false;
          }
          if (
            (ab.resultCode === "walk" ||
              ab.resultCode === "intentional_walk" ||
              ab.resultCode === "hit_by_pitch" ||
              ab.resultCode === "interference") &&
            !baseOccupiedBefore
          ) {
            return false;
          }
          return true;
        });
        if (filteredAdv.length !== ab.advances.length) {
          ab.advances = filteredAdv;
          changed = true;
        }
      }

      const occupiedBaseRunnerOuts = Math.min(
        Math.max(activeRunnersCount, reachableRunnersCount),
        ab.advances.filter(
          (a) => a.isOut && a.from !== "BAT" && reachableBasesForOut[a.from]
        ).length
      );
      const batterOverrunOut = ab.advances.some(
        (a) =>
          a.isOut &&
          (a.from === "BAT" ||
            (!reachableBasesForOut[a.from as "1B" | "2B" | "3B"] &&
              a.runnerName === ab.batterName)) &&
          (a.method === "hit" || a.method === "out_on_base")
      )
        ? 1
        : 0;
      const validSamePlayRunnerOuts = occupiedBaseRunnerOuts + batterOverrunOut;

      // 無走者時または既に2アウト時の double_play (2死) は野球規則上100%不可能 ➔ 1アウト凡退/封殺へ補正
      if (
        ab.resultCode === "double_play" &&
        (activeRunnersCount === 0 || runningOuts >= 2)
      ) {
        const hint = `${ab.battedDirection || ""} ${ab.resultLabel || ""}`;
        const nextRc: CanonicalAtBatResult =
          /[FL]$|飛|直|ライナー/i.test(hint) ? "flyout" : "groundout";
        const harm = harmonizeOcrFieldingAndLabel(
          nextRc,
          ab.battedDirection,
          ""
        );
        ab.resultCode = nextRc;
        ab.resultLabel = harm.resultLabel;
        ab.battedDirection = harm.battedDirection;
        ab.outsInPlay = 1;
        changed = true;
      } else if (ab.resultCode === "double_play") {
        if (ab.outsInPlay !== 2) {
          ab.outsInPlay = 2;
          changed = true;
        }
      } else if (ab.resultCode === "triple_play") {
        const maxTp = Math.max(
          1,
          Math.min(3 - runningOuts, 1 + activeRunnersCount)
        );
        if (ab.outsInPlay !== maxTp) {
          ab.outsInPlay = maxTp;
          changed = true;
        }
      } else if (isSingleBatterOutCode(ab.resultCode)) {
        const isForceGround = isForceOutGroundout(
          ab.resultCode,
          ab.battedDirection,
          ab.resultLabel
        );
        const preservedMultiOuts = isForceGround
          ? occupiedBaseRunnerOuts >= 2
            ? Math.min(3 - runningOuts, occupiedBaseRunnerOuts)
            : 1
          : occupiedBaseRunnerOuts === 0 &&
            ab.outsInPlay >= 2 &&
            activeRunnersCount >= 1 &&
            runningOuts <= 1
          ? Math.min(3 - runningOuts, 1 + activeRunnersCount, ab.outsInPlay)
          : Math.min(3, 1 + occupiedBaseRunnerOuts);
        if (ab.outsInPlay !== preservedMultiOuts) {
          ab.outsInPlay = preservedMultiOuts;
          changed = true;
        }
      } else if (isSafeBatterReachCode(ab.resultCode)) {
        const exactOuts = Math.min(2, validSamePlayRunnerOuts);
        if (ab.outsInPlay !== exactOuts) {
          ab.outsInPlay = exactOuts;
          changed = true;
        }
      } else if (ab.resultCode === "fc") {
        const exactOuts =
          occupiedBaseRunnerOuts >= 2
            ? Math.min(3 - runningOuts, occupiedBaseRunnerOuts)
            : ab.outsInPlay >= 1 || occupiedBaseRunnerOuts >= 1
            ? 1
            : 0;
        if (ab.outsInPlay !== exactOuts) {
          ab.outsInPlay = exactOuts;
          changed = true;
        }
        if (ab.outsInPlay >= 1) {
          const repaired = normalizeLegacyForceOutAtBat(ab);
          if (repaired.resultCode !== ab.resultCode) {
            ab.resultCode = repaired.resultCode;
            ab.battedDirection = repaired.battedDirection;
            ab.resultLabel = repaired.resultLabel;
            changed = true;
          }
        }
      } else if (ab.resultCode === "other") {
        const exactOuts =
          occupiedBaseRunnerOuts > 0
            ? Math.min(2, occupiedBaseRunnerOuts)
            : ab.outsInPlay > 0
            ? 1
            : 0;
        if (ab.outsInPlay !== exactOuts) {
          ab.outsInPlay = exactOuts;
          changed = true;
        }
      }

      runningOuts = Math.min(3, runningOuts + Math.max(0, ab.outsInPlay));

      activeBases = advanceSimpleOccupiedBases({
        basesBefore: activeBases,
        resultCode: ab.resultCode,
        battedDirection: ab.battedDirection,
        resultLabel: ab.resultLabel,
        advances: ab.advances,
        runningOutsAfter: runningOuts,
        batterOverrunOut,
      });
    }
  }

  // Pass 2: 隣接イニングとの打順境界照合による「3アウト後の切り線・重複打席」除去
  for (let idx = 0; idx < sortedInnings.length; idx++) {
    const inn = sortedInnings[idx];
    const list = inningsMap.get(inn) || [];
    if (list.length === 0) continue;

    const prevInn = idx > 0 ? sortedInnings[idx - 1] : null;
    const prevList =
      prevInn !== null && prevInn === inn - 1
        ? inningsMap.get(prevInn) || []
        : [];

    const nextInn =
      idx < sortedInnings.length - 1 ? sortedInnings[idx + 1] : null;
    const nextList =
      nextInn !== null && nextInn === inn + 1
        ? inningsMap.get(nextInn) || []
        : [];

    const getInitOuts = (arr: ScorebookV2AtBat[]): number =>
      Math.min(2, Math.max(0, arr[0]?.tiebreakInitialOuts || 0));
    const sumOuts = (arr: ScorebookV2AtBat[]): number =>
      getInitOuts(arr) + arr.reduce((s, x) => s + Math.max(0, x.outsInPlay), 0);

    const curInnMeta = structure?.innings.find((m) => m.inning === inn);
    const lockedCount =
      typeof curInnMeta?.batterCount === "number" && curInnMeta.batterCount > 0
        ? Math.round(curInnMeta.batterCount)
        : null;
    const nextInnMeta =
      nextInn !== null
        ? structure?.innings.find((m) => m.inning === nextInn)
        : undefined;
    const nextLockedCount =
      typeof nextInnMeta?.batterCount === "number" &&
      nextInnMeta.batterCount > 0
        ? Math.round(nextInnMeta.batterCount)
        : null;

    // 2-A. 次イニング先頭と同じ打順が前イニング末尾にも重複しており、前イニングが3アウト超過（または既に3アウト到達済み）の場合
    // ※ただし最終打者の打席途中に盗塁死・牽制死でチェンジになったケース（isRunnerOnlyInningEnd）や STEP 2 確定打席数以下の場合は除去しない！
    while (
      (lockedCount === null || list.length > lockedCount) &&
      list.length >= 4 &&
      nextList.length > 0 &&
      list[list.length - 1].battingOrder === nextList[0].battingOrder &&
      !isRunnerOnlyInningEnd(list[list.length - 1]) &&
      sumOuts(list.slice(0, -1)) >= 3
    ) {
      list.pop();
      changed = true;
    }

    // 2-B. 前イニングは3アウトちょうどで完了しているのに、次イニング先頭に前イニング最終打者が重複混入して次イニングが4アウト以上になっている場合
    while (
      (nextLockedCount === null || nextList.length > nextLockedCount) &&
      list.length >= 3 &&
      sumOuts(list) === 3 &&
      nextList.length >= 4 &&
      sumOuts(nextList) > 3 &&
      nextList[0].battingOrder === list[list.length - 1].battingOrder &&
      !isRunnerOnlyInningEnd(list[list.length - 1])
    ) {
      nextList.shift();
      changed = true;
    }

    // 2-C. 累積3アウト到達時点の打順の「次の打順」から次イニングがピタリと始まっている場合、それより後ろの余剰行は切り線・ノイズなので除去
    // ※ただし「9人ピッタリ一巡イニングが未回転のまま 1→2→3(3死) で並んでいるケース」「確定得点が後続打席に含まれるケース」「STEP 2 確定打席数以下の場合」を絶対に誤削除しないようガード！
    if (
      (lockedCount === null || list.length > lockedCount) &&
      nextList.length > 0 &&
      list.length >= 4
    ) {
      let cOuts = getInitOuts(list);
      let threeIdx = -1;
      for (let i = 0; i < list.length; i++) {
        cOuts += Math.max(0, list[i].outsInPlay);
        if (cOuts === 3) {
          threeIdx = i;
          break;
        }
      }
      if (
        threeIdx !== -1 &&
        threeIdx < list.length - 1 &&
        stepOrder(list[threeIdx].battingOrder) === nextList[0].battingOrder
      ) {
        const expectedStartBo =
          inn === 1
            ? 1
            : prevList.length > 0 && sumOuts(prevList) === 3
            ? isRunnerOnlyInningEnd(prevList[prevList.length - 1])
              ? prevList[prevList.length - 1].battingOrder
              : stepOrder(prevList[prevList.length - 1].battingOrder)
            : idx === 0 &&
              typeof options?.expectedFirstInningLeadOffOrder === "number"
            ? options.expectedFirstInningLeadOffOrder
            : null;
        const startMatchesExpected =
          expectedStartBo === null ||
          list[0].battingOrder === expectedStartBo;

        const confirmedRuns = curInnMeta?.runs ?? 0;
        const headRuns = list
          .slice(0, threeIdx + 1)
          .reduce((s, x) => s + Math.max(0, x.runsInPlay), 0);
        const tail = list.slice(threeIdx + 1);
        const tailHasNeededScoring =
          confirmedRuns > headRuns &&
          tail.some(
            (t) => t.runsInPlay > 0 || isSafeBatterReachCode(t.resultCode)
          );

        const cutAt =
          lockedCount !== null
            ? Math.max(lockedCount, threeIdx + 1)
            : threeIdx + 1;
        if (startMatchesExpected && !tailHasNeededScoring && cutAt < list.length) {
          list.splice(cutAt);
          changed = true;
        }
      }
    }

    // 2-D. 次イニングが存在しない最終イニング等で、先頭から無走者のまま3アウト完了した後ろに余剰行がある場合
    if (
      (lockedCount === null || list.length > lockedCount) &&
      nextList.length === 0 &&
      list.length >= 4
    ) {
      let cOuts = getInitOuts(list);
      let threeIdx = -1;
      for (let i = 0; i < list.length; i++) {
        cOuts += Math.max(0, list[i].outsInPlay);
        if (cOuts === 3) {
          threeIdx = i;
          break;
        }
      }
      if (threeIdx !== -1 && threeIdx < list.length - 1) {
        const head = list.slice(0, threeIdx + 1);
        const tail = list.slice(threeIdx + 1);
        const anyRunnerInHead = head.some(
          (x) =>
            isSafeBatterReachCode(x.resultCode) ||
            x.resultCode === "fc" ||
            isForceOutGroundout(
              x.resultCode,
              x.battedDirection,
              x.resultLabel
            ) ||
            x.outsInPlay === 0
        );
        const tailPhantom = tail.every(
          (t) =>
            (t.outsInPlay === 0 && t.runsInPlay === 0) ||
            (t.resultCode === "other" && t.runsInPlay === 0)
        );
        const cutAt =
          lockedCount !== null
            ? Math.max(lockedCount, threeIdx + 1)
            : threeIdx + 1;
        if ((!anyRunnerInHead || tailPhantom) && cutAt < list.length) {
          list.splice(cutAt);
          changed = true;
        }
      }
    }

    // 2-E. まだ合計4アウト以上で、途中に野選(fc)または打席途中断(other)の重複アウトがある場合は3アウトへ控除
    let curTotalOuts = sumOuts(list);
    if (curTotalOuts > 3) {
      for (let i = 0; i < list.length && curTotalOuts > 3; i++) {
        const ab = list[i];
        if (
          (ab.resultCode === "fc" || ab.resultCode === "other") &&
          ab.outsInPlay > 0
        ) {
          const deduct = Math.min(ab.outsInPlay, curTotalOuts - 3);
          ab.outsInPlay -= deduct;
          curTotalOuts -= deduct;
          changed = true;
        }
      }
    }

    // endingOuts を先頭から単調増加（最大3）に同期
    let monoOuts = getInitOuts(list);
    for (const ab of list) {
      monoOuts = Math.min(3, monoOuts + Math.max(0, ab.outsInPlay));
      if (ab.endingOuts !== monoOuts) {
        ab.endingOuts = monoOuts;
        changed = true;
      }
    }

    inningsMap.set(inn, list);
  }

  // Pass 3: Pass 2 で前イニング末尾の切り線・重複打席が除去された結果に合わせて、9人一巡イニングの先頭位置を最終再確認
  if (
    reconcileCyclicInningLeadOffs(
      inningsMap,
      sortedInnings,
      lineupCycle,
      structure,
      options
    )
  ) {
    changed = true;
    for (const inn of sortedInnings) {
      const list = inningsMap.get(inn) || [];
      let monoOuts = Math.min(
        2,
        Math.max(0, list[0]?.tiebreakInitialOuts || 0)
      );
      for (const ab of list) {
        monoOuts = Math.min(3, monoOuts + Math.max(0, ab.outsInPlay));
        ab.endingOuts = monoOuts;
      }
      inningsMap.set(inn, list);
    }
  }

  // Pass 3.5: 全イニングのサブ列番号（1列目・2列目・3列目...）と cellBox を打者一巡・9番折り返しに合わせて決定論的に同期
  for (const inn of sortedInnings) {
    const list = inningsMap.get(inn) || [];
    if (list.length === 0) continue;
    const colNorm = normalizeInningAtBatColumns(list, inn, structure, true);
    if (colNorm.changed) {
      inningsMap.set(inn, colNorm.atBats);
      changed = true;
    }
  }

  const baseResult: ScorebookV2AtBat[] = changed
    ? sortedInnings.flatMap((inn) => inningsMap.get(inn) || [])
    : atBats;

  // Pass 4: 早稲田式「●（後続打席での個人得点）」の誤計上クランプ・打点（RBI）厳密化・後続適時打への再配分
  const runsReconciled = reconcileSheetRunsAndRbi(baseResult, structure);
  if (runsReconciled.changed) {
    return { atBats: runsReconciled.atBats, changed: true };
  }

  return { atBats: baseResult, changed };
}

/**
 * 決定論的補正後もなお「1イニング合計が3アウトを超過している（例: 4打席すべてが凡退アウトと誤読され計4アウト）」
 * または「3アウト到達後に余剰打席が残っている」イニングを検出し、ピンポイント視覚再検算仕様を生成する。
 */
export function detectExcessOutInnings(
  atBats: ScorebookV2AtBat[],
  structure?: ScorebookSheetStructure | null
): ExcessOutInningSpec[] {
  if (!structure || structure.batters.length === 0 || atBats.length === 0) {
    return [];
  }

  const lineupCycle = resolveEffectiveBattingCycleLength(structure, atBats);
  const inningsMap = new Map<number, ScorebookV2AtBat[]>();
  for (const ab of atBats) {
    const arr = inningsMap.get(ab.inning) || [];
    arr.push(ab);
    inningsMap.set(ab.inning, arr);
  }

  const sortedInnings = Array.from(inningsMap.keys()).sort((a, b) => a - b);
  const specs: ExcessOutInningSpec[] = [];

  for (let idx = 0; idx < sortedInnings.length; idx++) {
    const inn = sortedInnings[idx];
    const list = inningsMap.get(inn) || [];
    if (list.length === 0) continue;

    let cumOuts = 0;
    let hasPostThreeOutExtra = false;
    for (let i = 0; i < list.length; i++) {
      if (cumOuts >= 3) {
        hasPostThreeOutExtra = true;
      }
      cumOuts += Math.max(0, list[i].outsInPlay);
    }

    if (cumOuts <= 3 && !hasPostThreeOutExtra) {
      continue;
    }

    let expectedLeadOff = 1;
    if (inn > 1 && idx > 0) {
      const prevInn = sortedInnings[idx - 1];
      const prevList = prevInn === inn - 1 ? inningsMap.get(prevInn) || [] : [];
      if (prevList.length > 0) {
        const lastPrev = prevList[prevList.length - 1];
        expectedLeadOff = isRunnerOnlyInningEnd(lastPrev)
          ? lastPrev.battingOrder
          : (lastPrev.battingOrder % lineupCycle) + 1;
      } else {
        expectedLeadOff = list[0].battingOrder;
      }
    }

    const nextInn =
      idx < sortedInnings.length - 1 ? sortedInnings[idx + 1] : null;
    const nextList =
      nextInn !== null && nextInn === inn + 1
        ? inningsMap.get(nextInn) || []
        : [];
    const nextInningLeadOffOrder =
      nextList.length > 0 ? nextList[0].battingOrder : undefined;

    const meta = structure.innings.find((m) => m.inning === inn);
    const confirmedRuns = meta?.runs ?? 0;

    specs.push({
      inning: inn,
      confirmedRuns,
      currentTotalOuts: cumOuts,
      expectedLeadOffOrder: expectedLeadOff,
      nextInningLeadOffOrder,
      batters: list.map((ab, bIdx) => ({
        slotKey: `B${bIdx + 1}`,
        atBatId: ab.id,
        columnIndex: ab.columnIndex || 1,
        battingOrder: ab.battingOrder,
        batterName: ab.batterName,
        currentResultCode: ab.resultCode,
        currentResultLabel: ab.resultLabel,
        currentDirection: ab.battedDirection,
        currentOutsInPlay: ab.outsInPlay,
        currentEndingOuts: ab.endingOuts,
      })),
    });
  }

  return specs;
}

/**
 * 打順抜け（order-*）・3アウト超過（outs-over-*, outs-extra-*）・未取得回（empty-inning-*）以外の、
 * 1マス単位の超拡大AI再読取（reconcile-flagged-atbats）で直接検証・補正すべき検算項目かどうかを判定する。
 */
export function isPinpointCellReconcilableIssue(
  issue: ScorebookValidationIssue
): boolean {
  if (
    issue.id.startsWith("empty-inning-") ||
    issue.id.startsWith("order-") ||
    issue.id.startsWith("outs-over-") ||
    issue.id.startsWith("outs-extra-")
  ) {
    return false;
  }
  return true;
}

function formatBaseLabelJa(base: "1B" | "2B" | "3B"): string {
  if (base === "1B") return "一塁";
  if (base === "2B") return "二塁";
  return "三塁";
}

function baseOrderRankClosestToHome(base: "1B" | "2B" | "3B"): number {
  if (base === "3B") return 0;
  if (base === "2B") return 1;
  return 2;
}

export interface BuildFlaggedReconcileSpecsOptions {
  isTop?: boolean;
  /** 指定時はその打席IDのみを対象にする（個別1マスAI再読取モード） */
  targetAtBatIds?: readonly string[];
  maxItems?: number;
  anchorAtBats?: ReadonlyArray<ScorebookV2AtBat> | null;
  confirmedLiveDiffIds?: ReadonlySet<string>;
}

/**
 * STEP 3 の「確認おすすめの箇所」またはユーザーが指定した個別1マスについて、
 * 打席開始前のアウト数・塁上走者（先行走者の元打席座標を含む）・イニング確定得点・矛盾メッセージを束ねた
 * 超拡大5パネルAI再解析仕様（FlaggedAtBatReconcileItemSpec[]）を生成する。
 */
export function buildFlaggedAtBatReconcileSpecs(
  atBats: ScorebookV2AtBat[],
  structure?: ScorebookSheetStructure | null,
  options?: BuildFlaggedReconcileSpecsOptions
): FlaggedAtBatReconcileItemSpec[] {
  if (!structure || structure.batters.length === 0 || atBats.length === 0) {
    return [];
  }

  const effectiveIsTop =
    typeof options?.isTop === "boolean"
      ? options.isTop
      : atBats[0]?.isTop ?? true;
  const maxItems = Math.max(1, options?.maxItems ?? 12);

  const issues = validateScorebookSheet(atBats, structure, effectiveIsTop, {
    anchorAtBats: options?.anchorAtBats,
    confirmedLiveDiffIds: options?.confirmedLiveDiffIds,
  });
  const runnerMap = simulateSheetRunners(atBats, structure);

  const issuesByAtBatId = new Map<string, ScorebookValidationIssue[]>();
  const inningWideIssuesMap = new Map<number, ScorebookValidationIssue[]>();
  for (const iss of issues) {
    if (iss.atBatId) {
      const list = issuesByAtBatId.get(iss.atBatId) || [];
      list.push(iss);
      issuesByAtBatId.set(iss.atBatId, list);
    }
    if (
      iss.id.startsWith("outs-under-") ||
      iss.id.startsWith("score-mismatch-")
    ) {
      const list = inningWideIssuesMap.get(iss.inning) || [];
      list.push(iss);
      inningWideIssuesMap.set(iss.inning, list);
    }
  }

  const inningsMap = new Map<number, ScorebookV2AtBat[]>();
  for (const ab of atBats) {
    const arr = inningsMap.get(ab.inning) || [];
    arr.push(ab);
    inningsMap.set(ab.inning, arr);
  }

  const explicitTargetSet =
    options?.targetAtBatIds && options.targetAtBatIds.length > 0
      ? new Set(options.targetAtBatIds)
      : null;

  const selectedIds = new Set<string>();
  if (explicitTargetSet) {
    for (const ab of atBats) {
      if (explicitTargetSet.has(ab.id)) {
        selectedIds.add(ab.id);
      }
    }
  } else {
    // 1. セル単位の要確認フラグが付いている打席を優先登録
    for (const iss of issues) {
      if (!iss.atBatId || !isPinpointCellReconcilableIssue(iss)) continue;
      selectedIds.add(iss.atBatId);
    }

    // 2. イニング全体の「3アウト未満（outs-under-*）」や「得点不一致（score-mismatch-*）」では、
    //    原因になりやすい出塁扱いマス・走者ありマスも同一バッチに加えてピンポイント再検算する
    for (const [inn, innWideIssues] of inningWideIssuesMap.entries()) {
      const peers = inningsMap.get(inn) || [];
      if (peers.length === 0) continue;

      // 既に3アウト超過や打順飛びがある回は専用リコンサイラが先に処理するため過剰展開しない
      const hasStructuralConflict = issues.some(
        (x) =>
          x.inning === inn &&
          (x.id.startsWith("outs-over-") ||
            x.id.startsWith("outs-extra-") ||
            x.id.startsWith("order-"))
      );
      if (hasStructuralConflict) continue;

      const hasOutsUnder = innWideIssues.some((x) =>
        x.id.startsWith("outs-under-")
      );
      const hasScoreMismatch = innWideIssues.some((x) =>
        x.id.startsWith("score-mismatch-")
      );
      const confirmedRuns =
        structure.innings.find((m) => m.inning === inn)?.runs ?? null;
      const sumRuns = peers.reduce(
        (s, x) => s + Math.max(0, x.runsInPlay),
        0
      );

      let addedForInning = 0;
      for (const peer of peers) {
        if (addedForInning >= 3) break;
        if (selectedIds.has(peer.id)) continue;
        const snap = runnerMap.get(peer.id);
        const hasRunnersBefore = Boolean(
          snap && snap.precedingRunners.length > 0
        );

        if (
          hasOutsUnder &&
          (peer.outsInPlay === 0 || peer.confidence !== "high")
        ) {
          selectedIds.add(peer.id);
          addedForInning += 1;
          continue;
        }
        if (hasScoreMismatch && confirmedRuns !== null) {
          if (confirmedRuns < sumRuns && peer.runsInPlay > 0) {
            selectedIds.add(peer.id);
            addedForInning += 1;
          } else if (
            confirmedRuns > sumRuns &&
            (hasRunnersBefore || peer.confidence !== "high")
          ) {
            selectedIds.add(peer.id);
            addedForInning += 1;
          }
        }
      }
    }
  }

  const specs: FlaggedAtBatReconcileItemSpec[] = [];
  let seq = 1;

  for (const ab of atBats) {
    if (!selectedIds.has(ab.id)) continue;
    if (specs.length >= maxItems) break;

    const peers = inningsMap.get(ab.inning) || [];
    const idxInInning = peers.findIndex((p) => p.id === ab.id);
    const priorPeers = idxInInning > 0 ? peers.slice(0, idxInInning) : [];

    const snap = runnerMap.get(ab.id);
    const outsBefore = snap?.outsBefore ?? 0;

    const sortedPrs = snap
      ? [...snap.precedingRunners].sort(
          (a, b) =>
            baseOrderRankClosestToHome(a.startBase) -
            baseOrderRankClosestToHome(b.startBase)
        )
      : [];

    const precedingRunners: FlaggedAtBatPrecedingRunnerSpec[] = sortedPrs.map(
      (pr) => {
        let matchedPeer: ScorebookV2AtBat | undefined;
        for (let i = priorPeers.length - 1; i >= 0; i--) {
          const cand = priorPeers[i];
          if (
            pr.runner.battingOrder > 0 &&
            cand.battingOrder === pr.runner.battingOrder
          ) {
            matchedPeer = cand;
            break;
          }
          if (
            pr.runner.battingOrder <= 0 &&
            pr.runner.name &&
            cand.batterName === pr.runner.name
          ) {
            matchedPeer = cand;
            break;
          }
        }
        return {
          startBase: pr.startBase,
          currentBase: pr.baseAtInPlay ?? pr.startBase,
          battingOrder: matchedPeer?.battingOrder || pr.runner.battingOrder,
          runnerName: pr.runner.name || matchedPeer?.batterName || "走者",
          inning: matchedPeer?.inning ?? ab.inning,
          columnIndex: matchedPeer?.columnIndex || 1,
        };
      }
    );

    const occupiedBasesSummary =
      precedingRunners.length === 0
        ? "走者なし"
        : precedingRunners
            .map(
              (pr) =>
                `${formatBaseLabelJa(pr.startBase)}:${
                  pr.battingOrder > 0 ? `${pr.battingOrder}番 ` : ""
                }${pr.runnerName}`
            )
            .join(" / ");

    const confirmedMeta = structure.innings.find((m) => m.inning === ab.inning);
    const confirmedInningRuns =
      typeof confirmedMeta?.runs === "number" ? confirmedMeta.runs : null;
    const currentInningRunsSum = peers.reduce(
      (s, x) => s + Math.max(0, x.runsInPlay),
      0
    );
    const initOuts = Math.min(2, Math.max(0, peers[0]?.tiebreakInitialOuts || 0));
    const currentInningOutsSum =
      initOuts + peers.reduce((s, x) => s + Math.max(0, x.outsInPlay), 0);

    const directIssues = (issuesByAtBatId.get(ab.id) || []).filter(
      (iss) => Boolean(explicitTargetSet) || isPinpointCellReconcilableIssue(iss)
    );
    const innIssues = inningWideIssuesMap.get(ab.inning) || [];
    const mergedIssueMap = new Map<string, ScorebookValidationIssue>();
    for (const iss of [...directIssues, ...innIssues]) {
      mergedIssueMap.set(iss.id, iss);
    }
    const mergedIssues = Array.from(mergedIssueMap.values());

    const issueIds = mergedIssues.map((x) => x.id);
    const issueMessages =
      mergedIssues.length > 0
        ? mergedIssues.map((x) => x.message)
        : [
            "ユーザー指定による1マス精密再読取（BSO全球・打球守備番号・進塁線・先行走者生還/アウトを再確認）",
          ];

    specs.push({
      slotKey: `F${seq++}`,
      atBatId: ab.id,
      inning: ab.inning,
      columnIndex: ab.columnIndex || 1,
      battingOrder: ab.battingOrder,
      batterName: ab.batterName,
      pitcherName: ab.pitcherName,
      outsBefore,
      occupiedBasesSummary,
      precedingRunners,
      confirmedInningRuns,
      currentInningRunsSum,
      currentInningOutsSum,
      currentResultCode: ab.resultCode,
      currentResultLabel: ab.resultLabel,
      currentDirection: ab.battedDirection,
      currentOutsInPlay: ab.outsInPlay,
      currentRunsInPlay: ab.runsInPlay,
      currentRbi: ab.rbi,
      currentPitches: [...ab.pitches],
      currentConfidence: ab.confidence,
      issueIds,
      issueMessages,
    });
  }

  return specs;
}

export interface ApplyReconciledFlaggedOptions {
  isTop?: boolean;
  /** true の場合（個別1マスAI再読取ボタン押下時）は件数比較ガードをスキップして最新読取値をそのまま反映する */
  forceApplyAll?: boolean;
  anchorAtBats?: ReadonlyArray<ScorebookV2AtBat> | null;
  confirmedLiveDiffIds?: ReadonlySet<string>;
}

export interface ApplyReconciledFlaggedResult {
  atBats: ScorebookV2AtBat[];
  updatedAtBatIds: string[];
  beforeIssueCount: number;
  afterIssueCount: number;
}

function mergeSingleFlaggedCell(
  existing: ScorebookV2AtBat,
  incoming: ScorebookV2AtBat,
  existingHasPitchIssue: boolean
): ScorebookV2AtBat {
  const normalizedIncoming = normalizeLegacyForceOutAtBat(incoming);
  let nextPitches = [...normalizedIncoming.pitches];

  // 元データに投球矛盾がなく有効な投球履歴を持っていたのに、再読取でインプレー終端球のみになった場合は事前カウントを保護
  const isInPlayResult =
    normalizedIncoming.resultCode !== "walk" &&
    normalizedIncoming.resultCode !== "intentional_walk" &&
    normalizedIncoming.resultCode !== "hit_by_pitch" &&
    normalizedIncoming.resultCode !== "strikeout" &&
    normalizedIncoming.resultCode !== "dropped_third_strike" &&
    normalizedIncoming.resultCode !== "dropped_third_strike_out";
  const incomingPrePitches = nextPitches.filter(
    (p) => p !== "in_play" && p !== "hit" && p !== "hbp"
  );
  if (!existingHasPitchIssue && isInPlayResult && incomingPrePitches.length === 0) {
    const existingPrePitches = existing.pitches.filter(
      (p) => p !== "in_play" && p !== "hit" && p !== "hbp"
    );
    if (existingPrePitches.length > 0) {
      const prevCnt = computeCountFromPitches(existingPrePitches);
      if (prevCnt.balls <= 3 && prevCnt.strikes <= 2) {
        const isHit =
          normalizedIncoming.resultCode === "single" ||
          normalizedIncoming.resultCode === "double" ||
          normalizedIncoming.resultCode === "triple" ||
          normalizedIncoming.resultCode === "home_run";
        nextPitches = [
          ...existingPrePitches,
          isHit ? ("hit" as const) : ("in_play" as const),
        ];
      }
    }
  }

  const syncedCnt = computeCountFromPitches(nextPitches);

  return {
    ...existing,
    id: existing.id,
    inning: existing.inning,
    isTop: existing.isTop,
    columnIndex: existing.columnIndex,
    battingOrder: existing.battingOrder,
    batterName: existing.batterName,
    batterPlayerId: existing.batterPlayerId,
    pitcherName: existing.pitcherName || normalizedIncoming.pitcherName,
    pitcherPlayerId:
      existing.pitcherPlayerId ?? normalizedIncoming.pitcherPlayerId,
    pinchRunners: existing.pinchRunners,
    tiebreakInitialOuts: existing.tiebreakInitialOuts,
    midAtBatPriorBatter: existing.midAtBatPriorBatter,
    midAtBatPriorPitcher: existing.midAtBatPriorPitcher,
    cellBox: existing.cellBox || normalizedIncoming.cellBox,
    resultCode: normalizedIncoming.resultCode,
    resultLabel: normalizedIncoming.resultLabel,
    battedDirection: normalizedIncoming.battedDirection,
    rbi: normalizedIncoming.rbi,
    outsInPlay: normalizedIncoming.outsInPlay,
    runsInPlay: normalizedIncoming.runsInPlay,
    balls: syncedCnt.balls,
    strikes: syncedCnt.strikes,
    pitches: nextPitches,
    advances: normalizedIncoming.advances.map((a) => ({ ...a })),
    confidence: normalizedIncoming.confidence,
    confidenceReason: normalizedIncoming.confidenceReason,
  };
}

function syncMonotonicOutsAndRunsWithoutStructuralDrop(
  list: ScorebookV2AtBat[],
  structure?: ScorebookSheetStructure | null
): ScorebookV2AtBat[] {
  const inningsMap = new Map<number, ScorebookV2AtBat[]>();
  for (const ab of list) {
    const cloned = normalizeLegacyForceOutAtBat({
      ...ab,
      pitches: [...ab.pitches],
      advances: ab.advances.map((a) => ({ ...a })),
    });
    const arr = inningsMap.get(cloned.inning) || [];
    arr.push(cloned);
    inningsMap.set(cloned.inning, arr);
  }

  const sortedInnings = Array.from(inningsMap.keys()).sort((a, b) => a - b);
  const rebuilt: ScorebookV2AtBat[] = [];
  for (const inn of sortedInnings) {
    const peers = inningsMap.get(inn) || [];
    let monoOuts = Math.min(2, Math.max(0, peers[0]?.tiebreakInitialOuts || 0));
    for (const ab of peers) {
      monoOuts = Math.min(3, monoOuts + Math.max(0, ab.outsInPlay));
      ab.endingOuts = monoOuts;
      rebuilt.push(ab);
    }
  }

  return reconcileSheetRunsAndRbi(rebuilt, structure).atBats;
}

function computeValidationPenalty(issues: ScorebookValidationIssue[]): number {
  return issues.reduce(
    (sum, iss) => sum + (iss.severity === "error" ? 10 : 1),
    0
  );
}

function isAtBatContentModified(
  before: ScorebookV2AtBat,
  after: ScorebookV2AtBat
): boolean {
  return (
    before.resultCode !== after.resultCode ||
    before.resultLabel !== after.resultLabel ||
    before.battedDirection !== after.battedDirection ||
    before.outsInPlay !== after.outsInPlay ||
    before.runsInPlay !== after.runsInPlay ||
    before.rbi !== after.rbi ||
    before.confidence !== after.confidence ||
    (before.confidenceReason || "") !== (after.confidenceReason || "") ||
    before.pitches.join(",") !== after.pitches.join(",") ||
    JSON.stringify(
      before.advances.map((a) => [
        a.from,
        a.to,
        a.method,
        a.isOut,
        a.pitchNumber ?? null,
        a.throwChain ?? null,
      ])
    ) !==
      JSON.stringify(
        after.advances.map((a) => [
          a.from,
          a.to,
          a.method,
          a.isOut,
          a.pitchNumber ?? null,
          a.throwChain ?? null,
        ])
      )
  );
}

/**
 * 超拡大AI再解析で得られた1マス単位の読取結果を既存シートへマージする。
 * - 打順・選手ID・代打/代走/継投メタデータは絶対に破壊せず対象マスの打席内容のみを更新する。
 * - バッチ補正時（forceApplyAll !== true）は「非退行ガード（Non-Regression Guard）」により、
 *   検算エラー・警告を解消（または悪化させずに低確信度・球数抜けを改善）した更新のみを採用し、
 *   手書き記入省略などでハルシネーション悪化が起きた場合は安全に元データを維持する。
 */
export function applyReconciledFlaggedAtBats(
  atBats: ScorebookV2AtBat[],
  reconciledItems: readonly ReconciledFlaggedAtBatItem[],
  structure?: ScorebookSheetStructure | null,
  options?: ApplyReconciledFlaggedOptions
): ApplyReconciledFlaggedResult {
  const effectiveIsTop =
    typeof options?.isTop === "boolean"
      ? options.isTop
      : atBats[0]?.isTop ?? true;
  const valOpts: ValidateScorebookSheetOptions = {
    anchorAtBats: options?.anchorAtBats,
    confirmedLiveDiffIds: options?.confirmedLiveDiffIds,
  };
  const beforeIssues = validateScorebookSheet(
    atBats,
    structure,
    effectiveIsTop,
    valOpts
  );

  if (atBats.length === 0 || reconciledItems.length === 0) {
    return {
      atBats,
      updatedAtBatIds: [],
      beforeIssueCount: beforeIssues.length,
      afterIssueCount: beforeIssues.length,
    };
  }

  const pitchIssueAtBatIds = new Set(
    beforeIssues
      .filter(
        (iss) =>
          Boolean(iss.atBatId) &&
          (iss.id.startsWith("pitch-") || iss.id.startsWith("balk-"))
      )
      .map((iss) => iss.atBatId as string)
  );

  const existingMap = new Map<string, ScorebookV2AtBat>();
  for (const ab of atBats) {
    existingMap.set(ab.id, ab);
  }

  const mergedById = new Map<string, ScorebookV2AtBat>();
  for (const item of reconciledItems) {
    const existing = existingMap.get(item.atBatId);
    if (!existing) continue;
    mergedById.set(
      item.atBatId,
      mergeSingleFlaggedCell(
        existing,
        item.atBat,
        pitchIssueAtBatIds.has(item.atBatId)
      )
    );
  }

  if (mergedById.size === 0) {
    return {
      atBats,
      updatedAtBatIds: [],
      beforeIssueCount: beforeIssues.length,
      afterIssueCount: beforeIssues.length,
    };
  }

  // 個別1マス再読取モード：対象1マスの最新超拡大読取をそのまま反映
  if (options?.forceApplyAll) {
    const replaced = atBats.map((ab) => mergedById.get(ab.id) ?? ab);
    const synced = syncMonotonicOutsAndRunsWithoutStructuralDrop(
      replaced,
      structure
    );
    const afterIssues = validateScorebookSheet(
      synced,
      structure,
      effectiveIsTop,
      valOpts
    );
    const syncedMap = new Map(synced.map((ab) => [ab.id, ab]));
    const updatedAtBatIds = Array.from(mergedById.keys()).filter((id) => {
      const prev = existingMap.get(id);
      const next = syncedMap.get(id);
      return Boolean(prev && next);
    });
    return {
      atBats: synced,
      updatedAtBatIds,
      beforeIssueCount: beforeIssues.length,
      afterIssueCount: afterIssues.length,
    };
  }

  // バッチ補正モード：イニング単位 ➔ 個別セル単位で非退行判定を行い、改善した変更のみを採用
  const idsByInning = new Map<number, string[]>();
  for (const [id, merged] of mergedById.entries()) {
    const arr = idsByInning.get(merged.inning) || [];
    arr.push(id);
    idsByInning.set(merged.inning, arr);
  }

  let workingList = [...atBats];
  let workingIssues = beforeIssues;

  const tryApplyCandidateSubset = (targetIds: readonly string[]): boolean => {
    const idSet = new Set(targetIds);
    const prevMap = new Map(workingList.map((ab) => [ab.id, ab]));
    const candidateRaw = workingList.map((ab) =>
      idSet.has(ab.id) ? mergedById.get(ab.id) ?? ab : ab
    );
    const candidateSynced = syncMonotonicOutsAndRunsWithoutStructuralDrop(
      candidateRaw,
      structure
    );
    const nextIssues = validateScorebookSheet(
      candidateSynced,
      structure,
      effectiveIsTop,
      valOpts
    );

    const prevPenalty = computeValidationPenalty(workingIssues);
    const nextPenalty = computeValidationPenalty(nextIssues);
    if (nextPenalty > prevPenalty) {
      return false;
    }

    if (nextPenalty === prevPenalty) {
      const nextMap = new Map(candidateSynced.map((ab) => [ab.id, ab]));
      let hasSafeRefinement = false;
      for (const id of targetIds) {
        const p = prevMap.get(id);
        const n = nextMap.get(id);
        if (!p || !n) continue;
        if (p.confidence === "low" && n.confidence !== "low") {
          hasSafeRefinement = true;
          break;
        }
        if (
          p.resultCode === "walk" &&
          n.resultCode === "walk" &&
          n.balls > p.balls &&
          n.balls <= 4
        ) {
          hasSafeRefinement = true;
          break;
        }
        if (
          (p.resultCode === "strikeout" ||
            p.resultCode === "dropped_third_strike" ||
            p.resultCode === "dropped_third_strike_out") &&
          n.resultCode === p.resultCode &&
          n.strikes > p.strikes &&
          n.strikes <= 3
        ) {
          hasSafeRefinement = true;
          break;
        }
      }
      if (!hasSafeRefinement) {
        return false;
      }
    }

    workingList = candidateSynced;
    workingIssues = nextIssues;
    return true;
  };

  const sortedInnings = Array.from(idsByInning.keys()).sort((a, b) => a - b);
  for (const inn of sortedInnings) {
    const innIds = idsByInning.get(inn) || [];
    if (innIds.length === 0) continue;
    if (tryApplyCandidateSubset(innIds)) {
      continue;
    }
    if (innIds.length > 1) {
      for (const singleId of innIds) {
        tryApplyCandidateSubset([singleId]);
      }
    }
  }

  const finalMap = new Map(workingList.map((ab) => [ab.id, ab]));
  const updatedAtBatIds: string[] = [];
  for (const id of mergedById.keys()) {
    const prev = existingMap.get(id);
    const next = finalMap.get(id);
    if (prev && next && isAtBatContentModified(prev, next)) {
      updatedAtBatIds.push(id);
    }
  }

  return {
    atBats: workingList,
    updatedAtBatIds,
    beforeIssueCount: beforeIssues.length,
    afterIssueCount: workingIssues.length,
  };
}
