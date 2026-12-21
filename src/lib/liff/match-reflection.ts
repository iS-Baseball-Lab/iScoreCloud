// filepath: src/lib/liff/match-reflection.ts
import { getChronologicalSheetCells } from "@/lib/liff/scorebook-cell-guide";
import type { CompiledScorebookSheetModel } from "@/lib/liff/scorebook-renderer-model";

export type MatchReflectionCategory =
  | "defense"
  | "pitching"
  | "inning"
  | "offense"
  | "running";

export interface MatchReflectionPoint {
  id: string;
  category: MatchReflectionCategory;
  severity: "high" | "medium";
  label: string;
  metric: string;
  description: string;
}

export interface MatchReflectionInput {
  stats: ReadonlyArray<{
    atBats?: number;
    hits?: number;
    walks?: number;
    hitByPitch?: number;
    runs?: number;
    rbi?: number;
    strikeouts?: number;
    caughtStealing?: number;
    leftOnBase?: number;
    errors?: number;
    doublePlays?: number;
  }>;
  pitcherStats: ReadonlyArray<{
    outs?: number;
    pitches?: number;
    battersFaced?: number;
    hits?: number;
    walks?: number;
    hitByPitch?: number;
    wildPitches?: number;
    balks?: number;
    runs?: number;
    earnedRuns?: number;
    strikeouts?: number;
  }>;
  teamPitchingMeta?: { teamEarnedRuns?: number } | null;
  myScore?: number | null;
  opponentScore?: number | null;
  myHits?: number | null;
  opponentHits?: number | null;
  myErrors?: number | null;
  myInningScores?: ReadonlyArray<number | null | undefined>;
  opponentInningScores?: ReadonlyArray<number | null | undefined>;
  myAttackModel?: CompiledScorebookSheetModel | null;
  opponentAttackModel?: CompiledScorebookSheetModel | null;
  maxItems?: number;
}

function sumNum<T>(items: ReadonlyArray<T>, getter: (item: T) => number | undefined): number {
  let total = 0;
  for (const item of items) {
    total += Number(getter(item)) || 0;
  }
  return total;
}

/**
 * 試合結果・個人成績・清書スコアブックモデルから、
 * 個人名を出さずチーム全体の数値に基づく建設的な「本日の反省点・次への課題」を自動抽出する。
 */
export function extractMatchReflectionPoints(
  input: MatchReflectionInput
): MatchReflectionPoint[] {
  const {
    stats,
    pitcherStats,
    teamPitchingMeta,
    myScore,
    opponentScore,
    myHits,
    myErrors,
    opponentInningScores,
    myAttackModel,
    opponentAttackModel,
    maxItems = 4,
  } = input;

  const candidates: Array<MatchReflectionPoint & { priority: number }> = [];

  // 1. 守備のミス（失策数・非自責点）
  const totalErrors = Math.max(
    Number(myErrors) || 0,
    sumNum(stats, (s) => s.errors),
    opponentAttackModel?.totals.opponentErrors ?? 0
  );
  const hasPitchingData = pitcherStats.length > 0 || Boolean(opponentAttackModel);
  const totalRunsAllowed = Math.max(
    Number(opponentScore) || 0,
    sumNum(pitcherStats, (p) => p.runs),
    opponentAttackModel?.pitcherTotals.runsAllowed ?? 0
  );
  const teamEarnedRuns =
    typeof teamPitchingMeta?.teamEarnedRuns === "number"
      ? teamPitchingMeta.teamEarnedRuns
      : typeof opponentAttackModel?.pitcherTotals.earnedRuns === "number"
      ? opponentAttackModel.pitcherTotals.earnedRuns
      : sumNum(pitcherStats, (p) => p.earnedRuns);
  const unearnedRuns = hasPitchingData
    ? Math.max(0, totalRunsAllowed - teamEarnedRuns)
    : 0;

  if (totalErrors >= 2 || (totalErrors >= 1 && unearnedRuns >= 2)) {
    const desc =
      unearnedRuns >= 2
        ? `失策絡みで${unearnedRuns}点の非自責点につながりました。捕球姿勢と送球のキャッチボールを丁寧に確認しましょう。`
        : totalErrors >= 4
        ? "失策が重なり相手の流れを止めることができませんでした。まずはアウトを1つずつ確実に取る守備を徹底しましょう。"
        : "守備でのミスが出ました。打球への一歩目と、送球時の声掛け・ベースカバーをチームで揃えていきましょう。";

    candidates.push({
      id: "defense-errors",
      category: "defense",
      severity: totalErrors >= 4 || unearnedRuns >= 3 ? "high" : "medium",
      label: "守備のミス",
      metric:
        unearnedRuns > 0
          ? `${totalErrors}失策（非自責${unearnedRuns}点）`
          : `${totalErrors}失策`,
      description: desc,
      priority: totalErrors * 20 + unearnedRuns * 12,
    });
  }

  // 2. ビッグイニング失点（1イニング3失点以上）
  const inningRunsList: Array<{ inning: number; runs: number }> = [];
  if (opponentInningScores && opponentInningScores.length > 0) {
    opponentInningScores.forEach((score, idx) => {
      if (typeof score === "number" && Number.isFinite(score) && score >= 0) {
        inningRunsList.push({ inning: idx + 1, runs: score });
      }
    });
  } else if (opponentAttackModel) {
    opponentAttackModel.inningSummaries.forEach((sum) => {
      if (sum.hasData) {
        inningRunsList.push({ inning: sum.inning, runs: sum.runs });
      }
    });
  }
  const bigInnings = inningRunsList.filter((x) => x.runs >= 3);
  if (bigInnings.length >= 1) {
    candidates.push({
      id: "inning-big-inning",
      category: "inning",
      severity:
        bigInnings.some((x) => x.runs >= 4) || bigInnings.length >= 2
          ? "high"
          : "medium",
      label: "ビッグイニング失点",
      metric: bigInnings.map((x) => `${x.inning}回${x.runs}点`).join("・"),
      description:
        "1イニングで一気に複数失点を喫しました。ピンチで間を取り、内野陣・ベンチで早めに流れを断ち切る声掛けを意識しましょう。",
      priority: bigInnings.reduce((s, x) => s + x.runs, 0) * 14,
    });
  }

  // 3. 四死球による出塁許与
  const totalWalks = sumNum(pitcherStats, (p) => p.walks);
  const totalHbp = sumNum(pitcherStats, (p) => p.hitByPitch);
  const totalFreePasses = totalWalks + totalHbp;
  const totalOuts = sumNum(pitcherStats, (p) => p.outs);
  const ip = totalOuts / 3;
  if (
    totalFreePasses >= 4 ||
    (ip >= 1 && totalFreePasses >= 3 && totalFreePasses / ip >= 1)
  ) {
    candidates.push({
      id: "pitching-walks",
      category: "pitching",
      severity: totalFreePasses >= 6 ? "high" : "medium",
      label: "四死球による出塁",
      metric:
        totalHbp > 0
          ? `四球${totalWalks}・死球${totalHbp}（計${totalFreePasses}）`
          : `四球 ${totalWalks}個`,
      description: `ヒット以外の無駄な走者を${totalFreePasses}人許しました。初球ストライクを意識し、ゾーン内で打たせて取る投球を目指しましょう。`,
      priority: totalFreePasses * 15,
    });
  }

  // 4. バッテリーの進塁許与（暴投・捕逸・ボーク）
  const totalWp = sumNum(pitcherStats, (p) => p.wildPitches);
  const totalBalks = sumNum(pitcherStats, (p) => p.balks);
  const totalPb = opponentAttackModel?.totals.opponentPassedBalls ?? 0;
  const totalMisc = totalWp + totalPb + totalBalks;
  if (totalMisc >= 2) {
    const parts: string[] = [];
    if (totalWp > 0) parts.push(`暴投${totalWp}`);
    if (totalPb > 0) parts.push(`捕逸${totalPb}`);
    if (totalBalks > 0) parts.push(`ボーク${totalBalks}`);
    candidates.push({
      id: "pitching-wp-pb",
      category: "pitching",
      severity: totalMisc >= 4 ? "high" : "medium",
      label: "バッテリーの進塁許与",
      metric: parts.join("・"),
      description:
        "バッテリー間のミスで相手走者に進塁を許しました。ワンバウンドのブロッキングとセットポジションを丁寧に確認しましょう。",
      priority: totalMisc * 16,
    });
  }

  // 5. 2アウトからの失点（スコアブックモデルあり）
  if (opponentAttackModel) {
    let twoOutRuns = 0;
    for (const cell of Object.values(opponentAttackModel.cellsByKey)) {
      if (
        cell.atBat &&
        cell.situation &&
        cell.situation.outsBefore === 2 &&
        cell.situation.runsInPlay > 0
      ) {
        twoOutRuns += cell.situation.runsInPlay;
      }
    }
    if (twoOutRuns >= 2) {
      candidates.push({
        id: "inning-two-out-runs",
        category: "inning",
        severity: twoOutRuns >= 4 ? "high" : "medium",
        label: "2アウトからの失点",
        metric: `2死後に ${twoOutRuns}失点`,
        description:
          "あと1アウトの場面から粘られて失点しています。2死からの勝負球と守備位置の徹底でイニングを締め切りましょう。",
        priority: twoOutRuns * 17,
      });
    }

    // 6. 先頭打者の出塁許与・生還
    const chronoCells = getChronologicalSheetCells(opponentAttackModel);
    const seenInnings = new Set<number>();
    let leadoffReached = 0;
    let leadoffScored = 0;
    for (const cell of chronoCells) {
      if (cell.isTiebreakRunnerOnly || !cell.atBat) continue;
      if (seenInnings.has(cell.inning)) continue;
      seenInnings.add(cell.inning);
      const reached = !cell.outNumber || cell.segments[1]?.status === "safe";
      if (reached) {
        leadoffReached += 1;
        if (cell.runScored) {
          leadoffScored += 1;
        }
      }
    }
    if (leadoffReached >= 3 && leadoffScored >= 2) {
      candidates.push({
        id: "pitching-leadoff-on",
        category: "pitching",
        severity: leadoffScored >= 3 ? "high" : "medium",
        label: "先頭打者の出塁許与",
        metric: `先頭出塁 ${leadoffReached}回（うち${leadoffScored}生還）`,
        description:
          "イニング先頭打者を出塁させた回から失点につながっています。立ち上がりの1人目を全力で打ち取る意識を持ちましょう。",
        priority: leadoffScored * 16 + leadoffReached * 5,
      });
    }
  }

  // 7. 残塁・チャンスのあと一本
  const teamLob =
    myAttackModel?.totals.leftOnBase ?? sumNum(stats, (s) => s.leftOnBase);
  const myRuns = Math.max(Number(myScore) || 0, sumNum(stats, (s) => s.runs));
  const myTotalHits = Math.max(Number(myHits) || 0, sumNum(stats, (s) => s.hits));
  const myTotalWalks =
    sumNum(stats, (s) => s.walks) + sumNum(stats, (s) => s.hitByPitch);
  if (teamLob >= 6 || (teamLob >= 5 && myRuns <= 3)) {
    const setupText =
      myTotalHits + myTotalWalks > 0
        ? `安打${myTotalHits}・四死球${myTotalWalks}で走者は出せていますが、`
        : "";
    candidates.push({
      id: "offense-lob",
      category: "offense",
      severity: teamLob >= 8 && myRuns <= 4 ? "high" : "medium",
      label: "残塁・チャンスのあと一本",
      metric: `残塁 ${teamLob}（得点 ${myRuns}）`,
      description: `${setupText}あと一本が出ず得点に結びつけられませんでした。得点圏でのミート重視・進塁打を意識しましょう。`,
      priority: teamLob * 10 + (myRuns <= 2 ? 15 : 0),
    });
  }

  // 8. 打線の三振数
  const totalAb = sumNum(stats, (s) => s.atBats);
  const totalSo = sumNum(stats, (s) => s.strikeouts);
  const soRate = totalAb > 0 ? totalSo / totalAb : 0;
  if (totalAb >= 12 && totalSo >= 6 && soRate >= 0.25) {
    candidates.push({
      id: "offense-strikeouts",
      category: "offense",
      severity: soRate >= 0.35 ? "high" : "medium",
      label: "打線の三振数",
      metric: `${totalSo}三振（三振率 ${Math.round(soRate * 100)}%）`,
      description:
        "追い込まれてからの三振が目立ちました。2ストライク後はバットを短く持ち、ファウルで粘ってインプレーを増やしましょう。",
      priority: totalSo * 10,
    });
  }

  // 9. 走塁・併殺によるチャンス逸失
  const totalCs = sumNum(stats, (s) => s.caughtStealing);
  const totalGdp = sumNum(stats, (s) => s.doublePlays);
  if (totalCs >= 2 || totalGdp >= 2 || (totalCs >= 1 && totalGdp >= 1)) {
    const parts: string[] = [];
    if (totalCs > 0) parts.push(`盗塁刺${totalCs}`);
    if (totalGdp > 0) parts.push(`併殺打${totalGdp}`);
    candidates.push({
      id: "running-outs",
      category: "running",
      severity: totalCs + totalGdp >= 3 ? "high" : "medium",
      label: "走塁・併殺による逸失",
      metric: parts.join("・"),
      description:
        "走者を盗塁死や併殺打で失う場面がありました。カウントに応じたスタート判断と進塁打の意識を高めましょう。",
      priority: (totalCs + totalGdp) * 14,
    });
  }

  return candidates
    .sort((a, b) => b.priority - a.priority)
    .slice(0, Math.max(0, maxItems))
    .map(({ priority: _priority, ...point }) => point);
}
