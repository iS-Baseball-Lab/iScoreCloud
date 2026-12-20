// filepath: src/__tests__/scorebook-cell-preview-lookup.test.ts
import { describe, expect, it } from "vitest";
import {
  compileScorebookSheetModel,
  findCompiledScorebookCell,
  type ScorebookMatchHeaderMeta,
} from "@/lib/liff/scorebook-renderer-model";
import type {
  ScorebookSheetStructure,
  ScorebookV2AtBat,
} from "@/types/scorebook-v2";

const BASE_META: ScorebookMatchHeaderMeta = {
  matchId: "test-match",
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

function makeStructure(): ScorebookSheetStructure {
  return {
    isTop: true,
    isMyTeamBatting: true,
    batters: Array.from({ length: 9 }, (_, i) => ({
      battingOrder: i + 1,
      name: `選手${i + 1}`,
      uniformNumber: String(i + 1),
      position: String(i + 1),
      playerId: null,
      substitutions: [],
    })),
    pitchers: [
      {
        id: "p-1",
        order: 1,
        name: "相手投手",
        uniformNumber: "1",
        playerId: null,
        fromInning: 1,
        toInning: 7,
      },
    ],
    innings: [{ inning: 1, columnCount: 2, runs: 0, hits: 1 }],
    totalRuns: 0,
    totalHits: 1,
    totalErrors: 0,
  };
}

function makeAtBat(overrides: Partial<ScorebookV2AtBat> & { id: string; battingOrder: number }): ScorebookV2AtBat {
  return {
    isTop: true,
    inning: 1,
    columnIndex: 1,
    batterName: `選手${overrides.battingOrder}`,
    batterPlayerId: null,
    pitcherName: "相手投手",
    pitcherPlayerId: null,
    resultCode: "single",
    resultLabel: "単打",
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

describe("findCompiledScorebookCell — STEP 3 live clean-copy cell preview lookup", () => {
  it("resolves primary at-bat cell by atBatId including batting-around columnIndex >= 2", () => {
    const structure = makeStructure();
    const atBats: ScorebookV2AtBat[] = [
      makeAtBat({
        id: "ab-1",
        battingOrder: 1,
        columnIndex: 1,
        resultCode: "double",
        resultLabel: "中二塁打",
        battedDirection: "8",
      }),
      makeAtBat({
        id: "ab-1-col2",
        battingOrder: 1,
        columnIndex: 2,
        resultCode: "single",
        resultLabel: "左前安打",
        battedDirection: "7",
      }),
    ];

    const model = compileScorebookSheetModel(structure, atBats, BASE_META);
    const col1Cell = findCompiledScorebookCell(model, {
      atBatId: "ab-1",
      inning: 1,
      battingOrder: 1,
      columnIndex: 1,
    });
    const col2Cell = findCompiledScorebookCell(model, {
      atBatId: "ab-1-col2",
      inning: 1,
      battingOrder: 1,
      columnIndex: 2,
    });

    expect(col1Cell?.atBat?.id).toBe("ab-1");
    expect(col1Cell?.columnIndex).toBe(1);
    expect(col2Cell?.atBat?.id).toBe("ab-1-col2");
    expect(col2Cell?.columnIndex).toBe(2);
  });

  it("falls back to (inning, battingOrder, columnIndex) when atBatId is null (tiebreak runner cell)", () => {
    const structure = makeStructure();
    const atBats: ScorebookV2AtBat[] = [
      makeAtBat({
        id: "ab-tb-batter",
        battingOrder: 3,
        resultCode: "groundout",
        resultLabel: "遊ゴロ",
        battedDirection: "6-3",
        outsInPlay: 1,
        endingOuts: 1,
        advances: [
          {
            id: "adv-tb-2b",
            from: "2B",
            to: "2B",
            method: "tiebreak",
            isOut: false,
            runnerName: "選手1",
          },
        ],
      }),
    ];

    const model = compileScorebookSheetModel(structure, atBats, BASE_META);
    const tbCell = findCompiledScorebookCell(model, {
      atBatId: null,
      inning: 1,
      battingOrder: 1,
      columnIndex: 1,
    });

    expect(tbCell).not.toBeNull();
    expect(tbCell?.isTiebreakRunnerOnly).toBe(true);
    expect(tbCell?.tiebreakStartBase).toBe("2B");
  });

  it("reflects live runner advance update (2B->2B return-to-base out 6-4) in runner cell segment 3", () => {
    const structure = makeStructure();
    const atBats: ScorebookV2AtBat[] = [
      makeAtBat({
        id: "ab-runner",
        battingOrder: 1,
        resultCode: "double",
        resultLabel: "中二塁打",
        battedDirection: "8",
      }),
      makeAtBat({
        id: "ab-liner-dp",
        battingOrder: 2,
        resultCode: "flyout",
        resultLabel: "遊直",
        battedDirection: "6",
        outsInPlay: 2,
        endingOuts: 2,
        advances: [
          {
            id: "adv-2b-out",
            from: "2B",
            to: "2B",
            method: "out_on_base",
            isOut: true,
            throwChain: "6-4",
            runnerName: "選手1",
          },
        ],
      }),
    ];

    const model = compileScorebookSheetModel(structure, atBats, BASE_META);
    const runnerCell = findCompiledScorebookCell(model, {
      atBatId: "ab-runner",
      inning: 1,
      battingOrder: 1,
      columnIndex: 1,
    });

    expect(runnerCell?.segments[3]?.status).toBe("out");
    expect(runnerCell?.segments[3]?.throwChain).toBe("6-4");
  });
});
