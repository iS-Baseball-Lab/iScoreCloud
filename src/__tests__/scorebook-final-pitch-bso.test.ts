// filepath: src/__tests__/scorebook-final-pitch-bso.test.ts
import { describe, expect, it } from "vitest";
import { buildScorebookCellGuide } from "@/lib/liff/scorebook-cell-guide";
import {
  compileScorebookSheetModel,
  findCompiledScorebookCell,
  type ScorebookMatchHeaderMeta,
} from "@/lib/liff/scorebook-renderer-model";
import {
  DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
  resolveOmittedFinalBsoPitchIndex,
  sanitizeScorebookSymbolRules,
  summarizeSymbolRulesBadges,
} from "@/lib/liff/scorebook-symbol-rules";
import type {
  CanonicalPitchResult,
  ScorebookSheetStructure,
  ScorebookV2AtBat,
} from "@/types/scorebook-v2";

const BASE_META: ScorebookMatchHeaderMeta = {
  matchId: "test-final-pitch-bso",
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

function makeAtBat(
  overrides: Partial<ScorebookV2AtBat> & { id: string; battingOrder: number }
): ScorebookV2AtBat {
  return {
    isTop: true,
    inning: 1,
    columnIndex: 1,
    batterName: `選手${overrides.battingOrder}`,
    batterPlayerId: null,
    pitcherName: "相手投手",
    pitcherPlayerId: null,
    resultCode: "strikeout",
    resultLabel: "空振り三振",
    battedDirection: "",
    rbi: 0,
    outsInPlay: 1,
    endingOuts: 1,
    runsInPlay: 0,
    balls: 3,
    strikes: 2,
    pitches: [],
    advances: [],
    confidence: "high",
    ...overrides,
  };
}

describe("finalPitchBso — left BSO column deciding-pitch omission rule", () => {
  it("defaults safely to show_all and sanitizes valid/invalid values", () => {
    expect(sanitizeScorebookSymbolRules({}).finalPitchBso).toBe("show_all");
    expect(
      sanitizeScorebookSymbolRules({ finalPitchBso: "invalid_value" })
        .finalPitchBso
    ).toBe("show_all");
    expect(
      sanitizeScorebookSymbolRules({ finalPitchBso: "omit_strikeout_walk" })
        .finalPitchBso
    ).toBe("omit_strikeout_walk");
    expect(
      sanitizeScorebookSymbolRules({ finalPitchBso: "omit_strikeout_only" })
        .finalPitchBso
    ).toBe("omit_strikeout_only");
  });

  it("omits the 7th pitch (3rd strike) on the user's 7-pitch swinging strikeout while keeping show_all intact", () => {
    const sevenPitchSo: CanonicalPitchResult[] = [
      "foul",
      "swinging_strike",
      "foul",
      "ball",
      "ball",
      "ball",
      "swinging_strike",
    ];

    expect(
      resolveOmittedFinalBsoPitchIndex(sevenPitchSo, "strikeout", {
        finalPitchBso: "show_all",
      })
    ).toBe(-1);
    expect(
      resolveOmittedFinalBsoPitchIndex(sevenPitchSo, "strikeout", {
        finalPitchBso: "omit_strikeout_walk",
      })
    ).toBe(6);
    expect(
      resolveOmittedFinalBsoPitchIndex(sevenPitchSo, "strikeout", {
        finalPitchBso: "omit_strikeout_only",
      })
    ).toBe(6);
  });

  it("handles called strikeout, dropped third strike, 3-bunt failure, and trailing pickoff events", () => {
    expect(
      resolveOmittedFinalBsoPitchIndex(
        ["strike", "ball", "strike", "strike"],
        "strikeout",
        { finalPitchBso: "omit_strikeout_only" }
      )
    ).toBe(3);

    expect(
      resolveOmittedFinalBsoPitchIndex(
        ["strike", "swinging_strike", "swinging_strike"],
        "dropped_third_strike_out",
        { finalPitchBso: "omit_strikeout_walk" }
      )
    ).toBe(2);

    expect(
      resolveOmittedFinalBsoPitchIndex(
        ["strike", "foul", "swinging_strike"],
        "dropped_third_strike",
        { finalPitchBso: "omit_strikeout_walk" }
      )
    ).toBe(2);

    expect(
      resolveOmittedFinalBsoPitchIndex(
        ["strike", "foul", "bunt_foul"],
        "strikeout",
        { finalPitchBso: "omit_strikeout_walk" }
      )
    ).toBe(2);

    // 末尾に牽制球が付いていても最後の正式投球を正確に特定する
    expect(
      resolveOmittedFinalBsoPitchIndex(
        ["strike", "strike", "swinging_strike", "pickoff_1b"],
        "strikeout",
        { finalPitchBso: "omit_strikeout_walk" }
      )
    ).toBe(2);
  });

  it("distinguishes walk omission between omit_strikeout_walk and omit_strikeout_only", () => {
    const walkPitches: CanonicalPitchResult[] = [
      "ball",
      "strike",
      "ball",
      "ball",
      "ball",
    ];

    expect(
      resolveOmittedFinalBsoPitchIndex(walkPitches, "walk", {
        finalPitchBso: "show_all",
      })
    ).toBe(-1);
    expect(
      resolveOmittedFinalBsoPitchIndex(walkPitches, "walk", {
        finalPitchBso: "omit_strikeout_only",
      })
    ).toBe(-1);
    expect(
      resolveOmittedFinalBsoPitchIndex(walkPitches, "walk", {
        finalPitchBso: "omit_strikeout_walk",
      })
    ).toBe(4);

    // 申告敬遠などで0球の場合は -1
    expect(
      resolveOmittedFinalBsoPitchIndex([], "intentional_walk", {
        finalPitchBso: "omit_strikeout_walk",
      })
    ).toBe(-1);
  });

  it("does not omit incomplete pitch arrays or non-strikeout/non-walk results", () => {
    // 2ストライク分しか登録されていない三振では誤って2球目を隠さない
    expect(
      resolveOmittedFinalBsoPitchIndex(["strike", "swinging_strike"], "strikeout", {
        finalPitchBso: "omit_strikeout_walk",
      })
    ).toBe(-1);

    // 3ボール分しか登録されていない四球では誤って3球目を隠さない
    expect(
      resolveOmittedFinalBsoPitchIndex(["ball", "ball", "ball"], "walk", {
        finalPitchBso: "omit_strikeout_walk",
      })
    ).toBe(-1);

    // インプレー結果では省略しない
    expect(
      resolveOmittedFinalBsoPitchIndex(["ball", "strike", "foul"], "single", {
        finalPitchBso: "omit_strikeout_walk",
      })
    ).toBe(-1);
    expect(
      resolveOmittedFinalBsoPitchIndex(
        ["ball", "ball", "ball", "ball"],
        "groundout",
        { finalPitchBso: "omit_strikeout_walk" }
      )
    ).toBe(-1);
  });

  it("preserves full official pitch count in buildScorebookCellGuide while marking the 7th pitch omitted", () => {
    const structure = makeStructure();
    const atBat = makeAtBat({
      id: "ab-so-7",
      battingOrder: 1,
      pitches: [
        "foul",
        "swinging_strike",
        "foul",
        "ball",
        "ball",
        "ball",
        "swinging_strike",
      ],
    });
    const model = compileScorebookSheetModel(structure, [atBat], BASE_META);
    const cell = findCompiledScorebookCell(model, {
      atBatId: "ab-so-7",
      inning: 1,
      battingOrder: 1,
      columnIndex: 1,
    });
    expect(cell).not.toBeNull();

    const rules = {
      ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
      finalPitchBso: "omit_strikeout_walk" as const,
    };
    const guide = buildScorebookCellGuide(cell!, model, rules);

    expect(guide.pitchSummaryBadge).toBe("全7球（3B-2S）");
    expect(guide.pitches).toHaveLength(7);
    expect(guide.pitches[5].isNoBsoMarkEvent).toBe(false);
    expect(guide.pitches[6].isNoBsoMarkEvent).toBe(true);
    expect(guide.pitches[6].symbolHint).toBe("省略");
    expect(guide.pitches[6].title).toContain("左BSO欄は省略");
    expect(guide.pitches[6].pitchNumber).toBe(7);

    // 元の投球配列は非破壊で全7球残っている
    expect(atBat.pitches).toHaveLength(7);
  });

  it("emits summary badges only when omission is enabled", () => {
    expect(
      summarizeSymbolRulesBadges({
        ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
        finalPitchBso: "show_all",
      })
    ).not.toContain("三振・四球最終球省略");

    expect(
      summarizeSymbolRulesBadges({
        ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
        finalPitchBso: "omit_strikeout_walk",
      })
    ).toContain("三振・四球最終球省略");

    expect(
      summarizeSymbolRulesBadges({
        ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
        finalPitchBso: "omit_strikeout_only",
      })
    ).toContain("三振最終球省略");
  });
});
