// filepath: src/__tests__/scorebook-runner-outs-sync.test.ts
import { describe, expect, it } from "vitest";
import {
  evaluateHalfInningEarnedRunDetails,
  mapSnapshotAdvancesToPitchingEvents,
} from "@/lib/liff/baseball-official-rules";
import {
  materializeSheetRunnerAdvances,
  pruneStaleSheetRunnerAdvances,
} from "@/lib/liff/scorebook-runners";
import {
  applyRecoveredMissingAtBats,
  reconcileSheetExcessOutsDeterministically,
  validateScorebookSheet,
} from "@/lib/liff/scorebook-validator";
import type {
  ScorebookSheetStructure,
  ScorebookV2AtBat,
} from "@/types/scorebook-v2";

function makeBottomStructure(): ScorebookSheetStructure {
  return {
    isTop: false,
    isMyTeamBatting: false,
    batters: [
      { battingOrder: 1, name: "打者1", uniformNumber: "1", position: "8", playerId: "b1", substitutions: [] },
      { battingOrder: 2, name: "打者2", uniformNumber: "2", position: "4", playerId: "b2", substitutions: [] },
      { battingOrder: 3, name: "打者3", uniformNumber: "3", position: "6", playerId: "b3", substitutions: [] },
      { battingOrder: 4, name: "瀬尾", uniformNumber: "4", position: "5", playerId: "b4", substitutions: [] },
      { battingOrder: 5, name: "小林", uniformNumber: "5", position: "3", playerId: "b5", substitutions: [] },
      { battingOrder: 6, name: "吉原", uniformNumber: "6", position: "7", playerId: "b6", substitutions: [] },
      { battingOrder: 7, name: "高村", uniformNumber: "7", position: "9", playerId: "b7", substitutions: [] },
      { battingOrder: 8, name: "青山", uniformNumber: "8", position: "2", playerId: "b8", substitutions: [] },
      { battingOrder: 9, name: "打者9", uniformNumber: "9", position: "1", playerId: "b9", substitutions: [] },
    ],
    pitchers: [
      {
        id: "stint-1",
        order: 1,
        name: "諏訪 琉生斗",
        uniformNumber: "18",
        playerId: "pit-1",
        fromInning: 1,
        toInning: 7,
      },
    ],
    innings: [{ inning: 3, columnCount: 1, runs: 1, hits: 3 }],
    totalRuns: 1,
    totalHits: 3,
    totalErrors: 1,
  };
}

function makeAtBat(overrides: Partial<ScorebookV2AtBat>): ScorebookV2AtBat {
  return {
    id: overrides.id || crypto.randomUUID(),
    inning: 3,
    isTop: false,
    columnIndex: 1,
    battingOrder: 1,
    batterName: "打者",
    batterPlayerId: null,
    pitcherName: "諏訪 琉生斗",
    pitcherPlayerId: "pit-1",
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
    ...overrides,
  };
}

/** スクリーンショット再現: 3回裏 3番凡退(1死) -> 4.瀬尾/5.小林/6.吉原 満塁(advances空) -> 7.高村 6E-2(4.瀬尾生還, 5.小林本塁死) -> 8.青山 ニゴロ二封(7.高村2塁封殺=3死チェンジ) */
function makeScreenshotInning(takamuraOutsInPlay: number): ScorebookV2AtBat[] {
  return [
    makeAtBat({
      id: "ab-3",
      battingOrder: 3,
      batterName: "打者3",
      resultCode: "flyout",
      resultLabel: "中飛",
      battedDirection: "8",
      outsInPlay: 1,
      endingOuts: 1,
      pitches: ["in_play"],
      advances: [],
    }),
    makeAtBat({
      id: "ab-4",
      battingOrder: 4,
      batterName: "瀬尾",
      resultCode: "single",
      resultLabel: "左安打",
      battedDirection: "7",
      outsInPlay: 0,
      endingOuts: 1,
      advances: [],
    }),
    makeAtBat({
      id: "ab-5",
      battingOrder: 5,
      batterName: "小林",
      resultCode: "single",
      resultLabel: "中安打",
      battedDirection: "8",
      outsInPlay: 0,
      endingOuts: 1,
      advances: [],
    }),
    makeAtBat({
      id: "ab-6",
      battingOrder: 6,
      batterName: "吉原",
      resultCode: "single",
      resultLabel: "右安打",
      battedDirection: "9",
      outsInPlay: 0,
      endingOuts: 1,
      advances: [],
    }),
    makeAtBat({
      id: "ab-7",
      battingOrder: 7,
      batterName: "高村",
      resultCode: "error",
      resultLabel: "遊悪送球 (6E-2)",
      battedDirection: "6E-2",
      outsInPlay: takamuraOutsInPlay,
      runsInPlay: 1,
      endingOuts: 1 + takamuraOutsInPlay,
      pitches: ["swinging_strike", "swinging_strike", "in_play"],
      advances: [
        {
          id: "adv-4-hp",
          runnerName: "瀬尾",
          from: "3B",
          to: "HP",
          method: "error",
          isOut: false,
        },
        {
          id: "adv-5-hp-out",
          runnerName: "小林",
          from: "2B",
          to: "HP",
          method: "out_on_base",
          isOut: true,
        },
        {
          id: "adv-6-2b",
          runnerName: "吉原",
          from: "1B",
          to: "2B",
          method: "error",
          isOut: false,
        },
      ],
    }),
    makeAtBat({
      id: "ab-8",
      battingOrder: 8,
      batterName: "青山",
      resultCode: "groundout",
      resultLabel: "ニゴロ二封",
      battedDirection: "4-6",
      outsInPlay: 1,
      endingOuts: 3,
      pitches: ["ball", "swinging_strike", "foul", "in_play"],
      advances: [
        {
          id: "adv-6-3b",
          runnerName: "吉原",
          from: "2B",
          to: "3B",
          method: "hit",
          isOut: false,
        },
        {
          id: "adv-7-2b-out",
          runnerName: "高村",
          from: "1B",
          to: "2B",
          method: "fc",
          isOut: true,
        },
      ],
    }),
  ];
}

describe("scorebook runner outs consistency & false outs-under warning fix", () => {
  it("preserves and repairs 7.高村.outsInPlay === 1 across reconcile, prune, materialize, and validate", () => {
    const structure = makeBottomStructure();

    // Case A: starting from valid outsInPlay: 1 (must NOT be wiped to 0)
    const validRaw = makeScreenshotInning(1);
    const reconciledValid = reconcileSheetExcessOutsDeterministically(
      validRaw,
      structure
    );
    expect(reconciledValid.atBats.find((a) => a.id === "ab-7")?.outsInPlay).toBe(1);
    expect(reconciledValid.atBats.find((a) => a.id === "ab-7")?.advances.some((x) => x.isOut)).toBe(true);

    // Case B: starting from stale outsInPlay: 0 (reconcile must repair to 1)
    const staleRaw = makeScreenshotInning(0);
    const reconciledStale = reconcileSheetExcessOutsDeterministically(
      staleRaw,
      structure
    );
    expect(reconciledStale.atBats.find((a) => a.id === "ab-7")?.outsInPlay).toBe(1);
    expect(reconciledStale.atBats.find((a) => a.id === "ab-8")?.endingOuts).toBe(3);

    // validateScorebookSheet emits zero out warnings BOTH after reconciliation AND on stale raw input
    const outIssuesAfterReconcile = validateScorebookSheet(
      reconciledStale.atBats,
      structure,
      false
    ).filter((i) => i.category === "outs");
    expect(outIssuesAfterReconcile).toHaveLength(0);

    const outIssuesOnStaleRaw = validateScorebookSheet(
      staleRaw,
      structure,
      false
    ).filter((i) => i.category === "outs");
    expect(outIssuesOnStaleRaw).toHaveLength(0);

    // pruneStaleSheetRunnerAdvances repairs stale outsInPlay: 0 -> 1
    const pruned = pruneStaleSheetRunnerAdvances(staleRaw, structure);
    expect(pruned.changed).toBe(true);
    expect(pruned.atBats.find((a) => a.id === "ab-7")?.outsInPlay).toBe(1);

    // materializeSheetRunnerAdvances repairs stale outsInPlay: 0 -> 1 and endingOuts
    const materialized = materializeSheetRunnerAdvances(staleRaw, structure);
    expect(materialized.find((a) => a.id === "ab-7")?.outsInPlay).toBe(1);
    expect(materialized.find((a) => a.id === "ab-7")?.endingOuts).toBe(2);
    expect(materialized.find((a) => a.id === "ab-8")?.endingOuts).toBe(3);
  });

  it("preserves outsInPlay === 1 when 1B runner steals 2B pre-play and is thrown out 2B->3B on a single", () => {
    const structure = makeBottomStructure();
    const atBats: ScorebookV2AtBat[] = [
      makeAtBat({
        id: "st-1",
        battingOrder: 1,
        batterName: "打者1",
        resultCode: "single",
        resultLabel: "安打",
        battedDirection: "8",
        outsInPlay: 0,
        endingOuts: 0,
      }),
      makeAtBat({
        id: "st-2",
        battingOrder: 2,
        batterName: "打者2",
        resultCode: "single",
        resultLabel: "右安打",
        battedDirection: "9",
        outsInPlay: 1,
        endingOuts: 1,
        advances: [
          {
            id: "adv-steal",
            runnerName: "打者1",
            from: "1B",
            to: "2B",
            method: "steal",
            isOut: false,
            pitchNumber: 1,
          },
          {
            id: "adv-3b-out",
            runnerName: "打者1",
            from: "2B",
            to: "3B",
            method: "out_on_base",
            isOut: true,
          },
        ],
      }),
    ];

    const reconciled = reconcileSheetExcessOutsDeterministically(
      atBats,
      structure
    );
    const ab2 = reconciled.atBats.find((a) => a.id === "st-2");
    expect(ab2?.outsInPlay).toBe(1);
    expect(ab2?.advances.some((x) => x.isOut && x.from === "2B")).toBe(true);
  });

  it("does not strip outsInPlay from an error play with explicit runner out during excess-out recovery rebalance", () => {
    const atBats: ScorebookV2AtBat[] = [
      makeAtBat({
        id: "rec-1",
        battingOrder: 1,
        batterName: "打者1",
        resultCode: "groundout",
        resultLabel: "遊ゴロ",
        battedDirection: "6-3",
        outsInPlay: 1,
        endingOuts: 1,
      }),
      makeAtBat({
        id: "rec-2",
        battingOrder: 2,
        batterName: "打者2",
        resultCode: "error",
        resultLabel: "遊悪送球",
        battedDirection: "6E-3",
        outsInPlay: 1,
        endingOuts: 2,
        advances: [
          {
            id: "adv-rec-out",
            runnerName: "走者",
            from: "2B",
            to: "HP",
            method: "out_on_base",
            isOut: true,
          },
        ],
      }),
      makeAtBat({
        id: "rec-3",
        battingOrder: 3,
        batterName: "打者3",
        resultCode: "other",
        resultLabel: "途中",
        battedDirection: "",
        outsInPlay: 1,
        endingOuts: 3,
      }),
    ];

    const recovered = applyRecoveredMissingAtBats(
      atBats,
      [
        {
          gapId: "gap-1",
          atBat: makeAtBat({
            id: "rec-4",
            battingOrder: 4,
            batterName: "打者4",
            resultCode: "flyout",
            resultLabel: "左飛",
            battedDirection: "7",
            outsInPlay: 1,
            endingOuts: 3,
          }),
        },
      ],
      [
        {
          gapId: "gap-1",
          battingOrder: 4,
          batterName: "打者4",
          kind: "intra_inning",
          targetInning: 3,
          insertAfterAtBatId: "rec-3",
          candidates: [],
          contextHint: "test",
        },
      ]
    );

    expect(recovered.find((a) => a.id === "rec-2")?.outsInPlay).toBe(1);
    expect(recovered.find((a) => a.id === "rec-3")?.outsInPlay).toBe(0);
    expect(recovered.reduce((s, a) => s + a.outsInPlay, 0)).toBe(3);
  });

  it("still emits outs-under for genuine 2-out innings and outs-over/outs-extra for 4-out innings", () => {
    const structure = makeBottomStructure();

    // Genuine 2-out top inning
    const twoOutTop: ScorebookV2AtBat[] = [
      makeAtBat({
        id: "t-1",
        isTop: true,
        battingOrder: 1,
        resultCode: "groundout",
        resultLabel: "二ゴロ",
        battedDirection: "4-3",
        outsInPlay: 1,
        endingOuts: 1,
      }),
      makeAtBat({
        id: "t-2",
        isTop: true,
        battingOrder: 2,
        resultCode: "flyout",
        resultLabel: "中飛",
        battedDirection: "8",
        outsInPlay: 1,
        endingOuts: 2,
      }),
    ];
    const topStruct = { ...structure, isTop: true, innings: [{ inning: 3, columnCount: 1, runs: 0, hits: 0 }] };
    const underIssues = validateScorebookSheet(twoOutTop, topStruct, true);
    expect(underIssues.some((i) => i.id.startsWith("outs-under-"))).toBe(true);

    // Genuine 4-out inning (should emit outs-over and outs-extra)
    const fourOutTop: ScorebookV2AtBat[] = [
      makeAtBat({
        id: "o-1",
        isTop: true,
        battingOrder: 1,
        resultCode: "groundout",
        resultLabel: "遊ゴロ",
        battedDirection: "6-3",
        outsInPlay: 1,
        endingOuts: 1,
      }),
      makeAtBat({
        id: "o-2",
        isTop: true,
        battingOrder: 2,
        resultCode: "double_play",
        resultLabel: "併殺打",
        battedDirection: "6-4-3",
        outsInPlay: 2,
        endingOuts: 3,
      }),
      makeAtBat({
        id: "o-3",
        isTop: true,
        battingOrder: 3,
        resultCode: "strikeout",
        resultLabel: "三振",
        battedDirection: "K",
        outsInPlay: 1,
        endingOuts: 3,
        pitches: ["strike", "strike", "strike"],
      }),
    ];
    const overIssues = validateScorebookSheet(fourOutTop, topStruct, true);
    expect(overIssues.some((i) => i.id.startsWith("outs-over-"))).toBe(true);
    expect(overIssues.some((i) => i.id.startsWith("outs-extra-"))).toBe(true);
  });

  it("credits 3 pitcher outs in evaluateHalfInningEarnedRunDetails even when legacy snapAb.outsInPlay is 0 on error runner-out", () => {
    const staleRaw = makeScreenshotInning(0);
    const plays = staleRaw.map((ab) => ({
      atBatId: ab.id,
      pitcherKey: "pit-1",
      rawResult: ab.resultLabel,
      runsInPlay: ab.runsInPlay,
      snapAb: {
        resultCode: ab.resultCode,
        battedDirection: ab.battedDirection,
        resultLabel: ab.resultLabel,
        outsInPlay: ab.outsInPlay,
        runsInPlay: ab.runsInPlay,
        advances: ab.advances,
        batterName: ab.batterName,
        battingOrder: ab.battingOrder,
      },
      advances: mapSnapshotAdvancesToPitchingEvents(ab.advances, ab.batterName),
    }));

    const details = evaluateHalfInningEarnedRunDetails(plays);
    expect(details.pitcherCharges.get("pit-1")?.outs).toBe(3);
  });
});
