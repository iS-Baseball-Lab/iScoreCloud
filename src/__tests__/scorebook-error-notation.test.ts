// filepath: src/__tests__/scorebook-error-notation.test.ts
import { describe, expect, it } from "vitest";
import { extractFieldingCreditsForAtBat } from "@/lib/liff/baseball-official-rules";
import { buildScorebookCellGuide } from "@/lib/liff/scorebook-cell-guide";
import {
  normalizeThrowChainToken,
  parseErrorThrowChainCredits,
} from "@/lib/liff/scorebook-fielding";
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

describe("runner out forceOut vs explicit out_on_base compilation (5-4B vs 5-4TO)", () => {
  const BASE_LETTER_RULES: ScorebookSymbolRules = {
    ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
    forceOutMark: "base_letter_abch",
  };

  function compileWithRunnerOut(method: "fc" | "out_on_base") {
    const structure = makeStructure();
    const ab1: ScorebookV2AtBat = {
      id: "ab-r1",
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
      balls: 0,
      strikes: 0,
      pitches: [],
      advances: [],
      confidence: "high",
    };
    const ab2: ScorebookV2AtBat = {
      id: "ab-r2",
      isTop: true,
      inning: 1,
      columnIndex: 1,
      battingOrder: 5,
      batterName: "小林",
      batterPlayerId: null,
      pitcherName: "諏訪",
      pitcherPlayerId: null,
      resultCode: "fc",
      resultLabel: "三野選",
      battedDirection: "5",
      rbi: 0,
      outsInPlay: 1,
      endingOuts: 3,
      runsInPlay: 0,
      balls: 0,
      strikes: 0,
      pitches: [],
      advances: [
        {
          id: "adv-1",
          runnerName: "瀬尾",
          from: "1B",
          to: "2B",
          method,
          isOut: true,
          throwChain: "5-4",
        },
      ],
      confidence: "high",
    };
    const model = compileScorebookSheetModel(structure, [ab1, ab2], BASE_META);
    const cell = findCompiledScorebookCell(model, {
      atBatId: "ab-r1",
      inning: 1,
      battingOrder: 4,
      columnIndex: 1,
    });
    expect(cell).not.toBeNull();
    const seg2 = cell!.segments[2];
    expect(seg2).not.toBeNull();
    return seg2!;
  }

  it("renders 5-4B when runner out at 2B is force-out (method: fc)", () => {
    const seg2 = compileWithRunnerOut("fc");
    expect(seg2.isForceOut).toBe(true);
    expect(
      formatAdvanceMethodByRules(seg2.method, BASE_LETTER_RULES, undefined, {
        isOut: seg2.status === "out",
        targetBase: 2,
        isForceOut: seg2.isForceOut,
        throwChain: seg2.throwChain,
      })
    ).toBe("5-4B");
  });

  it("renders 5-4TO when runner out at 2B is explicitly set to tag-out (method: out_on_base)", () => {
    const seg2 = compileWithRunnerOut("out_on_base");
    expect(seg2.isForceOut).toBe(false);
    expect(
      formatAdvanceMethodByRules(seg2.method, BASE_LETTER_RULES, undefined, {
        isOut: seg2.status === "out",
        targetBase: 2,
        isForceOut: seg2.isForceOut,
        throwChain: seg2.throwChain,
      })
    ).toBe("5-4TO");
  });
});

describe("runner advance explicit error-position throw chains (6-E4, 6E-4, 6-4E, E4)", () => {
  it("normalizes explicit error-position tokens while preserving legacy stripping", () => {
    expect(normalizeThrowChainToken("6-E4")).toBe("6-E4");
    expect(normalizeThrowChainToken("６－ｅ４")).toBe("6-E4");
    expect(normalizeThrowChainToken("6E-4")).toBe("6E-4");
    expect(normalizeThrowChainToken("6-4E")).toBe("6-4E");
    expect(normalizeThrowChainToken("6-4-E3")).toBe("6-4-E3");
    expect(normalizeThrowChainToken("6-4E-3")).toBe("6-4E-3");
    expect(normalizeThrowChainToken("E4")).toBe("E4");
    expect(normalizeThrowChainToken("8E")).toBe("8");
    expect(normalizeThrowChainToken("8-6TO")).toBe("8-6");
    expect(normalizeThrowChainToken("6-4B")).toBe("6-4");
    expect(normalizeThrowChainToken("OB6")).toBe("6");
  });

  it("parses fielding credits for receiving, throwing, relay, single, plain numeric, and pickoff errors", () => {
    expect(parseErrorThrowChainCredits("6-E4", "error")).toEqual({
      assists: ["6"],
      errors: ["4"],
      isThrowingError: false,
      isReceivingError: true,
    });
    expect(parseErrorThrowChainCredits("6E-4", "error")).toEqual({
      assists: [],
      errors: ["6"],
      isThrowingError: true,
      isReceivingError: false,
    });
    expect(parseErrorThrowChainCredits("6-4-E3", "error")).toEqual({
      assists: ["6", "4"],
      errors: ["3"],
      isThrowingError: false,
      isReceivingError: true,
    });
    expect(parseErrorThrowChainCredits("6-4E-3", "error")).toEqual({
      assists: ["6"],
      errors: ["4"],
      isThrowingError: true,
      isReceivingError: false,
    });
    expect(parseErrorThrowChainCredits("E4", "error")).toEqual({
      assists: [],
      errors: ["4"],
      isThrowingError: false,
      isReceivingError: false,
    });
    expect(parseErrorThrowChainCredits("6-4", "error")).toEqual({
      assists: ["6"],
      errors: ["4"],
      isThrowingError: false,
      isReceivingError: true,
    });
    expect(parseErrorThrowChainCredits("1-3", "pickoff_error")).toEqual({
      assists: [],
      errors: ["1"],
      isThrowingError: true,
      isReceivingError: false,
    });
  });

  it("credits A and E properly in extractFieldingCreditsForAtBat for 6FC + runner error and strikeout + 2-E6", () => {
    const baseFcAtBat: ScorebookV2AtBat = {
      id: "ab-fc-err",
      isTop: true,
      inning: 1,
      columnIndex: 1,
      battingOrder: 2,
      batterName: "打者2",
      batterPlayerId: null,
      pitcherName: "投手1",
      pitcherPlayerId: null,
      resultCode: "fc",
      resultLabel: "遊野選",
      battedDirection: "6",
      rbi: 0,
      outsInPlay: 0,
      endingOuts: 0,
      runsInPlay: 0,
      balls: 0,
      strikes: 0,
      pitches: [],
      advances: [],
      confidence: "high",
    };

    const credits6E4 = extractFieldingCreditsForAtBat({
      ...baseFcAtBat,
      advances: [
        {
          id: "a1",
          runnerName: "走者1",
          from: "1B",
          to: "2B",
          method: "error",
          isOut: false,
          throwChain: "6-E4",
        },
      ],
    });
    expect(credits6E4.assists).toEqual(["6"]);
    expect(credits6E4.errors).toEqual(["4"]);
    expect(credits6E4.teamErrorCount).toBe(1);

    const credits6EThrow = extractFieldingCreditsForAtBat({
      ...baseFcAtBat,
      advances: [
        {
          id: "a1",
          runnerName: "走者1",
          from: "1B",
          to: "2B",
          method: "error",
          isOut: false,
          throwChain: "6E-4",
        },
      ],
    });
    expect(credits6EThrow.assists).toEqual([]);
    expect(credits6EThrow.errors).toEqual(["6"]);
    expect(credits6EThrow.teamErrorCount).toBe(1);

    const creditsPlain64 = extractFieldingCreditsForAtBat({
      ...baseFcAtBat,
      advances: [
        {
          id: "a1",
          runnerName: "走者1",
          from: "1B",
          to: "2B",
          method: "error",
          isOut: false,
          throwChain: "6-4",
        },
      ],
    });
    expect(creditsPlain64.assists).toEqual(["6"]);
    expect(creditsPlain64.errors).toEqual(["4"]);
    expect(creditsPlain64.teamErrorCount).toBe(1);

    const creditsK2E6 = extractFieldingCreditsForAtBat({
      ...baseFcAtBat,
      id: "ab-k-2e6",
      resultCode: "strikeout",
      resultLabel: "空振り三振",
      battedDirection: "",
      outsInPlay: 1,
      endingOuts: 1,
      advances: [
        {
          id: "a1",
          runnerName: "走者1",
          from: "1B",
          to: "2B",
          method: "error",
          isOut: false,
          throwChain: "2-E6",
        },
      ],
    });
    expect(creditsK2E6.putouts).toEqual(["2"]);
    expect(creditsK2E6.assists).toEqual(["2"]);
    expect(creditsK2E6.errors).toEqual(["6"]);
    expect(creditsK2E6.teamErrorCount).toBe(1);
  });

  it("formats 6-E4, 6E-4, and E4 across senior_chart, english, and kanji rules", () => {
    expect(
      formatAdvanceMethodByRules("error", SENIOR_RULES, undefined, {
        throwChain: "6-E4",
      })
    ).toBe("6-E4");
    expect(
      formatAdvanceMethodByRules("error", ENGLISH_RULES, undefined, {
        throwChain: "6-E4",
      })
    ).toBe("6-E4");
    expect(
      formatAdvanceMethodByRules("error", KANJI_RULES, undefined, {
        throwChain: "6-E4",
      })
    ).toBe("6-4失");
    expect(
      formatAdvanceMethodByRules("error", KANJI_RULES, undefined, {
        throwChain: "6E-4",
      })
    ).toBe("6失-4");
    expect(
      formatAdvanceMethodByRules("error", SENIOR_RULES, undefined, {
        throwChain: "E4",
      })
    ).toBe("E4");
    expect(
      formatAdvanceMethodByRules("error", KANJI_RULES, undefined, {
        throwChain: "E4",
      })
    ).toBe("4失");
  });

  it("compiles 6FC + 6-E4 and explains 6-E4 and 6E-4 in cell guide", () => {
    const structure = makeStructure();
    const compileCase = (throwChain: "6-E4" | "6E-4") => {
      const ab1: ScorebookV2AtBat = {
        id: "ab-runner-origin",
        isTop: true,
        inning: 1,
        columnIndex: 1,
        battingOrder: 1,
        batterName: "選手1",
        batterPlayerId: null,
        pitcherName: "相手投手",
        pitcherPlayerId: null,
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
      };
      const ab2: ScorebookV2AtBat = {
        id: "ab-batter-fc",
        isTop: true,
        inning: 1,
        columnIndex: 1,
        battingOrder: 2,
        batterName: "選手2",
        batterPlayerId: null,
        pitcherName: "相手投手",
        pitcherPlayerId: null,
        resultCode: "fc",
        resultLabel: "遊野選",
        battedDirection: "6",
        rbi: 0,
        outsInPlay: 0,
        endingOuts: 0,
        runsInPlay: 0,
        balls: 0,
        strikes: 0,
        pitches: [],
        advances: [
          {
            id: "adv-fc-err",
            runnerName: "選手1",
            from: "1B",
            to: "2B",
            method: "error",
            isOut: false,
            throwChain,
          },
        ],
        confidence: "high",
      };
      const model = compileScorebookSheetModel(structure, [ab1, ab2], BASE_META);
      const runnerCell = findCompiledScorebookCell(model, {
        atBatId: "ab-runner-origin",
        inning: 1,
        battingOrder: 1,
        columnIndex: 1,
      });
      const batterCell = findCompiledScorebookCell(model, {
        atBatId: "ab-batter-fc",
        inning: 1,
        battingOrder: 2,
        columnIndex: 1,
      });
      expect(runnerCell).not.toBeNull();
      expect(batterCell).not.toBeNull();
      return {
        model,
        runnerCell: runnerCell!,
        batterCell: batterCell!,
      };
    };

    const recv = compileCase("6-E4");
    const recvBatterGuide = buildScorebookCellGuide(
      recv.batterCell,
      recv.model,
      SENIOR_RULES
    );
    expect(recvBatterGuide.resultNotationMain).toBe("6FC");
    expect(recv.runnerCell.segments[2]?.throwChain).toBe("6-E4");
    const recvGuide = buildScorebookCellGuide(
      recv.runnerCell,
      recv.model,
      SENIOR_RULES
    );
    expect(
      recvGuide.diamondRows.some(
        (row) =>
          row.symbolText === "6-E4" &&
          row.description.includes("遊(6)の正確な送球を二(4)が捕球ミス") &&
          row.description.includes("遊:捕殺1・二:失策1")
      )
    ).toBe(true);

    const thr = compileCase("6E-4");
    expect(thr.runnerCell.segments[2]?.throwChain).toBe("6E-4");
    const thrGuide = buildScorebookCellGuide(
      thr.runnerCell,
      thr.model,
      SENIOR_RULES
    );
    expect(
      thrGuide.diamondRows.some(
        (row) =>
          row.symbolText === "6E-4" &&
          row.description.includes("遊(6)から二(4)への悪送球") &&
          row.description.includes("遊:失策1・捕殺なし")
      )
    ).toBe(true);
  });
});

