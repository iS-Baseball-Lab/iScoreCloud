// filepath: src/__tests__/scorebook-error-notation.test.ts
import { describe, expect, it } from "vitest";
import { buildScorebookCellGuide } from "@/lib/liff/scorebook-cell-guide";
import {
  compileScorebookSheetModel,
  findCompiledScorebookCell,
  type ScorebookMatchHeaderMeta,
} from "@/lib/liff/scorebook-renderer-model";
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
  matchId: "test-error-notation",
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
    innings: [{ inning: 1, columnCount: 1, runs: 0, hits: 0 }],
    totalRuns: 0,
    totalHits: 0,
    totalErrors: 0,
  };
}

function makeErrorAtBat(
  overrides: Partial<ScorebookV2AtBat> = {}
): ScorebookV2AtBat {
  return {
    id: "ab-err-1",
    isTop: true,
    inning: 1,
    columnIndex: 1,
    battingOrder: 4,
    batterName: "瀬尾",
    batterPlayerId: null,
    pitcherName: "諏訪",
    pitcherPlayerId: null,
    resultCode: "error",
    resultLabel: "三悪送球 (5E-3)",
    battedDirection: "5E-3",
    rbi: 0,
    outsInPlay: 0,
    endingOuts: 2,
    runsInPlay: 0,
    balls: 3,
    strikes: 2,
    pitches: [],
    advances: [],
    confidence: "high",
    ...overrides,
  };
}

const SENIOR_RULES: ScorebookSymbolRules = {
  ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
  advanceError: "senior_chart",
};

const ENGLISH_RULES: ScorebookSymbolRules = {
  ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
  advanceError: "english",
};

const KANJI_RULES: ScorebookSymbolRules = {
  ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
  advanceError: "kanji",
};

describe("error notation formatting (5E-3 vs 5-3E vs 5-E3 vs E5)", () => {
  it("preserves throwing error with target base (5E-3, E5-3, 6-4E-3)", () => {
    expect(
      formatAtBatPlayNotation(
        makeErrorAtBat({ battedDirection: "5E-3", resultLabel: "三悪送球 (5E-3)" }),
        SENIOR_RULES
      ).mainText
    ).toBe("5E-3");
    expect(
      formatAtBatPlayNotation(
        makeErrorAtBat({ battedDirection: "5E-3", resultLabel: "三悪送球 (5E-3)" }),
        ENGLISH_RULES
      ).mainText
    ).toBe("5E-3");
    expect(
      formatAtBatPlayNotation(
        makeErrorAtBat({ battedDirection: "5E-3", resultLabel: "三悪送球 (5E-3)" }),
        KANJI_RULES
      ).mainText
    ).toBe("5失-3");
    expect(
      formatAtBatPlayNotation(
        makeErrorAtBat({ battedDirection: "E5-3", resultLabel: "三悪送球" }),
        SENIOR_RULES
      ).mainText
    ).toBe("5E-3");
    expect(
      formatAtBatPlayNotation(
        makeErrorAtBat({ battedDirection: "6-4E-3", resultLabel: "二悪送球" }),
        SENIOR_RULES
      ).mainText
    ).toBe("6-4E-3");
    expect(
      formatAtBatPlayNotation(
        makeErrorAtBat({ battedDirection: "5-3", resultLabel: "三悪送球" }),
        SENIOR_RULES
      ).mainText
    ).toBe("5E-3");
  });

  it("preserves catching and receiving errors (5-3E, 5-E3, E5, 5E)", () => {
    expect(
      formatAtBatPlayNotation(
        makeErrorAtBat({ battedDirection: "5-3E", resultLabel: "一捕球失策" }),
        SENIOR_RULES
      ).mainText
    ).toBe("5-3E");
    expect(
      formatAtBatPlayNotation(
        makeErrorAtBat({ battedDirection: "5-E3", resultLabel: "一捕球失策" }),
        SENIOR_RULES
      ).mainText
    ).toBe("5-E3");
    expect(
      formatAtBatPlayNotation(
        makeErrorAtBat({ battedDirection: "5-E3", resultLabel: "一捕球失策" }),
        KANJI_RULES
      ).mainText
    ).toBe("5-3失");
    expect(
      formatAtBatPlayNotation(
        makeErrorAtBat({ battedDirection: "E5", resultLabel: "三捕球失策" }),
        SENIOR_RULES
      ).mainText
    ).toBe("E5");
    expect(
      formatAtBatPlayNotation(
        makeErrorAtBat({ battedDirection: "5E", resultLabel: "三悪送球" }),
        SENIOR_RULES
      ).mainText
    ).toBe("5E");
  });

  it("does not double-append E in formatAdvanceMethodByRules when throwChain already contains E", () => {
    expect(
      formatAdvanceMethodByRules("error", SENIOR_RULES, undefined, {
        throwChain: "5E-3",
      })
    ).toBe("5E-3");
    expect(
      formatAdvanceMethodByRules("error", KANJI_RULES, undefined, {
        throwChain: "5E-3",
      })
    ).toBe("5失-3");
    expect(
      formatAdvanceMethodByRules("error", SENIOR_RULES, undefined, {
        throwChain: "5-E3",
      })
    ).toBe("5-E3");
    expect(
      formatAdvanceMethodByRules("error", SENIOR_RULES, undefined, {
        throwChain: "6",
      })
    ).toBe("6E");
  });

  it("explains 5E-3 as a throwing error without showing the receiving-error assist reason box", () => {
    const structure = makeStructure();
    const throwingAb = makeErrorAtBat({
      id: "ab-5e3",
      battedDirection: "5E-3",
      resultLabel: "三悪送球 (5E-3)",
    });
    const model5e3 = compileScorebookSheetModel(structure, [throwingAb], BASE_META);
    const cell5e3 = findCompiledScorebookCell(model5e3, {
      atBatId: "ab-5e3",
      inning: 1,
      battingOrder: 4,
      columnIndex: 1,
    });
    expect(cell5e3).not.toBeNull();
    const guide5e3 = buildScorebookCellGuide(cell5e3!, model5e3, SENIOR_RULES);

    expect(guide5e3.resultNotationMain).toBe("5E-3");
    expect(
      guide5e3.resultRows.some(
        (r) => r.badge === "5E-3" && r.title.includes("悪送球エラー")
      )
    ).toBe(true);
    expect(
      guide5e3.resultRows.some((r) =>
        r.ruleReasonBox?.headerLabel?.includes("捕殺")
      )
    ).toBe(false);

    const receivingAb = makeErrorAtBat({
      id: "ab-5-e3",
      battedDirection: "5-E3",
      resultLabel: "一捕球失策 (5-E3)",
    });
    const model5e3Recv = compileScorebookSheetModel(structure, [receivingAb], BASE_META);
    const cell5e3Recv = findCompiledScorebookCell(model5e3Recv, {
      atBatId: "ab-5-e3",
      inning: 1,
      battingOrder: 4,
      columnIndex: 1,
    });
    expect(cell5e3Recv).not.toBeNull();
    const guide5e3Recv = buildScorebookCellGuide(
      cell5e3Recv!,
      model5e3Recv,
      SENIOR_RULES
    );

    expect(guide5e3Recv.resultNotationMain).toBe("5-E3");
    expect(
      guide5e3Recv.resultRows.some((r) =>
        r.ruleReasonBox?.headerLabel?.includes("捕殺")
      )
    ).toBe(true);
  });
});
