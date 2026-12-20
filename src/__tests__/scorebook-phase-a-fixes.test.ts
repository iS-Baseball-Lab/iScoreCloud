// filepath: src/__tests__/scorebook-phase-a-fixes.test.ts
import { describe, expect, it } from "vitest";
import {
  evaluateHalfInningEarnedRunDetails,
  extractFieldingCreditsForAtBat,
  type HalfInningAtBatPitchingInput,
} from "@/lib/liff/baseball-official-rules";
import { composeFieldingResult } from "@/lib/liff/scorebook-fielding";
import {
  compileScorebookSheetModel,
  findCompiledScorebookCell,
  type ScorebookMatchHeaderMeta,
} from "@/lib/liff/scorebook-renderer-model";
import { isForceOutGroundout } from "@/lib/liff/scorebook-runners";
import {
  DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
  formatAdvanceMethodByRules,
  formatAtBatPlayNotation,
  type ScorebookSymbolRules,
} from "@/lib/liff/scorebook-symbol-rules";
import type {
  ScorebookSheetStructure,
  ScorebookV2AtBat,
} from "@/types/scorebook-v2";

const BASE_META: ScorebookMatchHeaderMeta = {
  matchId: "test-phase-a",
  date: "2026-12-20",
  matchTypeLabel: "公式戦",
  topTeamName: "先攻チーム",
  bottomTeamName: "後攻チーム",
  scheduledInnings: 7,
  topInningScores: [],
  bottomInningScores: [],
  topTotalRuns: 0,
  bottomTotalRuns: 0,
  topTotalHits: 0,
  bottomTotalHits: 0,
  topTotalErrors: 0,
  bottomTotalErrors: 0,
};

function makeStructure(
  overrides: Partial<ScorebookSheetStructure> = {}
): ScorebookSheetStructure {
  return {
    isTop: true,
    isMyTeamBatting: true,
    batters: Array.from({ length: 9 }, (_, i) => ({
      battingOrder: i + 1,
      name: `選手${i + 1}`,
      uniformNumber: String(i + 1),
      position: String(i + 1),
      playerId: `p-${i + 1}`,
      substitutions: [],
    })),
    pitchers: [
      {
        id: "stint-1",
        order: 1,
        name: "先発投手",
        uniformNumber: "1",
        playerId: "pit-1",
        fromInning: 1,
        toInning: 7,
      },
    ],
    innings: [{ inning: 1, columnCount: 1, runs: 0, hits: 0 }],
    totalRuns: 0,
    totalHits: 0,
    totalErrors: 0,
    ...overrides,
  };
}

function makeAtBat(
  overrides: Partial<ScorebookV2AtBat> = {}
): ScorebookV2AtBat {
  return {
    id: "ab-1",
    isTop: true,
    inning: 1,
    columnIndex: 1,
    battingOrder: 1,
    batterName: "選手1",
    batterPlayerId: "p-1",
    pitcherName: "先発投手",
    pitcherPlayerId: "pit-1",
    resultCode: "single",
    resultLabel: "中安",
    battedDirection: "8",
    rbi: 0,
    outsInPlay: 0,
    endingOuts: 0,
    runsInPlay: 0,
    balls: 0,
    strikes: 0,
    pitches: [],
    advances: [],
    confidence: "high",
    ...overrides,
  };
}

function makePitchInput(
  id: string,
  pitcherKey: string,
  snapAb: NonNullable<HalfInningAtBatPitchingInput["snapAb"]>
): HalfInningAtBatPitchingInput {
  const baseRank = (b: string) =>
    b === "BAT" ? 0 : b === "1B" ? 1 : b === "2B" ? 2 : b === "3B" ? 3 : 4;
  return {
    atBatId: id,
    pitcherKey,
    rawResult: snapAb.resultLabel,
    runsInPlay: snapAb.runsInPlay,
    advances: (snapAb.advances || []).map((a) => ({
      fromBase: baseRank(a.from) as 0 | 1 | 2 | 3,
      toBase: baseRank(a.to) as 1 | 2 | 3 | 4,
      reason: a.method,
      isOut: a.isOut,
      runnerName: a.runnerName,
      isPrePlay: false,
    })),
    snapAb,
  };
}

describe("Phase A Tier 1 bug fixes", () => {
  it("formats standard_to force-outs (method: fc, isOut: true) as T.O/走死 and preserves throwChain on pickoff_error/obstruction/interference_out", () => {
    const standardToEnglish: ScorebookSymbolRules = {
      ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
      forceOutMark: "standard_to",
      advanceError: "english",
    };
    const standardToKanji: ScorebookSymbolRules = {
      ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
      forceOutMark: "standard_to",
      advanceError: "kanji",
    };
    const seniorRules: ScorebookSymbolRules = {
      ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
      advanceError: "senior_chart",
    };

    expect(
      formatAdvanceMethodByRules("fc", standardToEnglish, 2, {
        isOut: true,
        targetBase: 2,
        isForceOut: true,
        throwChain: "6-4",
      })
    ).toBe("6-4 T.O");
    expect(
      formatAdvanceMethodByRules("fc", standardToKanji, 2, {
        isOut: true,
        targetBase: 2,
        isForceOut: true,
        throwChain: "6-4",
      })
    ).toBe("6-4走死");

    expect(
      formatAdvanceMethodByRules("pickoff_error", standardToEnglish, undefined, {
        throwChain: "1",
      })
    ).toBe("1POE");
    expect(
      formatAdvanceMethodByRules("pickoff_error", standardToKanji, undefined, {
        throwChain: "1-E3",
      })
    ).toBe("1-3失");
    expect(
      formatAdvanceMethodByRules("obstruction", standardToEnglish, undefined, {
        throwChain: "6",
      })
    ).toBe("OBS6");
    expect(
      formatAdvanceMethodByRules("obstruction", standardToKanji, undefined, {
        throwChain: "6",
      })
    ).toBe("6妨");
    expect(
      formatAdvanceMethodByRules("interference_out", seniorRules, undefined, {
        throwChain: "2",
      })
    ).toBe("IP2");
    expect(
      formatAdvanceMethodByRules("interference_out", standardToEnglish, undefined, {
        throwChain: "2",
      })
    ).toBe("INT2");
  });

  it("handles 3-4 groundout (2B covering 1B) as non-force groundout unless explicitly marked", () => {
    expect(isForceOutGroundout("groundout", "3-4", "一ゴロ (3-4)")).toBe(false);
    expect(isForceOutGroundout("groundout", "3-4B", "一ゴロ二封 (3-4B)")).toBe(
      true
    );
    expect(isForceOutGroundout("groundout", "3-4", "一ゴロ二封 (3-4)")).toBe(
      true
    );
    expect(isForceOutGroundout("groundout", "6-4", "遊ゴロ二封 (6-4)")).toBe(
      true
    );

    const composed34 = composeFieldingResult({
      resultCode: "groundout",
      primaryPos: "3",
      assistTargetPos: "4",
    });
    expect(composed34.battedDirection).toBe("3-4");
    expect(composed34.resultLabel).toBe("一ゴロ (3-4)");

    const composed64 = composeFieldingResult({
      resultCode: "groundout",
      primaryPos: "6",
      assistTargetPos: "4",
    });
    expect(composed64.resultLabel).toContain("二封");
  });

  it("populates pitcherChangeAtPitchIndex on first batter, counts automatic IBB as 0 pitches, and splits WP/BK across mid-at-bat pitching change", () => {
    const structure = makeStructure({
      pitchers: [
        {
          id: "st-1",
          order: 1,
          name: "先発投手",
          uniformNumber: "1",
          playerId: "pit-1",
          fromInning: 1,
          toInning: 1,
        },
        {
          id: "st-2",
          order: 2,
          name: "救援投手",
          uniformNumber: "18",
          playerId: "pit-2",
          fromInning: 1,
          toInning: 7,
        },
      ],
    });
    const ab1 = makeAtBat({
      id: "ab-ibb",
      battingOrder: 1,
      batterName: "選手1",
      batterPlayerId: "p-1",
      resultCode: "intentional_walk",
      resultLabel: "申告敬遠",
      battedDirection: "",
      balls: 4,
      strikes: 0,
      pitches: [],
    });
    const ab2 = makeAtBat({
      id: "ab-mid-chg",
      battingOrder: 2,
      batterName: "選手2",
      batterPlayerId: "p-2",
      pitcherName: "救援投手",
      pitcherPlayerId: "pit-2",
      resultCode: "single",
      resultLabel: "左安",
      battedDirection: "7",
      pitches: ["ball", "strike", "foul", "balk", "ball", "balk", "hit"],
      midAtBatPriorPitcher: {
        name: "先発投手",
        playerId: "pit-1",
        ballsBeforeChange: 1,
        strikesBeforeChange: 2,
        pitchesThrownInAtBat: 3,
      },
      advances: [
        {
          id: "wp-prior",
          runnerName: "選手1",
          from: "1B",
          to: "2B",
          method: "wp",
          isOut: false,
          pitchNumber: 2,
        },
        {
          id: "wp-relief",
          runnerName: "選手1",
          from: "2B",
          to: "3B",
          method: "wp",
          isOut: false,
          pitchNumber: 4,
        },
      ],
    });
    const model = compileScorebookSheetModel(structure, [ab1, ab2], BASE_META);
    const cell2 = findCompiledScorebookCell(model, {
      atBatId: "ab-mid-chg",
      inning: 1,
      battingOrder: 2,
      columnIndex: 1,
    });
    expect(cell2?.hasPitcherChangeBefore).toBe(true);
    expect(cell2?.pitcherChangeAtPitchIndex).toBe(3);

    const priorRow = model.pitcherRows.find((p) => p.name === "先発投手");
    const reliefRow = model.pitcherRows.find((p) => p.name === "救援投手");
    // ab1 is automatic IBB (0 pitches), ab2 has 5 formal pitches (3 prior + 2 relief)
    expect(priorRow?.pitchesCount).toBe(3);
    expect(priorRow?.wildPitches).toBe(1);
    expect(priorRow?.balks).toBe(0);
    expect(reliefRow?.pitchesCount).toBe(2);
    expect(reliefRow?.wildPitches).toBe(1);
    expect(reliefRow?.balks).toBe(2);
  });

  it("populates pitcherChangeAtPitchIndex on very first batter of the game", () => {
    const structure = makeStructure();
    const ab1 = makeAtBat({
      id: "ab-first-mid",
      pitcherName: "救援投手",
      pitcherPlayerId: "pit-2",
      pitches: ["ball", "ball", "strike", "in_play"],
      midAtBatPriorPitcher: {
        name: "先発投手",
        playerId: "pit-1",
        ballsBeforeChange: 2,
        strikesBeforeChange: 0,
      },
    });
    const model = compileScorebookSheetModel(structure, [ab1], BASE_META);
    const cell1 = findCompiledScorebookCell(model, {
      atBatId: "ab-first-mid",
      inning: 1,
      battingOrder: 1,
      columnIndex: 1,
    });
    expect(cell1?.hasPitcherChangeBefore).toBe(true);
    expect(cell1?.pitcherChangeAtPitchIndex).toBe(2);
  });

  it("reserves Column 1 for tiebreaker placed runners even when those batting orders bat later in the same inning", () => {
    const structure = makeStructure();
    const inn1End = makeAtBat({
      id: "ab-1-end",
      inning: 1,
      battingOrder: 9,
      batterName: "選手9",
      batterPlayerId: "p-9",
      resultCode: "groundout",
      resultLabel: "遊ゴロ (6-3)",
      battedDirection: "6-3",
      outsInPlay: 3,
      endingOuts: 3,
    });
    const tb1 = makeAtBat({
      id: "ab-tb-1",
      inning: 2,
      columnIndex: 1,
      battingOrder: 1,
      batterName: "選手1",
      batterPlayerId: "p-1",
      resultCode: "walk",
      resultLabel: "四球",
      battedDirection: "",
      advances: [
        {
          id: "tb-r2",
          runnerName: "選手8",
          from: "2B",
          to: "3B",
          method: "walk",
          isOut: false,
        },
        {
          id: "tb-r1",
          runnerName: "選手9",
          from: "1B",
          to: "2B",
          method: "walk",
          isOut: false,
        },
      ],
    });
    const tb8 = makeAtBat({
      id: "ab-tb-8",
      inning: 2,
      columnIndex: 1,
      battingOrder: 8,
      batterName: "選手8",
      batterPlayerId: "p-8",
      resultCode: "strikeout",
      resultLabel: "空振り三振",
      battedDirection: "",
      outsInPlay: 1,
      endingOuts: 1,
    });
    const model = compileScorebookSheetModel(
      structure,
      [inn1End, tb1, tb8],
      BASE_META
    );
    const tbCell8 = model.cellsByKey["2-1-8"];
    expect(tbCell8?.isTiebreakRunnerOnly).toBe(true);
    expect(tbCell8?.tiebreakStartBase).toBe("2B");
    const abCell8 = findCompiledScorebookCell(model, {
      atBatId: "ab-tb-8",
      inning: 2,
      battingOrder: 8,
      columnIndex: 2,
    });
    expect(abCell8?.columnIndex).toBe(2);
    expect(abCell8?.atBat?.id).toBe("ab-tb-8");
  });

  it("keeps mid-inning defensive substitution inactive during Column 1 when enteredColumnIndex is 2", () => {
    const myDefenseStructure = makeStructure({
      isTop: false,
      batters: Array.from({ length: 9 }, (_, i) => ({
        battingOrder: i + 1,
        name: `守備${i + 1}`,
        uniformNumber: String(i + 1),
        position: String(i + 1),
        playerId: `def-${i + 1}`,
        substitutions:
          i === 5
            ? [
                {
                  id: "sub-ss-col2",
                  inningEntered: 1,
                  enteredFromBatterOrder: 1,
                  enteredColumnIndex: 2,
                  subType: "DEF" as const,
                  name: "交代遊撃",
                  uniformNumber: "16",
                  position: "6",
                  playerId: "def-16",
                },
              ]
            : [],
      })),
    });
    const oppStructure = makeStructure({ isTop: true });
    const oppCol1 = makeAtBat({
      id: "opp-1-1",
      inning: 1,
      columnIndex: 1,
      battingOrder: 1,
      resultCode: "groundout",
      resultLabel: "遊ゴロ (6-3)",
      battedDirection: "6-3",
      outsInPlay: 1,
      endingOuts: 1,
    });
    const oppCol2 = makeAtBat({
      id: "opp-2-1",
      inning: 1,
      columnIndex: 2,
      battingOrder: 1,
      resultCode: "groundout",
      resultLabel: "遊ゴロ (6-3)",
      battedDirection: "6-3",
      outsInPlay: 1,
      endingOuts: 2,
    });
    const model = compileScorebookSheetModel(myDefenseStructure, [], BASE_META, {
      opponentAtBats: [oppCol1, oppCol2],
      opponentStructure: oppStructure,
    });
    const ssRow = model.batterRows.find((r) => r.battingOrder === 6);
    expect(ssRow?.subRows[0].assists).toBe(1);
    expect(ssRow?.subRows[1].assists).toBe(1);
  });

  it("credits aerial relay DP POs, simultaneous pickoff_error + error, and error/DTS with in-play runner out", () => {
    const aerialDp = extractFieldingCreditsForAtBat(
      makeAtBat({
        resultCode: "double_play",
        resultLabel: "中飛併殺 (8-6-2)",
        battedDirection: "8-6-2",
        outsInPlay: 2,
      })
    );
    expect(aerialDp.putouts).toEqual(["8", "2"]);
    expect(aerialDp.assists).toEqual(["8", "6"]);

    const dualErrors = extractFieldingCreditsForAtBat(
      makeAtBat({
        resultCode: "single",
        resultLabel: "中安",
        battedDirection: "8",
        advances: [
          {
            id: "e1",
            runnerName: "走者1",
            from: "1B",
            to: "2B",
            method: "pickoff_error",
            isOut: false,
            throwChain: "1",
          },
          {
            id: "e2",
            runnerName: "走者2",
            from: "2B",
            to: "3B",
            method: "error",
            isOut: false,
            throwChain: "6-E5",
          },
        ],
      })
    );
    expect(dualErrors.errors).toEqual(["1", "5"]);
    expect(dualErrors.assists).toEqual(["6"]);
    expect(dualErrors.teamErrorCount).toBe(2);

    const errPlusOut = extractFieldingCreditsForAtBat(
      makeAtBat({
        resultCode: "error",
        resultLabel: "一捕球失策 (6-3E)",
        battedDirection: "6-3E",
        outsInPlay: 1,
        advances: [
          {
            id: "ro-1",
            runnerName: "走者2",
            from: "2B",
            to: "HP",
            method: "out_on_base",
            isOut: true,
            throwChain: "3-2",
          },
        ],
      })
    );
    expect([...errPlusOut.assists].sort()).toEqual(["3", "6"]);
    expect(errPlusOut.errors).toEqual(["3"]);
    expect(errPlusOut.putouts).toEqual(["2"]);

    const dtsPlusOut = extractFieldingCreditsForAtBat(
      makeAtBat({
        resultCode: "dropped_third_strike",
        resultLabel: "振り逃げ出塁 (暴投)",
        battedDirection: "WP",
        outsInPlay: 1,
        advances: [
          {
            id: "ro-dts",
            runnerName: "走者3",
            from: "3B",
            to: "HP",
            method: "out_on_base",
            isOut: true,
            throwChain: "2-1",
          },
        ],
      })
    );
    expect(dtsPlusOut.assists).toEqual(["2"]);
    expect(dtsPlusOut.putouts).toEqual(["1"]);
  });

  it("fixes earned run reconstruction for CI bases-loaded, fc + 6-E4 force error, sac_fly hypo 1B runner, and DTS WP lone 3B runner", () => {
    // 1) Bases loaded catcher's interference forces home an unearned run
    const ciRes = evaluateHalfInningEarnedRunDetails([
      makePitchInput("ci-1", "P1", {
        resultCode: "single",
        resultLabel: "単打",
        battedDirection: "8",
        outsInPlay: 0,
        runsInPlay: 0,
        advances: [],
      }),
      makePitchInput("ci-2", "P1", {
        resultCode: "single",
        resultLabel: "単打",
        battedDirection: "7",
        outsInPlay: 0,
        runsInPlay: 0,
        advances: [],
      }),
      makePitchInput("ci-3", "P1", {
        resultCode: "single",
        resultLabel: "単打",
        battedDirection: "9",
        outsInPlay: 0,
        runsInPlay: 0,
        advances: [],
      }),
      makePitchInput("ci-4", "P1", {
        resultCode: "interference",
        resultLabel: "打撃妨害",
        battedDirection: "E2",
        outsInPlay: 0,
        runsInPlay: 1,
        advances: [
          {
            id: "a3",
            runnerName: "R3",
            from: "3B",
            to: "HP",
            method: "walk",
            isOut: false,
          },
        ],
      }),
    ]);
    expect(ciRes.scoredRunsInOrder.length).toBe(1);
    expect(ciRes.teamEarnedRuns).toBe(0);

    // 2) 6FC + 1B runner saved by 6-E4 (0 outs): 1B runner is virtual out/unearned, batter stays clean
    const fcErrRes = evaluateHalfInningEarnedRunDetails([
      makePitchInput("fe-1", "P1", {
        resultCode: "single",
        resultLabel: "単打",
        battedDirection: "8",
        outsInPlay: 0,
        runsInPlay: 0,
        advances: [],
        batterName: "走者1",
        battingOrder: 1,
      }),
      makePitchInput("fe-2", "P1", {
        resultCode: "fc",
        resultLabel: "遊野選",
        battedDirection: "6",
        outsInPlay: 0,
        runsInPlay: 0,
        advances: [
          {
            id: "fe-adv",
            runnerName: "走者1",
            from: "1B",
            to: "2B",
            method: "error",
            isOut: false,
            throwChain: "6-E4",
          },
        ],
        batterName: "打者2",
        battingOrder: 2,
      }),
      makePitchInput("fe-3", "P1", {
        resultCode: "home_run",
        resultLabel: "本塁打",
        battedDirection: "7",
        outsInPlay: 0,
        runsInPlay: 3,
        advances: [],
        batterName: "打者3",
        battingOrder: 3,
      }),
    ]);
    expect(fcErrRes.scoredRunsInOrder.length).toBe(3);
    // Runner1 was virtually retired on 6-E4; Batter2 (clean FC) + Batter3 (HR) are earned!
    expect(fcErrRes.teamEarnedRuns).toBe(2);

    // 3) Hypothetical 1B runner who reached 3B on PB should NOT be bumped on sac_fly
    const sfRes = evaluateHalfInningEarnedRunDetails([
      makePitchInput("sf-1", "P1", {
        resultCode: "single",
        resultLabel: "単打",
        battedDirection: "8",
        outsInPlay: 0,
        runsInPlay: 0,
        advances: [
          {
            id: "pb-1",
            runnerName: "R1",
            from: "1B",
            to: "3B",
            method: "pb",
            isOut: false,
          },
        ],
      }),
      makePitchInput("sf-2", "P1", {
        resultCode: "sac_fly",
        resultLabel: "中犠飛",
        battedDirection: "8",
        outsInPlay: 1,
        runsInPlay: 1,
        advances: [
          {
            id: "sf-adv",
            runnerName: "R1",
            from: "3B",
            to: "HP",
            method: "sac",
            isOut: false,
          },
        ],
      }),
    ]);
    expect(sfRes.scoredRunsInOrder.length).toBe(1);
    expect(sfRes.teamEarnedRuns).toBe(0);

    // 4) Dropped 3rd strike WP with lone runner on 3B scores an earned run
    const dtsWpRes = evaluateHalfInningEarnedRunDetails([
      makePitchInput("dts-1", "P1", {
        resultCode: "triple",
        resultLabel: "三塁打",
        battedDirection: "9",
        outsInPlay: 0,
        runsInPlay: 0,
        advances: [],
      }),
      makePitchInput("dts-2", "P1", {
        resultCode: "dropped_third_strike",
        resultLabel: "振り逃げ出塁 (暴投)",
        battedDirection: "WP",
        outsInPlay: 0,
        runsInPlay: 1,
        advances: [
          {
            id: "dts-score",
            runnerName: "R3",
            from: "3B",
            to: "HP",
            method: "wp",
            isOut: false,
          },
        ],
      }),
    ]);
    expect(dtsWpRes.scoredRunsInOrder.length).toBe(1);
    expect(dtsWpRes.teamEarnedRuns).toBe(1);
  });

  it("marks running home run with isRunningHomeRun flag for parallel_bars rendering", () => {
    const notation = formatAtBatPlayNotation(
      makeAtBat({
        resultCode: "home_run",
        resultLabel: "ランニング本塁打",
        battedDirection: "RH8",
      }),
      {
        ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
        hitLine: "parallel_bars",
      }
    );
    expect(notation.isRunningHomeRun).toBe(true);
  });
});
