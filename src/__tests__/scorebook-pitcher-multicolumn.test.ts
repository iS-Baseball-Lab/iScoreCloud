// filepath: src/__tests__/scorebook-pitcher-multicolumn.test.ts
import { describe, expect, it } from "vitest";
import {
  buildPitcherEntryTimingChoices,
  encodePitcherEntryTimingValue,
  parsePitcherEntryTimingValue,
} from "@/lib/liff/scorebook-inning-plan";
import {
  resolveActiveMatchupFromStructure,
  syncSheetAtBatsWithStructure,
} from "@/lib/liff/scorebook-validator";
import type {
  ScorebookSheetStructure,
  ScorebookV2AtBat,
} from "@/types/scorebook-v2";

function makeStructure(
  overrides: Partial<ScorebookSheetStructure> = {}
): ScorebookSheetStructure {
  return {
    isTop: false,
    isMyTeamBatting: true,
    batters: [
      { battingOrder: 1, name: "吉村", uniformNumber: "1", position: "8", playerId: "b1", substitutions: [] },
      { battingOrder: 2, name: "山田", uniformNumber: "2", position: "4", playerId: "b2", substitutions: [] },
      { battingOrder: 3, name: "岩満", uniformNumber: "3", position: "6", playerId: "b3", substitutions: [] },
      { battingOrder: 4, name: "瀬尾", uniformNumber: "4", position: "5", playerId: "b4", substitutions: [] },
      { battingOrder: 5, name: "小林", uniformNumber: "5", position: "3", playerId: "b5", substitutions: [] },
      { battingOrder: 6, name: "吉原", uniformNumber: "6", position: "7", playerId: "b6", substitutions: [] },
      { battingOrder: 7, name: "高村", uniformNumber: "7", position: "9", playerId: "b7", substitutions: [] },
      { battingOrder: 8, name: "青山", uniformNumber: "8", position: "2", playerId: "b8", substitutions: [] },
      { battingOrder: 9, name: "今井", uniformNumber: "9", position: "1", playerId: "b9", substitutions: [] },
    ],
    pitchers: [
      {
        id: "p1",
        order: 1,
        name: "先発投手",
        uniformNumber: "1",
        playerId: "pit-1",
        fromInning: 1,
        toInning: 6,
      },
      {
        id: "p2",
        order: 2,
        name: "二番手投手",
        uniformNumber: "11",
        playerId: "pit-2",
        fromInning: 6,
        fromBatterOrder: 1,
        fromColumnIndex: 2,
        toInning: 6,
      },
    ],
    innings: [{ inning: 6, columnCount: 2, runs: 5, hits: 6 }],
    totalRuns: 5,
    totalHits: 6,
    totalErrors: 0,
    ...overrides,
  };
}

function makeAtBat(overrides: Partial<ScorebookV2AtBat>): ScorebookV2AtBat {
  return {
    id: overrides.id || crypto.randomUUID(),
    inning: 6,
    isTop: false,
    columnIndex: 1,
    battingOrder: 1,
    batterName: "吉村",
    batterPlayerId: "b1",
    pitcherName: "先発投手",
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

describe("multi-column inning pitcher entry timing support", () => {
  it("encodes and parses column:order values with legacy fallback", () => {
    expect(encodePitcherEntryTimingValue(null, null)).toBe("");
    expect(encodePitcherEntryTimingValue(0, 2)).toBe("");
    expect(encodePitcherEntryTimingValue(4, 1)).toBe("1:4");
    expect(encodePitcherEntryTimingValue(1, 2)).toBe("2:1");
    expect(encodePitcherEntryTimingValue(6, null)).toBe("1:6");

    expect(parsePitcherEntryTimingValue("")).toEqual({
      fromBatterOrder: null,
      fromColumnIndex: null,
    });
    expect(parsePitcherEntryTimingValue("2:1")).toEqual({
      fromBatterOrder: 1,
      fromColumnIndex: 2,
    });
    expect(parsePitcherEntryTimingValue("5")).toEqual({
      fromBatterOrder: 5,
      fromColumnIndex: 1,
    });
  });

  it("lists both column 1 and column 2 batters chronologically in Step 3 and distinguishes repeated batting orders", () => {
    const structure = makeStructure();
    // 6回裏: 1列目 4番〜9番, 2列目 1番〜6番 (計12人・打者一巡)
    const names = ["吉村", "山田", "岩満", "瀬尾", "小林", "吉原", "高村", "青山", "今井"];
    const seq: Array<{ col: number; order: number }> = [
      { col: 1, order: 4 },
      { col: 1, order: 5 },
      { col: 1, order: 6 },
      { col: 1, order: 7 },
      { col: 1, order: 8 },
      { col: 1, order: 9 },
      { col: 2, order: 1 },
      { col: 2, order: 2 },
      { col: 2, order: 3 },
      { col: 2, order: 4 },
      { col: 2, order: 5 },
      { col: 2, order: 6 },
    ];
    const atBats = seq.map((s, idx) =>
      makeAtBat({
        id: `ab-${idx}`,
        columnIndex: s.col,
        battingOrder: s.order,
        batterName: names[s.order - 1],
        batterPlayerId: `b${s.order}`,
        outsInPlay: idx >= 9 ? 1 : 0,
      })
    );

    const choices = buildPitcherEntryTimingChoices({
      structure,
      inning: 6,
      atBats,
      currentFromBatterOrder: 1,
      currentFromColumnIndex: 2,
    });

    expect(choices.isMultiColumn).toBe(true);
    expect(choices.totalColumns).toBe(2);
    expect(choices.value).toBe("2:1");

    const values = choices.options.map((o) => o.value);
    // index 0 (1:4) is represented by "", subsequent batters through 2:6 are all present
    expect(values).toEqual([
      "",
      "1:5",
      "1:6",
      "1:7",
      "1:8",
      "1:9",
      "2:1",
      "2:2",
      "2:3",
      "2:4",
      "2:5",
      "2:6",
    ]);

    const secondCycle4 = choices.options.find((o) => o.value === "2:4");
    expect(secondCycle4?.label).toBe("途中:2列目 4番〜");
    expect(secondCycle4?.sublabel).toContain("2巡目");
    expect(secondCycle4?.sublabel).toContain("瀬尾");

    // Legacy fromColumnIndex: null resolves to column 2 when 1番 only appears in column 2
    const legacyChoices = buildPitcherEntryTimingChoices({
      structure,
      inning: 6,
      atBats,
      currentFromBatterOrder: 1,
      currentFromColumnIndex: null,
    });
    expect(legacyChoices.value).toBe("2:1");
  });

  it("expands plannedSlots and un-planned multi-column innings in Step 2", () => {
    const plannedStruct = makeStructure({
      innings: [
        {
          inning: 6,
          columnCount: 2,
          runs: 4,
          hits: 5,
          leadOffOrder: 5,
          batterCount: 12,
          wrapStyle: "bottom_wrap",
        },
      ],
    });
    const plannedChoices = buildPitcherEntryTimingChoices({
      structure: plannedStruct,
      inning: 6,
      currentFromBatterOrder: 1,
      currentFromColumnIndex: null,
    });
    expect(plannedChoices.isMultiColumn).toBe(true);
    expect(plannedChoices.value).toBe("2:1");
    expect(plannedChoices.options.some((o) => o.value === "1:9")).toBe(true);
    expect(plannedChoices.options.some((o) => o.value === "2:1")).toBe(true);
    expect(plannedChoices.options.some((o) => o.value === "2:7")).toBe(true);
    expect(plannedChoices.options.some((o) => o.value === "2:8")).toBe(false);

    // Without batterCount (un-planned), expands 1列目 1..9 and 2列目 1..9
    const unplannedStruct = makeStructure({
      innings: [{ inning: 6, columnCount: 2, runs: 0, hits: 0 }],
    });
    const unplannedChoices = buildPitcherEntryTimingChoices({
      structure: unplannedStruct,
      inning: 6,
      currentFromBatterOrder: 4,
      currentFromColumnIndex: 2,
    });
    expect(unplannedChoices.value).toBe("2:4");
    expect(unplannedChoices.options).toHaveLength(1 + 9 * 2);
    expect(unplannedChoices.options.some((o) => o.value === "1:4")).toBe(true);
    expect(unplannedChoices.options.some((o) => o.value === "2:4")).toBe(true);
  });

  it("syncs 3 pitchers across a 2-column inning and resolves bottom_wrap column 2 order accurately", () => {
    const structure = makeStructure({
      pitchers: [
        {
          id: "p1",
          order: 1,
          name: "先発投手",
          uniformNumber: "1",
          playerId: "pit-1",
          fromInning: 1,
          toInning: 6,
        },
        {
          id: "p2",
          order: 2,
          name: "二番手投手",
          uniformNumber: "11",
          playerId: "pit-2",
          fromInning: 6,
          fromBatterOrder: 1,
          fromColumnIndex: 2,
          toInning: 6,
        },
        {
          id: "p3",
          order: 3,
          name: "三番手投手",
          uniformNumber: "18",
          playerId: "pit-3",
          fromInning: 6,
          fromBatterOrder: 4,
          fromColumnIndex: 2,
          toInning: 6,
        },
      ],
      innings: [
        {
          inning: 6,
          columnCount: 2,
          runs: 6,
          hits: 7,
          leadOffOrder: 5,
          wrapStyle: "bottom_wrap",
        },
      ],
    });

    const seq: Array<{ col: number; order: number }> = [
      { col: 1, order: 5 },
      { col: 1, order: 6 },
      { col: 1, order: 7 },
      { col: 1, order: 8 },
      { col: 1, order: 9 },
      { col: 2, order: 1 },
      { col: 2, order: 2 },
      { col: 2, order: 3 },
      { col: 2, order: 4 },
      { col: 2, order: 5 },
      { col: 2, order: 6 },
    ];
    const atBats = seq.map((s, idx) =>
      makeAtBat({
        id: `ab-s-${idx}`,
        columnIndex: s.col,
        battingOrder: s.order,
      })
    );

    const synced = syncSheetAtBatsWithStructure(atBats, structure);
    // Column 1 (5..9) -> 先発投手
    for (let i = 0; i < 5; i++) {
      expect(synced[i].pitcherName).toBe("先発投手");
    }
    // Column 2 (1..3) -> 二番手投手
    for (let i = 5; i < 8; i++) {
      expect(synced[i].pitcherName).toBe("二番手投手");
    }
    // Column 2 (4..6) -> 三番手投手
    for (let i = 8; i < 11; i++) {
      expect(synced[i].pitcherName).toBe("三番手投手");
    }

    // resolveActiveMatchupFromStructure on bottom_wrap column 2:
    // leadOff is 5 in col 1, so in col 2 order 1 -> 2 -> 3 -> 4 -> 5 -> 6.
    // Batter 5 in col 2 MUST face 三番手投手 (entered at col 2, order 4), NOT 先発 or 二番手!
    expect(
      resolveActiveMatchupFromStructure(structure, 6, 3, undefined, 2, 5).pitcherName
    ).toBe("二番手投手");
    expect(
      resolveActiveMatchupFromStructure(structure, 6, 4, undefined, 2, 5).pitcherName
    ).toBe("三番手投手");
    expect(
      resolveActiveMatchupFromStructure(structure, 6, 5, undefined, 2, 5).pitcherName
    ).toBe("三番手投手");
  });
});
