// filepath: src/lib/liff/scorebook-cell-guide.ts
import {
  ADVANCE_METHOD_LABELS,
  isNonPitchMoundEvent,
  isPickoffPitch,
  type AdvanceMethodCode,
  type CanonicalAtBatResult,
  type CanonicalPitchResult,
  type ScorebookV2AtBat,
} from "@/types/scorebook-v2";
import {
  classifyDroppedThirdStrikeReach,
  isAerialMultiOutAtBat,
  isMidAtBatStrikeoutChargedToPriorBatter,
  isMidAtBatWalkChargedToPriorPitcher,
} from "@/lib/liff/baseball-official-rules";
import {
  normalizeLegacyForceOutAtBat,
  parseErrorThrowChainCredits,
} from "@/lib/liff/scorebook-fielding";
import {
  formatBaseJa,
  isPrePlayAdvanceMethod,
} from "@/lib/liff/scorebook-runners";
import type {
  BaseSegmentIndex,
  CompiledDiamondSegment,
  CompiledScorebookCell,
  CompiledScorebookSheetModel,
} from "@/lib/liff/scorebook-renderer-model";
import {
  formatAdvanceMethodByRules,
  formatAtBatPlayNotation,
  formatDrivingBatterOrderByRules,
  formatOutOrdinalText,
  resolveOmittedFinalBsoPitchIndex,
  type ScorebookSymbolRules,
} from "@/lib/liff/scorebook-symbol-rules";

export interface InspectedScorebookCellItem {
  cell: CompiledScorebookCell;
  model: CompiledScorebookSheetModel;
}

export interface PitchGuideItem {
  /** 表示行インデックス（1始まり） */
  stepIndex: number;
  /** 正式な投球数番号（牽制・ボーク時は null） */
  pitchNumber: number | null;
  pitchCode: CanonicalPitchResult;
  /** 球数番号式 (numbered_bs) の場合の表記トークン（例: "1", "2F"） */
  numberedToken?: string;
  /** 球数番号式 (numbered_bs) の場合の段（"S" | "B"） */
  numberedLane?: "S" | "B";
  /** テキスト補助ラベル（例: "○", "●", "ー", "△", "＞", "打撃"） */
  symbolHint: string;
  /** 見出し（例: "見逃しストライク", "ボール", "3球目を打撃（インプレー）"） */
  title: string;
  /** 初心者向けのやさしい解説文 */
  description: string;
  /** この球の後のカウント表記（例: "1B-2S"） */
  countText: string | null;
  /** 左のBSO欄には記号を書かないイベント（インプレー打撃・死球）か */
  isNoBsoMarkEvent: boolean;
  tone: "strike" | "ball" | "foul" | "mound" | "in_play";
}

export interface RuleJudgmentReasonBoxData {
  variant: "unearned" | "earned_note" | "rule_why";
  /** 上帯ダークキャップの見出しラベル */
  headerLabel?: string;
  ruleClause: string;
  headline: string;
  detail: string;
  note?: string;
}

export type EarnedRunReasonBoxData = RuleJudgmentReasonBoxData;

export interface ResultBreakdownRow {
  badge: string;
  badgeTone: "red" | "dark" | "blue" | "amber";
  title: string;
  description: string;
  ruleReasonBox?: RuleJudgmentReasonBoxData;
}

export interface DiamondBreakdownRow {
  zoneLabel: string;
  symbolText: string;
  tone: "red" | "dark" | "blue" | "muted";
  title: string;
  description: string;
  earnedRunReasonBox?: EarnedRunReasonBoxData;
  ruleReasonBox?: RuleJudgmentReasonBoxData;
}

export interface ScorebookCellGuideData {
  inningText: string;
  teamAttackText: string;
  batterOrder: number;
  batterName: string;
  batterUniformNumber: string;
  pitcherName: string;
  headlineResult: string;
  rbi: number;
  runStatusBadge?: {
    label: string;
    isUnearned: boolean;
  };
  pitchSummaryBadge: string;
  pitchEmptyNote: string | null;
  pitches: PitchGuideItem[];
  resultNotationMain: string;
  resultNotationSub?: string;
  resultDecoratorLabel?: string;
  resultRows: ResultBreakdownRow[];
  diamondRows: DiamondBreakdownRow[];
}

const POSITION_NAME_JA: Record<string, { short: string; full: string }> = {
  "1": { short: "投", full: "投手（ピッチャー）" },
  "2": { short: "捕", full: "捕手（キャッチャー）" },
  "3": { short: "一", full: "一塁手（ファースト）" },
  "4": { short: "二", full: "二塁手（セカンド）" },
  "5": { short: "三", full: "三塁手（サード）" },
  "6": { short: "遊", full: "遊撃手（ショート）" },
  "7": { short: "左", full: "左翼手（レフト）" },
  "8": { short: "中", full: "中堅手（センター）" },
  "9": { short: "右", full: "右翼手（ライト）" },
};

const CANONICAL_RESULT_HEADLINE_JA: Record<CanonicalAtBatResult, string> = {
  single: "単打（ヒット）",
  double: "二塁打",
  triple: "三塁打",
  home_run: "本塁打（ホームラン）",
  walk: "四球（フォアボール）",
  intentional_walk: "敬遠四球",
  hit_by_pitch: "死球（デッドボール）",
  interference: "打撃妨害",
  sac_bunt: "犠打（送りバント）",
  sac_fly: "犠飛（犠牲フライ）",
  groundout: "内野ゴロ",
  flyout: "フライ / ライナー",
  infield_fly: "インフィールドフライ",
  strikeout: "三振",
  dropped_third_strike_out: "三振（振り逃げアウト）",
  dropped_third_strike: "振り逃げ出塁",
  double_play: "併殺打（ダブルプレー）",
  triple_play: "三重殺（トリプルプレー）",
  interference_out: "守備妨害アウト",
  error: "相手失策（エラー）出塁",
  fc: "野手選択（フィルダースチョイス）",
  other: "打席途中断・走塁死終了",
};

function isBattedInPlayResult(rc: CanonicalAtBatResult): boolean {
  return (
    rc === "single" ||
    rc === "double" ||
    rc === "triple" ||
    rc === "home_run" ||
    rc === "sac_bunt" ||
    rc === "sac_fly" ||
    rc === "groundout" ||
    rc === "flyout" ||
    rc === "infield_fly" ||
    rc === "double_play" ||
    rc === "triple_play" ||
    rc === "error" ||
    rc === "fc"
  );
}

/**
 * 1枚のスコアブックモデルから、記録が存在する全マスを打席順（時系列順）に取得する
 * ※ cellsByKey は各イニング内で打席発生順に挿入されているため、打者一巡（9番→1番）の順序も正確に保持される
 */
export function getChronologicalSheetCells(
  model: CompiledScorebookSheetModel
): CompiledScorebookCell[] {
  const entries = Object.values(model.cellsByKey)
    .map((cell, insertionIdx) => ({ cell, insertionIdx }))
    .filter(({ cell }) => Boolean(cell.atBat || cell.isTiebreakRunnerOnly));

  entries.sort((a, b) => {
    if (a.cell.inning !== b.cell.inning) {
      return a.cell.inning - b.cell.inning;
    }
    if (a.cell.isTiebreakRunnerOnly !== b.cell.isTiebreakRunnerOnly) {
      return a.cell.isTiebreakRunnerOnly ? -1 : 1;
    }
    return a.insertionIdx - b.insertionIdx;
  });

  return entries.map((item) => item.cell);
}

/**
 * 先攻（表）・後攻（裏）のモデルを「1回表 → 1回裏 → 2回表 → 2回裏...」の試合進行順に統合する
 */
export function getChronologicalMergedGameCells(
  topModel: CompiledScorebookSheetModel | null,
  bottomModel: CompiledScorebookSheetModel | null
): InspectedScorebookCellItem[] {
  const topCells = topModel ? getChronologicalSheetCells(topModel) : [];
  const bottomCells = bottomModel ? getChronologicalSheetCells(bottomModel) : [];

  const inningSet = new Set<number>();
  for (const c of topCells) inningSet.add(c.inning);
  for (const c of bottomCells) inningSet.add(c.inning);
  const innings = Array.from(inningSet).sort((a, b) => a - b);

  const merged: InspectedScorebookCellItem[] = [];
  for (const inn of innings) {
    if (topModel) {
      for (const c of topCells) {
        if (c.inning === inn) {
          merged.push({ cell: c, model: topModel });
        }
      }
    }
    if (bottomModel) {
      for (const c of bottomCells) {
        if (c.inning === inn) {
          merged.push({ cell: c, model: bottomModel });
        }
      }
    }
  }
  return merged;
}

/**
 * 対象マスの打者氏名・背番号をラインナップ＆途中交代情報から解決する
 */
export function resolveCellBatterIdentity(
  cell: CompiledScorebookCell,
  model: CompiledScorebookSheetModel
): { name: string; uniformNumber: string } {
  const row = model.batterRows.find((r) => r.battingOrder === cell.battingOrder);
  const slot = row?.slot;

  const explicitName = (
    cell.atBat?.batterName ||
    cell.leftOutsideSub?.name ||
    cell.rightInsideSub?.name ||
    ""
  ).trim();

  if (slot) {
    if (explicitName) {
      if (slot.name.trim() === explicitName) {
        return {
          name: explicitName,
          uniformNumber: slot.uniformNumber || "",
        };
      }
      const matchedSub = slot.substitutions.find(
        (s) => s.name.trim() === explicitName
      );
      if (matchedSub) {
        return {
          name: explicitName,
          uniformNumber: matchedSub.uniformNumber || "",
        };
      }
      return { name: explicitName, uniformNumber: "" };
    }

    // タイブレーク走者など打席オブジェクトが無い場合は該当イニング時点の出場選手を推定
    let activeName = slot.name || `${cell.battingOrder}番打者`;
    let activeNum = slot.uniformNumber || "";
    for (const sub of slot.substitutions) {
      if (sub.inningEntered <= cell.inning && sub.name.trim()) {
        activeName = sub.name.trim();
        activeNum = sub.uniformNumber || activeNum;
      }
    }
    return { name: activeName, uniformNumber: activeNum };
  }

  return {
    name: explicitName || `${cell.battingOrder}番打者`,
    uniformNumber: "",
  };
}

function resolveDrivingBatterText(
  drivingOrder: number,
  inning: number,
  model: CompiledScorebookSheetModel
): string {
  const row = model.batterRows.find((r) => r.battingOrder === drivingOrder);
  if (!row) {
    return `${drivingOrder}番打者`;
  }
  let activeName = row.slot.name.trim();
  for (const sub of row.slot.substitutions) {
    if (
      sub.inningEntered <= inning &&
      (sub.subType === "PH" || sub.subType === "DEF") &&
      sub.name.trim()
    ) {
      activeName = sub.name.trim();
    }
  }
  return activeName ? `${drivingOrder}番 ${activeName}` : `${drivingOrder}番打者`;
}

function describeSinglePitch(
  p: CanonicalPitchResult,
  rules: ScorebookSymbolRules,
  pitchSeq: number
): {
  symbolHint: string;
  title: string;
  description: string;
  numberedToken?: string;
  numberedLane?: "S" | "B";
  isNoBsoMarkEvent: boolean;
  tone: PitchGuideItem["tone"];
} {
  if (p === "in_play" || p === "hit") {
    const isHit = p === "hit";
    return {
      symbolHint: "打撃",
      title:
        pitchSeq === 1
          ? `初球を打撃（${isHit ? "安打" : "インプレー"}）`
          : `${pitchSeq}球目を打撃（${isHit ? "安打" : "インプレー"}）`,
      description:
        "バットに当たってフェアゾーン（または捕球プレイ）になった球は、左のBSO欄には記号を書かず、右下やダイヤモンドに結果を記入します。",
      isNoBsoMarkEvent: true,
      tone: "in_play",
    };
  }

  if (p === "hbp") {
    return {
      symbolHint: "死球",
      title: `${pitchSeq}球目が死球（デッドボール）`,
      description:
        "打者に当たった球は左のBSO欄には記号を書かず、右下に死球記号を記入して一塁へ進塁線を引きます。",
      isNoBsoMarkEvent: true,
      tone: "in_play",
    };
  }

  if (p === "balk") {
    return {
      symbolHint: "BK",
      title: "ボーク（投球数に含めない）",
      description:
        "投手のボーク反則です。正式な球数やボール・ストライクには含めず、塁上の走者が1つずつ進塁します。",
      isNoBsoMarkEvent: false,
      tone: "mound",
    };
  }

  if (isPickoffPitch(p)) {
    const baseLabel =
      p === "pickoff_2b"
        ? "二塁"
        : p === "pickoff_3b"
        ? "三塁"
        : "一塁";
    const arrowHint =
      rules.pickoffMark === "full_arrow"
        ? p === "pickoff_2b"
          ? "↑"
          : p === "pickoff_3b"
          ? "←"
          : "→"
        : rules.pickoffMark === "kanji_num"
        ? p === "pickoff_2b"
          ? "2牽"
          : p === "pickoff_3b"
          ? "3牽"
          : "1牽"
        : p === "pickoff_2b"
        ? "∧"
        : p === "pickoff_3b"
        ? "＜"
        : "＞";
    return {
      symbolHint: arrowHint,
      title: `${baseLabel}への牽制球`,
      description:
        rules.pickoffMark === "hidden"
          ? `${baseLabel}への牽制球です（現在の記号設定ではBSO欄への牽制表示を省略しています）。球数には含めません。`
          : `ダイヤモンドの${baseLabel}方向を指す記号で${baseLabel}牽制を表します。投球数やB/Sカウントには含めません。`,
      isNoBsoMarkEvent: rules.pickoffMark === "hidden",
      tone: "mound",
    };
  }

  const isNumbered = rules.pitchMark === "numbered_bs";

  if (p === "strike") {
    return {
      symbolHint: isNumbered ? `S:${pitchSeq}` : "○",
      numberedToken: isNumbered ? String(pitchSeq) : undefined,
      numberedLane: isNumbered ? "S" : undefined,
      title: "見逃しストライク",
      description: isNumbered
        ? `上段のS（ストライク）欄に「${pitchSeq}」球目の番号を記入します。`
        : "白抜きの丸「○」は、打者がバットを振らずにストライク判定になった球を表します。",
      isNoBsoMarkEvent: false,
      tone: "strike",
    };
  }

  if (p === "bunt_swinging") {
    const token =
      rules.buntPitchMark === "v_dot_circle_dot" ||
      rules.buntPitchMark === "inv_triangle_diamond"
        ? `${pitchSeq}BS`
        : String(pitchSeq);
    const hint = isNumbered
      ? `S:${token}`
      : rules.buntPitchMark === "v_dot_circle_dot"
      ? "⊙"
      : rules.buntPitchMark === "inv_triangle_diamond"
      ? "◇"
      : rules.pitchMark === "cross_swing" || rules.pitchMark === "cross_dot_swing"
      ? "×"
      : rules.pitchMark === "slash_swing"
      ? "／"
      : "●";
    return {
      symbolHint: hint,
      numberedToken: isNumbered ? token : undefined,
      numberedLane: isNumbered ? "S" : undefined,
      title: "バント空振りストライク",
      description:
        "バントを試みてバットに当たらなかった空振りストライクを表します。",
      isNoBsoMarkEvent: false,
      tone: "strike",
    };
  }

  if (p === "swinging_strike") {
    const hint = isNumbered
      ? `S:${pitchSeq}`
      : rules.pitchMark === "cross_swing" || rules.pitchMark === "cross_dot_swing"
      ? "×"
      : rules.pitchMark === "slash_swing"
      ? "／"
      : "●";
    const glyphExplain = isNumbered
      ? `上段のS（ストライク）欄に「${pitchSeq}」球目の番号を記入します。`
      : hint === "×"
      ? "バツ印「×」は、打者がバットを振って空振りしたストライクを表します。"
      : hint === "／"
      ? "斜線「／」は、打者がバットを振って空振りしたストライクを表します。"
      : "黒塗りの丸「●」は、打者がバットを振って空振りしたストライクを表します（白丸○の見逃しと区別します）。";
    return {
      symbolHint: hint,
      numberedToken: isNumbered ? String(pitchSeq) : undefined,
      numberedLane: isNumbered ? "S" : undefined,
      title: "空振りストライク",
      description: glyphExplain,
      isNoBsoMarkEvent: false,
      tone: "strike",
    };
  }

  if (p === "ball") {
    const hint = isNumbered
      ? `B:${pitchSeq}`
      : rules.pitchMark === "slash_swing" || rules.pitchMark === "cross_dot_swing"
      ? "・"
      : "ー";
    return {
      symbolHint: hint,
      numberedToken: isNumbered ? String(pitchSeq) : undefined,
      numberedLane: isNumbered ? "B" : undefined,
      title: "ボール",
      description: isNumbered
        ? `下段のB（ボール）欄に「${pitchSeq}」球目の番号を記入します。`
        : hint === "・"
        ? "黒点「・」はストライクゾーンを外れたボール球を表します。"
        : "横線「ー」はストライクゾーンを外れたボール球を表します。4つたまると四球になります。",
      isNoBsoMarkEvent: false,
      tone: "ball",
    };
  }

  if (p === "bunt_foul") {
    const token =
      rules.buntPitchMark !== "same_as_normal" ? `${pitchSeq}BF` : `${pitchSeq}F`;
    const hint = isNumbered
      ? `S:${token}`
      : rules.buntPitchMark === "v_dot_circle_dot"
      ? "V・"
      : rules.buntPitchMark === "inv_triangle_diamond"
      ? "▽"
      : rules.buntPitchMark === "same_as_normal"
      ? "△"
      : "▲";
    return {
      symbolHint: hint,
      numberedToken: isNumbered ? token : undefined,
      numberedLane: isNumbered ? "S" : undefined,
      title: "バントファウル",
      description:
        "バントした打球がファウルになった球です。通常のファウルと異なり、2ストライク後でもスリーバント失敗で三振になります。",
      isNoBsoMarkEvent: false,
      tone: "foul",
    };
  }

  // foul
  return {
    symbolHint: isNumbered ? `S:${pitchSeq}F` : "△",
    numberedToken: isNumbered ? `${pitchSeq}F` : undefined,
    numberedLane: isNumbered ? "S" : undefined,
    title: "ファウル",
    description: isNumbered
      ? `上段S欄に「${pitchSeq}F」と記入してファウルを表します（2ストライク後はカウント据え置き）。`
      : "三角「△」はファウルボールを表します。2ストライクまではストライクが増え、2ストライク後はカウントが変わりません。",
    isNoBsoMarkEvent: false,
    tone: "foul",
  };
}

function buildPitchSection(
  cell: CompiledScorebookCell,
  rules: ScorebookSymbolRules
): {
  pitchSummaryBadge: string;
  pitchEmptyNote: string | null;
  pitches: PitchGuideItem[];
} {
  const ab = cell.atBat;
  if (!ab) {
    return {
      pitchSummaryBadge: "打席なし",
      pitchEmptyNote:
        "タイブレーク開始走者として塁上に置かれたマスのため、左列の配球記録はありません。",
      pitches: [],
    };
  }

  const rawPitches = [...ab.pitches];
  const hasExplicitTerminal = rawPitches.some(
    (p) => p === "in_play" || p === "hit" || p === "hbp"
  );

  // 手書きスコアブックでは最終打撃球にBSO記号を書かないため、解説用に最終インプレー球を補完してわかりやすく表示
  if (!hasExplicitTerminal) {
    if (
      ab.resultCode === "single" ||
      ab.resultCode === "double" ||
      ab.resultCode === "triple" ||
      ab.resultCode === "home_run"
    ) {
      rawPitches.push("hit");
    } else if (isBattedInPlayResult(ab.resultCode)) {
      rawPitches.push("in_play");
    } else if (ab.resultCode === "hit_by_pitch") {
      rawPitches.push("hbp");
    }
  }

  const omittedFinalIdx = resolveOmittedFinalBsoPitchIndex(
    ab.pitches,
    ab.resultCode,
    rules
  );

  const items: PitchGuideItem[] = [];
  let balls = 0;
  let strikes = 0;
  let officialPitchCount = 0;

  rawPitches.forEach((p, idx) => {
    const isMound = isNonPitchMoundEvent(p);
    if (!isMound) {
      officialPitchCount += 1;
    }

    if (p === "ball") {
      balls = Math.min(4, balls + 1);
    } else if (
      p === "strike" ||
      p === "swinging_strike" ||
      p === "bunt_swinging" ||
      p === "bunt_foul"
    ) {
      strikes = Math.min(3, strikes + 1);
    } else if (p === "foul" && strikes < 2) {
      strikes += 1;
    }

    const desc = describeSinglePitch(p, rules, officialPitchCount);
    const isOmittedFinal = idx === omittedFinalIdx;
    const isTerminalInPlay = p === "in_play" || p === "hit" || p === "hbp";
    const matchedPreAdvances = !isMound
      ? ab.advances.filter(
          (a) =>
            a.from !== "BAT" &&
            isPrePlayAdvanceMethod(a.method) &&
            a.pitchNumber === officialPitchCount
        )
      : [];
    const preAdvSuffix =
      matchedPreAdvances.length > 0
        ? `【${matchedPreAdvances
            .map(
              (a) =>
                `${a.runnerName ? `${a.runnerName}:` : ""}${formatBaseJa(
                  a.from
                )}→${formatBaseJa(a.to)}（${ADVANCE_METHOD_LABELS[a.method]}）`
            )
            .join(" / ")}】`
        : "";
    const hasStealOnThisPitch = matchedPreAdvances.some(
      (a) => a.method === "steal" || a.method === "caught_stealing"
    );

    const baseTitle = isOmittedFinal
      ? `${desc.title}（左BSO欄は省略）`
      : desc.title;
    const baseDescription = isOmittedFinal
      ? `現在の「決定球の左BSO欄表示」設定により、この最終球は左BSO欄には書かず右下の結果記号（SO/K・B等）で示します。ただし投手の正式な投球数には1球として計上されます。`
      : desc.description;

    items.push({
      stepIndex: idx + 1,
      pitchNumber: isMound ? null : officialPitchCount,
      pitchCode: p,
      numberedToken: isOmittedFinal
        ? undefined
        : desc.numberedToken && hasStealOnThisPitch
        ? `${desc.numberedToken}′`
        : desc.numberedToken,
      numberedLane: isOmittedFinal ? undefined : desc.numberedLane,
      symbolHint: isOmittedFinal
        ? "省略"
        : hasStealOnThisPitch && rules.pitchMark !== "numbered_bs"
        ? `${desc.symbolHint}′`
        : desc.symbolHint,
      title: preAdvSuffix ? `${baseTitle} ${preAdvSuffix}` : baseTitle,
      description: preAdvSuffix
        ? `${baseDescription} この${officialPitchCount}球目のタイミングで ${matchedPreAdvances
            .map(
              (a) =>
                `${a.runnerName ? `「${a.runnerName}」が` : "走者が"}${formatBaseJa(
                  a.from
                )}→${formatBaseJa(a.to)}（${ADVANCE_METHOD_LABELS[a.method]}）`
            )
            .join("、")} となりました。`
        : baseDescription,
      countText: isMound || isTerminalInPlay ? null : `${balls}B-${strikes}S`,
      isNoBsoMarkEvent: isOmittedFinal || desc.isNoBsoMarkEvent,
      tone: desc.tone,
    });
  });

  // 投球外（牽制・返球間・投球前等 pitchNumber === 0）に発生した盗塁・走塁イベントがあれば補足行を追加
  const nonPitchPreAdvances = ab.advances.filter(
    (a) =>
      a.from !== "BAT" &&
      isPrePlayAdvanceMethod(a.method) &&
      a.pitchNumber === 0
  );
  for (const npAdv of nonPitchPreAdvances) {
    items.push({
      stepIndex: items.length + 1,
      pitchNumber: null,
      pitchCode: "pickoff_1b",
      symbolHint: "投球外",
      title: `投球外（牽制・返球間等）：${formatBaseJa(npAdv.from)}→${formatBaseJa(
        npAdv.to
      )}（${ADVANCE_METHOD_LABELS[npAdv.method]}）`,
      description: `正式な投球と関係ないタイミング（牽制時・返球間・投球前スタート等）で${
        npAdv.runnerName ? `「${npAdv.runnerName}」が` : "走者が"
      }${formatBaseJa(npAdv.from)}から${formatBaseJa(npAdv.to)}へ${
        ADVANCE_METHOD_LABELS[npAdv.method]
      }${npAdv.isOut ? "（アウト）" : ""}となった記録です。球数には含めません。`,
      countText: null,
      isNoBsoMarkEvent: true,
      tone: "mound",
    });
  }

  const visibleMarksCount = ab.pitches.filter(
    (p, i) =>
      i !== omittedFinalIdx &&
      p !== "in_play" &&
      p !== "hit" &&
      p !== "hbp" &&
      !(rules.pickoffMark === "hidden" && isPickoffPitch(p))
  ).length;

  let pitchEmptyNote: string | null = null;
  if (visibleMarksCount === 0) {
    if (isBattedInPlayResult(ab.resultCode)) {
      pitchEmptyNote =
        "初球（1球目）を打ってインプレーになったため、左のBSO欄は空白のままにするのがスコアブックの正しい書き方です。";
    } else if (ab.resultCode === "hit_by_pitch") {
      pitchEmptyNote =
        "初球が死球（デッドボール）になったため、左のBSO欄は空白になります。";
    } else if (ab.resultCode === "intentional_walk") {
      pitchEmptyNote =
        "申告敬遠（または投球記録省略の敬遠）のため、左のBSO欄は空白です。";
    } else {
      pitchEmptyNote =
        "この打席は1球ごとの配球記号が省略されており、打席結果のみが記録されています。";
    }
  }

  const pitchSummaryBadge =
    officialPitchCount === 1 && isBattedInPlayResult(ab.resultCode)
      ? "初球打ち（1球）"
      : officialPitchCount > 0
      ? `全${officialPitchCount}球（${balls}B-${Math.min(2, strikes)}S）`
      : "配球記録なし";

  return {
    pitchSummaryBadge,
    pitchEmptyNote,
    pitches: items,
  };
}

function buildFielderExplanationRow(
  mainText: string,
  ab: ScorebookV2AtBat
): ResultBreakdownRow | null {
  const cleanDir = (ab.battedDirection || "").trim();
  const isHitResult =
    ab.resultCode === "single" ||
    ab.resultCode === "double" ||
    ab.resultCode === "triple" ||
    ab.resultCode === "home_run";
  const sourceToken =
    /^[1-9]・[1-9]$/.test(mainText) ||
    /^[1-9](?:-[1-9])+$/.test(mainText) ||
    /^[1-9]{1,2}$/.test(mainText) ||
    /78|89/.test(mainText)
      ? mainText
      : cleanDir || mainText;

  // 1. 左中間(78 / 7-8 / 7・8)・右中間(89 / 8-9 / 8・9)
  if (
    sourceToken.includes("78") ||
    sourceToken.includes("7・8") ||
    (isHitResult && sourceToken === "7-8")
  ) {
    return {
      badge: mainText.includes("7・8") ? "7・8" : sourceToken.includes("7-8") ? "7-8" : "78",
      badgeTone: "blue",
      title: "打球方向：左中間（レフト・センター間）",
      description:
        "7（左翼手）と 8（中堅手）の間を抜ける左中間方向への打球を表します（送球中継ではなく外野間のコース表記です）。",
    };
  }
  if (
    sourceToken.includes("89") ||
    sourceToken.includes("8・9") ||
    (isHitResult && sourceToken === "8-9")
  ) {
    return {
      badge: mainText.includes("8・9") ? "8・9" : sourceToken.includes("8-9") ? "8-9" : "89",
      badgeTone: "blue",
      title: "打球方向：右中間（センター・ライト間）",
      description:
        "8（中堅手）と 9（右翼手）の間を抜ける右中間方向への打球を表します（送球中継ではなく外野間のコース表記です）。",
    };
  }

  // 2. 送球経路（悪送球 5E-3 / E5-3、送球先落球 5-E3 / 6-3E、通常中継 6-3 / 6-4-3）
  const throwingErrMatch = sourceToken.match(
    /(?:([1-9])E|E([1-9]))-([1-9])/i
  );
  if (throwingErrMatch) {
    const p1 = throwingErrMatch[1] || throwingErrMatch[2]!;
    const p2 = throwingErrMatch[3]!;
    const info1 = POSITION_NAME_JA[p1];
    const info2 = POSITION_NAME_JA[p2];
    const label1 = info1 ? `${p1}（${info1.short}：${info1.full.replace(/（.*）/, "")}）` : p1;
    const label2 = info2 ? `${p2}（${info2.short}：${info2.full.replace(/（.*）/, "")}）` : p2;
    return {
      badge: `${p1}E-${p2}`,
      badgeTone: "amber",
      title: `悪送球エラーと送球先（${p1}E-${p2}）`,
      description: `${label1} から ${label2} への送球が逸れた悪送球エラーを表します。失策は送球した ${label1} に記録され、捕殺は付きません（受け手の捕球ミスである ${p1}-${p2}E / ${p1}-E${p2} とは区別します）。`,
    };
  }

  const receivingErrPrefixMatch = sourceToken.match(
    /([1-9](?:-[1-9])*)-E([1-9])/i
  );
  if (receivingErrPrefixMatch) {
    const throwNums = receivingErrPrefixMatch[1]!.split("-");
    const errNum = receivingErrPrefixMatch[2]!;
    const allStepsJa = [...throwNums, errNum].map((n) => {
      const info = POSITION_NAME_JA[n];
      return info ? `${n}（${info.short}：${info.full.replace(/（.*）/, "")}）` : n;
    });
    return {
      badge: `${receivingErrPrefixMatch[1]}-E${errNum}`,
      badgeTone: "blue",
      title: "守備番号と送球ルート",
      description: `${allStepsJa.join(" → ")} の順に送球されたものの、送球先の捕球ミス（落球）でセーフになった経路を表します。`,
    };
  }

  const chainMatch = sourceToken.match(/[1-9](?:-[1-9])+/);
  if (chainMatch) {
    const nums = chainMatch[0].split("-");
    const stepsJa = nums.map((n) => {
      const info = POSITION_NAME_JA[n];
      return info ? `${n}（${info.short}：${info.full.replace(/（.*）/, "")}）` : n;
    });
    const isReceivingErrOnErrorPlay =
      ab.resultCode === "error" &&
      /(?:[1-9]-[1-9]E|[1-9]-E[1-9]|捕球失策|落球)/i.test(
        `${cleanDir} ${mainText} ${ab.resultLabel || ""}`
      );
    return {
      badge: chainMatch[0],
      badgeTone: "blue",
      title: "守備番号と送球ルート",
      description: isReceivingErrOnErrorPlay
        ? `${stepsJa.join(" → ")} の順に送球されたものの、送球先の捕球ミス（落球）でセーフになった経路を表します。`
        : `${stepsJa.join(" → ")} の順にボールが渡って処理されたことを表します。`,
    };
  }

  // 3. 単独守備番号（例: 8, (8), 8F, 6E, BH5, HR(7)）
  const singleDigitMatch = sourceToken.match(/[1-9]/);
  if (singleDigitMatch) {
    const d = singleDigitMatch[0];
    const info = POSITION_NAME_JA[d];
    if (info) {
      return {
        badge: d,
        badgeTone: "blue",
        title: `守備番号 ${d} ＝ ${info.full}`,
        description: `野球のスコアでは守備位置を 1(投)・2(捕)・3(一)・4(二)・5(三)・6(遊)・7(左)・8(中)・9(右) の番号で表します。ここでは「${info.full}」方向の打球・守備機会を示します。`,
      };
    }
  }

  return null;
}

function buildResultSection(
  cell: CompiledScorebookCell,
  rules: ScorebookSymbolRules
): {
  headlineResult: string;
  resultNotationMain: string;
  resultNotationSub?: string;
  resultDecoratorLabel?: string;
  resultRows: ResultBreakdownRow[];
} {
  const rawAb = cell.atBat;
  if (!rawAb) {
    const startBaseJa =
      cell.tiebreakStartBase === "1B"
        ? "一塁"
        : cell.tiebreakStartBase === "3B"
        ? "三塁"
        : "二塁";
    return {
      headlineResult: `タイブレーク${startBaseJa}走者`,
      resultNotationMain: "TB",
      resultRows: [
        {
          badge: "TB",
          badgeTone: "blue",
          title: `タイブレーク開始走者（${startBaseJa}）`,
          description: `イニング開始時点から無死（または継続条件）で${startBaseJa}に配置されたタイブレーク走者のマスです。右下の打撃結果は空欄になります。`,
          ruleReasonBox: {
            variant: "rule_why",
            headerLabel: "タイブレーク配置走者の公式記録ルール",
            ruleClause: "公認野球規則 9.16（タイブレーク規定）",
            headline: "打席記録は付かず、生還時は「得点1」・投手は常に「非自責点」",
            detail:
              "タイブレークで塁上に置かれた走者には打席や出塁の記録は付きませんが、その後の盗塁・盗塁刺・得点は通常通り個人成績に記録されます。一方、投手が許した出塁ではないため、本塁へ生還しても投手の自責点にはなりません。",
          },
        },
      ],
    };
  }

  const ab = normalizeLegacyForceOutAtBat(rawAb);
  const notation = formatAtBatPlayNotation(ab, rules, {
    standaloneSingleCell: true,
  });
  const headlineResult =
    (ab.resultLabel || "").trim() ||
    CANONICAL_RESULT_HEADLINE_JA[ab.resultCode] ||
    "打席完了";

  const rows: ResultBreakdownRow[] = [];
  let decoratorLabel: string | undefined;

  const rc = ab.resultCode;

  // メイン結果の解説
  if (rc === "single" || rc === "double" || rc === "triple" || rc === "home_run") {
    const hitKindJa =
      rc === "single"
        ? "単打（ヒット）"
        : rc === "double"
        ? "二塁打（ツーベース）"
        : rc === "triple"
        ? "三塁打（スリーベース）"
        : "本塁打（ホームラン）";
    const slashRuleJa = notation.isRunningHomeRun
      ? "ダイヤモンドを1周する赤太線と右下の「RH」表記でランニングホームランを表します。"
      : notation.infieldHitArc
      ? "一塁線の赤実線に加え、右下の部屋を赤い円弧で囲むことで「内野安打（またはバントヒット）」であることを一目で表します。"
      : rules.hitLine === "red_edge_infield_arc" || rules.hitLine === "red_plain"
      ? rc === "home_run"
        ? "一塁から本塁までダイヤモンドの4辺すべてを赤太線で結んで本塁打を表し、右下に打球方向を記します。"
        : "到達した塁までダイヤモンドの辺を赤太線で結んで安打を表します。"
      : rules.hitLine === "quadrant_slash_hr_diamond"
      ? rc === "home_run"
        ? "ダイヤモンド全体を太い赤線で一周させて本塁打を表し、右下に打球方向を黒字で記します。"
        : `右下の赤い斜線の本数（${
            rc === "single" ? "／＝1本" : rc === "double" ? "／／＝2本" : "／／／＝3本"
          }）で${hitKindJa}を表し、その横に打球方向の番号を記します。`
      : rules.hitLine === "parallel_bars"
      ? rc === "home_run"
        ? "ダイヤモンドを赤実線で結び、内側に赤ダイヤ枠を添えて本塁打を表します。"
        : "一塁線の赤い平行線の本数で単打・二塁打・三塁打を区別します。"
      : rules.hitLine === "mono_bold"
      ? "白黒印刷でも判別しやすい太い黒実線と一塁線の直交マークで安打を表します。"
      : rc === "home_run"
      ? "一塁から本塁までダイヤモンドの4辺すべてを赤実線で結んで本塁打を表します。"
      : "到達した塁まで赤実線を引き、一塁線に直交する赤線マークで安打の種類を表します。";

    // 単打・二塁打・三塁打を放った同一プレーでさらに次塁を狙いタッチアウト（欲張り走塁死）になったか判定
    const stretchOutSeg = ([2, 3, 4] as const)
      .map((sIdx) => cell.segments[sIdx])
      .find(
        (seg) =>
          seg !== null &&
          seg.status === "out" &&
          !seg.isPrePlay &&
          !seg.drivingBatterOrder
      );
    const hitStretchRuleBox: RuleJudgmentReasonBoxData | undefined =
      rc !== "home_run" && stretchOutSeg
        ? {
            variant: "rule_why",
            headerLabel: "なぜアウトになったのに「ヒット（安打）」になるのか",
            ruleClause: "公認野球規則 9.05(a)・9.06(a)",
            headline: `所定の塁（${
              rc === "single" ? "一塁" : rc === "double" ? "二塁" : "三塁"
            }）へ安全に到達した時点で${hitKindJa}が確定`,
            detail: `打球によって${
              rc === "single" ? "一塁" : rc === "double" ? "二塁" : "三塁"
            }を確実に陥れた時点で公認野球規則 9.06(a) により${hitKindJa}が成立します。その余勢を駆ってさらに次の塁を狙いタッチアウトになった場合は、安打は取り消されず「${hitKindJa}（打数1・安打1）＋走塁アウト」として記録されます。`,
          }
        : undefined;

    rows.push({
      badge: notation.mainText || "H",
      badgeTone: "red",
      title: `${hitKindJa}（${headlineResult}）`,
      description: slashRuleJa,
      ruleReasonBox: hitStretchRuleBox,
    });
    if (/^BH/i.test(notation.mainText)) {
      rows.push({
        badge: "BH",
        badgeTone: "amber",
        title: "BH ＝ バントヒット",
        description:
          "バントした打球が内野安打になったことを「BH（Bunt Hit）」で表しています。",
      });
    }
  } else if (rc === "walk" || rc === "intentional_walk" || rc === "hit_by_pitch") {
    const kindTitle =
      rc === "walk"
        ? "四球（フォアボール）"
        : rc === "intentional_walk"
        ? "敬遠四球（申告敬遠含む）"
        : "死球（デッドボール）";
    const kindDesc =
      rc === "walk"
        ? `「${notation.mainText}」は4ボールによる四球出塁を表します。`
        : rc === "intentional_walk"
        ? `「${notation.mainText}」は敬遠（故意四球）による一塁出塁を表します。`
        : `「${notation.mainText}」は投球が打者の身体に当たった死球（Hit By Pitch / Dead Ball）を表します。`;
    rows.push({
      badge: notation.mainText,
      badgeTone: "dark",
      title: kindTitle,
      description: kindDesc,
    });
  } else if (
    rc === "strikeout" ||
    rc === "dropped_third_strike_out" ||
    rc === "dropped_third_strike"
  ) {
    if (notation.decorator === "reverse_k") {
      if (
        rules.strikeout === "k_called_so_swing" &&
        (rc === "dropped_third_strike" || rc === "dropped_third_strike_out")
      ) {
        decoratorLabel = "反転K（三振振り逃げ）";
        rows.push({
          badge: "ꓘ",
          badgeTone: "amber",
          title: "三振振り逃げ（反転K）",
          description:
            "現在のチーム記号ルールでは、左右反転させた「ꓘ」で三振振り逃げを表します（見逃し三振＝K、空振り三振＝SO と3区分します）。",
        });
      } else {
        decoratorLabel = "反転K（見逃し三振）";
        rows.push({
          badge: "反転K",
          badgeTone: "dark",
          title: "見逃し三振（最後の3ストライク目を見逃し）",
          description:
            "左右反転させた「K」は、最後の球をバットを振らずに見逃して三振になったことを表します（空振り三振の通常Kと一目で区別できます）。",
        });
      }
    } else if (notation.decorator === "circle_k") {
      decoratorLabel = "丸囲みK（見逃し三振）";
      rows.push({
        badge: "Ⓚ",
        badgeTone: "dark",
        title: "見逃し三振（最後の3ストライク目を見逃し）",
        description:
          "丸で囲んだ「Ⓚ」は、最後の球を見逃して三振になったことを表します（空振り三振は丸なしのK）。",
      });
    } else {
      const isCalled =
        headlineResult.includes("見逃") ||
        (notation.mainText === "K" && rules.strikeout === "k_called_so_swing");
      rows.push({
        badge: notation.mainText,
        badgeTone: "dark",
        title: isCalled ? "見逃し三振" : "空振り三振",
        description:
          rules.strikeout === "k_called_so_swing"
            ? isCalled
              ? "「K」は見逃し三振を表します（空振り三振は「SO」、振り逃げは「ꓘ」）。"
              : "「SO」は空振り三振を表します（見逃し三振は「K」、振り逃げは「ꓘ」）。"
            : `「${notation.mainText}」は3ストライクによる三振を表します。`,
      });
    }

    if (rc === "dropped_third_strike_out") {
      rows.push({
        badge: notation.subText || "2-3",
        badgeTone: "blue",
        title: "振り逃げ時の送球アウト記録",
        description: `第3ストライクを捕手が後逸・ワンバウンド捕球したあと、「${
          notation.subText || "2-3"
        }」（捕手→一塁手など）へ送球してアウトにしたことを表します。`,
        ruleReasonBox: {
          variant: "rule_why",
          headerLabel: "なぜ三振なのに一塁送球（2-3 等）が必要なのか",
          ruleClause: "公認野球規則 5.05(a)(2)・5.09(a)(2)・9.09(c)・9.10(a)",
          headline:
            "第3ストライクを正規捕球できなかったため、一塁送球で三振アウトを完成",
          detail:
            "第3ストライクがワンバウンドや後逸になると、無死・一死で一塁に走者がいない時、または二死の時はその場でアウトが成立せず打者に一塁へ走る権利が生じます。捕手が拾って一塁へ送球しアウトにすることで初めて「三振アウト」が成立し、投手に奪三振1・捕手に捕殺1・一塁手に刺殺1が記録されます。",
        },
      });
    } else if (rc === "dropped_third_strike") {
      const dts = classifyDroppedThirdStrikeReach(
        ab.battedDirection,
        ab.resultLabel
      );
      const dtsCauseHeadline =
        dts.kind === "wp"
          ? "投手の暴投（WP）による振り逃げ出塁：無失策・生還時は「自責点」"
          : dts.kind === "pb"
          ? "捕手の捕逸（PB）による振り逃げ出塁：無失策・生還時は「非自責点」"
          : "送球・捕球失策による振り逃げ出塁：野手に失策・生還時は「非自責点」";
      const dtsCauseDetail =
        dts.kind === "wp"
          ? "無死・一死で一塁が空いている時、または二死（満塁含む）の時に第3ストライクが暴投となったため、打者に打数1・三振1、投手に奪三振1・暴投1が記録された上で一塁出塁となります。後逸原因が投手の暴投であるためエラーは付かず、この走者が生還すると投手の「自責点」になります（出塁率 OBP には含まれません）。"
          : dts.kind === "pb"
          ? "無死・一死で一塁が空いている時、または二死（満塁含む）の時に第3ストライクを捕手が捕逸（パスボール）したため、打者に打数1・三振1、投手に奪三振1、捕手に捕逸1が記録された上で一塁出塁となります。捕手にエラー（失策）は付きませんが、捕逸がなければ三振アウトだったため生還時は「非自責点」になります。"
          : "第3ストライク後の一塁送球が悪送球または捕球落球となったため、打者に打数1・三振1、投手に奪三振1、当該野手に失策1が記録されて一塁出塁となります。失策がなければ三振アウトだったため生還時は「非自責点」になります。";
      rows.push({
        badge: notation.subText || "振逃",
        badgeTone: "amber",
        title: "振り逃げ成功で一塁出塁",
        description:
          "第3ストライクが暴投・捕逸・送球失策となり、打者がアウトにならず一塁へ生きた（振り逃げ出塁）ことを表します。",
        ruleReasonBox: {
          variant: "rule_why",
          headerLabel: "なぜ「三振」と「一塁出塁」が同時に成立するのか",
          ruleClause:
            dts.kind === "wp" || dts.kind === "pb"
              ? "公認野球規則 5.05(a)(2)・9.13・9.15(a)・9.16(a)(3)"
              : "公認野球規則 5.05(a)(2)・9.12(a)(7)・9.15(a)・9.16(a)(3)",
          headline: dtsCauseHeadline,
          detail: dtsCauseDetail,
        },
      });
    } else if (notation.subText === "3B") {
      rows.push({
        badge: "3B",
        badgeTone: "amber",
        title: "スリーバント失敗",
        description:
          "2ストライク後にバントがファウルとなり、規則により三振アウトになったことを表します。",
        ruleReasonBox: {
          variant: "rule_why",
          headerLabel: "なぜファウルなのに三振アウトになるのか",
          ruleClause: "公認野球規則 5.09(a)(4)",
          headline:
            "2ストライク後のバントは、ファウルになった時点でボールデッド・三振アウト",
          detail:
            "通常のヒッティングでは2ストライク後のファウルはカウント据え置きですが、バントで意図的に当てにいった打球がファウルになった場合は公認野球規則 5.09(a)(4) により即座に三振アウト（ボールデッドで走者進塁不可）となります。",
        },
      });
    }
  } else if (rc === "sac_bunt") {
    decoratorLabel =
      notation.decorator === "sac_square" ? "□枠（犠打・バント）" : "◇枠（犠打）";
    const shapeName =
      notation.decorator === "sac_square" ? "四角枠「□」" : "ダイヤ枠「◇」";
    rows.push({
      badge: notation.decorator === "sac_square" ? `□${notation.mainText}` : `◇${notation.mainText}`,
      badgeTone: "amber",
      title: `犠打（送りバント：${headlineResult}）`,
      description: `${shapeName}で守備番号を囲むことで、走者を進めるための犠打（送りバント）が成功したことを表します（打数には含まれません）。`,
      ruleReasonBox: {
        variant: "rule_why",
        headerLabel: "なぜアウトなのに「打数」に含まれず打率・出塁率が下がらないのか",
        ruleClause: "公認野球規則 9.02(a)(1)・9.08(a)・9.21(e)・(f)",
        headline: "チーム作戦による自己犠牲のため、打数（AB）・出塁率（OBP）の分母から除外",
        detail:
          "自分のアウトと引き換えに先行走者を次の塁へ進めたため、打者に不利にならないよう「打数」には算入されず、打率も出塁率も下がりません。",
        note:
          "※バントを試みても先行走者が先の塁で封殺（二封など）になった場合は犠打と認められず、通常のゴロ凡打（打数1・安打0）となります。",
      },
    });
  } else if (rc === "sac_fly") {
    decoratorLabel =
      notation.decorator === "sac_triangle" ? "△枠（犠飛）" : "犠飛マーク";
    rows.push({
      badge:
        notation.decorator === "sac_triangle"
          ? `△${notation.mainText}`
          : notation.decorator === "sac_fly_umbrella"
          ? `◇︵${notation.mainText}`
          : `◇${notation.mainText}`,
      badgeTone: "amber",
      title: `犠飛（犠牲フライ：${headlineResult}）`,
      description:
        notation.decorator === "sac_triangle"
          ? "三角枠「△」で守備番号を囲むことで、外野フライ捕球後に走者がタッチアップ生還した「犠牲フライ」を表します（犠打の四角枠□と明確に区別します）。"
          : "外野フライ等の捕球後に走者がタッチアップでホームインした「犠牲フライ」を表します（打数には含まれず打点がつきます）。",
      ruleReasonBox: {
        variant: "rule_why",
        headerLabel: "なぜ「打率」は下がらないのに「出塁率」は下がるのか",
        ruleClause: "公認野球規則 9.02(a)(1)・9.08(d)・9.21(e)・(f)",
        headline: "打数（AB）からは除外されるが、出塁率（OBP）の分母には含まれる公式規定",
        detail:
          "飛球の捕球（または落球しても生還できたと認められる飛球）で走者が本塁へ生還したため、打者には打点が記録され「打数」から除外されて打率は下がりません。一方、公認野球規則 9.21(f) の出塁率計算式『(安打＋四死球) ÷ (打数＋四死球＋犠飛)』では分母に犠飛が含まれるため、犠打とは異なり出塁率はわずかに下がります。",
      },
    });
  } else if (rc === "flyout" || rc === "infield_fly") {
    const isStandaloneInfieldFly =
      rc === "infield_fly" && notation.subText !== "IF";
    const infieldFlyRuleBox: RuleJudgmentReasonBoxData = {
      variant: "rule_why",
      headerLabel: "なぜ野手が捕る前（落球しても）打者がアウトになるのか",
      ruleClause: "公認野球規則 5.09(a)(5)（定義 40）",
      headline: "野手がわざと落球して併殺を取るのを防ぐための攻撃側保護ルール",
      detail:
        "無死または一死で走者一・二塁（または満塁）のとき、内野手が普通に捕れるフェア飛球（ライナー・バント飛球を除く）をわざと落とされると、塁上の走者が進退窮まって簡単に併殺にされてしまいます。これを防ぐため審判が宣告した時点で打者をアウトにし、仮に落球しても走者には進塁義務が生じない（元の塁に留まってよい）ルールになっています。",
    };

    if (isStandaloneInfieldFly) {
      if (notation.decorator === "umbrella") {
        decoratorLabel = "︵ 傘マーク（インフィールドフライ）";
      }
      rows.push({
        badge:
          notation.decorator === "umbrella"
            ? `︵${notation.mainText}`
            : notation.mainText,
        badgeTone: "amber",
        title: "IF ＝ インフィールドフライ宣告（守備位置指定なし）",
        description:
          "無死または一死で走者一・二塁（または満塁）の場面で内野フェア飛球に宣告されるインフィールドフライ（打者即アウト）を表します。落球時や野手番号を記載しない単独「IF」記帳の表示です。",
        ruleReasonBox: infieldFlyRuleBox,
      });
    } else if (
      notation.decorator === "umbrella" ||
      notation.decorator === "bunt_fly_square_umbrella"
    ) {
      decoratorLabel =
        notation.decorator === "bunt_fly_square_umbrella"
          ? "□＋傘（バントフライ）"
          : "︵ 傘マーク（フライ）";
      rows.push({
        badge: `︵${notation.mainText}`,
        badgeTone: "dark",
        title: `フライアウト（${headlineResult}）`,
        description:
          notation.decorator === "bunt_fly_square_umbrella"
            ? "四角枠「□（バント）」と上の曲線「︵（傘マーク＝フライ）」で、バントが小フライになって捕球されたことを表します。"
            : "守備番号の上にある曲線「︵（傘マーク）」は、高く上がったフライ（飛球）を捕球してアウトにしたことを表します。",
      });
    } else if (notation.decorator === "overline") {
      decoratorLabel = "￣ 上線マーク（ライナー）";
      rows.push({
        badge: `￣${notation.mainText}`,
        badgeTone: "dark",
        title: `ライナーアウト（${headlineResult}）`,
        description:
          "守備番号の上にある真っ直ぐな横線「￣」は、鋭い直線打球（ライナー）を直接捕球してアウトにしたことを表します。",
      });
    } else {
      rows.push({
        badge: notation.mainText,
        badgeTone: "dark",
        title: headlineResult,
        description: `「${notation.mainText}」は飛球またはライナーでアウトになったことを表します。`,
      });
    }

    if (notation.subText === "IF") {
      rows.push({
        badge: "IF",
        badgeTone: "amber",
        title: "IF ＝ インフィールドフライ宣告",
        description:
          "無死または一死で走者一・二塁（または満塁）の場面で内野フェア飛球に宣告されるインフィールドフライを表します。",
        ruleReasonBox: infieldFlyRuleBox,
      });
    } else if (notation.subText === "F" || notation.subText === "BF") {
      rows.push({
        badge: notation.subText,
        badgeTone: "dark",
        title: "F ＝ ファウルフライ（邪飛）",
        description:
          "ファウルゾーンに上がった飛球を野手が捕球してアウトにしたことを表します。",
      });
    }

    // フライ・ライナーからの飛び出し帰塁アウト併殺（resultCode が flyout / infield_fly のまま outsInPlay >= 2 のケース）
    if (ab.outsInPlay >= 2) {
      rows.push({
        badge: ab.outsInPlay >= 3 ? "TP" : "DP",
        badgeTone: "amber",
        title:
          ab.outsInPlay >= 3
            ? "飛球・ライナーからの三重殺"
            : "飛球・ライナーからの併殺（ダブルプレー）",
        description:
          "打者の飛球・ライナー捕球に続き、塁を飛び出していた走者も帰塁できずアウトになった併殺プレーです。",
        ruleReasonBox: {
          variant: "rule_why",
          headerLabel: "なぜ併殺なのに打者に「併殺打（GDP）」が付かないのか",
          ruleClause: "公認野球規則 9.02(a)(16)・9.04",
          headline:
            "ゴロ封殺ではなく飛球・ライナーからの帰塁アウトのため「併殺打」対象外",
          detail:
            "個人成績の「併殺打（GDP）」は『内野ゴロ等によるフォースプレーまたは逆順併殺』に限定される規定（公認野球規則 9.02(a)(16)）のため、フライやライナーからの併殺は打者の併殺打数には算入されません（また3アウト目でなければ別走者のタッチアップ生還に打点も認められます）。",
        },
      });
    }
  } else if (rc === "error") {
    const dirAndLabel = `${ab.battedDirection || ""} ${notation.mainText} ${headlineResult}`;
    const isReceivingErrorWithAssist =
      /[1-9]-(?:[1-9]E|E[1-9])/i.test(dirAndLabel) ||
      (/[1-9]-[1-9]/.test(dirAndLabel) && /捕球失策|落球/.test(dirAndLabel));
    rows.push({
      badge: notation.mainText || "E",
      badgeTone: "amber",
      title: `相手失策（エラー）による出塁（${headlineResult}）`,
      description: `「${
        rules.advanceError === "kanji" ? "失" : "E"
      }」は野手のエラー（捕球ミス・悪送球）によって打者がセーフになったことを表します（安打にはならず打数にカウントされます）。`,
      ruleReasonBox: isReceivingErrorWithAssist
        ? {
            variant: "rule_why",
            headerLabel: "なぜアウトになっていないのに送球した野手に「捕殺」が付くのか",
            ruleClause: "公認野球規則 9.10(a)(1)・9.12(a)",
            headline:
              "送球が正確で、受け手が捕球していればアウトだった場合は送球者に捕殺を記録",
            detail:
              "送球先の野手の落球（捕球失策）によって打者走者はセーフになりましたが、公認野球規則 9.10(a)(1) には『悪送球ではなく、後続の失策がなければ刺殺が成立していた送球には捕殺（Assist）を与える』と定められているため、正確に送球した野手には捕殺1が記録されます（落球した野手に失策1・刺殺0）。",
          }
        : {
            variant: "rule_why",
            headerLabel: "相手失策（エラー）出塁時の打率・出塁率・自責点の扱い",
            ruleClause: "公認野球規則 9.02(a)(1)・9.16(a)・9.21(e)・(f)",
            headline:
              "打者の「打数1・安打0」に算入され、この走者が生還しても投手の非自責点",
            detail:
              "失策がなければアウトになっていた打球のため、打者には打数1・安打0が記録され打率・出塁率ともに下がります（四死球のような打数除外にはなりません）。またこの走者が後続の安打等でホームインしても、投手の自責点にはならず非自責点となります。",
          },
    });
  } else if (rc === "fc") {
    rows.push({
      badge: notation.subText
        ? `${notation.mainText} (${notation.subText})`
        : notation.mainText || "FC",
      badgeTone: "amber",
      title: `野手選択（フィルダースチョイス：${headlineResult}）`,
      description:
        "野手が打者走者ではなく先行走者をアウトにしようと送球した結果、先行走者もアウトにならずオールセーフ（失策なし）で打者走者が一塁に生きたプレイを表します。",
      ruleReasonBox: {
        variant: "rule_why",
        headerLabel: "なぜヒットでもエラーでもなく「野手選択（FC）」になるのか",
        ruleClause: "公認野球規則 9.02(a)(1)・9.05(b)(1)・9.12(d)",
        headline:
          "一塁へ投げればアウトにできた打球を、野手の判断で他塁へ送球しオールセーフ",
        detail:
          "野手が捕球や送球をミスしたわけではなく（失策なし）、先行走者をアウトにしようと他塁へ送球した結果間に合わず全員セーフになったプレーです。一塁へ送球していれば打者走者をアウトにできたため安打は付かず、暴投・悪送球でもないため野手にエラーも付きません（打者に打数1・安打0）。",
      },
    });
  } else if (rc === "groundout" || rc === "double_play" || rc === "triple_play") {
    const isForceOut =
      rc === "groundout" &&
      (/二封|三封|本封|封殺|本塁憤死|本塁アウト/.test(headlineResult) ||
        /^(?:BH|B)?[1-9]-[2456](?:[BCH]|TO)?$/i.test(ab.battedDirection || "") ||
        /^(?:BH|B)?[1-9][BCH]$/i.test(ab.battedDirection || "") ||
        cell.segments[1]?.status === "safe");
    if (notation.decorator === "under_arc") {
      decoratorLabel = "⏝ 下弧マーク（ゴロ）";
    }
    rows.push({
      badge:
        notation.decorator === "under_arc"
          ? `${notation.mainText}⏝`
          : notation.mainText,
      badgeTone: "dark",
      title: headlineResult,
      description: isForceOut
        ? "内野ゴロで先行走者を先の塁で封殺（フォースアウト等）にし、打者走者が一塁に残ったプレイを表します（先行走者がアウトになっているためFC記号は付けず通常のゴロ送球番号で記録します）。"
        : notation.decorator === "under_arc"
        ? "守備番号の下にある曲線「⏝（下弧マーク）」は、内野へのゴロ打球であることを表します。"
        : "ゴロを捕球した野手の番号から送球先の野手の番号へハイフン「-」でつなぎ、ゴロ送球アウトを表します。",
      ruleReasonBox: isForceOut
        ? {
            variant: "rule_why",
            headerLabel: "なぜ一塁に生きたのに「ヒット」や「FC表記」にならないのか",
            ruleClause: "公認野球規則 9.02(a)(1)・9.05(b)(2)",
            headline:
              "先行走者が先の塁でアウトになっているため、打数1・安打0の「封殺ゴロ」",
            detail:
              "打者自身は一塁に残りましたが、野手が先行走者を先の塁でアウト（封殺）にしているため、公認野球規則 9.05(b)(2) により安打は認められず打数1・安打0（ゴロ凡打）となります。日本の公式4分割スコアブックでは、アウトが成立した封殺ゴロには「FC」を付けず通常のゴロ送球番号（6-4 等）を記帳し、全員セーフの野手選択（FC）と明確に区別します。",
            note:
              (ab.rbi || 0) > 0
                ? "※併殺にならず三塁走者がこのゴロの間に生還したため、打者には打点（RBI）が記録されます（規則 9.04(a)(1)）。"
                : undefined,
          }
        : undefined,
    });
    if (
      notation.subText === "DP" ||
      rc === "double_play" ||
      notation.subText === "TP" ||
      rc === "triple_play"
    ) {
      const isTp = notation.subText === "TP" || rc === "triple_play";
      const isAerialDp = isAerialMultiOutAtBat(
        ab.resultCode,
        ab.battedDirection,
        ab.resultLabel
      );
      const isReverseFirstBaseDp = /^(?:3|3A)-[46]$/i.test(
        (ab.battedDirection || "").trim()
      );
      const scoredOnDpWithoutRbi =
        !isAerialDp &&
        !isTp &&
        Boolean(cell.situation && cell.situation.runsInPlay > 0) &&
        (ab.rbi || 0) === 0;

      const dpRuleBox: RuleJudgmentReasonBoxData = isAerialDp
        ? {
            variant: "rule_why",
            headerLabel: "なぜ併殺なのに打者に「併殺打（GDP）」が付かないのか",
            ruleClause: "公認野球規則 9.02(a)(16)・9.04",
            headline:
              "ゴロ封殺ではなく飛球・ライナーからの帰塁アウトのため「併殺打」対象外",
            detail:
              "個人成績の「併殺打（GDP）」は『内野ゴロ等によるフォースプレーまたは逆順併殺』に限定される規定（公認野球規則 9.02(a)(16)）のため、フライやライナーで飛び出した走者がアウトになった併殺は打者の併殺打数には算入されません。",
          }
        : isReverseFirstBaseDp
        ? {
            variant: "rule_why",
            headerLabel: "なぜ二塁でベース踏みではなく「走者へのタッチ」が必要なのか",
            ruleClause: "公認野球規則 5.09(b)(6)・9.02(a)(16)・9.04(b)(1)",
            headline:
              "一塁手が先に一塁を踏んだ瞬間に、一塁走者のフォース（進塁義務）が解除される",
            detail:
              "一塁手がゴロを捕って先に一塁ベースを踏むと、その瞬間に打者走者がアウトになり一塁が空くため、二塁へ向かう一塁走者のフォース状態が消滅します。したがって二塁ではベースを踏むだけではアウトにならず走者へのタッチが必要（タッチアウト）となり、公式記録上は「逆順併殺」として打者の併殺打（GDP）に算入されます（仮に三塁走者が生還しても打点は0）。",
          }
        : scoredOnDpWithoutRbi
        ? {
            variant: "rule_why",
            headerLabel: "なぜ走者がホームインして1点入ったのに「打点0」なのか",
            ruleClause: "公認野球規則 9.04(b)(1)・9.02(a)(16)",
            headline:
              "フォース併殺打の間に三塁走者が生還しても、打者には打点（RBI）は付かない",
            detail:
              "3アウトになっていないため三塁走者のホームイン（チームの1得点）は認められますが、公認野球規則 9.04(b)(1)『フォースダブルプレーまたは逆順ダブルプレーとなるゴロを打ったときには打点を与えない』の規定により、打者の打点は0となります。",
          }
        : {
            variant: "rule_why",
            headerLabel: isTp
              ? "三重殺（トリプルプレー）の公式記録ルール"
              : "併殺打（GDP）と打点の公式記録ルール",
            ruleClause: "公認野球規則 9.02(a)(16)・9.04(b)(1)",
            headline: isTp
              ? "1打球で3アウトチェンジ成立（第3アウトのため生還・打点は一切発生せず）"
              : "ゴロ封殺を伴う併殺は打者に「併殺打」が記録され、走者生還時も打点は付かない",
            detail: isTp
              ? "1つの打球から連続して3つのアウトが成立し即座にイニング終了となります。"
              : "内野ゴロからフォースアウトを含む2アウトを取られたため、打者の個人成績に「併殺打（GDP）」が1つ記録されます。なお無死一・三塁等から併殺打の間に三塁走者が生還した場合、得点は認められますが打者には打点（RBI）は記録されません（規則 9.04(b)(1)）。",
          };

      rows.push({
        badge: isTp ? "TP" : "DP",
        badgeTone: "amber",
        title: isTp
          ? "TP ＝ 三重殺（トリプルプレー）"
          : "DP ＝ 併殺（ダブルプレー）",
        description: isTp
          ? "1つの打球から一気に3つのアウトを取った三重殺プレイを表します。"
          : "1つの打球から連続して2つのアウトを取った併殺プレイを表します（清書シート全体では縦2マスの右側内を上部から下部まで括弧「 ] 」等で括り、1マス目と2マス目の間に DP を記載します）。",
        ruleReasonBox: dpRuleBox,
      });
    }
  } else if (rc === "interference" || rc === "interference_out") {
    rows.push({
      badge: notation.mainText || "INT",
      badgeTone: "amber",
      title: headlineResult,
      description:
        rc === "interference"
          ? "捕手等の打撃妨害により打者に一塁が与えられた記録です。"
          : "打者または走者の守備妨害によりアウトが宣告された記録です。",
      ruleReasonBox:
        rc === "interference"
          ? {
              variant: "rule_why",
              headerLabel: "なぜ打者の出塁なのに「出塁率」にも「自責点」にも入らないのか",
              ruleClause: "公認野球規則 9.02(a)(1)・9.12(c)・9.16(a)・9.21(f)",
              headline:
                "捕手に失策（エラー）が記録され、打席は打数・出塁率の双方から除外",
              detail:
                "スイング中にバットが捕手のミット等に接触した打撃妨害では打者に一塁が与えられますが、公認野球規則 9.12(c) により捕手に失策1が記録されます。打者には打数も四死球も付かず（打率・出塁率とも変化なし）、また捕手失策による出塁のため本人が生還しても投手の自責点にはなりません（規則 9.16(a)）。",
            }
          : {
              variant: "rule_why",
              headerLabel: "守備妨害でボールデッド・刺殺がどう処理されるのか",
              ruleClause: "公認野球規則 5.09(b)(7)・9.09(c)(1)",
              headline:
                "妨害発生と同時にボールデッドとなり、守備機会の野手に無触球で刺殺を記録",
              detail:
                "打球処理中の野手への接触やフェア打球が走者に当たる等の守備妨害が起きると即座にボールデッドとなり、他走者は原則として投球当時の塁へ戻されます。野手が実際にタッチしていなくても、そのプレーでアウトにしようとしていた最も近い野手に「刺殺（Putout）」が記録されます。",
            },
    });
  } else {
    rows.push({
      badge: notation.mainText || "中断",
      badgeTone: "dark",
      title: headlineResult,
      description:
        "打席の途中で盗塁死・牽制死などにより3アウトチェンジとなったため、この打席は完了せず次の回の先頭打者へ持ち越されます。",
      ruleReasonBox: {
        variant: "rule_why",
        headerLabel: "なぜこの打席は凡退にならず次の回の先頭打者になるのか",
        ruleClause: "公認野球規則 5.04(a)(3)・9.02",
        headline:
          "打席完了前に走塁死で第3アウトになった場合、打席記録は付かず次回カウント0-0で打ち直し",
        detail:
          "打者がアウトになるか一塁へ出塁する前に塁上の走者が盗塁死・牽制死等で第3アウトになった場合、この打席は未完了となるため打席数（PA）も打数（AB）も記録されず、次のイニングの先頭打者としてボールカウント0-0から改めて打席に入ります。",
      },
    });
  }

  // 打席途中の代打交代（規則 9.15(b)）・投手交代（規則 9.16(h)）がある場合の帰属理由解説行
  if (ab.midAtBatPriorBatter) {
    const priorB = ab.midAtBatPriorBatter;
    const isStrikeoutPlay =
      rc === "strikeout" ||
      rc === "dropped_third_strike_out" ||
      rc === "dropped_third_strike";
    const chargedToPriorBatter = isMidAtBatStrikeoutChargedToPriorBatter(
      priorB,
      isStrikeoutPlay
    );
    rows.push({
      badge: "途中代打",
      badgeTone: "amber",
      title: `打席途中の代打交代（${priorB.name} → ${ab.batterName}）`,
      description: `カウント ${priorB.ballsBeforeSub}B-${priorB.strikesBeforeSub}S の時点で前打者「${priorB.name}」から代打へ交代した打席です。`,
      ruleReasonBox: chargedToPriorBatter
        ? {
            variant: "rule_why",
            headerLabel: "なぜ代打が三振したのに交代前の打者に三振が付くのか",
            ruleClause: "公認野球規則 9.15(b)",
            headline: `2ストライク後の代打交代で三振となったため、前打者（${priorB.name}）の三振・打数に計上`,
            detail: `カウント ${priorB.ballsBeforeSub}ボール・${priorB.strikesBeforeSub}ストライク（2ストライク）から代打が出場して三振に倒れた場合、公認野球規則 9.15(b) により打席・打数・三振はすべて退いた前打者「${priorB.name}」に記録されます（※三振以外の結果になった場合は代打本人に記録されます）。`,
          }
        : {
            variant: "rule_why",
            headerLabel: "打席途中の代打交代で誰に記録が付くのか",
            ruleClause: "公認野球規則 9.15(b)",
            headline:
              "2ストライク後の三振以外は、すべて代打本人の打席成績として記録",
            detail: `カウント ${priorB.ballsBeforeSub}ボール・${priorB.strikesBeforeSub}ストライクから代打交代しましたが、公認野球規則 9.15(b) により「2ストライク後の三振」以外の打席結果（安打・四死球・凡打・1ストライク以下からの三振）はすべて代打「${ab.batterName}」本人に記録されます。`,
          },
    });
  }

  if (ab.midAtBatPriorPitcher) {
    const priorP = ab.midAtBatPriorPitcher;
    const isWalkPlay = rc === "walk" || rc === "intentional_walk";
    const chargedToPriorPitcher = isMidAtBatWalkChargedToPriorPitcher(
      priorP,
      isWalkPlay
    );
    rows.push({
      badge: "途中継投",
      badgeTone: "amber",
      title: `打席途中の投手交代（${priorP.name} → ${ab.pitcherName || "救援投手"}）`,
      description: `カウント ${priorP.ballsBeforeChange}B-${priorP.strikesBeforeChange}S の時点で前任「${priorP.name}」投手から救援投手へ交代した打席です。`,
      ruleReasonBox: chargedToPriorPitcher
        ? {
            variant: "rule_why",
            headerLabel: "なぜ救援投手が投げたのに前任投手に四球が付くのか",
            ruleClause: "公認野球規則 9.16(h)",
            headline: `ボール先行（${priorP.ballsBeforeChange}-${priorP.strikesBeforeChange}）からの交代で四球となったため、前任投手（${priorP.name}）に計上`,
            detail: `公認野球規則 9.16(h) により、カウント 2-0 / 2-1 / 3-0 / 3-1 / 3-2 で救援登板してその打者に四球を与えた場合、四球・対戦打者・出塁走者の得点責任は救援投手ではなく交代前の「${priorP.name}」投手に記録されます。`,
          }
        : {
            variant: "rule_why",
            headerLabel: "打席途中の投手交代でどちらの投手に記録が付くのか",
            ruleClause: "公認野球規則 9.16(h)",
            headline:
              "所定のボール先行四球以外は、打席を完了させた救援投手の記録に計上",
            detail: `カウント ${priorP.ballsBeforeChange}ボール・${priorP.strikesBeforeChange}ストライクから交代しましたが、公認野球規則 9.16(h) の前任帰属条件（カウント 2-0 / 2-1 / 3-0 / 3-1 / 3-2 からの四球）には該当しないため、この打席の結果と出塁走者の責任は救援投手に記録されます。`,
          },
    });
  }

  // 守備番号・送球経路の補足行を追加
  const fielderRow = buildFielderExplanationRow(notation.mainText, ab);
  if (fielderRow) {
    rows.push(fielderRow);
  }

  return {
    headlineResult,
    resultNotationMain: notation.mainText,
    resultNotationSub: notation.subText,
    resultDecoratorLabel: decoratorLabel,
    resultRows: rows,
  };
}

function segmentRangeLabel(startSeg: BaseSegmentIndex, endSeg: BaseSegmentIndex): string {
  const fromNames: Record<BaseSegmentIndex, string> = {
    1: "本塁",
    2: "一塁",
    3: "二塁",
    4: "三塁",
  };
  const toNames: Record<BaseSegmentIndex, string> = {
    1: "一塁",
    2: "二塁",
    3: "三塁",
    4: "本塁",
  };
  return `${fromNames[startSeg]} → ${toNames[endSeg]}`;
}

function describeAdvanceMethodMeaning(
  seg: CompiledDiamondSegment,
  startSeg: BaseSegmentIndex,
  endSeg: BaseSegmentIndex,
  cell: CompiledScorebookCell,
  model: CompiledScorebookSheetModel,
  rules: ScorebookSymbolRules
): {
  symbolText: string;
  tone: DiamondBreakdownRow["tone"];
  title: string;
  description: string;
  ruleReasonBox?: RuleJudgmentReasonBoxData;
} {
  const rangeJa = segmentRangeLabel(startSeg, endSeg);
  const advSymbol =
    seg.customLabelOverride !== undefined
      ? seg.customLabelOverride
      : formatAdvanceMethodByRules(
          seg.method,
          rules,
          seg.drivingBatterOrder,
          {
            targetBase: endSeg,
            isForceOut: seg.isForceOut,
            throwChain: seg.throwChain,
            isDoubleSteal: seg.isDoubleSteal,
            isOut: seg.status === "out",
          }
        );
  const dottedNote =
    seg.status === "safe" && !seg.isBatterHit && rules.runnerLine === "dotted_only"
      ? "（※現在の記号ルールでは進塁線を点線のまま残し、記号で進塁位置を示します）"
      : "";

  if (seg.isBatterHit) {
    const hitName =
      seg.hitBases === 4
        ? "本塁打"
        : seg.hitBases === 3
        ? "三塁打"
        : seg.hitBases === 2
        ? "二塁打"
        : "単打（ヒット）";
    return {
      symbolText: rules.hitLine === "mono_bold" ? "黒太線" : "赤実線",
      tone: "red",
      title: `${rangeJa}：自分の${hitName}で到達`,
      description: `打者自身の安打で進んだ区間は、ダイヤモンドの辺に沿って${
        rules.hitLine === "mono_bold" ? "太い実線" : "赤い実線"
      }を引きます。`,
    };
  }

  const prePlayTimingTitleSuffix =
    seg.isPrePlay && typeof seg.pitchNumber === "number"
      ? seg.pitchNumber === 0
        ? "（投球外［牽制・返球間等］）"
        : `（${seg.pitchNumber}球目）`
      : "";
  const prePlayTimingDescSuffix =
    seg.isPrePlay && typeof seg.pitchNumber === "number"
      ? seg.pitchNumber === 0
        ? " 正式な投球と関係ないタイミング（牽制時・返球間・投球前スタート等）で発生したプレーです。"
        : ` ${seg.pitchNumber}球目の投球タイミングで発生したプレーです。`
      : "";

  if (seg.status === "out") {
    const outLineSymbol =
      rules.runnerOutLine === "t_stop"
        ? advSymbol
          ? `━━┫ ${advSymbol}`
          : "━━┫"
        : rules.runnerOutLine === "quadrant_arrow"
        ? advSymbol
          ? `→ ${advSymbol}`
          : "→"
        : advSymbol || "走塁死";

    const driverJa =
      seg.drivingBatterOrder && seg.drivingBatterOrder > 0
        ? `${resolveDrivingBatterText(seg.drivingBatterOrder, cell.inning, model)} の打席時に`
        : "打撃直後の走塁で";

    const chainDigits = (seg.throwChain || "").match(/[1-9]/g) || [];
    const chainStepsJa =
      chainDigits.length > 0
        ? chainDigits
            .map((d) => {
              const info = POSITION_NAME_JA[d];
              return info ? `${info.short}(${d})` : d;
            })
            .join(" → ")
        : "";
    const chainDescJa =
      chainDigits.length >= 2
        ? ` 送球経路「${seg.throwChain}」は ${chainStepsJa} の中継送球（補殺:${chainDigits
            .slice(0, -1)
            .join("・")}、刺殺:${chainDigits[chainDigits.length - 1]}）を表します。`
        : chainDigits.length === 1
        ? ` 守備番号「${chainDigits[0]}」は ${chainStepsJa} がベース（または走者）に触れて直接アウト（刺殺:${chainDigits[0]}）にしたことを表します。`
        : "";

    let reasonJa = seg.isForceOut
      ? "進塁時にフォースアウト（封殺）"
      : "進塁を試みてタッチアウト";
    if (seg.method === "caught_stealing") reasonJa = "盗塁を試みてタッチアウト（盗塁死）";
    else if (seg.method === "pickoff_out") reasonJa = "牽制球でタッチアウト（牽制死）";
    else if (seg.method === "appeal_out") reasonJa = "アピールプレイによる離塁アウト";
    else if (seg.method === "interference_out") reasonJa = "守備妨害による走者アウト";

    const lineStyleJa =
      rules.runnerOutLine === "t_stop"
        ? "辺の途中で止まるT字線「━━┫」は、次のベースに届く手前でアウトになったことを表します。"
        : rules.runnerOutLine === "quadrant_arrow"
        ? "辺に沿った矢印マークで、この区間で走塁アウトになったことを表します。"
        : "この区間で走塁アウトになったことを表します。";

    const outRuleReasonBox: RuleJudgmentReasonBoxData | undefined =
      seg.method === "appeal_out"
        ? {
            variant: "rule_why",
            headerLabel: "なぜアピールプレイでアウト・記録変更になるのか",
            ruleClause: "公認野球規則 5.08(a)・5.09(c)・9.06(b)・(c)",
            headline: "走者の空過・離塁の早すぎに対する守備側のアピール成立",
            detail:
              "走者がベースを踏み忘れた（空過）場合や、飛球捕球前に元の塁を離れた（タッチアップの離塁が早すぎた）場合、審判は自動ではアウトを宣告せず、守備側が次の投球・プレイ前に該当の塁（または走者）へ送球・触球してアピールした時点でアウトが成立します。",
            note:
              "このアピールアウトが第3アウトで、かつ強制進塁義務のある走者（打者走者の一塁空過など）に対するアピールだった場合は、第3アウトより先に他の走者がホームを踏んでいても得点は認められません（5.08(a) 例外）。また空過により進塁が取り消された場合は安打の塁打数も手前の塁までに格下げされます（9.06(b)・(c)）。",
          }
        : seg.method === "interference_out"
        ? {
            variant: "rule_why",
            headerLabel: "なぜ守備妨害で即アウトになるのか",
            ruleClause: "公認野球規則 5.09(b)(7)・6.01(a)・9.09(c)(1)",
            headline: "打球処理中の野手への妨害・フェア打球接触は即ボールデッド＆無触球アウト",
            detail:
              "走者が打球処理中の野手を妨害したり、内野手を通過する前のフェア打球に触れた場合、その瞬間にボールデッドとなり野手が触球しなくても当該走者がアウトになります（最も近い野手に無触球で刺殺を記録し、他の走者は妨害発生時点で占有していた塁へ戻されます）。",
          }
        : undefined;

    return {
      symbolText: outLineSymbol,
      tone: "dark",
      title: `${rangeJa}：${reasonJa}${prePlayTimingTitleSuffix}`,
      description: `${driverJa}${rangeJa}の間でアウトになりました。${chainDescJa}${prePlayTimingDescSuffix}${lineStyleJa}`,
      ruleReasonBox: outRuleReasonBox,
    };
  }

  // セーフ進塁
  if (seg.method === "tiebreak") {
    return {
      symbolText: "TB（青点線）",
      tone: "blue",
      title: `${rangeJa}：タイブレーク開始走者配置`,
      description:
        "タイブレーク規則によりイニング開始時から塁上に置かれた走者であることを青い破線と「TB」で表します。",
    };
  }

  // 打者自身の出塁（HP -> 1B で drivingBatterOrder なし）
  if (
    startSeg === 1 &&
    endSeg === 1 &&
    !seg.drivingBatterOrder &&
    !seg.isPrePlay
  ) {
    const abCode = cell.atBat?.resultCode;
    const reachReason =
      abCode === "walk" || abCode === "intentional_walk"
        ? "四球で一塁へ出塁"
        : abCode === "hit_by_pitch"
        ? "死球で一塁へ出塁"
        : abCode === "error"
        ? "相手エラーで一塁へ出塁"
        : abCode === "fc"
        ? "野手選択（FC）で一塁へ出塁"
        : abCode === "dropped_third_strike"
        ? "振り逃げで一塁へ出塁"
        : "一塁へ出塁";
    return {
      symbolText: rules.runnerLine === "dotted_only" ? "一塁到達" : "黒実線",
      tone: "dark",
      title: `${rangeJa}：${reachReason}`,
      description: `安打以外の出塁（四死球・失策・野選など）は黒インクで進塁を記録します。${dottedNote}`,
    };
  }

  if (seg.method === "steal") {
    if (seg.nullifiedStealByCompanionCs) {
      return {
        symbolText: advSymbol || "DS",
        tone: "blue",
        title: `${rangeJa}：重盗時の進塁（他走者盗塁死のため盗塁記録なし）${prePlayTimingTitleSuffix}`,
        description: `複数の走者が同時にスタートした重盗（ダブルスチール等）で次の塁へ到達しましたが、同じプレーで他の走者が盗塁死になったため、公式記録上の「盗塁（SB）」はカウントされません（送球間の野手選択進塁扱い）。${prePlayTimingDescSuffix}${dottedNote}`,
        ruleReasonBox: {
          variant: "rule_why",
          headerLabel: "なぜ進塁できたのに「盗塁」が記録されないのか",
          ruleClause: "公認野球規則 9.07(d)",
          headline: "重盗（ダブルスチール等）で1人でも盗塁刺になると全員に盗塁は付かない",
          detail:
            "二重盗・三重盗を試みた際、守備側がいずれか1人の走者をアウト（盗塁刺）にした場合は、その送球の間に他の走者が次の塁へ進んでも誰にも「盗塁（SB）」は記録されません（守備側がそちらの走者を優先して刺しにいった結果の野手選択進塁とみなされるためです）。",
        },
      };
    }
    return {
      symbolText: advSymbol || "S",
      tone: "blue",
      title: `${rangeJa}：盗塁（スティール）成功${prePlayTimingTitleSuffix}`,
      description: `「${
        advSymbol || "S"
      }」は次の塁を奪った盗塁成功を表します。${prePlayTimingDescSuffix}${dottedNote}`,
    };
  }

  if (seg.method === "wp") {
    return {
      symbolText: advSymbol || "WP",
      tone: "blue",
      title: `${rangeJa}：暴投（ワイルドピッチ）で進塁${prePlayTimingTitleSuffix}`,
      description: `「${
        advSymbol || "WP"
      }」は投手の暴投の間に進塁したことを表します。${prePlayTimingDescSuffix}${dottedNote}`,
    };
  }

  if (seg.method === "pb") {
    return {
      symbolText: advSymbol || "PB",
      tone: "blue",
      title: `${rangeJa}：捕逸（パスボール）で進塁${prePlayTimingTitleSuffix}`,
      description: `「${
        advSymbol || "PB"
      }」は捕手が捕球を逸らした（パスボール）間に進塁したことを表します。${prePlayTimingDescSuffix}${dottedNote}`,
    };
  }

  if (seg.method === "balk") {
    return {
      symbolText: advSymbol || "BK",
      tone: "blue",
      title: `${rangeJa}：ボークで進塁${prePlayTimingTitleSuffix}`,
      description: `「${
        advSymbol || "BK"
      }」は相手投手のボークにより安全進塁権を得て進んだことを表します。${prePlayTimingDescSuffix}${dottedNote}`,
      ruleReasonBox: {
        variant: "rule_why",
        headerLabel: "なぜボークで1つ先の塁へ進めるのか",
        ruleClause: "公認野球規則 6.02(a)・9.16(a)",
        headline: "投手の不正動作（ボーク）により塁上の全走者に1個の安全進塁権",
        detail:
          "塁上に走者がいる場面で投手がセットポジションの完全静止を怠ったり、不正な牽制・投球中断などを行った場合はボークが宣告され、塁上のすべての走者に1つ先の塁への安全進塁権が与えられます（ボークは投手の責任であるため、この進塁によって生還した得点は自責点となります）。",
      },
    };
  }

  if (seg.method === "error" || seg.method === "pickoff_error") {
    const rawChain = (seg.throwChain || "").trim();
    const errPosInfo = rawChain ? POSITION_NAME_JA[rawChain] : undefined;
    const isComplexOrPrefixed =
      Boolean(rawChain) &&
      (rawChain.includes("-") || /^E[1-9]$/i.test(rawChain));
    if (isComplexOrPrefixed) {
      const parsed = parseErrorThrowChainCredits(rawChain, seg.method);
      const assistLabels = parsed.assists
        .map((p) =>
          POSITION_NAME_JA[p] ? `${POSITION_NAME_JA[p]!.short}(${p})` : p
        )
        .join("・");
      const errPos = parsed.errors[0];
      const errLabel =
        errPos && POSITION_NAME_JA[errPos]
          ? `${POSITION_NAME_JA[errPos]!.short}(${errPos})`
          : errPos || "";
      const chainDigits = rawChain.match(/[1-9]/g) || [];
      const targetPos =
        chainDigits.length >= 2
          ? chainDigits[chainDigits.length - 1]!
          : undefined;
      const targetLabel =
        targetPos && POSITION_NAME_JA[targetPos]
          ? `${POSITION_NAME_JA[targetPos]!.short}(${targetPos})`
          : targetPos || "";
      let detailJa = "相手守備のエラー";
      if (parsed.isReceivingError && assistLabels && errLabel) {
        detailJa = `${assistLabels}の正確な送球を${errLabel}が捕球ミス（${parsed.assists
          .map((p) => `${POSITION_NAME_JA[p]?.short ?? p}:捕殺1`)
          .join("・")}・${POSITION_NAME_JA[errPos!]?.short ?? errPos}:失策1）`;
      } else if (parsed.isThrowingError && errLabel && targetLabel) {
        detailJa = `${errLabel}から${targetLabel}への悪送球（${
          POSITION_NAME_JA[errPos!]?.short ?? errPos
        }:失策1・捕殺なし）`;
      } else if (/^E[1-9]$/i.test(rawChain) && errLabel) {
        detailJa = `${errLabel}の捕球ミス（失策1）`;
      } else if (errLabel) {
        detailJa = `${errLabel}のエラー（失策1）`;
      }
      return {
        symbolText: advSymbol || "E",
        tone: "blue",
        title: `${rangeJa}：相手の失策（エラー）で進塁`,
        description: `「${advSymbol || "E"}」は${
          seg.method === "pickoff_error" ? "牽制プレーでの" : ""
        }${detailJa}によって進塁したことを表します。${dottedNote}`,
      };
    }
    const errFielderJa = errPosInfo ? `${errPosInfo.short}(${rawChain})の` : "";
    return {
      symbolText: advSymbol || "E",
      tone: "blue",
      title: `${rangeJa}：相手の失策（エラー）で進塁`,
      description: `「${advSymbol || "E"}」は${
        seg.method === "pickoff_error"
          ? `${errFielderJa}悪送球（牽制エラー）`
          : `${errFielderJa}相手守備のエラー`
      }によって進塁したことを表します。${dottedNote}`,
    };
  }

  if (seg.method === "obstruction") {
    const obPosInfo = seg.throwChain ? POSITION_NAME_JA[seg.throwChain] : undefined;
    const obFielderJa = obPosInfo ? `（${obPosInfo.short}:${seg.throwChain}）` : "";
    return {
      symbolText: advSymbol || "OB",
      tone: "blue",
      title: `${rangeJa}：走塁妨害（オブストラクション）で進塁`,
      description: `「${advSymbol || "OB"}」は野手${obFielderJa}による走塁妨害が宣告され、安全進塁権が与えられたことを表します。${dottedNote}`,
      ruleReasonBox: {
        variant: "rule_why",
        headerLabel: "なぜ走塁妨害で安全進塁権＆非自責点になるのか",
        ruleClause: "公認野球規則 6.01(h)・9.16(a)",
        headline: "ボールを持たない野手の進路妨害に対する安全進塁権（生還時は非自責点）",
        detail:
          "ボールを持っていない（かつ打球処理中でもない）野手が走者の走路を塞いで走塁を妨げた場合、審判はオブストラクション（走塁妨害）を宣告し、妨害がなければ到達できたと審判員が判断する塁（プレイが行われていた走者には最低でも1つ先の塁）への安全進塁権を与えます。",
        note:
          "走塁妨害には野手の個人失策（エラー数）は加算されませんが、公認野球規則 9.16(a) により守備側のミスと同等に扱われるため、走塁妨害で進塁・生還した得点は投手の非自責点となります。",
      },
    };
  }

  if (seg.drivingBatterOrder && seg.drivingBatterOrder > 0) {
    const driverText = resolveDrivingBatterText(
      seg.drivingBatterOrder,
      cell.inning,
      model
    );
    const viaMethod =
      seg.method === "sac"
        ? "犠打・犠飛"
        : seg.method === "walk"
        ? "四死球押し出し"
        : seg.method === "fc"
        ? "野手選択・ゴロ"
        : seg.method === "throw_advance"
        ? "送球間の進塁"
        : "安打・打撃";
    const orderSymbol = formatDrivingBatterOrderByRules(
      seg.drivingBatterOrder,
      rules,
      endSeg
    );
    const symbolKindLabel = orderSymbol.startsWith("(")
      ? "カッコ数字"
      : "丸数字";
    const actionJa = endSeg === 4 ? "本塁に生還した" : "この塁まで進んだ";
    return {
      symbolText: orderSymbol,
      tone: "dark",
      title: `${rangeJa}：後続の ${driverText} の打席で${
        endSeg === 4 ? "本塁生還" : "進塁"
      }`,
      description: `${symbolKindLabel}「${orderSymbol}」は、「${seg.drivingBatterOrder}番打者の打席結果（${viaMethod}）によって${actionJa}」という意味です。スコアブックで誰が誰を進めた・還したかを追える大事な記号です。${dottedNote}`,
    };
  }

  return {
    symbolText: advSymbol || "進塁",
    tone: "dark",
    title: `${rangeJa}：進塁`,
    description: `${rangeJa}へ進塁したことを表します。${dottedNote}`,
  };
}

/**
 * 本塁生還セル（runScored === true）に対して、公認野球規則 9.16 共通エンジンの評価結果
 * （または単体セル表示時のセグメント・打席結果フォールバック）から「非自責点の理由」／「自責点判定の補足」を生成する
 */
function resolveCellEarnedRunReasonBox(
  cell: CompiledScorebookCell
): EarnedRunReasonBoxData | undefined {
  if (!cell.runScored) return undefined;

  const exp = cell.earnedRunExplanation;
  if (exp) {
    if (!exp.isEarned || cell.isUnearnedRun) {
      return {
        variant: "unearned",
        headerLabel: "なぜ非自責点になるのか",
        ruleClause: exp.ruleClause,
        headline: exp.headline,
        detail: exp.detail,
        note: exp.note,
      };
    }
    if (
      exp.hasSpecialEarnedWhy ||
      exp.headline.includes("昇格") ||
      Boolean(exp.note)
    ) {
      return {
        variant: "earned_note",
        headerLabel: "なぜ自責点（または前任投手責任）になるのか",
        ruleClause: exp.ruleClause,
        headline: exp.headline,
        detail: exp.detail,
        note: exp.note,
      };
    }
    return undefined;
  }

  if (!cell.isUnearnedRun) {
    return undefined;
  }

  // 単体セル表示等で earnedRunExplanation が未付与だった場合のフォールバック判定
  if (cell.isTiebreakRunnerOnly) {
    return {
      variant: "unearned",
      headerLabel: "なぜ非自責点になるのか",
      ruleClause: "公認野球規則 9.16（タイブレーク規定）",
      headline: "タイブレーク開始時の配置走者による生還",
      detail:
        "タイブレーク規定によりイニング開始時点から塁上に配置された走者のため、投手が許した出塁ではなく、後続の安打等で生還しても常に非自責点となります。",
    };
  }

  if (cell.atBat) {
    const rc = cell.atBat.resultCode;
    if (rc === "error") {
      return {
        variant: "unearned",
        headerLabel: "なぜ非自責点になるのか",
        ruleClause: "公認野球規則 9.16(a)・(d)",
        headline: "打者自身の相手失策（エラー）による出塁",
        detail:
          "この走者自身が相手野手の守備失策（エラー）によって出塁しており、失策がなければアウトになっていたため非自責点となります。",
      };
    }
    if (rc === "interference") {
      return {
        variant: "unearned",
        headerLabel: "なぜ非自責点になるのか",
        ruleClause: "公認野球規則 9.16(a)・(b)(2)",
        headline: "打撃妨害（捕手失策）による出塁走者の生還",
        detail:
          "捕手の打撃妨害（捕手に失策記録）によって一塁を与えられた走者のため、本人が本塁へ生還した得点は投手の自責点にはならず非自責点となります。",
      };
    }
    if (rc === "dropped_third_strike") {
      const dts = classifyDroppedThirdStrikeReach(
        cell.atBat.battedDirection,
        cell.atBat.resultLabel
      );
      if (dts.kind === "pb") {
        return {
          variant: "unearned",
          headerLabel: "なぜ非自責点になるのか",
          ruleClause: "公認野球規則 9.16(a)(3)",
          headline: "第3ストライクの捕逸（パスボール）による振り逃げ出塁",
          detail:
            "第3ストライクを捕手が捕逸（パスボール）して振り逃げ出塁した走者であり、捕逸がなければ三振アウトになっていたため非自責点となります。",
        };
      }
      if (dts.kind === "throwing_error" || dts.kind === "receiving_error") {
        return {
          variant: "unearned",
          headerLabel: "なぜ非自責点になるのか",
          ruleClause: "公認野球規則 9.16(a)(3)",
          headline: "振り逃げ時の一塁送球・捕球失策による出塁",
          detail:
            "第3ストライク後の振り逃げで、野手の悪送球または捕球失策（エラー）により一塁へ生きた走者のため非自責点となります。",
        };
      }
    }
  }

  const segTriggerLabels: string[] = [];
  for (const sIdx of [1, 2, 3, 4] as const) {
    const seg = cell.segments[sIdx];
    if (!seg || seg.status === "out") continue;
    if (seg.method === "error") {
      if (!segTriggerLabels.includes("相手失策（エラー）")) {
        segTriggerLabels.push("相手失策（エラー）");
      }
    } else if (seg.method === "pickoff_error") {
      if (!segTriggerLabels.includes("悪送球（牽制失策）")) {
        segTriggerLabels.push("悪送球（牽制失策）");
      }
    } else if (seg.method === "pb") {
      if (!segTriggerLabels.includes("捕逸（パスボール）")) {
        segTriggerLabels.push("捕逸（パスボール）");
      }
    }
  }
  if (segTriggerLabels.length > 0) {
    const triggersJa = segTriggerLabels.join("・");
    return {
      variant: "unearned",
      headerLabel: "なぜ非自責点になるのか",
      ruleClause: "公認野球規則 9.16(a)・(d)・(f)",
      headline: `${triggersJa}による進塁・生還`,
      detail: `途中の進塁または本塁生還に「${triggersJa}」が絡んでおり、そのミスがなければ3アウト終了までに本塁へ生還できていなかったと判定されるため非自責点となります。`,
    };
  }

  return {
    variant: "unearned",
    headerLabel: "なぜ非自責点になるのか",
    ruleClause: "公認野球規則 9.16(a)",
    headline: "イニング再構成（失策・捕逸絡み／仮想3アウト以降）による非自責点",
    detail:
      "この回に記録された相手失策・捕逸を除いてイニングを再構成すると、3アウトチェンジ後または本塁生還前の残塁となるため、公認野球規則 9.16(a) により非自責点となります。",
  };
}

function buildDiamondSection(
  cell: CompiledScorebookCell,
  model: CompiledScorebookSheetModel,
  rules: ScorebookSymbolRules
): DiamondBreakdownRow[] {
  const rows: DiamondBreakdownRow[] = [];

  // 1. セグメント 1〜4 を連続プレー単位でグルーピングして解説
  let segCursor = 1;
  while (segCursor <= 4) {
    const current = cell.segments[segCursor as BaseSegmentIndex];
    if (!current) {
      segCursor += 1;
      continue;
    }

    const startSeg = segCursor as BaseSegmentIndex;
    let endSeg = startSeg;
    let terminalSeg = current;

    if (current.isBatterHit && current.status === "safe") {
      while (endSeg < 4) {
        const nextIdx = (endSeg + 1) as BaseSegmentIndex;
        const next = cell.segments[nextIdx];
        if (next && next.isBatterHit && next.status === "safe") {
          endSeg = nextIdx;
          terminalSeg = next;
        } else {
          break;
        }
      }
    } else if (
      current.status === "safe" &&
      !current.isBatterHit &&
      current.drivingBatterOrder === undefined
    ) {
      // 1塁→3塁など複数塁を一気に進んだ場合、最終区間のみ drivingBatterOrder / out が入るため結合する
      const isBatterInitialReach =
        startSeg === 1 &&
        !current.isPrePlay &&
        current.method !== "tiebreak";

      if (!isBatterInitialReach) {
        while (endSeg < 4) {
          const nextIdx = (endSeg + 1) as BaseSegmentIndex;
          const next = cell.segments[nextIdx];
          if (
            next &&
            !next.isBatterHit &&
            next.method === current.method &&
            next.isPrePlay === current.isPrePlay
          ) {
            endSeg = nextIdx;
            terminalSeg = next;
            if (next.status === "out" || next.drivingBatterOrder !== undefined) {
              break;
            }
          } else {
            break;
          }
        }
      }
    }

    const explained = describeAdvanceMethodMeaning(
      terminalSeg,
      startSeg,
      endSeg,
      cell,
      model,
      rules
    );
    rows.push({
      zoneLabel: segmentRangeLabel(startSeg, endSeg),
      symbolText: explained.symbolText,
      tone: explained.tone,
      title: explained.title,
      description: explained.description,
      ruleReasonBox: explained.ruleReasonBox,
    });

    segCursor = endSeg + 1;
  }

  // 2. ダイヤモンド中央ステータス（得点・アウト番号・残塁）
  if (cell.runScored) {
    const isUnearned = Boolean(cell.isUnearnedRun);
    const isEarnedSplitMark = rules.runMark === "earned_filled_unearned_open";
    const runSymbol = isEarnedSplitMark
      ? isUnearned
        ? "○"
        : "●"
      : rules.runMark === "double_circle"
      ? "◎"
      : rules.runMark === "kanji_toku"
      ? "丸得"
      : "●";
    const earnedRunReasonBox = resolveCellEarnedRunReasonBox(cell);
    rows.push({
      zoneLabel: "ダイヤ中央",
      symbolText: runSymbol,
      tone: "red",
      title: isEarnedSplitMark
        ? isUnearned
          ? "本塁生還（非自責点：○）"
          : "本塁生還（自責点：●）"
        : isUnearned
        ? "本塁生還（1得点・非自責点）"
        : "本塁生還（1得点・自責点）",
      description: isEarnedSplitMark
        ? isUnearned
          ? "白抜き丸「○」は、相手エラーや捕逸、2死後の失策絡みなどで入った「非自責点」によるホームインを表します（自責点は塗り丸「●」）。"
          : "塗り丸「●」は、相手投手の責任となる「自責点」によるホームインを表します（非自責点は白抜き丸「○」）。"
        : isUnearned
        ? `ダイヤモンド中央の「${runSymbol}」は本塁生還（1得点）を表します（現在の記号設定では自責・非自責共通で「${runSymbol}」を描画しますが、公式記録上は「非自責点」です）。`
        : `ダイヤモンド中央の「${runSymbol}」は、この走者がホームベースを踏んで1点が入ったこと（自責点）を表す最も大切なマークです。`,
      earnedRunReasonBox,
    });
  } else if (cell.outNumber) {
    const outText = formatOutOrdinalText(cell.outNumber, rules);
    rows.push({
      zoneLabel: "ダイヤ中央",
      symbolText: outText,
      tone: "dark",
      title: `この回の ${cell.outNumber} アウト目`,
      description: `ダイヤモンド中央の「${outText}」は、このイニングで${cell.outNumber}番目に記録されたアウトであることを表します（3つ目のアウトでチェンジになります）。`,
    });
  } else if (cell.isResidual) {
    const resBaseJa =
      cell.residualBase === "1B"
        ? "一塁"
        : cell.residualBase === "2B"
        ? "二塁"
        : cell.residualBase === "3B"
        ? "三塁"
        : "塁上";
    rows.push({
      zoneLabel: "ダイヤ中央",
      symbolText: "ℓ",
      tone: "muted",
      title: `残塁（3アウト終了時に${resBaseJa}残り）`,
      description:
        "筆記体のエル「ℓ」は Left On Base（残塁）の頭文字で、味方が3アウトになった時点でホームに還れず塁上に残っていた走者を表します。",
    });
  }

  // 3. 右上：打点ドット
  const rbiCount = Math.max(0, cell.atBat?.rbi || 0);
  if (rbiCount > 0) {
    rows.push({
      zoneLabel: "マス右上",
      symbolText:
        rules.rbiMark === "hidden"
          ? `${rbiCount}打点`
          : `${"●".repeat(Math.min(4, rbiCount))}（${rbiCount}個）`,
      tone: rules.rbiMark === "black_dots" ? "dark" : "red",
      title: `${rbiCount}打点（RBI）`,
      description:
        rules.rbiMark === "hidden"
          ? `この打席で${rbiCount}人の走者をホームに還して打点が記録されています（現在の記号ルールではマス右上の打点ドットは非表示設定です）。`
          : `マス右上の点の数（${rbiCount}個）は、この打席の打撃・押し出し等でホームに還した走者の人数（＝打点）を表します。`,
    });
  }

  // 4. 右下角・下辺：イニング終了区切り線（＋第3アウト同時プレーでのタイムプレー得点解説）
  const atBatAdvances = cell.atBat?.advances || [];
  const hasInPlayThirdOutRun =
    Boolean(cell.situation && cell.situation.outsAfter >= 3 && cell.situation.runsInPlay > 0) &&
    (cell.atBat?.outsInPlay ?? 0) >= 1 &&
    atBatAdvances.some(
      (a) => !a.isOut && a.to === "HP" && !isPrePlayAdvanceMethod(a.method)
    );
  const hasPrePlayThirdOutRun =
    Boolean(cell.situation && cell.situation.outsAfter >= 3 && cell.situation.runsInPlay > 0) &&
    atBatAdvances.some((a) => a.isOut && isPrePlayAdvanceMethod(a.method)) &&
    atBatAdvances.some(
      (a) => !a.isOut && a.to === "HP" && isPrePlayAdvanceMethod(a.method)
    );
  const timePlayRuleBox: RuleJudgmentReasonBoxData | undefined =
    hasInPlayThirdOutRun || hasPrePlayThirdOutRun
      ? {
          variant: "rule_why",
          headerLabel: "なぜ3アウトチェンジのプレーなのに得点が認められるのか",
          ruleClause: "公認野球規則 5.08(a)（タイムプレー）",
          headline: `第3アウトがフォースアウト以外のタッチアウトのため、その前の本塁到達（${cell.situation?.runsInPlay ?? 1}点）が有効`,
          detail:
            "第3アウトが「①打者走者が一塁に触れる前のアウト」「②フォースアウト（封殺）」「③強制進塁走者の空過アピール」のいずれでもない場合（本件のような進塁・次塁狙いのタッチアウト等）はタイムプレーとなり、第3アウトの触球より一瞬でも早く先行走者が本塁に触れていれば得点が認められます。",
        }
      : undefined;

  if (cell.isInningEndCell && rules.inningEndMark !== "none") {
    const isRedEnd =
      rules.inningEndMark === "red_double_slash" &&
      rules.hitLine !== "mono_bold";
    const endSymbolText =
      rules.inningEndMark === "bottom_double_line"
        ? "＝＝"
        : rules.inningEndMark === "single_slash"
        ? "／"
        : "／／";
    const endZoneLabel =
      rules.inningEndMark === "bottom_double_line" ? "マス下辺" : "マス右下角";
    const endDescShape =
      rules.inningEndMark === "bottom_double_line"
        ? "マス下辺の二重横線"
        : rules.inningEndMark === "single_slash"
        ? "マス右下角の斜線"
        : `マス右下角の${isRedEnd ? "赤い" : "黒い"}二重斜線`;

    rows.push({
      zoneLabel: endZoneLabel,
      symbolText: endSymbolText,
      tone: isRedEnd ? "red" : "dark",
      title: "イニング終了線（3アウトチェンジ）",
      description: `${endDescShape}は「この打者のところで3アウトになり、この回の攻撃が終わった」という区切り印です。次の回は次の列の次の打順から始まります。`,
      ruleReasonBox: timePlayRuleBox,
    });
  } else if (cell.isInningEndCell && timePlayRuleBox) {
    rows.push({
      zoneLabel: "チェンジ",
      symbolText: "3OUT",
      tone: "dark",
      title: "3アウトチェンジ（タイムプレー得点成立）",
      description:
        "このプレーで3アウトチェンジとなりましたが、タイムプレーにより先行走者の本塁生還が有効となっています。",
      ruleReasonBox: timePlayRuleBox,
    });
  }

  // 5. マス上辺：投手交代の赤波線＋左上の投手名
  if (cell.hasPitcherChangeBefore) {
    rows.push({
      zoneLabel:
        typeof cell.pitcherChangeAtPitchIndex === "number"
          ? "BSO〜左辺"
          : "マス上辺",
      symbolText: "赤波線",
      tone: "red",
      title: `相手投手の交代${
        cell.newPitcherName ? `（→ ${cell.newPitcherName}）` : ""
      }`,
      description:
        typeof cell.pitcherChangeAtPitchIndex === "number"
          ? `投球カウント欄の途中から左辺へ階段状に引かれた赤い波線と左上の投手名は、打席の途中で相手投手が${
              cell.newPitcherName ? `「${cell.newPitcherName}」に` : ""
            }交代したことを表します。`
          : `マスの上辺に引かれた赤い波線と左上の投手名は、この打者の打席から相手投手が${
              cell.newPitcherName ? `「${cell.newPitcherName}」に` : ""
            }交代したことを表します。`,
    });
  }

  // 6. 左外・右内の代打／代走／守備交代の赤縦波線
  if (cell.leftOutsideSub && rules.pinchHitterMark !== "lineup_only") {
    rows.push({
      zoneLabel: "マス左辺",
      symbolText: "縦波線",
      tone: "red",
      title: `代打出場（${cell.leftOutsideSub.name}）`,
      description:
        "マスの左側に引かれた縦の波線は、前の打者に代わってこの打席から代打（ピンチヒッター）が出場したことを表します。",
    });
  }

  if (cell.rightInsideSub && rules.pinchHitterMark !== "lineup_only") {
    const roleLabel =
      cell.rightInsideSub.subType === "DEF"
        ? "守備交代"
        : cell.rightInsideSub.subType === "TR"
        ? "臨時代走"
        : "代走";
    rows.push({
      zoneLabel: "マス右辺",
      symbolText: "縦波線",
      tone: "red",
      title: `${roleLabel}（${cell.rightInsideSub.name}）`,
      description: `マスの右側に引かれた縦の波線は、出塁後に${roleLabel}「${cell.rightInsideSub.name}」と交代したことを表します。`,
    });
  }

  if (rows.length === 0) {
    rows.push({
      zoneLabel: "ダイヤ全体",
      symbolText: "空欄",
      tone: "muted",
      title: "進塁・アウト記録なし",
      description:
        "打席途中でイニング終了となった等の理由により、このマスには進塁線やアウト番号は記入されていません。",
    });
  }

  return rows;
}

/**
 * 1つのスコアブックマス（CompiledScorebookCell）と現在の記号ルール（ScorebookSymbolRules）から、
 * 初心者でも直感的に読める3セクション解説データを生成する
 */
export function buildScorebookCellGuide(
  cell: CompiledScorebookCell,
  model: CompiledScorebookSheetModel,
  rules: ScorebookSymbolRules
): ScorebookCellGuideData {
  const halfLabel = model.isTop ? "表" : "裏";
  const colMeta = model.columns.find(
    (c) => c.inning === cell.inning && c.columnIndex === cell.columnIndex
  );
  let subColSuffix = "";
  if (colMeta && colMeta.totalColumnsInInning > 1) {
    const seenOrders = new Set<number>();
    let isBattedAround = false;
    for (
      let sub = 1;
      sub <= colMeta.totalColumnsInInning && !isBattedAround;
      sub++
    ) {
      for (const bRow of model.batterRows) {
        const c = model.cellsByKey[`${cell.inning}-${sub}-${bRow.battingOrder}`];
        if (c?.atBat) {
          if (seenOrders.has(bRow.battingOrder)) {
            isBattedAround = true;
            break;
          }
          seenOrders.add(bRow.battingOrder);
        }
      }
    }
    subColSuffix = `（${cell.columnIndex}${isBattedAround ? "巡目" : "列目"}）`;
  }
  const inningText = `${cell.inning}回${halfLabel}${subColSuffix}`;
  const teamAttackText = `${model.battingTeamName}の攻撃`;

  const batterIdentity = resolveCellBatterIdentity(cell, model);
  const pitcherName = (cell.atBat?.pitcherName || "").trim();

  const pitchSection = buildPitchSection(cell, rules);
  const resultSection = buildResultSection(cell, rules);
  const diamondRows = buildDiamondSection(cell, model, rules);

  const isUnearned = Boolean(cell.isUnearnedRun);
  const isEarnedSplitMark = rules.runMark === "earned_filled_unearned_open";
  const runStatusBadge = cell.runScored
    ? {
        label: isUnearned
          ? isEarnedSplitMark
            ? "非自責点（○）"
            : "得点（非自責点）"
          : isEarnedSplitMark
          ? "自責点（●）"
          : "得点（自責点）",
        isUnearned,
      }
    : undefined;

  return {
    inningText,
    teamAttackText,
    batterOrder: cell.battingOrder,
    batterName: batterIdentity.name,
    batterUniformNumber: batterIdentity.uniformNumber,
    pitcherName,
    headlineResult: resultSection.headlineResult,
    rbi: Math.max(0, cell.atBat?.rbi || 0),
    runStatusBadge,
    pitchSummaryBadge: pitchSection.pitchSummaryBadge,
    pitchEmptyNote: pitchSection.pitchEmptyNote,
    pitches: pitchSection.pitches,
    resultNotationMain: resultSection.resultNotationMain,
    resultNotationSub: resultSection.resultNotationSub,
    resultDecoratorLabel: resultSection.resultDecoratorLabel,
    resultRows: resultSection.resultRows,
    diamondRows,
  };
}

