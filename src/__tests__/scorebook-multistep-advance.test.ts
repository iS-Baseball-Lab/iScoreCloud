// filepath: src/__tests__/scorebook-multistep-advance.test.ts
import { describe, expect, it } from "vitest";
import {
  compileScorebookSheetModel,
  findCompiledScorebookCell,
  type ScorebookMatchHeaderMeta,
} from "@/lib/liff/scorebook-renderer-model";
import {
  applyPrecedingRunnerAdditionalStep,
  applyPrecedingRunnerSelection,
  removePrecedingRunnerLastStep,
  materializeSheetRunnerAdvances,
  simulateSheetRunners,
} from "@/lib/liff/scorebook-runners";
import {
  DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
  formatAdvanceMethodByRules,
  sanitizeScorebookSymbolRules,
  summarizeSymbolRulesBadges,
  type ScorebookSymbolRules,
} from "@/lib/liff/scorebook-symbol-rules";
import type {
  ScorebookSheetStructure,
  ScorebookV2AtBat,
} from "@/types/scorebook-v2";

const BASE_META: ScorebookMatchHeaderMeta = {
  matchId: "test-multistep-advance",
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

const SENIOR_RULES: ScorebookSymbolRules = {
  ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
  advanceError: "senior_chart",
  drivingOrderMark: "paren",
  forceOutMark: "base_letter_abch",
};

function makeStructure(): ScorebookSheetStructure {
  return {
    isTop: false,
    isMyTeamBatting: true,
    batters: Array.from({ length: 9 }, (_, i) => ({
      battingOrder: i + 1,
      name:
        i + 1 === 9
          ? "今井"
          : i + 1 === 2
          ? "山田"
          : i + 1 === 3
          ? "岩満"
          : `選手${i + 1}`,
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
    innings: [{ inning: 3, columnCount: 1, runs: 2, hits: 2 }],
    totalRuns: 2,
    totalHits: 2,
    totalErrors: 0,
  };
}

function makeBaseAtBats(): ScorebookV2AtBat[] {
  return [
    {
      id: "ab-9",
      isTop: false,
      inning: 3,
      columnIndex: 1,
      battingOrder: 9,
      batterName: "今井",
      batterPlayerId: null,
      pitcherName: "相手投手",
      pitcherPlayerId: null,
      resultCode: "triple",
      resultLabel: "左三塁打",
      battedDirection: "7",
      rbi: 0,
      outsInPlay: 0,
      endingOuts: 0,
      runsInPlay: 0,
      balls: 0,
      strikes: 0,
      pitches: [],
      advances: [],
      confidence: "high",
    },
    {
      id: "ab-2",
      isTop: false,
      inning: 3,
      columnIndex: 1,
      battingOrder: 2,
      batterName: "山田",
      batterPlayerId: null,
      pitcherName: "相手投手",
      pitcherPlayerId: null,
      resultCode: "single",
      resultLabel: "中安打",
      battedDirection: "8",
      rbi: 0,
      outsInPlay: 0,
      endingOuts: 0,
      runsInPlay: 0,
      balls: 0,
      strikes: 0,
      pitches: [],
      advances: [{ id: "adv-hold-9", runnerName: "今井", from: "3B", to: "3B", method: "other", isOut: false }],
      confidence: "high",
    },
    {
      id: "ab-3",
      isTop: false,
      inning: 3,
      columnIndex: 1,
      battingOrder: 3,
      batterName: "岩満",
      batterPlayerId: null,
      pitcherName: "相手投手",
      pitcherPlayerId: null,
      resultCode: "single",
      resultLabel: "三内野安打",
      battedDirection: "5",
      rbi: 1,
      outsInPlay: 0,
      endingOuts: 0,
      runsInPlay: 1,
      balls: 2,
      strikes: 0,
      pitches: ["ball", "ball", "hit"],
      advances: [
        {
          id: "adv-9-hp",
          runnerName: "今井",
          from: "3B",
          to: "HP",
          method: "hit",
          isOut: false,
        },
        {
          id: "adv-2-2b",
          runnerName: "山田",
          from: "1B",
          to: "2B",
          method: "hit",
          isOut: false,
        },
      ],
      confidence: "high",
    },
  ];
}

describe("multi-step in-play runner advances (e.g. 1B->2B hit (3) + 2B->HP error 3E)", () => {
  it("renders separate quadrant symbols ((3) top-right and 3E bottom-left) while keeping runs=2, rbi=1", () => {
    const structure = makeStructure();
    const initial = makeBaseAtBats();
    const snapBefore = simulateSheetRunners(initial, structure).get("ab-3")!;
    const yamadaSummary = snapBefore.precedingRunners.find(
      (pr) => pr.runner.name === "山田"
    )!;
    expect(yamadaSummary).toBeDefined();
    expect(yamadaSummary.finalBase).toBe("2B");

    // 2番 山田に2段階目（2塁→本塁: 一塁悪送球 3E）を追加
    const added = applyPrecedingRunnerAdditionalStep({
      ab: initial[2]!,
      summary: yamadaSummary,
      allSummaries: snapBefore.precedingRunners,
      nextBase: "HP",
      isOut: false,
      method: "error",
      throwChain: "3",
      outsBefore: snapBefore.outsBefore,
      basesBefore: snapBefore.basesBefore,
    });

    expect(added.runsInPlay).toBe(2);
    expect(added.rbi).toBe(1);

    // 打者3番 岩満の悪送球による3塁進塁も同時に記録した状態（ユーザーの実際のプレー）
    const updated = initial.map((ab) =>
      ab.id === "ab-3"
        ? {
            ...ab,
            advances: [
              ...added.advances,
              {
                id: "adv-3-3b",
                runnerName: "岩満",
                from: "BAT" as const,
                to: "3B" as const,
                method: "error" as const,
                isOut: false,
                throwChain: "3",
              },
            ],
            outsInPlay: added.outsInPlay,
            runsInPlay: added.runsInPlay,
            rbi: added.rbi,
          }
        : ab
    );

    const snapsAfter = simulateSheetRunners(updated, structure);
    const snap3 = snapsAfter.get("ab-3")!;
    const yamadaAfter = snap3.precedingRunners.find(
      (pr) => pr.runner.name === "山田"
    )!;
    expect(yamadaAfter.inPlayExplicitMoves).toHaveLength(2);
    expect(yamadaAfter.finalBase).toBe("HP");

    // materializeSheetRunnerAdvances でも2段階を潰さず保持する
    const sanitized = materializeSheetRunnerAdvances(updated, structure);
    const sanitizedAb3 = sanitized.find((a) => a.id === "ab-3")!;
    const yamadaRows = sanitizedAb3.advances.filter(
      (a) => a.runnerName === "山田"
    );
    expect(yamadaRows).toHaveLength(2);

    // 清書モデル上で seg2=(3), seg3=空白通過, seg4=3E に描き分けられる
    const model = compileScorebookSheetModel(structure, updated, BASE_META);
    const yamadaCell = findCompiledScorebookCell(model, {
      atBatId: "ab-2",
      inning: 3,
      battingOrder: 2,
      columnIndex: 1,
    })!;
    expect(yamadaCell.segments[2]).not.toBeNull();
    expect(yamadaCell.segments[4]).not.toBeNull();
    expect(yamadaCell.runScored).toBe(true);
    expect(yamadaCell.isUnearnedRun).toBe(true);

    expect(
      formatAdvanceMethodByRules(
        yamadaCell.segments[2]!.method,
        SENIOR_RULES,
        yamadaCell.segments[2]!.drivingBatterOrder,
        { targetBase: 2 }
      )
    ).toBe("(3)");
    expect(yamadaCell.segments[3]?.customLabelOverride).toBe("");
    expect(
      formatAdvanceMethodByRules(
        yamadaCell.segments[4]!.method,
        SENIOR_RULES,
        yamadaCell.segments[4]!.drivingBatterOrder,
        {
          targetBase: 4,
          throwChain: yamadaCell.segments[4]!.throwChain,
        }
      )
    ).toBe("3E");
  });

  it("renders 2-step safe + out advance (1B->2B hit (3) + 2B->3B 8-5TO)", () => {
    const structure = makeStructure();
    const initial = makeBaseAtBats();
    const snapBefore = simulateSheetRunners(initial, structure).get("ab-3")!;
    const yamadaSummary = snapBefore.precedingRunners.find(
      (pr) => pr.runner.name === "山田"
    )!;

    const added = applyPrecedingRunnerAdditionalStep({
      ab: initial[2]!,
      summary: yamadaSummary,
      allSummaries: snapBefore.precedingRunners,
      nextBase: "3B",
      isOut: true,
      method: "out_on_base",
      throwChain: "8-5",
      outsBefore: snapBefore.outsBefore,
      basesBefore: snapBefore.basesBefore,
    });

    const updated = initial.map((ab) =>
      ab.id === "ab-3"
        ? {
            ...ab,
            advances: added.advances,
            outsInPlay: added.outsInPlay,
            runsInPlay: added.runsInPlay,
            rbi: added.rbi,
          }
        : ab
    );

    const model = compileScorebookSheetModel(structure, updated, BASE_META);
    const yamadaCell = findCompiledScorebookCell(model, {
      atBatId: "ab-2",
      inning: 3,
      battingOrder: 2,
      columnIndex: 1,
    })!;

    expect(
      formatAdvanceMethodByRules(
        yamadaCell.segments[2]!.method,
        SENIOR_RULES,
        yamadaCell.segments[2]!.drivingBatterOrder,
        { targetBase: 2 }
      )
    ).toBe("(3)");
    expect(yamadaCell.segments[3]?.status).toBe("out");
    expect(
      formatAdvanceMethodByRules(
        yamadaCell.segments[3]!.method,
        SENIOR_RULES,
        yamadaCell.segments[3]!.drivingBatterOrder,
        {
          isOut: true,
          targetBase: 3,
          isForceOut: yamadaCell.segments[3]!.isForceOut,
          throwChain: yamadaCell.segments[3]!.throwChain,
        }
      )
    ).toBe("8-5TO");
  });

  it("removes last step cleanly and clears both steps when switching back to 1-step outcome", () => {
    const structure = makeStructure();
    const initial = makeBaseAtBats();
    const snap1 = simulateSheetRunners(initial, structure).get("ab-3")!;
    const yamada1 = snap1.precedingRunners.find(
      (pr) => pr.runner.name === "山田"
    )!;

    const added = applyPrecedingRunnerAdditionalStep({
      ab: initial[2]!,
      summary: yamada1,
      allSummaries: snap1.precedingRunners,
      nextBase: "HP",
      isOut: false,
      method: "error",
      throwChain: "3",
      outsBefore: snap1.outsBefore,
      basesBefore: snap1.basesBefore,
    });

    const withTwoSteps = initial.map((ab) =>
      ab.id === "ab-3"
        ? {
            ...ab,
            advances: added.advances,
            outsInPlay: added.outsInPlay,
            runsInPlay: added.runsInPlay,
            rbi: added.rbi,
          }
        : ab
    );

    const snap2 = simulateSheetRunners(withTwoSteps, structure).get("ab-3")!;
    const yamada2 = snap2.precedingRunners.find(
      (pr) => pr.runner.name === "山田"
    )!;
    expect(yamada2.inPlayExplicitMoves).toHaveLength(2);

    // 2段階目だけ削除 → 2塁・得点1・打点1に戻る
    const removed = removePrecedingRunnerLastStep({
      ab: withTwoSteps[2]!,
      summary: yamada2,
      outsBefore: snap2.outsBefore,
      basesBefore: snap2.basesBefore,
    });
    expect(removed.runsInPlay).toBe(1);
    expect(removed.rbi).toBe(1);
    expect(
      removed.advances.filter((a) => a.runnerName === "山田")
    ).toHaveLength(1);

    // 1段階選択で上書き → 2段階両方クリアされ1行に置換される
    const overwritten = applyPrecedingRunnerSelection({
      ab: withTwoSteps[2]!,
      summary: yamada2,
      allSummaries: snap2.precedingRunners,
      targetBase: "3B",
      isOut: false,
      preferredMethod: "hit",
      outsBefore: snap2.outsBefore,
      basesBefore: snap2.basesBefore,
    });
    const yamadaAfterOverwrite = overwritten.advances.filter(
      (a) => a.runnerName === "山田"
    );
    expect(yamadaAfterOverwrite).toHaveLength(1);
    expect(yamadaAfterOverwrite[0]?.to).toBe("3B");
    expect(yamadaAfterOverwrite[0]?.method).toBe("hit");
  });
});

describe("passThroughMark — intermediate pass-through base arrow (↖/↙) rule", () => {
  it("defaults safely to blank and emits badge only when arrow is enabled", () => {
    expect(sanitizeScorebookSymbolRules({}).passThroughMark).toBe("blank");
    expect(
      sanitizeScorebookSymbolRules({ passThroughMark: "invalid" })
        .passThroughMark
    ).toBe("blank");
    expect(
      sanitizeScorebookSymbolRules({ passThroughMark: "arrow" }).passThroughMark
    ).toBe("arrow");

    expect(
      summarizeSymbolRulesBadges({
        ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
        passThroughMark: "blank",
      })
    ).not.toContain("通過塁矢印↖↙");
    expect(
      summarizeSymbolRulesBadges({
        ...DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES,
        passThroughMark: "arrow",
      })
    ).toContain("通過塁矢印↖↙");
  });

  it("flags isPassThrough only on intermediate non-hit segments (seg 2/3) and never on batter hits", () => {
    const structure = makeStructure();
    const initial = makeBaseAtBats();
    const snap = simulateSheetRunners(initial, structure).get("ab-3")!;
    const yamada = snap.precedingRunners.find(
      (pr) => pr.runner.name === "山田"
    )!;
    const added = applyPrecedingRunnerAdditionalStep({
      ab: initial[2]!,
      summary: yamada,
      allSummaries: snap.precedingRunners,
      nextBase: "HP",
      isOut: false,
      method: "error",
      throwChain: "3",
      outsBefore: snap.outsBefore,
      basesBefore: snap.basesBefore,
    });
    const updated = initial.map((ab) =>
      ab.id === "ab-3"
        ? {
            ...ab,
            advances: [
              ...added.advances,
              {
                id: "adv-3-3b",
                runnerName: "岩満",
                from: "BAT" as const,
                to: "3B" as const,
                method: "error" as const,
                isOut: false,
                throwChain: "3",
              },
            ],
            runsInPlay: added.runsInPlay,
            rbi: added.rbi,
          }
        : ab
    );

    const model = compileScorebookSheetModel(structure, updated, BASE_META);

    // 2番 山田: seg2=1B->2B(hit), seg3=2B->3B(通過), seg4=3B->HP(3E)
    const yamadaCell = findCompiledScorebookCell(model, {
      atBatId: "ab-2",
      inning: 3,
      battingOrder: 2,
      columnIndex: 1,
    })!;
    expect(yamadaCell.segments[2]?.isPassThrough).toBeUndefined();
    expect(yamadaCell.segments[3]?.isPassThrough).toBe(true);
    expect(yamadaCell.segments[4]?.isPassThrough).toBeUndefined();

    // 3番 岩満: BAT->1B(内野安打), 1B->2B(通過), 2B->3B(3E)
    const iwamitsuCell = findCompiledScorebookCell(model, {
      atBatId: "ab-3",
      inning: 3,
      battingOrder: 3,
      columnIndex: 1,
    })!;
    expect(iwamitsuCell.segments[1]?.isPassThrough).toBeUndefined();
    expect(iwamitsuCell.segments[2]?.isPassThrough).toBe(true);
    expect(iwamitsuCell.segments[3]?.isPassThrough).toBeUndefined();

    // 9番 今井: 自身の三塁打（isBatterHit: true）は通過矢印の対象外
    const imaiCell = findCompiledScorebookCell(model, {
      atBatId: "ab-9",
      inning: 3,
      battingOrder: 9,
      columnIndex: 1,
    })!;
    expect(imaiCell.segments[1]?.isPassThrough).toBeUndefined();
    expect(imaiCell.segments[2]?.isPassThrough).toBeUndefined();
    expect(imaiCell.segments[3]?.isPassThrough).toBeUndefined();
  });
});
