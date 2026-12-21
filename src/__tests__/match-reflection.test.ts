// filepath: src/__tests__/match-reflection.test.ts
import { describe, expect, it } from "vitest";
import { extractMatchReflectionPoints } from "@/lib/liff/match-reflection";
import type {
  CompiledScorebookCell,
  CompiledScorebookSheetModel,
} from "@/lib/liff/scorebook-renderer-model";
import type { ScorebookV2AtBat } from "@/types/scorebook-v2";

function makeMinimalAtBat(
  id: string,
  inning: number,
  battingOrder: number
): ScorebookV2AtBat {
  return {
    id,
    inning,
    isTop: false,
    columnIndex: 1,
    battingOrder,
    batterName: "相手打者",
    batterPlayerId: null,
    pitcherName: "自軍投手",
    pitcherPlayerId: null,
    resultCode: "single",
    resultLabel: "安打",
    battedDirection: "8",
    rbi: 0,
    outsInPlay: 0,
    runsInPlay: 0,
    endingOuts: 0,
    balls: 0,
    strikes: 0,
    pitches: ["hit"],
    advances: [],
    confidence: "high",
  };
}

function makeModelWithCells(
  cells: CompiledScorebookCell[],
  overrides: Partial<CompiledScorebookSheetModel> = {}
): CompiledScorebookSheetModel {
  const cellsByKey: Record<string, CompiledScorebookCell> = {};
  for (const c of cells) {
    cellsByKey[c.cellKey] = c;
  }
  return {
    isTop: false,
    battingTeamName: "相手チーム",
    fieldingTeamName: "自チーム",
    columns: [],
    batterRows: [],
    cellsByKey,
    doublePlayLinks: [],
    inningSummaries: [],
    totals: {
      plateAppearances: 0,
      atBats: 0,
      singles: 0,
      doubles: 0,
      triples: 0,
      homeRuns: 0,
      hits: 0,
      walks: 0,
      intentionalWalks: 0,
      hitByPitch: 0,
      walksHbp: 0,
      runs: 0,
      rbi: 0,
      stolenBases: 0,
      caughtStealing: 0,
      strikeouts: 0,
      sacBunts: 0,
      sacFlies: 0,
      leftOnBase: 0,
      errors: 0,
      doublePlays: 0,
      assists: 0,
      putouts: 0,
      passedBalls: 0,
      avg: ".000",
      opponentErrors: 0,
      opponentPassedBalls: 0,
    },
    pitcherRows: [],
    pitcherTotals: {
      outsRecorded: 21,
      ipDisplay: "7.0",
      pitchesCount: 100,
      battersFaced: 30,
      hitsAllowed: 7,
      homeRunsAllowed: 0,
      sacBuntsAllowed: 0,
      sacFliesAllowed: 0,
      strikeouts: 5,
      walks: 4,
      intentionalWalks: 0,
      hitByPitch: 1,
      walksHbp: 5,
      wildPitches: 0,
      passedBalls: 0,
      balks: 0,
      runsAllowed: 12,
      earnedRuns: 5,
      eraDisplay: "5.00",
    },
    paBalanceVerified: true,
    ...overrides,
  };
}

describe("extractMatchReflectionPoints", () => {
  it("extracts prioritized team-level reflections for the screenshot 4-12 LOSE match without naming individual players", () => {
    const points = extractMatchReflectionPoints({
      stats: [
        { atBats: 3, hits: 2, errors: 3, leftOnBase: 2, strikeouts: 0 },
        { atBats: 3, hits: 1, errors: 2, leftOnBase: 2, strikeouts: 1 },
        { atBats: 3, hits: 1, errors: 3, leftOnBase: 1, strikeouts: 1 },
      ],
      pitcherStats: [
        {
          outs: 15,
          walks: 4,
          hitByPitch: 1,
          wildPitches: 2,
          runs: 7,
          earnedRuns: 3,
        },
        {
          outs: 6,
          walks: 2,
          hitByPitch: 0,
          wildPitches: 0,
          runs: 5,
          earnedRuns: 2,
        },
      ],
      teamPitchingMeta: { teamEarnedRuns: 5 },
      myScore: 4,
      opponentScore: 12,
      myHits: 6,
      opponentHits: 7,
      myErrors: 8,
      myInningScores: [0, 2, 0, 0, 2, 0, 0],
      opponentInningScores: [1, 0, 4, 2, 0, 5, 0],
    });

    expect(points.length).toBeLessThanOrEqual(4);
    expect(points[0].id).toBe("defense-errors");
    expect(points[0].severity).toBe("high");
    expect(points[0].metric).toBe("8失策（非自責7点）");

    const bigInn = points.find((p) => p.id === "inning-big-inning");
    expect(bigInn).toBeDefined();
    expect(bigInn?.metric).toBe("3回4点・6回5点");

    const walks = points.find((p) => p.id === "pitching-walks");
    expect(walks).toBeDefined();
    expect(walks?.metric).toBe("四球6・死球1（計7）");

    // Ensure no player names appear in any reflection text
    const joined = points.map((p) => `${p.label} ${p.metric} ${p.description}`).join(" ");
    expect(joined).not.toContain("諏訪");
    expect(joined).not.toContain("降矢");
  });

  it("returns empty array for a clean 7-0 victory", () => {
    const points = extractMatchReflectionPoints({
      stats: [
        { atBats: 4, hits: 2, runs: 2, leftOnBase: 1, strikeouts: 0, errors: 0 },
        { atBats: 4, hits: 2, runs: 2, leftOnBase: 1, strikeouts: 1, errors: 0 },
      ],
      pitcherStats: [
        {
          outs: 21,
          walks: 1,
          hitByPitch: 0,
          wildPitches: 0,
          balks: 0,
          runs: 0,
          earnedRuns: 0,
        },
      ],
      teamPitchingMeta: { teamEarnedRuns: 0 },
      myScore: 7,
      opponentScore: 0,
      myHits: 10,
      opponentHits: 3,
      myErrors: 0,
      myInningScores: [2, 0, 3, 0, 1, 1, 0],
      opponentInningScores: [0, 0, 0, 0, 0, 0, 0],
    });

    expect(points).toEqual([]);
  });

  it("detects high LOB, high strikeout rate, and baserunning/double-play outs", () => {
    const points = extractMatchReflectionPoints({
      stats: [
        { atBats: 4, hits: 1, strikeouts: 2, leftOnBase: 3, caughtStealing: 1 },
        { atBats: 4, hits: 1, strikeouts: 2, leftOnBase: 2, doublePlays: 1 },
        { atBats: 4, hits: 0, strikeouts: 2, leftOnBase: 2 },
        { atBats: 4, hits: 1, strikeouts: 1, leftOnBase: 1 },
      ],
      pitcherStats: [],
      myScore: 1,
      opponentScore: 2,
      myHits: 3,
      myErrors: 0,
      opponentInningScores: [0, 1, 0, 0, 1, 0, 0],
    });

    const ids = points.map((p) => p.id);
    expect(ids).toContain("offense-lob");
    expect(ids).toContain("offense-strikeouts");
    expect(ids).toContain("running-outs");
    expect(points.find((p) => p.id === "offense-lob")?.metric).toBe("残塁 8（得点 1）");
    expect(points.find((p) => p.id === "running-outs")?.metric).toBe("盗塁刺1・併殺打1");
  });

  it("detects 2-out runs allowed and leadoff runners scoring from opponentAttackModel", () => {
    const mkCell = (
      inning: number,
      order: number,
      opts: {
        outsBefore: number;
        runsInPlay: number;
        outNumber: 1 | 2 | 3 | null;
        runScored: boolean;
        safe1B: boolean;
      }
    ): CompiledScorebookCell => ({
      cellKey: `${inning}:1:${order}`,
      inning,
      columnIndex: 1,
      battingOrder: order,
      atBat: makeMinimalAtBat(`ab-${inning}-${order}`, inning, order),
      isTiebreakRunnerOnly: false,
      situation: {
        outsBefore: opts.outsBefore,
        outsAfter: opts.outNumber ?? opts.outsBefore,
        basesBefore: { "1B": false, "2B": false, "3B": false },
        basesAfterPlay: { "1B": opts.safe1B, "2B": false, "3B": false },
        isInningOver: opts.outNumber === 3,
        runsInPlay: opts.runsInPlay,
      },
      segments: {
        1: opts.safe1B
          ? {
              segment: 1,
              status: "safe",
              isBatterHit: true,
              hitBases: 1,
              method: "hit",
              isPrePlay: false,
            }
          : null,
        2: null,
        3: null,
        4: null,
      },
      outNumber: opts.outNumber,
      runScored: opts.runScored,
      isResidual: false,
      isInningEndCell: false,
      hasPitcherChangeBefore: false,
    });

    const opponentAttackModel = makeModelWithCells([
      mkCell(1, 1, { outsBefore: 0, runsInPlay: 0, outNumber: null, runScored: true, safe1B: true }),
      mkCell(1, 4, { outsBefore: 2, runsInPlay: 2, outNumber: null, runScored: false, safe1B: true }),
      mkCell(2, 5, { outsBefore: 0, runsInPlay: 0, outNumber: null, runScored: true, safe1B: true }),
      mkCell(3, 8, { outsBefore: 0, runsInPlay: 0, outNumber: null, runScored: false, safe1B: true }),
      mkCell(3, 9, { outsBefore: 2, runsInPlay: 1, outNumber: null, runScored: false, safe1B: true }),
    ]);

    const points = extractMatchReflectionPoints({
      stats: [],
      pitcherStats: [],
      opponentAttackModel,
    });

    expect(points.find((p) => p.id === "inning-two-out-runs")?.metric).toBe(
      "2死後に 3失点"
    );
    expect(points.find((p) => p.id === "pitching-leadoff-on")?.metric).toBe(
      "先頭出塁 3回（うち2生還）"
    );
  });
});
