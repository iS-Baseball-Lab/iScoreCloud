// filepath: src/__tests__/baseball-official-rules.test.ts
import { describe, expect, it } from "vitest";
import {
  classifyDroppedThirdStrikeReach,
  evaluateMatchPitcherDecisions,
  formatOfficialBaseballRate,
  formatOfficialEra,
  formatOfficialWhip,
  normalizeLegacyDroppedThirdStrikeAtBat,
  normalizeRegulationInnings,
} from "@/lib/liff/baseball-official-rules";
import { createInitialLiveReportDocument } from "@/lib/liff/live-report-v2";
import {
  normalizeLegacyForceOutAtBat,
  normalizeLegacyInfieldFlyAtBat,
  parseFieldingMeta,
  repairPlayLogForceOutDescription,
} from "@/lib/liff/scorebook-fielding";
import { convertLiveReportToScorebookDraft } from "@/lib/liff/scorebook-live-converter";

describe("Official Baseball Rules Chapter 9 & scorebook normalization", () => {
  it("classifies dropped third strike reach (WP vs PB vs throwing/receiving error) per Rule 9.12/9.16", () => {
    // Legacy mechanical "K-E2" without error wording -> treated as standard WP (no error)
    expect(classifyDroppedThirdStrikeReach("K-E2", "振り逃げ出塁")).toEqual({
      kind: "wp",
      errorPos: null,
      assistPos: null,
    });

    // Passed ball
    expect(classifyDroppedThirdStrikeReach("K PB", "振り逃げ出塁 (捕逸)")).toEqual({
      kind: "pb",
      errorPos: null,
      assistPos: null,
    });

    // Catcher throwing error
    expect(classifyDroppedThirdStrikeReach("K 2E-3", "振り逃げ悪送球")).toEqual({
      kind: "throwing_error",
      errorPos: "2",
      assistPos: null,
    });

    // First baseman receiving error (catcher gets assist!)
    expect(classifyDroppedThirdStrikeReach("K 2-3E", "振り逃げ一落球失策")).toEqual({
      kind: "receiving_error",
      errorPos: "3",
      assistPos: "2",
    });

    const repaired = normalizeLegacyDroppedThirdStrikeAtBat({
      resultCode: "dropped_third_strike",
      battedDirection: "K-E2",
      resultLabel: "振り逃げ出塁",
    });
    expect(repaired.battedDirection).toBe("K WP");
  });

  it("formats batting/on-base rates per Rule 9.21 (.333 vs 1.000) and 0-out ERA/WHIP", () => {
    expect(formatOfficialBaseballRate(1, 3)).toBe(".333");
    expect(formatOfficialBaseballRate(3, 3)).toBe("1.000");
    expect(formatOfficialBaseballRate(0, 4)).toBe(".000");
    expect(formatOfficialBaseballRate(0, 0)).toBe(".---");

    expect(formatOfficialEra(0, 0, 7)).toBe("0.00");
    expect(formatOfficialEra(2, 0, 7)).toBe("-.--");
    expect(formatOfficialEra(1, 21, 7)).toBe("1.00");
    expect(formatOfficialWhip(3, 1, 12)).toBe("1.00");
    expect(formatOfficialWhip(1, 1, 0)).toBe("-.--");
  });

  it("normalizes regulation innings to official 5/6/7/9 game formats", () => {
    expect(normalizeRegulationInnings(5)).toBe(5);
    expect(normalizeRegulationInnings(6)).toBe(6);
    expect(normalizeRegulationInnings(7)).toBe(7);
    expect(normalizeRegulationInnings(9)).toBe(9);
    expect(normalizeRegulationInnings(undefined)).toBe(7);
  });

  it("strictly separates force-out grounders (groundout) from all-safe fielder's choice (fc)", () => {
    const legacyForceOut = normalizeLegacyForceOutAtBat({
      resultCode: "fc",
      battedDirection: "FC6-4",
      resultLabel: "遊野選",
      outsInPlay: 1,
      advances: [
        {
          id: "adv1",
          from: "1B",
          to: "2B",
          method: "fc",
          isOut: true,
          runnerName: "山田",
        },
      ],
    });
    expect(legacyForceOut.resultCode).toBe("groundout");
    expect(legacyForceOut.battedDirection).not.toContain("FC");

    // All-safe FC (0 outs recorded on play) remains "fc"
    const trueAllSafeFc = normalizeLegacyForceOutAtBat({
      resultCode: "fc",
      battedDirection: "4FC",
      resultLabel: "二野選",
      outsInPlay: 0,
      advances: [
        {
          id: "adv2",
          from: "1B",
          to: "2B",
          method: "fc",
          isOut: false,
          runnerName: "山田",
        },
      ],
    });
    expect(trueAllSafeFc.resultCode).toBe("fc");
  });

  it("strips outfield position numbers (7/8/9) from infield fly plays and play_logs", () => {
    const repairedIf = normalizeLegacyInfieldFlyAtBat({
      resultCode: "infield_fly",
      battedDirection: "8IF",
      resultLabel: "中インフィールドフライ",
    });
    expect(repairedIf.resultCode).toBe("infield_fly");
    expect(repairedIf.battedDirection).toBe("IF");
    expect(repairedIf.resultLabel).toBe("インフィールドフライ");

    const repairedLog = repairPlayLogForceOutDescription(
      "3番 佐藤: 中インフィールドフライ (8IF) [B:1, S:1, O:1]",
      repairedIf
    );
    expect(repairedLog).toBe("3番 佐藤: インフィールドフライ (IF) [B:1, S:1, O:1]");
  });

  it("denies Hold (Rule 9.19) to a mid-inning reliever who allows an inherited tying run before a 3rd pitcher enters", () => {
    // 7-inning game, myTeam bats first and leads 2-1 entering bottom of 5th.
    // P1 leaves a runner on 2B with 1 out in 5th; P2 enters with 2-1 lead, allows P1's inherited tying run (2-2), records 1 out, then P3 finishes 5th.
    // My team retakes lead 3-2 in top of 6th, P3 closes 6th & 7th for the Win. P2 must NOT get a Hold!
    const decisions = evaluateMatchPitcherDecisions({
      isMyTeamBatFirst: true,
      scheduledInnings: 7,
      myFinalScore: 3,
      opponentFinalScore: 2,
      myInningScores: [2, 0, 0, 0, 0, 1, 0],
      opponentInningScores: [1, 0, 0, 0, 1, 0, 0],
      pitchers: [
        {
          pitcherKey: "p1",
          pitcherName: "先発A",
          order: 1,
          outsRecorded: 13,
          runsAllowed: 2,
          earnedRunsAllowed: 2,
        },
        {
          pitcherKey: "p2",
          pitcherName: "中継B",
          order: 2,
          outsRecorded: 1,
          runsAllowed: 0,
          earnedRunsAllowed: 0,
        },
        {
          pitcherKey: "p3",
          pitcherName: "抑えC",
          order: 3,
          outsRecorded: 7,
          runsAllowed: 0,
          earnedRunsAllowed: 0,
        },
      ],
      defenseInnings: [
        {
          inning: 5,
          pitcherEntrySnapshots: [
            {
              pitcherKey: "p1",
              outsAtEntry: 0,
              inheritedRunnersOnBase: 0,
              runsScoredInHalfBeforeEntry: 0,
            },
            {
              pitcherKey: "p2",
              outsAtEntry: 1,
              inheritedRunnersOnBase: 1,
              runsScoredInHalfBeforeEntry: 0,
            },
            {
              pitcherKey: "p3",
              outsAtEntry: 2,
              inheritedRunnersOnBase: 0,
              runsScoredInHalfBeforeEntry: 1,
            },
          ],
          scoredRunsInOrder: [
            {
              responsiblePitcherKey: "p1",
              moundPitcherKey: "p2",
              isEarned: true,
              cellAtBatId: "ab-5-2",
            },
          ],
        },
      ],
    });

    expect(decisions.holdPitcherKeys).not.toContain("p2");
    expect(decisions.winningPitcherKey).toBe("p3");
  });

  it("converts Live Report fair flyouts, foul flies, and liners to canonical scorebook directions without false foul-fly labeling", () => {
    const doc = createInitialLiveReportDocument({
      myTeamName: "横浜ドリームズ",
      opponentName: "湘南スターズ",
      battingOrder: "first",
    });
    doc.lineup = Array.from({ length: 10 }, (_, idx) => ({
      order: idx + 1,
      playerId: `p${idx + 1}`,
      playerName: `選手${idx + 1}`,
      position: idx === 8 ? "DH" : idx === 9 ? "1" : String(idx + 2),
      substitutions: [],
    }));
    doc.halfInnings = [
      {
        inning: 1,
        isBottom: false,
        manualRunsOverride: null,
        entries: [
          {
            id: "e1",
            entryType: "batter",
            battingOrder: 1,
            batterName: "選手1",
            playText: "センターフライ",
            reactionText: "",
            outsAfter: 1,
            runnersAfter: [],
            runsScored: 0,
            chainedPlays: [],
            eventText: "",
          },
          {
            id: "e2",
            entryType: "batter",
            battingOrder: 2,
            batterName: "選手2",
            playText: "キャッチャーファウルフライ",
            reactionText: "",
            outsAfter: 2,
            runnersAfter: [],
            runsScored: 0,
            chainedPlays: [],
            eventText: "",
          },
          {
            id: "e3",
            entryType: "batter",
            battingOrder: 3,
            batterName: "選手3",
            playText: "ショートライナー",
            reactionText: "",
            outsAfter: 3,
            runnersAfter: [],
            runsScored: 0,
            chainedPlays: [],
            eventText: "",
          },
        ],
      },
    ];

    const draft = convertLiveReportToScorebookDraft({ doc });
    const [abFly, abFoulFly, abLiner] = draft.topAtBats;

    expect(abFly?.battedDirection).toBe("8");
    expect(
      parseFieldingMeta("flyout", abFly?.battedDirection, abFly?.resultLabel)
        .flyStyle
    ).toBe("fly");

    expect(abFoulFly?.battedDirection).toBe("2F");
    expect(
      parseFieldingMeta(
        "flyout",
        abFoulFly?.battedDirection,
        abFoulFly?.resultLabel
      ).flyStyle
    ).toBe("foul_fly");

    expect(abLiner?.battedDirection).toBe("6L");
    expect(
      parseFieldingMeta(
        abLiner!.resultCode,
        abLiner?.battedDirection,
        abLiner?.resultLabel
      ).flyStyle
    ).toBe("liner");
  });
});

