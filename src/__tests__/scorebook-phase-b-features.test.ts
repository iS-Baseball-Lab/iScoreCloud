// filepath: src/__tests__/scorebook-phase-b-features.test.ts
import { describe, expect, it } from "vitest";
import {
  composeFieldingResult,
  parseFieldingMeta,
} from "@/lib/liff/scorebook-fielding";
import {
  compileScorebookSheetModel,
  findCompiledScorebookCell,
  type ScorebookMatchHeaderMeta,
} from "@/lib/liff/scorebook-renderer-model";
import {
  applyBatterAdditionalStep,
  isPitchBoundPrePlayAdvance,
  removeBatterLastExtraStep,
  simulateSheetRunners,
} from "@/lib/liff/scorebook-runners";
import type {
  ScorebookSheetStructure,
  ScorebookV2AtBat,
} from "@/types/scorebook-v2";

const BASE_META: ScorebookMatchHeaderMeta = {
  matchId: "test-phase-b",
  date: "2026-12-20",
  matchTypeLabel: "公式戦",
  topTeamName: "先攻チーム",
  bottomTeamName: "後攻チーム",
  scheduledInnings: 7,
  topInningScores: [0],
  bottomInningScores: [0],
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

describe("Phase B Tier 2 features", () => {
  it("composes and parses receiving errors, hit trajectories, running HR, ground-rule double, aerial DP, and bunt error/FC", () => {
    const receivingErr = composeFieldingResult({
      resultCode: "error",
      primaryPos: "6",
      errorStyle: "receiving",
      assistTargetPos: "3",
    });
    expect(receivingErr.battedDirection).toBe("6-E3");
    const parsedReceivingErr = parseFieldingMeta(
      "error",
      receivingErr.battedDirection,
      receivingErr.resultLabel
    );
    expect(parsedReceivingErr.primaryPos).toBe("6");
    expect(parsedReceivingErr.assistTargetPos).toBe("3");
    expect(parsedReceivingErr.errorStyle).toBe("receiving");

    const bloop = composeFieldingResult({
      resultCode: "single",
      primaryPos: "9",
      hitZone: "bloop",
    });
    expect(bloop.battedDirection).toBe("T9");
    expect(
      parseFieldingMeta("single", bloop.battedDirection, bloop.resultLabel)
        .hitZone
    ).toBe("bloop");

    const groundHit = composeFieldingResult({
      resultCode: "single",
      primaryPos: "6",
      hitZone: "ground_hit",
    });
    expect(
      parseFieldingMeta(
        "single",
        groundHit.battedDirection,
        groundHit.resultLabel
      ).hitZone
    ).toBe("ground_hit");

    const linerHit = composeFieldingResult({
      resultCode: "single",
      primaryPos: "7",
      hitZone: "liner_hit",
    });
    expect(
      parseFieldingMeta(
        "single",
        linerHit.battedDirection,
        linerHit.resultLabel
      ).hitZone
    ).toBe("liner_hit");

    const flyHit = composeFieldingResult({
      resultCode: "single",
      primaryPos: "8",
      hitZone: "fly_hit",
    });
    expect(
      parseFieldingMeta("single", flyHit.battedDirection, flyHit.resultLabel)
        .hitZone
    ).toBe("fly_hit");

    const runningHr = composeFieldingResult({
      resultCode: "home_run",
      primaryPos: "7",
      hitZone: "gap_lc",
      isRunningHr: true,
    });
    expect(runningHr.battedDirection).toBe("RH7-8");
    const parsedRunningHr = parseFieldingMeta(
      "home_run",
      runningHr.battedDirection,
      runningHr.resultLabel
    );
    expect(parsedRunningHr.isRunningHr).toBe(true);
    expect(parsedRunningHr.hitZone).toBe("gap_lc");

    const groundRuleDouble = composeFieldingResult({
      resultCode: "double",
      primaryPos: "8",
      isGroundRuleDouble: true,
    });
    expect(
      parseFieldingMeta(
        "double",
        groundRuleDouble.battedDirection,
        groundRuleDouble.resultLabel
      ).isGroundRuleDouble
    ).toBe(true);

    const aerialDp = composeFieldingResult({
      resultCode: "double_play",
      primaryPos: "6",
      flyStyle: "liner",
      dpRelay: "6-4",
    });
    expect(aerialDp.resultLabel).toMatch(/直併殺/);
    expect(
      parseFieldingMeta(
        "double_play",
        aerialDp.battedDirection,
        aerialDp.resultLabel
      ).flyStyle
    ).toBe("liner");

    const buntErr = composeFieldingResult({
      resultCode: "error",
      primaryPos: "5",
      errorStyle: "fielding",
      isBunt: true,
    });
    expect(buntErr.resultLabel).toMatch(/バント/);

    const buntFc = composeFieldingResult({
      resultCode: "fc",
      primaryPos: "1",
      assistTargetPos: "5",
      isBunt: true,
    });
    expect(buntFc.resultLabel).toMatch(/バント/);
  });

  it("supports multi-step batter extra advances, removeBatterLastExtraStep, quadrant rendering, and 2-base batter error segment 2 label", () => {
    const structure = makeStructure();
    const baseAb = makeAtBat({
      id: "ab-multi-bat",
      resultCode: "single",
      resultLabel: "右安",
      battedDirection: "9",
      advances: [
        {
          id: "bat-step-1",
          runnerName: "選手1",
          from: "1B",
          to: "2B",
          method: "throw_advance",
          isOut: false,
        },
      ],
    });

    const initialSnaps = simulateSheetRunners([baseAb], structure);
    const initialSnap = initialSnaps.get("ab-multi-bat")!;
    expect(initialSnap.batterSummary.extraExplicitMoves).toHaveLength(1);

    const added = applyBatterAdditionalStep({
      ab: baseAb,
      summary: initialSnap.batterSummary,
      outsBefore: 0,
      basesBefore: initialSnap.basesBefore,
      targetBase: "3B",
      isOut: false,
      method: "error",
      throwChain: "9-E5",
    });
    const twoStepAb: ScorebookV2AtBat = {
      ...baseAb,
      ...added,
    };

    const twoStepSnaps = simulateSheetRunners([twoStepAb], structure);
    const twoStepSnap = twoStepSnaps.get("ab-multi-bat")!;
    expect(twoStepSnap.batterSummary.extraExplicitMoves).toHaveLength(2);
    expect(twoStepSnap.batterSummary.finalBase).toBe("3B");

    const model = compileScorebookSheetModel(structure, [twoStepAb], BASE_META);
    const cell = findCompiledScorebookCell(model, {
      atBatId: "ab-multi-bat",
      inning: 1,
      battingOrder: 1,
      columnIndex: 1,
    });
    expect(cell).toBeTruthy();
    expect(cell!.segments[2]?.method).toBe("throw_advance");
    expect(cell!.segments[2]?.customLabelOverride).not.toBe("");
    expect(cell!.segments[3]?.method).toBe("error");
    expect(cell!.segments[3]?.throwChain).toBe("9-E5");
    expect(cell!.segments[3]?.customLabelOverride).not.toBe("");

    const removed = removeBatterLastExtraStep({
      ab: twoStepAb,
      summary: twoStepSnap.batterSummary,
      outsBefore: 0,
      basesBefore: twoStepSnap.basesBefore,
    });
    expect(removed.advances).toHaveLength(1);
    expect(removed.advances[0]!.to).toBe("2B");

    // 2-base batter error (e.g., E6 -> 2B) should still show label on segment 2
    const twoBaseErrAb = makeAtBat({
      id: "ab-e2",
      resultCode: "error",
      resultLabel: "遊失",
      battedDirection: "E6",
      advances: [
        {
          id: "err-step-2",
          runnerName: "選手1",
          from: "1B",
          to: "2B",
          method: "error",
          isOut: false,
          throwChain: "E6",
        },
      ],
    });
    const errModel = compileScorebookSheetModel(
      structure,
      [twoBaseErrAb],
      BASE_META
    );
    const errCell = findCompiledScorebookCell(errModel, {
      atBatId: "ab-e2",
      inning: 1,
      battingOrder: 1,
      columnIndex: 1,
    });
    expect(errCell).toBeTruthy();
    expect(errCell!.segments[2]?.method).toBe("error");
    expect(errCell!.segments[2]?.customLabelOverride).not.toBe("");
  });

  it("classifies pitch-bound runner errors as pre-play while leaving untimed errors in-play", () => {
    const structure = makeStructure();
    const runnerOn1 = makeAtBat({
      id: "ab-r1",
      columnIndex: 1,
      battingOrder: 1,
      batterName: "選手1",
      resultCode: "single",
      resultLabel: "左安",
      battedDirection: "7",
    });

    const pitchBoundErr = {
      id: "adv-err-p2",
      runnerName: "選手1",
      from: "1B" as const,
      to: "2B" as const,
      method: "error" as const,
      isOut: false,
      pitchNumber: 2,
      throwChain: "2-E4",
    };
    const inPlayErr = {
      id: "adv-err-ip",
      runnerName: "選手1",
      from: "1B" as const,
      to: "2B" as const,
      method: "error" as const,
      isOut: false,
      throwChain: "6-E4",
    };

    expect(isPitchBoundPrePlayAdvance(pitchBoundErr)).toBe(true);
    expect(isPitchBoundPrePlayAdvance(inPlayErr)).toBe(false);

    const abWithPitchBoundErr = makeAtBat({
      id: "ab-r2-pre",
      columnIndex: 1,
      battingOrder: 2,
      batterName: "選手2",
      resultCode: "walk",
      resultLabel: "四球",
      battedDirection: "",
      pitches: ["ball", "ball", "ball", "ball"],
      advances: [pitchBoundErr],
    });
    const snapsPre = simulateSheetRunners(
      [runnerOn1, abWithPitchBoundErr],
      structure
    );
    const prPre = snapsPre.get("ab-r2-pre")!.precedingRunners[0]!;
    expect(prPre.prePlayMoves).toHaveLength(1);
    expect(prPre.prePlayMoves[0]!.id).toBe("adv-err-p2");

    const abWithInPlayErr = makeAtBat({
      id: "ab-r2-ip",
      columnIndex: 1,
      battingOrder: 2,
      batterName: "選手2",
      resultCode: "single",
      resultLabel: "遊安",
      battedDirection: "6",
      advances: [inPlayErr],
    });
    const snapsIp = simulateSheetRunners(
      [runnerOn1, abWithInPlayErr],
      structure
    );
    const prIp = snapsIp.get("ab-r2-ip")!.precedingRunners[0]!;
    expect(prIp.prePlayMoves).toHaveLength(0);
    expect(prIp.inPlayExplicitMoves.some((m) => m.id === "adv-err-ip")).toBe(
      true
    );
  });

  it("creates DP links for strikeout+CS, sac fly DP, sac bunt DP, FC DP, and unassisted groundout DP", () => {
    const structure = makeStructure();
    const cases: Array<{
      name: string;
      secondAb: ScorebookV2AtBat;
    }> = [
      {
        name: "strikeout + caught stealing",
        secondAb: makeAtBat({
          id: "ab-k-cs",
          columnIndex: 1,
          battingOrder: 2,
          batterName: "選手2",
          resultCode: "strikeout",
          resultLabel: "空三振",
          battedDirection: "K",
          outsInPlay: 2,
          endingOuts: 2,
          pitches: ["strike", "strike", "swinging_strike"],
          advances: [
            {
              id: "adv-cs",
              runnerName: "選手1",
              from: "1B",
              to: "2B",
              method: "caught_stealing",
              isOut: true,
              pitchNumber: 3,
              throwChain: "2-6",
            },
          ],
        }),
      },
      {
        name: "sac fly DP",
        secondAb: makeAtBat({
          id: "ab-sf-dp",
          columnIndex: 1,
          battingOrder: 2,
          batterName: "選手2",
          resultCode: "sac_fly",
          resultLabel: "中犠飛",
          battedDirection: "8",
          outsInPlay: 2,
          endingOuts: 2,
          advances: [
            {
              id: "adv-sf-out",
              runnerName: "選手1",
              from: "1B",
              to: "2B",
              method: "out_on_base",
              isOut: true,
              throwChain: "8-6",
            },
          ],
        }),
      },
      {
        name: "sac bunt DP",
        secondAb: makeAtBat({
          id: "ab-sac-dp",
          columnIndex: 1,
          battingOrder: 2,
          batterName: "選手2",
          resultCode: "sac_bunt",
          resultLabel: "投犠打",
          battedDirection: "1-3",
          outsInPlay: 2,
          endingOuts: 2,
          advances: [
            {
              id: "adv-sac-out",
              runnerName: "選手1",
              from: "1B",
              to: "2B",
              method: "out_on_base",
              isOut: true,
              throwChain: "1-6",
            },
          ],
        }),
      },
      {
        name: "FC DP",
        secondAb: makeAtBat({
          id: "ab-fc-dp",
          columnIndex: 1,
          battingOrder: 2,
          batterName: "選手2",
          resultCode: "fc",
          resultLabel: "野選",
          battedDirection: "5-4",
          outsInPlay: 2,
          endingOuts: 2,
          advances: [
            {
              id: "adv-fc-out1",
              runnerName: "選手1",
              from: "1B",
              to: "2B",
              method: "fc",
              isOut: true,
              throwChain: "5-4",
            },
            {
              id: "adv-fc-out2",
              runnerName: "選手2",
              from: "1B",
              to: "2B",
              method: "out_on_base",
              isOut: true,
              throwChain: "4-6",
            },
          ],
        }),
      },
      {
        name: "unassisted groundout DP",
        secondAb: makeAtBat({
          id: "ab-unassisted-dp",
          columnIndex: 1,
          battingOrder: 2,
          batterName: "選手2",
          resultCode: "groundout",
          resultLabel: "一ゴロ",
          battedDirection: "3U",
          outsInPlay: 2,
          endingOuts: 2,
          advances: [
            {
              id: "adv-u-out",
              runnerName: "選手1",
              from: "1B",
              to: "2B",
              method: "out_on_base",
              isOut: true,
              throwChain: "3",
            },
          ],
        }),
      },
    ];

    for (const tc of cases) {
      const r1 = makeAtBat({
        id: "ab-r1",
        columnIndex: 1,
        battingOrder: 1,
        batterName: "選手1",
        resultCode: "single",
        resultLabel: "中安",
        battedDirection: "8",
      });
      const model = compileScorebookSheetModel(
        structure,
        [r1, tc.secondAb],
        BASE_META
      );
      expect(model.doublePlayLinks, tc.name).toHaveLength(1);
      expect(model.doublePlayLinks[0]!.outCellKeys.length, tc.name).toBe(2);
    }
  });

  it("marks walk-off final bottom inning cell with < 3 outs as isInningEndCell = true", () => {
    const structure = makeStructure({
      isTop: false,
      innings: [{ inning: 7, columnCount: 1, runs: 1, hits: 1 }],
      totalRuns: 1,
      totalHits: 1,
    });
    const walkOffAb = makeAtBat({
      id: "ab-walkoff",
      isTop: false,
      inning: 7,
      columnIndex: 1,
      battingOrder: 1,
      batterName: "選手1",
      resultCode: "home_run",
      resultLabel: "本塁打",
      battedDirection: "H8",
      outsInPlay: 0,
      endingOuts: 0,
      runsInPlay: 1,
      rbi: 1,
    });
    const model = compileScorebookSheetModel(structure, [walkOffAb], {
      ...BASE_META,
      isMatchLive: false,
      topInningScores: [0, 0, 0, 0, 0, 0, 0],
      bottomInningScores: [0, 0, 0, 0, 0, 0, 1],
      topTotalRuns: 0,
      bottomTotalRuns: 1,
    });
    const cell = findCompiledScorebookCell(model, {
      atBatId: "ab-walkoff",
      inning: 7,
      battingOrder: 1,
      columnIndex: 1,
    });
    expect(cell).toBeTruthy();
    expect(cell!.isInningEndCell).toBe(true);
  });
});
