// filepath: src/__tests__/scorebook-phase-c-rules.test.ts
import { describe, expect, it } from "vitest";
import {
  evaluateMatchPitcherDecisions,
  extractFieldingCreditsForAtBat,
} from "@/lib/liff/baseball-official-rules";
import {
  compileScorebookSheetModel,
  findCompiledScorebookCell,
  type ScorebookMatchHeaderMeta,
} from "@/lib/liff/scorebook-renderer-model";
import {
  DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
  formatAdvanceMethodByRules,
  formatPositionByRules,
} from "@/lib/liff/scorebook-symbol-rules";
import {
  isRunnerOnlyInningEnd,
  normalizePositionCode,
  validateScorebookSheet,
} from "@/lib/liff/scorebook-validator";
import type {
  ScorebookSheetStructure,
  ScorebookV2AtBat,
} from "@/types/scorebook-v2";

const BASE_META: ScorebookMatchHeaderMeta = {
  matchId: "test-phase-c",
  date: "2026-12-20",
  matchTypeLabel: "公式戦",
  topTeamName: "先攻チーム",
  bottomTeamName: "後攻チーム",
  scheduledInnings: 7,
  topInningScores: [0, 0, 0, 0, 0, 0, 0],
  bottomInningScores: [0, 0, 0, 0, 0, 0, 0],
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
        name: "投手A",
        uniformNumber: "1",
        playerId: "pit-a",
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
    pitcherName: "投手A",
    pitcherPlayerId: "pit-a",
    resultCode: "groundout",
    resultLabel: "遊ゴ",
    battedDirection: "6-3",
    rbi: 0,
    outsInPlay: 1,
    endingOuts: 1,
    runsInPlay: 0,
    balls: 0,
    strikes: 0,
    pitches: ["in_play"],
    advances: [],
    confidence: "high",
    ...overrides,
  };
}

function makeThreeOutInning(
  inning: number,
  pitcherName: string,
  pitcherPlayerId: string,
  startOrder: number
): ScorebookV2AtBat[] {
  return [0, 1, 2].map((offset) => {
    const order = ((startOrder - 1 + offset) % 9) + 1;
    return makeAtBat({
      id: `ab-i${inning}-${offset}`,
      inning,
      columnIndex: 1,
      battingOrder: order,
      batterName: `選手${order}`,
      batterPlayerId: `p-${order}`,
      pitcherName,
      pitcherPlayerId,
      resultCode: "groundout",
      resultLabel: "遊ゴ",
      battedDirection: "6-3",
      outsInPlay: 1,
      endingOuts: offset + 1,
    });
  });
}

describe("Phase C Tier 3 official rules & DH/box-score features", () => {
  it("deduplicates re-entered pitcher rows with discontinuous stintDisplay and enforces Rule 9.19 starter-cannot-save / reliever Hold", () => {
    const structure = makeStructure({
      pitchers: [
        {
          id: "stint-1",
          order: 1,
          name: "投手A",
          uniformNumber: "1",
          playerId: "pit-a",
          fromInning: 1,
          toInning: 2,
        },
        {
          id: "stint-2",
          order: 2,
          name: "投手B",
          uniformNumber: "2",
          playerId: "pit-b",
          fromInning: 3,
          toInning: 4,
        },
        {
          id: "stint-3",
          order: 3,
          name: "投手A",
          uniformNumber: "1",
          playerId: "pit-a",
          fromInning: 5,
          toInning: 6,
        },
      ],
      innings: [1, 2, 3, 4, 5, 6].map((inn) => ({
        inning: inn,
        columnCount: 1,
        runs: 0,
        hits: 0,
      })),
    });

    const atBats = [
      ...makeThreeOutInning(1, "投手A", "pit-a", 1),
      ...makeThreeOutInning(2, "投手A", "pit-a", 4),
      ...makeThreeOutInning(3, "投手B", "pit-b", 7),
      ...makeThreeOutInning(4, "投手B", "pit-b", 1),
      ...makeThreeOutInning(5, "投手A", "pit-a", 4),
      ...makeThreeOutInning(6, "投手A", "pit-a", 7),
    ];

    const model = compileScorebookSheetModel(structure, atBats, {
      ...BASE_META,
      topInningScores: [0, 0, 0, 0, 0, 0],
      bottomInningScores: [2, 0, 0, 0, 0, 0],
      topTotalRuns: 0,
      bottomTotalRuns: 2,
    });

    expect(model.pitcherRows).toHaveLength(2);
    const rowA = model.pitcherRows[0]!;
    const rowB = model.pitcherRows[1]!;
    expect(rowA.name).toBe("投手A");
    expect(rowA.stintDisplay).toBe("1〜2, 5〜6回");
    expect(rowA.outsRecorded).toBe(12);
    expect(rowB.name).toBe("投手B");
    expect(rowB.stintDisplay).toBe("3〜4回");
    expect(rowB.outsRecorded).toBe(6);

    // 投手Aが再登板で締めても先発のためセーブ不可・投手Bはホールド資格あり
    const decEval = evaluateMatchPitcherDecisions({
      isMyTeamBatFirst: false,
      scheduledInnings: 6,
      myFinalScore: 2,
      opponentFinalScore: 0,
      myInningScores: [2, 0, 0, 0, 0, 0],
      opponentInningScores: [0, 0, 0, 0, 0, 0],
      finalPitcherKey: "pit-a",
      pitchers: [
        {
          pitcherKey: "pit-a",
          pitcherName: "投手A",
          order: 1,
          outsRecorded: 12,
          runsAllowed: 0,
          earnedRunsAllowed: 0,
        },
        {
          pitcherKey: "pit-b",
          pitcherName: "投手B",
          order: 2,
          outsRecorded: 6,
          runsAllowed: 0,
          earnedRunsAllowed: 0,
        },
      ],
      defenseInnings: [
        {
          inning: 3,
          scoredRunsInOrder: [],
          pitcherEntrySnapshots: [
            {
              pitcherKey: "pit-b",
              runsScoredInHalfBeforeEntry: 0,
              outsAtEntry: 0,
              inheritedRunnersOnBase: 0,
            },
          ],
        },
      ],
    });
    expect(decEval.byPitcherKey.get("pit-a")?.decision).toBe("win");
    expect(decEval.byPitcherKey.get("pit-b")?.decision).toBe("hold");
  });

  it("tracks IBB (including Rule 9.16(h) mid-at-bat pitcher attribution) and PB across batter, pitcher, and catcher stats", () => {
    const structure = makeStructure({
      pitchers: [
        {
          id: "stint-1",
          order: 1,
          name: "投手A",
          uniformNumber: "1",
          playerId: "pit-a",
          fromInning: 1,
          toInning: 1,
        },
        {
          id: "stint-2",
          order: 2,
          name: "投手B",
          uniformNumber: "2",
          playerId: "pit-b",
          fromInning: 1,
          toInning: 1,
        },
      ],
    });

    const ab1 = makeAtBat({
      id: "ab-r1",
      battingOrder: 1,
      batterName: "選手1",
      batterPlayerId: "p-1",
      resultCode: "single",
      resultLabel: "中安",
      battedDirection: "8",
      outsInPlay: 0,
      endingOuts: 0,
      pitches: ["hit"],
    });
    // 2-0 で投手A→投手B 途中交代後に申告敬遠 → 四球・敬遠とも前任投手Aに帰属（規則 9.16(h)）
    const ab2 = makeAtBat({
      id: "ab-ibb",
      battingOrder: 2,
      batterName: "選手2",
      batterPlayerId: "p-2",
      pitcherName: "投手B",
      pitcherPlayerId: "pit-b",
      resultCode: "intentional_walk",
      resultLabel: "敬遠",
      battedDirection: "IBB",
      outsInPlay: 0,
      endingOuts: 0,
      balls: 4,
      strikes: 0,
      pitches: ["ball", "ball", "ball", "ball"],
      midAtBatPriorPitcher: {
        name: "投手A",
        playerId: "pit-a",
        ballsBeforeChange: 2,
        strikesBeforeChange: 0,
        pitchesThrownInAtBat: 2,
      },
      advances: [
        {
          id: "pb-1",
          runnerName: "選手1",
          from: "1B",
          to: "2B",
          method: "pb",
          isOut: false,
          pitchNumber: 1,
        },
      ],
    });
    // 捕逸振り逃げ（PB もう1個加算）
    const ab3 = makeAtBat({
      id: "ab-dts-pb",
      battingOrder: 3,
      batterName: "選手3",
      batterPlayerId: "p-3",
      pitcherName: "投手B",
      pitcherPlayerId: "pit-b",
      resultCode: "dropped_third_strike",
      resultLabel: "振逃PB",
      battedDirection: "KPB",
      outsInPlay: 0,
      endingOuts: 0,
      strikes: 3,
      pitches: ["strike", "strike", "swinging_strike"],
    });

    const oppStructure = makeStructure({ isTop: false });
    const model = compileScorebookSheetModel(
      structure,
      [ab1, ab2, ab3],
      BASE_META,
      {
        opponentAtBats: [ab2, ab3],
        opponentStructure: oppStructure,
      }
    );

    expect(model.totals.intentionalWalks).toBe(1);
    expect(model.pitcherTotals.intentionalWalks).toBe(1);
    expect(model.pitcherRows[0]!.intentionalWalks).toBe(1);
    expect(model.pitcherRows[1]!.intentionalWalks).toBe(0);
    expect(model.totals.opponentPassedBalls).toBe(2);
    expect(model.pitcherTotals.passedBalls).toBe(2);
    // 守備側捕手（2番・ポジション "2"）に捕逸2個が計上される
    const catcherRow = model.batterRows.find((r) => r.battingOrder === 2)!;
    expect(catcherRow.passedBalls).toBe(2);
  });

  it("populates mid-at-bat PH and pitcher-change visual metadata on CompiledScorebookCell", () => {
    const structure = makeStructure({
      batters: Array.from({ length: 9 }, (_, i) => ({
        battingOrder: i + 1,
        name: `選手${i + 1}`,
        uniformNumber: String(i + 1),
        position: String(i + 1),
        playerId: `p-${i + 1}`,
        substitutions:
          i === 0
            ? [
                {
                  id: "sub-ph",
                  inningEntered: 1,
                  subType: "PH",
                  name: "代打X",
                  uniformNumber: "99",
                  position: "PH",
                  playerId: "p-99",
                },
              ]
            : [],
      })),
    });

    const abPhK = makeAtBat({
      id: "ab-ph-k",
      battingOrder: 1,
      batterName: "代打X",
      batterPlayerId: "p-99",
      resultCode: "strikeout",
      resultLabel: "空三振",
      battedDirection: "K",
      strikes: 3,
      balls: 1,
      pitches: ["ball", "strike", "strike", "swinging_strike"],
      midAtBatPriorBatter: {
        name: "選手1",
        playerId: "p-1",
        ballsBeforeSub: 1,
        strikesBeforeSub: 2,
      },
    });
    const abMidPitchWalk = makeAtBat({
      id: "ab-mid-p-bb",
      battingOrder: 2,
      batterName: "選手2",
      batterPlayerId: "p-2",
      pitcherName: "投手B",
      pitcherPlayerId: "pit-b",
      resultCode: "walk",
      resultLabel: "四球",
      battedDirection: "BB",
      outsInPlay: 0,
      endingOuts: 1,
      balls: 4,
      strikes: 1,
      pitches: ["ball", "strike", "ball", "ball", "ball"],
      midAtBatPriorPitcher: {
        name: "投手A",
        playerId: "pit-a",
        ballsBeforeChange: 2,
        strikesBeforeChange: 1,
        pitchesThrownInAtBat: 3,
      },
    });

    const model = compileScorebookSheetModel(
      structure,
      [abPhK, abMidPitchWalk],
      BASE_META
    );

    const phCell = findCompiledScorebookCell(model, {
      atBatId: "ab-ph-k",
      inning: 1,
      battingOrder: 1,
      columnIndex: 1,
    })!;
    expect(phCell.midAtBatBatterSplitAfterPitch).toBe(3);
    expect(phCell.midAtBatStrikeoutToPriorBatter).toBe(true);

    const pCell = findCompiledScorebookCell(model, {
      atBatId: "ab-mid-p-bb",
      inning: 1,
      battingOrder: 2,
      columnIndex: 1,
    })!;
    expect(pCell.midAtBatPitcherSplitAfterPitch).toBe(3);
    expect(pCell.midAtBatWalkToPriorPitcher).toBe(true);
  });

  it("supports Ohtani rule (1/D / P/DH) formatting, fielding credits, and warns on Rule 5.11 DH abolition", () => {
    expect(normalizePositionCode("P/DH")).toBe("1/D");
    expect(normalizePositionCode("投/D")).toBe("1/D");

    expect(
      formatPositionByRules("1/D", {
        ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
        positionLabel: "number",
      })
    ).toBe("1/D");
    expect(
      formatPositionByRules("1/D", {
        ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
        positionLabel: "kanji",
      })
    ).toBe("投D");
    expect(
      formatPositionByRules("1/D", {
        ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
        positionLabel: "english",
      })
    ).toBe("P/DH");

    // 1/D 選手は守備成績上 "1" (投手) の刺殺・補殺を受け取る
    const ohtaniStructure = makeStructure({
      batters: Array.from({ length: 9 }, (_, i) => ({
        battingOrder: i + 1,
        name: `選手${i + 1}`,
        uniformNumber: String(i + 1),
        position: i === 0 ? "1/D" : String(i + 1),
        playerId: `p-${i + 1}`,
        substitutions: [],
      })),
    });
    const comebacker = makeAtBat({
      id: "ab-p-assist",
      pitcherName: "選手1",
      pitcherPlayerId: "p-1",
      resultCode: "groundout",
      resultLabel: "投ゴ",
      battedDirection: "1-3",
    });
    const modelOhtani = compileScorebookSheetModel(
      ohtaniStructure,
      [comebacker],
      BASE_META,
      { opponentAtBats: [comebacker], opponentStructure: ohtaniStructure }
    );
    expect(modelOhtani.batterRows[0]!.assists).toBe(1);

    // 10枠目投手 + 1〜9番のDHが守備位置(7=左)へ入り、投手が1〜9番に入っていない → 規則5.11警告
    const dhAbolishedStructure = makeStructure({
      batters: [
        ...Array.from({ length: 9 }, (_, i) => ({
          battingOrder: i + 1,
          name: `選手${i + 1}`,
          uniformNumber: String(i + 1),
          position: i === 3 ? "D" : String(i + 1),
          playerId: `p-${i + 1}`,
          substitutions:
            i === 3
              ? [
                  {
                    id: "sub-dh-lf",
                    inningEntered: 5,
                    subType: "DEF" as const,
                    name: "選手4",
                    uniformNumber: "4",
                    position: "7",
                    playerId: "p-4",
                  },
                ]
              : [],
        })),
        {
          battingOrder: 10,
          name: "専任投手",
          uniformNumber: "18",
          position: "1",
          playerId: "pit-dh-10",
          nonBatting: true,
          substitutions: [],
        },
      ],
    });
    const issues = validateScorebookSheet(
      [makeAtBat({ id: "ab-dh-1", outsInPlay: 3, endingOuts: 3 })],
      dhAbolishedStructure,
      true
    );
    expect(
      issues.some((iss) => iss.id.startsWith("dh-abolition-check-"))
    ).toBe(true);
  });

  it("handles Rule 5.09(b)(9) passing_out notation, unassisted putout, and isRunnerOnlyInningEnd", () => {
    expect(
      formatAdvanceMethodByRules(
        "passing_out",
        {
          ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
          advanceError: "english",
        },
        undefined,
        { isOut: true }
      )
    ).toBe("PASS");
    expect(
      formatAdvanceMethodByRules(
        "passing_out",
        {
          ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
          advanceError: "kanji",
        },
        undefined,
        { isOut: true, throwChain: "3" }
      )
    ).toBe("3追越");

    const passAb = makeAtBat({
      id: "ab-pass",
      resultCode: "other",
      resultLabel: "追い越しアウト",
      outsInPlay: 1,
      endingOuts: 3,
      advances: [
        {
          id: "adv-pass",
          runnerName: "選手1",
          from: "1B",
          to: "2B",
          method: "passing_out",
          isOut: true,
          throwChain: "6-3",
        },
      ],
    });
    const credits = extractFieldingCreditsForAtBat(passAb);
    expect(credits.putouts).toEqual(["3"]);
    expect(credits.assists).toEqual([]);
    expect(isRunnerOnlyInningEnd(passAb)).toBe(true);
  });

  it("warns on Rule 9.06(f)/(g) walk-off hit base-cap violation but skips ground-rule double and HR", () => {
    const structure = makeStructure({
      isTop: false,
      innings: [{ inning: 7, columnCount: 1, runs: 1, hits: 1 }],
      totalRuns: 1,
      totalHits: 1,
    });

    const walkOffDoubleFrom3B = makeAtBat({
      id: "ab-wo-2b",
      isTop: false,
      inning: 7,
      resultCode: "double",
      resultLabel: "右二",
      battedDirection: "9",
      outsInPlay: 0,
      endingOuts: 0,
      runsInPlay: 1,
      advances: [
        {
          id: "wo-r3",
          runnerName: "選手9",
          from: "3B",
          to: "HP",
          method: "hit",
          isOut: false,
        },
      ],
    });
    const issues2b = validateScorebookSheet(
      [walkOffDoubleFrom3B],
      structure,
      false
    );
    expect(issues2b.some((i) => i.id === "walkoff-hit-cap-ab-wo-2b")).toBe(
      true
    );

    const walkOffGrd = {
      ...walkOffDoubleFrom3B,
      id: "ab-wo-grd",
      resultLabel: "エンタイトル2B",
    };
    const issuesGrd = validateScorebookSheet([walkOffGrd], structure, false);
    expect(issuesGrd.some((i) => i.id.startsWith("walkoff-hit-cap-"))).toBe(
      false
    );

    const walkOffHr = {
      ...walkOffDoubleFrom3B,
      id: "ab-wo-hr",
      resultCode: "home_run" as const,
      resultLabel: "本塁打",
      battedDirection: "H8",
    };
    const issuesHr = validateScorebookSheet([walkOffHr], structure, false);
    expect(issuesHr.some((i) => i.id.startsWith("walkoff-hit-cap-"))).toBe(
      false
    );
  });
});
