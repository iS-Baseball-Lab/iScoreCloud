// filepath: src/__tests__/live-report-v2.test.ts
import { describe, expect, it } from "vitest";
import {
  applyFinalStateToPlayEntry,
  applyLineupEditorStateToDoc,
  buildAttachedPitchesForAtBat,
  buildBattedPlayCandidates,
  buildReactionTraySuggestions,
  computeHalfInningSituation,
  computeLiveReportBallStrikeCount,
  computeLiveReportPitchCounts,
  computeScoreboardSummary,
  computeSituationBeforeEntry,
  countOfficialLiveReportPitches,
  createInitialLiveReportDocument,
  DEFAULT_LIVE_REPORT_REACTION_PRESETS,
  extractEditablePendingPitches,
  extractLineupEditorStateFromDoc,
  formatLiveReportText,
  formatUndoEntryBriefLabel,
  getEffectiveEntryFinalState,
  getHalfInningRuns,
  getLiveReportPitchDisplayLabel,
  hasMeaningfulDocLineupData,
  hydrateLiveReportFromLegacyLogsAndScores,
  inferPadSelectionFromPlayEntry,
  mergeSavedMatchLineupIntoDoc,
  reconcileHalfInningManualRuns,
  replaceHalfInningPlayEntry,
  resolveActiveDefenderSurnamesByPosition,
  resolveDisplayedLiveReportText,
  resolveSmartSingleButtonPreview,
  restoreUndoneEntryInDoc,
  sanitizeLiveReportDocument,
  sanitizeLiveReportReactionPresets,
  serializeDocLineupForMatchStorage,
  splitLoadedMyLineupSlots,
  undoLastEntryInActiveHalf,
  validatePendingPitchReplacement,
} from "@/lib/liff/live-report-v2";
import {
  buildLiveScorebookPreviewBundle,
  convertLiveReportToScorebookDraft,
  LIVE_PENDING_ATBAT_ID,
} from "@/lib/liff/scorebook-live-converter";
import { buildScorebookCellGuide } from "@/lib/liff/scorebook-cell-guide";
import { compileScorebookSheetModel } from "@/lib/liff/scorebook-renderer-model";
import { DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES } from "@/lib/liff/scorebook-symbol-rules";
import type {
  LiveReportHalfInning,
  LiveReportPlayEntry,
} from "@/types/live-report-v2";

function makeBatterEntry(
  overrides: Partial<LiveReportPlayEntry> = {}
): LiveReportPlayEntry {
  return {
    id: overrides.id ?? "ab-1",
    entryType: "batter",
    battingOrder: 1,
    batterName: "山田 太郎",
    playText: "レフト前ヒット",
    reactionText: "",
    outsAfter: 0,
    runnersAfter: [1],
    runsScored: 0,
    chainedPlays: [],
    eventText: "",
    ...overrides,
  };
}

describe("live-report-v2 fine-tuning & reconciliation", () => {
  it("clears stale manualRunsOverride=0 from legacy hydration when plays are recorded and updates scoreboard", () => {
    const baseDoc = createInitialLiveReportDocument({
      myTeamName: "横浜ドリームズ",
      opponentName: "湘南スターズ",
      battingOrder: "first",
    });

    // Legacy hydration with [0] creates a half-inning with entries: [] and manualRunsOverride: 0
    const hydrated = hydrateLiveReportFromLegacyLogsAndScores({
      baseDoc,
      playLogs: [],
      myInningScores: [0],
      opponentInningScores: [],
      matchStatus: "live",
    });

    const topFirst = hydrated.halfInnings.find(
      (h) => h.inning === 1 && !h.isBottom
    );
    expect(topFirst).toBeDefined();
    expect(topFirst?.manualRunsOverride).toBe(0);

    // Append a 2-run home run entry and reconcile manualRunsOverride
    const scoringEntry = makeBatterEntry({
      id: "ab-hr",
      playText: "レフト越え2ランホームラン",
      outsAfter: 0,
      runnersAfter: [],
      runsScored: 2,
      rbi: 2,
    });
    const nextEntries = [scoringEntry];
    const nextOverride = reconcileHalfInningManualRuns(
      topFirst!,
      nextEntries,
      "append_or_remove"
    );
    expect(nextOverride).toBeNull();

    const updatedDoc = {
      ...hydrated,
      halfInnings: hydrated.halfInnings.map((h) =>
        h.inning === 1 && !h.isBottom
          ? { ...h, entries: nextEntries, manualRunsOverride: nextOverride }
          : h
      ),
    };

    const summary = computeScoreboardSummary(updatedDoc);
    expect(summary.firstInningScores[0]).toBe(2);
    expect(summary.firstTotal).toBe(2);
  });

  it("adjusts manualRunsOverride by score delta when editing an existing entry", () => {
    const entry1 = makeBatterEntry({ id: "ab-1", runsScored: 1 });
    const halfWithExtraManualRun: LiveReportHalfInning = {
      inning: 1,
      isBottom: false,
      entries: [entry1],
      // Suppose +2 manual score was set (1 from play + 1 unrecorded balk)
      manualRunsOverride: 2,
    };

    // Edit entry1 from 1 run to 3 runs (+2 delta) -> manual override shifts from 2 to 4
    const editedEntry = { ...entry1, runsScored: 3 };
    expect(
      reconcileHalfInningManualRuns(
        halfWithExtraManualRun,
        [editedEntry],
        "edit_entry"
      )
    ).toBe(4);

    // If manualRunsOverride matched oldSum (1), editing entry1 to 2 clears override to null
    const syncedHalf: LiveReportHalfInning = {
      inning: 1,
      isBottom: false,
      entries: [entry1],
      manualRunsOverride: 1,
    };
    expect(
      reconcileHalfInningManualRuns(
        syncedHalf,
        [{ ...entry1, runsScored: 2 }],
        "edit_entry"
      )
    ).toBeNull();
  });

  it("updates final outs/runners on the last chainedPlay when chainedPlays exist", () => {
    const entryWithSteal = makeBatterEntry({
      id: "ab-steal",
      outsAfter: 0,
      runnersAfter: [1],
      runsScored: 0,
      chainedPlays: [
        {
          id: "cp-1",
          playText: "二盗成功",
          outsAfter: 0,
          runnersAfter: [2],
          runsScored: 0,
        },
      ],
    });

    expect(getEffectiveEntryFinalState(entryWithSteal)).toEqual({
      outsAfter: 0,
      runnersAfter: [2],
    });

    // Fine-tune outsAfter to 1 and runnersAfter to [3], runsScored to 1
    const updated = applyFinalStateToPlayEntry(entryWithSteal, {
      outsAfter: 1,
      runnersAfter: [3],
      runsScored: 1,
    });

    expect(getEffectiveEntryFinalState(updated)).toEqual({
      outsAfter: 1,
      runnersAfter: [3],
    });
    expect(updated.runsScored).toBe(1);
    expect(updated.rbi).toBe(1);

    const sit = computeHalfInningSituation({
      inning: 1,
      isBottom: false,
      entries: [updated],
      manualRunsOverride: null,
    });
    expect(sit.outs).toBe(1);
    expect(sit.runners).toEqual([3]);
    expect(sit.runs).toBe(1);

    // Setting outsAfter to 3 clears runnersAfter
    const threeOuts = applyFinalStateToPlayEntry(updated, { outsAfter: 3 });
    expect(getEffectiveEntryFinalState(threeOuts)).toEqual({
      outsAfter: 3,
      runnersAfter: [],
    });
  });

  it("applies manualOutsOverride, manualRunnersOverride, and pre-batter br- note entries in computeHalfInningSituation", () => {
    const brNote: LiveReportPlayEntry = {
      id: "br-1234",
      entryType: "note",
      battingOrder: 1,
      batterName: "",
      playText: "",
      reactionText: "",
      outsAfter: 1,
      runnersAfter: [2],
      runsScored: 0,
      chainedPlays: [],
      eventText: "二塁走者牽制アウト（1死2塁）",
    };

    const sitFromBr = computeHalfInningSituation({
      inning: 2,
      isBottom: true,
      entries: [brNote],
      manualRunsOverride: null,
    });
    expect(sitFromBr.outs).toBe(1);
    expect(sitFromBr.runners).toEqual([2]);

    const sitOverridden = computeHalfInningSituation({
      inning: 2,
      isBottom: true,
      entries: [brNote],
      manualRunsOverride: null,
      manualOutsOverride: 2,
      manualRunnersOverride: [1, 3],
    });
    expect(sitOverridden.outs).toBe(2);
    expect(sitOverridden.runners).toEqual([1, 3]);
  });

  it("preserves manual situation and manualTextOverrides in sanitizeLiveReportDocument and resolves displayed text", () => {
    const rawDoc = createInitialLiveReportDocument({
      myTeamName: "横浜ドリームズ",
      opponentName: "湘南スターズ",
    });
    rawDoc.halfInnings = [
      {
        inning: 1,
        isBottom: false,
        entries: [makeBatterEntry({ runsScored: 1, rbi: 1 })],
        manualRunsOverride: null,
        manualOutsOverride: 2,
        manualRunnersOverride: [2, 3],
      },
    ];
    rawDoc.manualTextOverrides = {
      full: "【手動微調整テスト】カスタム速報テキスト",
    };

    const sanitized = sanitizeLiveReportDocument(rawDoc);
    expect(sanitized).not.toBeNull();
    expect(sanitized?.halfInnings[0]?.manualOutsOverride).toBe(2);
    expect(sanitized?.halfInnings[0]?.manualRunnersOverride).toEqual([2, 3]);
    expect(sanitized?.manualTextOverrides?.full).toBe(
      "【手動微調整テスト】カスタム速報テキスト"
    );

    expect(resolveDisplayedLiveReportText(sanitized!, "full")).toBe(
      "【手動微調整テスト】カスタム速報テキスト"
    );
    expect(resolveDisplayedLiveReportText(sanitized!, "latest_inning")).toBe(
      formatLiveReportText(sanitized!, "latest_inning")
    );
  });
});

describe("live-report-v2 unified lineup & two-way match sync", () => {
  it("does not lock positions 1..9 when extracting editor state from a blank initial document", () => {
    const blankDoc = createInitialLiveReportDocument({
      myTeamName: "〇〇チーム",
      opponentName: "対戦チーム",
    });
    expect(hasMeaningfulDocLineupData(blankDoc)).toBe(false);

    const extracted = extractLineupEditorStateFromDoc(blankDoc);
    expect(extracted.myLineup).toHaveLength(9);
    // Empty slots must have position="" so defensive positions 1..9 are freely selectable
    expect(extracted.myLineup.every((s) => s.position === "")).toBe(true);
    expect(extracted.dhStarterPitcher).toBeNull();
  });

  it("splits order=0 DH starting pitcher cleanly without turning it into 10th batter", () => {
    const rawSavedMyLineup = [
      {
        order: 1,
        position: "6",
        playerId: "p-1",
        name: "佐藤 翔太",
        uniformNumber: "6",
      },
      {
        order: 4,
        position: "DH",
        playerId: "p-4",
        name: "高橋 大輔",
        uniformNumber: "25",
      },
      {
        order: 0,
        position: "1",
        playerId: "p-18",
        name: "伊藤 健太",
        uniformNumber: "18",
      },
    ];

    const split = splitLoadedMyLineupSlots(rawSavedMyLineup);
    expect(split.battingSlots).toHaveLength(9);
    expect(split.battingSlots[0]?.name).toBe("佐藤 翔太");
    expect(split.battingSlots[3]?.position).toBe("DH");
    expect(split.dhPitcher).toEqual({
      order: 0,
      position: "1",
      playerId: "p-18",
      name: "伊藤 健太",
      uniformNumber: "18",
    });
  });

  it("round-trips lineup, DH pitcher, attendance, and opponent lineup while preserving in-game substitutions and play logs", () => {
    let doc = createInitialLiveReportDocument({
      matchId: "match-101",
      myTeamName: "〇〇クラブ",
      opponentName: "相手スワローズ",
      battingOrder: "first",
    });

    // Apply unified lineup editor state (with DH + non-batting starter pitcher + 10 opponent batters)
    doc = applyLineupEditorStateToDoc(doc, {
      myLineup: [
        {
          order: 1,
          position: "8",
          playerId: "p-1",
          name: "山田 太郎",
          uniformNumber: "1",
        },
        {
          order: 2,
          position: "4",
          playerId: "p-2",
          name: "鈴木 次郎",
          uniformNumber: "4",
        },
        {
          order: 3,
          position: "DH",
          playerId: "p-3",
          name: "田中 三郎",
          uniformNumber: "10",
        },
      ],
      dhStarterPitcher: {
        order: 0,
        position: "1",
        playerId: "p-11",
        name: "渡辺 投手",
        uniformNumber: "11",
      },
      opponentLineup: Array.from({ length: 10 }, (_, idx) => ({
        order: idx + 1,
        position: idx < 9 ? String(idx + 1) : "DH",
        name: `相手選手${idx + 1}`,
        uniformNumber: String(idx + 1),
      })),
      opponentBench: [
        {
          id: "ob-1",
          name: "相手控えA",
          uniformNumber: "20",
          position: "2",
        },
      ],
      myAttendance: {
        "p-99": "bench",
        "p-98": "absent",
        "p-97": "excluded",
      },
    });

    expect(hasMeaningfulDocLineupData(doc)).toBe(true);
    expect(doc.lineup[2]?.position).toBe("D");
    expect(doc.dhStarterPitcher?.playerName).toBe("渡辺 投手");
    expect(doc.opponentBatterCount).toBe(10);

    // Lineup announcement text includes DH non-batting starting pitcher
    const lineupText = formatLiveReportText(doc, "lineup");
    expect(lineupText).toContain("3.D 田中");
    expect(lineupText).toContain("先発P 渡辺");

    // Record an in-game substitution on 2nd batter and a defensive pitch count in 1st bottom
    doc = {
      ...doc,
      activeInning: 1,
      activeIsBottom: true,
      lineup: doc.lineup.map((s) =>
        s.order === 2
          ? {
              ...s,
              substitutions: [
                {
                  id: "sub-1",
                  inning: 4,
                  isBottom: false,
                  subType: "PH",
                  oldName: "鈴木 次郎",
                  newName: "中村 代打",
                  newPosition: "4",
                  playerId: "p-99",
                },
              ],
            }
          : s
      ),
      halfInnings: [
        {
          inning: 1,
          isBottom: true,
          manualRunsOverride: null,
          entries: [
            makeBatterEntry({
              id: "opp-ab-1",
              batterName: "",
              pitches: ["strike", "ball", "strike", "strike"],
              pitchCount: 4,
            }),
          ],
        },
      ],
    };

    // Pitch count resolves active pitcher to dhStarterPitcher when no pitcher is in 1..N
    const pitchSummary = computeLiveReportPitchCounts(doc);
    expect(pitchSummary.activeMyPitcherId).toBe("p-11");
    expect(pitchSummary.activeMyPitcherName).toContain("渡辺");
    expect(pitchSummary.activeMyPitcherPitches).toBe(4);

    // Serialize for matches storage and merge back into doc (simulating /liff/matches/lineup save)
    const serialized = serializeDocLineupForMatchStorage(doc);
    expect(serialized.myLineup.some((s) => s.order === 0 && s.playerId === "p-11")).toBe(true);
    expect(serialized.myAttendance?.["p-98"]).toBe("absent");

    // Update 1st batter in match lineup setup and merge back into live report doc
    const updatedPayload = {
      ...serialized,
      myLineup: serialized.myLineup.map((s) =>
        s.order === 1 ? { ...s, name: "山田 改名", uniformNumber: "7" } : s
      ),
    };
    const mergedDoc = mergeSavedMatchLineupIntoDoc(doc, updatedPayload, {
      overwriteFilled: true,
    });

    expect(mergedDoc.lineup[0]?.playerName).toBe("山田 改名");
    expect(mergedDoc.lineup[0]?.uniformNumber).toBe("7");
    // Preserves in-game substitution on 2nd slot and recorded half-innings!
    expect(mergedDoc.lineup[1]?.substitutions).toHaveLength(1);
    expect(mergedDoc.lineup[1]?.substitutions[0]?.newName).toBe("中村 代打");
    expect(mergedDoc.halfInnings).toHaveLength(1);

    // Sanitize preserves all extended fields (including free mode with matchId: null)
    const freeDoc = sanitizeLiveReportDocument({
      ...mergedDoc,
      matchId: null,
    });
    expect(freeDoc?.matchId).toBeNull();
    expect(freeDoc?.dhStarterPitcher?.playerId).toBe("p-11");
    expect(freeDoc?.opponentLineup).toHaveLength(10);
    expect(freeDoc?.opponentBench).toHaveLength(1);
    expect(freeDoc?.myAttendance?.["p-97"]).toBe("excluded");
  });

  it("supports clearing a single slot, clearing position only, and full-clear sync with allowClearMyLineup", () => {
    let doc = createInitialLiveReportDocument({
      matchId: "match-102",
      myTeamName: "〇〇クラブ",
      opponentName: "相手タイガース",
      battingOrder: "first",
    });

    doc = applyLineupEditorStateToDoc(doc, {
      myLineup: [
        {
          order: 1,
          position: "8",
          playerId: "p-1",
          name: "山田 太郎",
          uniformNumber: "1",
        },
        {
          order: 2,
          position: "DH",
          playerId: "p-2",
          name: "鈴木 次郎",
          uniformNumber: "4",
        },
      ],
      dhStarterPitcher: {
        order: 0,
        position: "1",
        playerId: "p-11",
        name: "渡辺 投手",
        uniformNumber: "11",
      },
    });

    // Preserve in-game substitution and recorded play before clearing
    doc = {
      ...doc,
      lineup: doc.lineup.map((s) =>
        s.order === 1
          ? {
              ...s,
              substitutions: [
                {
                  id: "sub-clear-1",
                  inning: 3,
                  isBottom: false,
                  subType: "PH",
                  oldName: "山田 太郎",
                  newName: "佐藤 代打",
                  newPosition: "8",
                  playerId: "p-99",
                },
              ],
            }
          : s
      ),
      halfInnings: [
        {
          inning: 1,
          isBottom: false,
          manualRunsOverride: null,
          entries: [
            makeBatterEntry({
              id: "ab-clear-1",
              batterName: "山田 太郎",
              playText: "単打",
              resultCode: "single",
              outsAfter: 0,
              runnersAfter: [1],
              runsScored: 0,
            }),
          ],
        },
      ],
    };

    // 1. Clearing only the position keeps the player identity and round-trips position === ""
    const extractedInitial = extractLineupEditorStateFromDoc(doc);
    const posCleared = applyLineupEditorStateToDoc(doc, {
      myLineup: extractedInitial.myLineup.map((s, idx) =>
        idx === 0 ? { ...s, position: "" } : s
      ),
    });
    const extractedPosCleared = extractLineupEditorStateFromDoc(posCleared);
    expect(extractedPosCleared.myLineup[0]?.playerId).toBe("p-1");
    expect(extractedPosCleared.myLineup[0]?.name).toBe("山田 太郎");
    expect(extractedPosCleared.myLineup[0]?.position).toBe("");
    // DH slot is untouched, so dhStarterPitcher remains
    expect(extractedPosCleared.dhStarterPitcher?.playerId).toBe("p-11");

    // 2. Clearing the DH slot clears player, position, and dhStarterPitcher
    const slotCleared = applyLineupEditorStateToDoc(posCleared, {
      myLineup: extractedPosCleared.myLineup.map((s, idx) =>
        idx === 1
          ? { ...s, playerId: "", name: "", uniformNumber: "", position: "" }
          : s
      ),
      dhStarterPitcher: null,
    });
    const extractedSlotCleared = extractLineupEditorStateFromDoc(slotCleared);
    expect(extractedSlotCleared.myLineup[1]?.playerId).toBe("");
    expect(extractedSlotCleared.myLineup[1]?.name).toBe("");
    expect(extractedSlotCleared.myLineup[1]?.position).toBe("");
    expect(extractedSlotCleared.dhStarterPitcher).toBeNull();

    // 3. Full-clear payload sync behavior
    const clearedPayload = {
      myLineup: Array.from({ length: 9 }, (_, idx) => ({
        order: idx + 1,
        position: "",
        playerId: "",
        name: "",
        uniformNumber: "",
      })),
    };

    // Without allowClearMyLineup, existing starters are preserved
    const keptDoc = mergeSavedMatchLineupIntoDoc(doc, clearedPayload, {
      overwriteFilled: true,
    });
    expect(keptDoc.lineup[0]?.playerId).toBe("p-1");
    expect(keptDoc.dhStarterPitcher?.playerId).toBe("p-11");

    // With allowClearMyLineup: true, starters and dhStarterPitcher are cleared while history is preserved
    const fullyClearedDoc = mergeSavedMatchLineupIntoDoc(doc, clearedPayload, {
      overwriteFilled: true,
      allowClearMyLineup: true,
    });
    expect(
      fullyClearedDoc.lineup.every((s) => !s.playerId && !s.playerName.trim())
    ).toBe(true);
    expect(fullyClearedDoc.dhStarterPitcher).toBeUndefined();
    expect(extractLineupEditorStateFromDoc(fullyClearedDoc).dhStarterPitcher).toBeNull();
    expect(fullyClearedDoc.lineup[0]?.substitutions).toHaveLength(1);
    expect(fullyClearedDoc.halfInnings).toHaveLength(1);
  });
});

describe("live-report-v2 input-pad re-entry & cascade reconciliation", () => {
  it("computes accurate pre-entry situation including prior chained stolen bases", () => {
    const half: LiveReportHalfInning = {
      inning: 1,
      isBottom: false,
      manualRunsOverride: null,
      manualOutsOverride: 2,
      manualRunnersOverride: [3],
      entries: [
        makeBatterEntry({
          id: "ab-1",
          battingOrder: 1,
          batterName: "山田 太郎",
          playText: "四球",
          resultCode: "walk",
          outsAfter: 0,
          runnersAfter: [1],
          runsScored: 0,
          chainedPlays: [
            {
              id: "cp-1",
              playText: "二盗",
              outsAfter: 0,
              runnersAfter: [2],
              runsScored: 0,
            },
          ],
        }),
        makeBatterEntry({
          id: "ab-2",
          battingOrder: 2,
          batterName: "佐藤 次郎",
          playText: "遊ゴロ二塁走者進塁",
          resultCode: "groundout",
          battedDirection: "遊",
          outsAfter: 1,
          runnersAfter: [3],
          runsScored: 0,
        }),
      ],
    };

    const beforeFirst = computeSituationBeforeEntry(half, "ab-1");
    expect(beforeFirst.outs).toBe(0);
    expect(beforeFirst.runners).toEqual([]);

    const beforeSecond = computeSituationBeforeEntry(half, "ab-2");
    expect(beforeSecond.outs).toBe(0);
    expect(beforeSecond.runners).toEqual([2]);
  });

  it("round-trips editable pending pitches without inflating terminal pitches", () => {
    // 1) Batted ball: B1-S2 (3 pending) -> 4 recorded -> restores 3 pending -> re-builds 4 recorded
    const battedAttached = buildAttachedPitchesForAtBat({
      pendingPitches: ["ball", "strike", "foul"],
      isPitchTrackingActive: true,
      selectedDirect: null,
      selectedBatted: "front_hit",
      selectedBattedVariant: null,
      finalPlayText: "中前ヒット",
    });
    expect(battedAttached).toEqual(["ball", "strike", "foul", "in_play"]);

    const restoredBatted = extractEditablePendingPitches(
      makeBatterEntry({
        resultCode: "front_hit",
        playText: "中前ヒット",
        pitches: battedAttached,
        pitchCount: battedAttached?.length,
      })
    );
    expect(restoredBatted).toEqual(["ball", "strike", "foul"]);

    const rebuiltBatted = buildAttachedPitchesForAtBat({
      pendingPitches: restoredBatted,
      isPitchTrackingActive: true,
      selectedDirect: null,
      selectedBatted: "double",
      selectedBattedVariant: null,
      finalPlayText: "左越二塁打",
    });
    expect(rebuiltBatted).toHaveLength(4);

    // 2) Walk & Strikeout round-trip
    const walkEntry = makeBatterEntry({
      resultCode: "walk",
      playText: "四球",
      pitches: ["ball", "strike", "ball", "ball", "ball"],
      pitchCount: 5,
    });
    const restoredWalk = extractEditablePendingPitches(walkEntry);
    expect(restoredWalk).toEqual(["ball", "strike", "ball", "ball"]);
    expect(
      buildAttachedPitchesForAtBat({
        pendingPitches: restoredWalk,
        isPitchTrackingActive: true,
        selectedDirect: "walk",
        selectedBatted: null,
        selectedBattedVariant: null,
        finalPlayText: "四球",
      })
    ).toHaveLength(5);

    const kEntry = makeBatterEntry({
      resultCode: "strikeout_swing",
      playText: "空三振",
      pitches: ["strike", "foul", "strike"],
      pitchCount: 3,
    });
    const restoredK = extractEditablePendingPitches(kEntry);
    expect(restoredK).toEqual(["strike", "foul"]);
    expect(
      buildAttachedPitchesForAtBat({
        pendingPitches: restoredK,
        isPitchTrackingActive: true,
        selectedDirect: "strikeout_look",
        selectedBatted: null,
        selectedBattedVariant: null,
        finalPlayText: "見逃三振",
      })
    ).toHaveLength(3);
  });

  it("infers pad direction, outcome, flick variant, and runner candidate index from recorded entries", () => {
    // Flick variant + runner advancement candidate ("1塁走者も3塁へ" on 1B runner single)
    const aggrHit = makeBatterEntry({
      resultCode: "front_hit",
      battedDirection: "右",
      playText: "右前ポテンヒット",
      outsAfter: 0,
      runnersAfter: [1, 3],
      runsScored: 0,
    });
    const infHit = inferPadSelectionFromPlayEntry(aggrHit, 0, [1]);
    expect(infHit.direction).toBe("右");
    expect(infHit.directionAnchor).toBe("右");
    expect(infHit.battedCode).toBe("front_hit");
    expect(infHit.battedVariant).toBe("hit_poten");
    expect(infHit.matchedCandidateId).toBe("1b_1to3");
    expect(infHit.customPlayText).toBeNull();

    // Legacy imported entry without resultCode or battedDirection
    const legacyDouble = makeBatterEntry({
      resultCode: undefined,
      battedDirection: undefined,
      playText: "左中間破る適時二塁打1点",
      outsAfter: 1,
      runnersAfter: [2],
      runsScored: 1,
    });
    const infLegacy = inferPadSelectionFromPlayEntry(legacyDouble, 1, [2]);
    expect(infLegacy.direction).toBe("左中間破る");
    expect(infLegacy.directionAnchor).toBe("左中");
    expect(infLegacy.battedCode).toBe("double");
    expect(infLegacy.customPlayText).toBeNull();
  });

  it("replaces an earlier entry on the pad and cascades outs, runners, and runs to subsequent batters", () => {
    const initialHalf: LiveReportHalfInning = {
      inning: 1,
      isBottom: false,
      manualRunsOverride: null,
      entries: [
        makeBatterEntry({
          id: "ab-1",
          battingOrder: 1,
          batterName: "山田",
          resultCode: "groundout",
          battedDirection: "遊",
          playText: "遊ゴロ",
          outsAfter: 1,
          runnersAfter: [],
          runsScored: 0,
        }),
        makeBatterEntry({
          id: "ab-2",
          battingOrder: 2,
          batterName: "佐藤",
          resultCode: "front_hit",
          battedDirection: "中",
          playText: "中前ヒット",
          outsAfter: 1,
          runnersAfter: [1],
          runsScored: 0,
        }),
        makeBatterEntry({
          id: "ab-3",
          battingOrder: 3,
          batterName: "鈴木",
          resultCode: "double",
          battedDirection: "左",
          playText: "左越二塁打",
          outsAfter: 1,
          runnersAfter: [2, 3],
          runsScored: 0,
        }),
      ],
    };

    // Re-enter 1st batter on the pad from "遊ゴロ (1死)" to "四球 (無死1塁)"
    const updatedFirst = makeBatterEntry({
      id: "ab-1",
      battingOrder: 1,
      batterName: "山田",
      resultCode: "walk",
      battedDirection: undefined,
      playText: "四球",
      outsAfter: 0,
      runnersAfter: [1],
      runsScored: 0,
    });

    const reconciled = replaceHalfInningPlayEntry(
      initialHalf,
      "ab-1",
      updatedFirst,
      { cascadeSubsequent: true }
    );

    expect(reconciled.entries[0]?.playText).toBe("四球");
    expect(reconciled.entries[0]?.outsAfter).toBe(0);
    expect(reconciled.entries[0]?.runnersAfter).toEqual([1]);

    // 2nd batter (中前ヒット) automatically updates from 1死1塁 -> 無死1.2塁
    expect(reconciled.entries[1]?.playText).toBe("中前ヒット");
    expect(reconciled.entries[1]?.outsAfter).toBe(0);
    expect(reconciled.entries[1]?.runnersAfter).toEqual([1, 2]);

    // 3rd batter (左越二塁打) automatically updates from 1死2.3塁(0点) -> 無死2.3塁(+1点適時二塁打)
    expect(reconciled.entries[2]?.playText).toBe("左越適時二塁打1点");
    expect(reconciled.entries[2]?.outsAfter).toBe(0);
    expect(reconciled.entries[2]?.runnersAfter).toEqual([2, 3]);
    expect(reconciled.entries[2]?.runsScored).toBe(1);
    expect(getHalfInningRuns(reconciled)).toBe(1);
  });
});

describe("live-report-v2 extended pitch types (pickoff, bunt strike, bunt foul, swinging strike)", () => {
  it("computes B/S counts and official pitch counts excluding pickoffs and treating 2-strike bunt foul as 3rd strike", () => {
    const seq = [
      "ball",
      "pickoff_1b",
      "bunt_swinging",
      "swinging_strike",
      "foul",
      "pickoff_2b",
      "bunt_foul",
    ] as const;

    expect(computeLiveReportBallStrikeCount(seq)).toEqual({
      balls: 1,
      strikes: 3,
      officialPitchCount: 5,
      pickoffCount: 2,
    });
    expect(countOfficialLiveReportPitches(seq)).toBe(5);
  });

  it("round-trips so_three_bunt, pickoffs, and bunt_swinging without inflating terminal pitches", () => {
    // 1) スリーバント失敗 (B0-S2 -> スリーバント失敗で終端 bunt_foul が1球だけ付与される)
    const threeBuntAttached = buildAttachedPitchesForAtBat({
      pendingPitches: ["bunt_swinging", "foul"],
      isPitchTrackingActive: true,
      selectedDirect: "strikeout_swing",
      selectedBatted: null,
      selectedBattedVariant: null,
      selectedDirectVariant: "so_three_bunt",
      finalPlayText: "スリーバント失敗",
    });
    expect(threeBuntAttached).toEqual(["bunt_swinging", "foul", "bunt_foul"]);

    const restoredThreeBunt = extractEditablePendingPitches(
      makeBatterEntry({
        resultCode: "strikeout_swing",
        playText: "スリーバント失敗",
        pitches: threeBuntAttached,
        pitchCount: countOfficialLiveReportPitches(threeBuntAttached),
      })
    );
    expect(restoredThreeBunt).toEqual(["bunt_swinging", "foul"]);

    // 2) 牽制込みの安打・四球往復で牽制球が消えず終端も膨張しない
    const hitWithPickoff = buildAttachedPitchesForAtBat({
      pendingPitches: ["ball", "pickoff_1b", "bunt_foul"],
      isPitchTrackingActive: true,
      selectedDirect: null,
      selectedBatted: "front_hit",
      selectedBattedVariant: null,
      finalPlayText: "中前ヒット",
    });
    expect(hitWithPickoff).toEqual(["ball", "pickoff_1b", "bunt_foul", "in_play"]);
    expect(countOfficialLiveReportPitches(hitWithPickoff)).toBe(3);

    expect(
      extractEditablePendingPitches(
        makeBatterEntry({
          resultCode: "front_hit",
          playText: "中前ヒット",
          pitches: hitWithPickoff,
          pitchCount: 3,
        })
      )
    ).toEqual(["ball", "pickoff_1b", "bunt_foul"]);

    const walkWithPickoff = buildAttachedPitchesForAtBat({
      pendingPitches: ["ball", "pickoff_1b", "ball", "strike", "ball"],
      isPitchTrackingActive: true,
      selectedDirect: "walk",
      selectedBatted: null,
      selectedBattedVariant: null,
      finalPlayText: "四球",
    });
    expect(walkWithPickoff).toEqual([
      "ball",
      "pickoff_1b",
      "ball",
      "strike",
      "ball",
      "ball",
    ]);
    expect(
      extractEditablePendingPitches(
        makeBatterEntry({
          resultCode: "walk",
          playText: "四球",
          pitches: walkWithPickoff,
          pitchCount: 5,
        })
      )
    ).toEqual(["ball", "pickoff_1b", "ball", "strike", "ball"]);
  });

  it("preserves pickoffs in sanitizeLiveReportDocument while excluding them from computeLiveReportPitchCounts", () => {
    const doc = createInitialLiveReportDocument({
      myTeamName: "横浜ドリームズ",
      opponentName: "湘南スターズ",
      battingOrder: "first",
    });
    doc.lineup = doc.lineup.map((s) =>
      s.order === 1
        ? { ...s, playerId: "p-1", playerName: "伊藤 投手", position: "1" }
        : s
    );
    doc.halfInnings = [
      {
        inning: 1,
        isBottom: true,
        manualRunsOverride: null,
        entries: [
          makeBatterEntry({
            id: "opp-1",
            batterName: "",
            playText: "空三振",
            resultCode: "strikeout_swing",
            outsAfter: 1,
            runnersAfter: [],
            pitches: ["pickoff_1b", "bunt_swinging", "pickoff_2b", "swinging_strike", "swinging_strike"],
          }),
        ],
      },
    ];

    const sanitized = sanitizeLiveReportDocument(doc);
    expect(sanitized?.halfInnings[0]?.entries[0]?.pitches).toEqual([
      "pickoff_1b",
      "bunt_swinging",
      "pickoff_2b",
      "swinging_strike",
      "swinging_strike",
    ]);
    expect(sanitized?.halfInnings[0]?.entries[0]?.pitchCount).toBe(3);

    const summary = computeLiveReportPitchCounts(sanitized!);
    expect(summary.activeMyPitcherPitches).toBe(3);
  });

  it("infers スリーバント失敗 pad selection cleanly as so_three_bunt", () => {
    const inferred = inferPadSelectionFromPlayEntry(
      makeBatterEntry({
        resultCode: "strikeout_swing",
        playText: "スリーバント失敗",
        outsAfter: 1,
        runnersAfter: [1],
      }),
      0,
      [1]
    );
    expect(inferred.directCode).toBe("strikeout_swing");
    expect(inferred.directVariant).toBe("so_three_bunt");
    expect(inferred.directActiveChip).toBe("3バント");
    expect(inferred.customPlayText).toBeNull();
  });

  it("preserves pickoff_1b, bunt_swinging, and bunt_foul cleanly in convertLiveReportToScorebookDraft", () => {
    const doc = createInitialLiveReportDocument({
      myTeamName: "横浜ドリームズ",
      opponentName: "湘南スターズ",
      battingOrder: "first",
    });
    doc.lineup = doc.lineup.map((s) => ({
      ...s,
      playerId: `p-${s.order}`,
      playerName: `選手${s.order}`,
      position: String(s.order),
    }));
    doc.halfInnings = [
      {
        inning: 1,
        isBottom: false,
        manualRunsOverride: null,
        entries: [
          makeBatterEntry({
            id: "ab-walk",
            battingOrder: 1,
            batterName: "選手1",
            resultCode: "walk",
            playText: "四球",
            outsAfter: 0,
            runnersAfter: [1],
            pitches: ["ball", "ball", "ball", "ball"],
            pitchCount: 4,
          }),
          makeBatterEntry({
            id: "ab-bunt",
            battingOrder: 2,
            batterName: "選手2",
            resultCode: "front_hit",
            battedDirection: "中",
            playText: "中前ヒット",
            outsAfter: 0,
            runnersAfter: [1, 2],
            pitches: ["pickoff_1b", "bunt_swinging", "bunt_foul", "in_play"],
            pitchCount: 3,
          }),
          makeBatterEntry({
            id: "ab-3bunt",
            battingOrder: 3,
            batterName: "選手3",
            resultCode: "strikeout_swing",
            playText: "スリーバント失敗",
            outsAfter: 1,
            runnersAfter: [1, 2],
            pitches: ["strike", "foul", "bunt_foul"],
            pitchCount: 3,
          }),
        ],
      },
    ];

    const draft = convertLiveReportToScorebookDraft({ doc });
    const abBunt = draft.topAtBats.find((a) => a.battingOrder === 2);
    expect(abBunt?.pitches).toEqual(["pickoff_1b", "bunt_swinging", "bunt_foul", "hit"]);
    expect(abBunt?.balls).toBe(0);
    expect(abBunt?.strikes).toBe(2);

    const ab3Bunt = draft.topAtBats.find((a) => a.battingOrder === 3);
    expect(ab3Bunt?.resultLabel).toBe("スリーバント失敗");
    expect(ab3Bunt?.pitches).toEqual(["strike", "foul", "bunt_foul"]);
    expect(ab3Bunt?.strikes).toBe(3);
  });

  it("formats display labels and validates pending pitch replacements under baseball rules", () => {
    expect(getLiveReportPitchDisplayLabel("ball")).toBe("ボール");
    expect(getLiveReportPitchDisplayLabel("bunt_swinging")).toBe("バントS");
    expect(getLiveReportPitchDisplayLabel("bunt_foul")).toBe("バントF");
    expect(getLiveReportPitchDisplayLabel("pickoff_1b")).toBe("牽制1");
    expect(getLiveReportPitchDisplayLabel("in_play")).toBe("打球");

    // 正常変更: strike -> bunt_swinging, foul -> bunt_foul (S<2), ball -> pickoff_1b (1塁走者あり)
    expect(
      validatePendingPitchReplacement(["ball", "strike"], 1, "bunt_swinging", [])
    ).toEqual({
      ok: true,
      nextPitches: ["ball", "bunt_swinging"],
    });
    expect(
      validatePendingPitchReplacement(["ball", "foul"], 1, "bunt_foul", [])
    ).toEqual({
      ok: true,
      nextPitches: ["ball", "bunt_foul"],
    });
    expect(
      validatePendingPitchReplacement(["ball", "strike"], 0, "pickoff_1b", [1])
    ).toEqual({
      ok: true,
      nextPitches: ["pickoff_1b", "strike"],
    });

    // 規則違反: B3 で strike -> ball（B4超え）
    const overBalls = validatePendingPitchReplacement(
      ["ball", "ball", "ball", "strike"],
      3,
      "ball",
      []
    );
    expect(overBalls.ok).toBe(false);

    // 規則違反: S2 で ball -> strike（S3超え）
    const overStrikes = validatePendingPitchReplacement(
      ["strike", "ball", "strike"],
      1,
      "strike",
      []
    );
    expect(overStrikes.ok).toBe(false);

    // 規則違反: S2 で 2ストライク後の foul -> bunt_foul（3ストライク超え）
    const threeBuntInPending = validatePendingPitchReplacement(
      ["strike", "strike", "foul"],
      2,
      "bunt_foul",
      []
    );
    expect(threeBuntInPending.ok).toBe(false);

    // 2ストライク後でも通常の foul への変更は許可される
    expect(
      validatePendingPitchReplacement(
        ["strike", "strike", "foul"],
        2,
        "foul",
        []
      )
    ).toEqual({
      ok: true,
      nextPitches: ["strike", "strike", "foul"],
    });

    // 走者なしの塁への牽制・打席途中への in_play 指定は不可
    const emptyBasePickoff = validatePendingPitchReplacement(
      ["ball"],
      0,
      "pickoff_2b",
      [1]
    );
    expect(emptyBasePickoff.ok).toBe(false);

    const invalidInPlay = validatePendingPitchReplacement(
      ["ball", "strike"],
      1,
      "in_play",
      []
    );
    expect(invalidInPlay.ok).toBe(false);
  });
});

describe("確定時「一言」攻守別プリセット", () => {
  it("不正値・欠損時は攻撃・守備のデフォルトプリセットを複製して返す", () => {
    expect(sanitizeLiveReportReactionPresets(null)).toEqual(
      DEFAULT_LIVE_REPORT_REACTION_PRESETS
    );
    expect(sanitizeLiveReportReactionPresets("invalid")).toEqual(
      DEFAULT_LIVE_REPORT_REACTION_PRESETS
    );
    expect(sanitizeLiveReportReactionPresets(["not-an-object"])).toEqual(
      DEFAULT_LIVE_REPORT_REACTION_PRESETS
    );
  });

  it("トリミング・重複排除・40文字制限・最大30件制限を行い、空配列[]は意図的空として保持する", () => {
    const overLong = "あ".repeat(50);
    const overCount = Array.from({ length: 40 }, (_, i) => `守備${i}`);
    const sanitized = sanitizeLiveReportReactionPresets({
      attack: ["  先制❗️ ", "先制❗️", "", "   ", overLong],
      defense: overCount,
    });
    expect(sanitized.attack).toEqual(["先制❗️", "あ".repeat(40)]);
    expect(sanitized.defense).toHaveLength(30);
    expect(sanitized.defense[0]).toBe("守備0");
    expect(sanitized.defense[29]).toBe("守備29");

    expect(
      sanitizeLiveReportReactionPresets({
        attack: [],
        defense: [],
      })
    ).toEqual({
      attack: [],
      defense: [],
    });
  });

  it("攻撃時は守備者名を付与せず攻撃プリセットのみを返し、守備時は守備者名付きチップを先頭付与して重複除去する", () => {
    const presets = {
      attack: ["ナイスバッティング❗️", "先制❗️", "ナイスバッティング❗️"],
      defense: ["佐藤好守備❗️", "ナイスピッチ❗️", "無失点❗️"],
    };

    expect(
      buildReactionTraySuggestions({
        side: "attack",
        presets,
        activeDefenderSurname: "佐藤",
      })
    ).toEqual(["ナイスバッティング❗️", "先制❗️"]);

    expect(
      buildReactionTraySuggestions({
        side: "defense",
        presets,
        activeDefenderSurname: "佐藤",
      })
    ).toEqual([
      "佐藤ナイスキャッチ❗️",
      "佐藤好守備❗️",
      "ナイスピッチ❗️",
      "無失点❗️",
    ]);

    expect(
      buildReactionTraySuggestions({
        side: "defense",
        presets,
        activeDefenderSurname: "   ",
      })
    ).toEqual(["佐藤好守備❗️", "ナイスピッチ❗️", "無失点❗️"]);
  });
});

describe("直前1行の取り消し（Undo）＆ 復元（Restore）", () => {
  it("打席記録を取り消すと直前1行・manualOuts/RunnersOverrideを解除し打順を巻き戻し、スナップショットから完全復元できる", () => {
    const base = createInitialLiveReportDocument({ battingOrder: "first" });
    const entry1 = makeBatterEntry({
      id: "ab-1",
      battingOrder: 1,
      batterName: "山田 太郎",
      playText: "左前ヒット",
      outsAfter: 0,
      runnersAfter: [1],
      runsScored: 0,
    });
    const entry2 = makeBatterEntry({
      id: "ab-2",
      battingOrder: 2,
      batterName: "佐藤 次郎",
      playText: "中越２塁打",
      reactionText: "先制❗️",
      outsAfter: 0,
      runnersAfter: [2],
      runsScored: 1,
      pitches: ["ball", "strike", "in_play"],
      pitchCount: 3,
      chainedPlays: [
        {
          id: "cp-1",
          playText: "暴投で3塁へ",
          outsAfter: 0,
          runnersAfter: [3],
          runsScored: 0,
        },
      ],
    });
    const doc = {
      ...base,
      activeInning: 1,
      activeIsBottom: false,
      nextMyOrder: 3,
      nextOpponentOrder: 1,
      halfInnings: [
        {
          inning: 1,
          isBottom: false,
          entries: [entry1, entry2],
          manualRunsOverride: 2,
          manualOutsOverride: 1,
          manualRunnersOverride: [2] as (1 | 2 | 3)[],
        },
      ],
    };

    const undone = undoLastEntryInActiveHalf(doc);
    expect(undone).not.toBeNull();
    const { nextDoc, snapshot } = undone!;

    expect(nextDoc.halfInnings[0]!.entries.map((e) => e.id)).toEqual(["ab-1"]);
    expect(nextDoc.halfInnings[0]!.manualOutsOverride).toBeNull();
    expect(nextDoc.halfInnings[0]!.manualRunnersOverride).toBeNull();
    // reconcileHalfInningManualRuns("append_or_remove"): 2 - 1 = 1 (entry1の得点0とは別に手動固定値1へ追従)
    expect(nextDoc.halfInnings[0]!.manualRunsOverride).toBe(1);
    expect(nextDoc.nextMyOrder).toBe(2);
    expect(nextDoc.nextOpponentOrder).toBe(1);

    // 復元時は投球・連結プレー・リアクション・手動上書き値・打順すべてが元に戻る
    const restored = restoreUndoneEntryInDoc(nextDoc, snapshot);
    expect(restored).not.toBeNull();
    expect(restored!.halfInnings[0]!.entries).toHaveLength(2);
    expect(restored!.halfInnings[0]!.entries[1]).toEqual(entry2);
    expect(restored!.halfInnings[0]!.manualRunsOverride).toBe(2);
    expect(restored!.halfInnings[0]!.manualOutsOverride).toBe(1);
    expect(restored!.halfInnings[0]!.manualRunnersOverride).toEqual([2]);
    expect(restored!.nextMyOrder).toBe(3);

    // 二重復元・別行追加後・回変更後は安全のため null で拒否する
    expect(restoreUndoneEntryInDoc(restored!, snapshot)).toBeNull();

    const appendedDoc = {
      ...nextDoc,
      halfInnings: [
        {
          ...nextDoc.halfInnings[0]!,
          entries: [entry1, makeBatterEntry({ id: "ab-new" })],
        },
      ],
    };
    expect(restoreUndoneEntryInDoc(appendedDoc, snapshot)).toBeNull();

    const switchedInningDoc = {
      ...nextDoc,
      activeInning: 2,
    };
    expect(restoreUndoneEntryInDoc(switchedInningDoc, snapshot)).toBeNull();
  });

  it("守備回の打席取り消しは相手打順を戻し、メモ行取り消しは打順を変更せず、空イニングはnullを返す", () => {
    const base = createInitialLiveReportDocument({ battingOrder: "first" });
    expect(undoLastEntryInActiveHalf(base)).toBeNull();

    const noteEntry: LiveReportPlayEntry = {
      id: "note-1",
      entryType: "note",
      battingOrder: 4,
      batterName: "",
      playText: "",
      reactionText: "",
      outsAfter: 1,
      runnersAfter: [],
      runsScored: 0,
      chainedPlays: [],
      eventText: "雨天中断 12:15",
    };
    const defenseBatter = makeBatterEntry({
      id: "opp-1",
      battingOrder: 5,
      batterName: "",
      playText: "空三振",
      outsAfter: 1,
      runnersAfter: [],
    });

    const docWithNote = {
      ...base,
      activeInning: 1,
      activeIsBottom: true,
      nextMyOrder: 4,
      nextOpponentOrder: 6,
      halfInnings: [
        {
          inning: 1,
          isBottom: true,
          entries: [defenseBatter, noteEntry],
          manualRunsOverride: null,
        },
      ],
    };

    const noteUndone = undoLastEntryInActiveHalf(docWithNote)!;
    expect(noteUndone.nextDoc.halfInnings[0]!.entries).toHaveLength(1);
    expect(noteUndone.nextDoc.nextMyOrder).toBe(4);
    expect(noteUndone.nextDoc.nextOpponentOrder).toBe(6);

    const oppUndone = undoLastEntryInActiveHalf(noteUndone.nextDoc)!;
    expect(oppUndone.nextDoc.halfInnings[0]!.entries).toHaveLength(0);
    expect(oppUndone.nextDoc.nextMyOrder).toBe(4);
    expect(oppUndone.nextDoc.nextOpponentOrder).toBe(5);
  });

  it("formatUndoEntryBriefLabelは直前記録の要約ラベルを28文字以内に整形する", () => {
    const longEntry = makeBatterEntry({
      battingOrder: 3,
      batterName: "長谷川 健太朗",
      playText: "右中間を完全に破るランニングホームラン",
      reactionText: "逆転❗️",
      outsAfter: 0,
      runnersAfter: [],
      runsScored: 3,
    });
    const label = formatUndoEntryBriefLabel(longEntry, true, true);
    expect(label.length).toBeLessThanOrEqual(28);
    expect(label.endsWith("…")).toBe(true);

    const emptyNote: LiveReportPlayEntry = {
      id: "empty-note",
      entryType: "note",
      battingOrder: 1,
      batterName: "",
      playText: "",
      reactionText: "",
      outsAfter: 0,
      runnersAfter: [],
      runsScored: 0,
      chainedPlays: [],
      eventText: "   ",
    };
    expect(formatUndoEntryBriefLabel(emptyNote, true, true)).toBe("直前の記録");
  });
});

describe("buildLiveScorebookPreviewBundle (リアルタイム清書スコアブックプレビュー)", () => {
  it("打席結果未選択の投球・牽制のみでも進行中セル(LIVE)を描画し打席数・打数には加算しない", () => {
    const doc = createInitialLiveReportDocument({
      myTeamName: "横浜ドリームズ",
      opponentName: "湘南スターズ",
      battingOrder: "first",
    });
    doc.activeInning = 1;
    doc.activeIsBottom = false;
    doc.nextMyOrder = 2;
    doc.halfInnings = [
      {
        inning: 1,
        isBottom: false,
        manualRunsOverride: null,
        entries: [
          makeBatterEntry({
            id: "ab-1",
            battingOrder: 1,
            batterName: "1番打者",
            playText: "レフト前ヒット",
            outsAfter: 0,
            runnersAfter: [1],
            runsScored: 0,
          }),
        ],
      },
    ];

    const res = buildLiveScorebookPreviewBundle({
      doc,
      myTeamDisplayName: "横浜ドリームズ",
      viewedInning: 1,
      viewedIsBottom: false,
      pendingInput: {
        inning: 1,
        isBottom: false,
        battingOrder: 2,
        batterName: "2番打者",
        playText: "",
        outsBefore: 0,
        outsAfter: 0,
        runnersAfter: [1],
        runsScored: 0,
        pitches: ["ball", "swinging_strike", "pickoff_1b"],
      },
    });

    expect(res.activeTarget).toEqual({
      isTop: true,
      cellKey: "1-1-2",
      inning: 1,
      battingOrder: 2,
      badgeLabel: "LIVE",
      isPendingPreview: true,
    });
    const cell = res.topModel.cellsByKey[res.activeTarget!.cellKey];
    expect(cell?.atBat?.id).toBe(LIVE_PENDING_ATBAT_ID);
    expect(cell?.atBat?.resultCode).toBe("other");
    expect(cell?.atBat?.pitches).toEqual([
      "ball",
      "swinging_strike",
      "pickoff_1b",
    ]);
    expect(res.topModel.totals.plateAppearances).toBe(1);
    expect(res.topModel.totals.atBats).toBe(1);
  });

  it("結果選択済み・確定待ちの打席(確定待)をリアルタイムに清書シートへ反映する", () => {
    const doc = createInitialLiveReportDocument({
      myTeamName: "横浜ドリームズ",
      opponentName: "湘南スターズ",
      battingOrder: "first",
    });
    doc.activeInning = 1;
    doc.activeIsBottom = false;
    doc.nextMyOrder = 2;
    doc.halfInnings = [
      {
        inning: 1,
        isBottom: false,
        manualRunsOverride: null,
        entries: [
          makeBatterEntry({
            id: "ab-1",
            battingOrder: 1,
            batterName: "1番打者",
            playText: "レフト前ヒット",
            outsAfter: 0,
            runnersAfter: [1],
            runsScored: 0,
          }),
        ],
      },
    ];

    const res = buildLiveScorebookPreviewBundle({
      doc,
      myTeamDisplayName: "横浜ドリームズ",
      viewedInning: 1,
      viewedIsBottom: false,
      pendingInput: {
        inning: 1,
        isBottom: false,
        battingOrder: 2,
        batterName: "2番打者",
        playText: "センター前ヒット",
        outsBefore: 0,
        outsAfter: 0,
        runnersAfter: [1, 2],
        runsScored: 0,
        pitches: ["ball", "in_play"],
      },
    });

    expect(res.activeTarget?.badgeLabel).toBe("確定待");
    expect(res.activeTarget?.battingOrder).toBe(2);
    const cell = res.topModel.cellsByKey[res.activeTarget!.cellKey];
    expect(cell?.atBat?.resultCode).toBe("single");
    expect(cell?.atBat?.battedDirection).toBe("8");
    expect(res.topModel.totals.hits).toBe(2);
  });

  it("記録済み打席のパッド再入力修正(修正中)を元ドキュメント非破壊でシートに反映する", () => {
    const doc = createInitialLiveReportDocument({
      myTeamName: "横浜ドリームズ",
      opponentName: "湘南スターズ",
      battingOrder: "first",
    });
    doc.activeInning = 1;
    doc.activeIsBottom = false;
    doc.halfInnings = [
      {
        inning: 1,
        isBottom: false,
        manualRunsOverride: null,
        entries: [
          makeBatterEntry({
            id: "ab-1",
            battingOrder: 1,
            batterName: "1番打者",
            playText: "ショートゴロ",
            outsAfter: 1,
            runnersAfter: [],
            runsScored: 0,
          }),
        ],
      },
    ];

    const res = buildLiveScorebookPreviewBundle({
      doc,
      myTeamDisplayName: "横浜ドリームズ",
      viewedInning: 1,
      viewedIsBottom: false,
      pendingInput: {
        inning: 1,
        isBottom: false,
        battingOrder: 1,
        batterName: "1番打者",
        editingEntryId: "ab-1",
        playText: "レフトオーバー二塁打",
        outsBefore: 0,
        outsAfter: 0,
        runnersAfter: [2],
        runsScored: 0,
        resultCode: undefined,
        battedDirection: undefined,
        pitches: ["strike", "in_play"],
      },
    });

    expect(res.activeTarget?.badgeLabel).toBe("修正中");
    expect(res.activeTarget?.battingOrder).toBe(1);
    const cell = res.topModel.cellsByKey[res.activeTarget!.cellKey];
    expect(cell?.atBat?.resultCode).toBe("double");
    expect(cell?.atBat?.battedDirection).toBe("7");
    expect(res.topModel.totals.doubles).toBe(1);
    expect(doc.halfInnings[0]!.entries[0]!.playText).toBe("ショートゴロ");
  });

  it("空のドキュメントでも現在打席の初期セル(1-1-1 / LIVE)をフォーカス対象として返す", () => {
    const doc = createInitialLiveReportDocument({
      myTeamName: "横浜ドリームズ",
      opponentName: "湘南スターズ",
      battingOrder: "first",
    });
    doc.activeInning = 1;
    doc.activeIsBottom = false;

    const res = buildLiveScorebookPreviewBundle({
      doc,
      myTeamDisplayName: "横浜ドリームズ",
      viewedInning: 1,
      viewedIsBottom: false,
      pendingInput: null,
    });

    expect(res.activeTarget).toEqual({
      isTop: true,
      cellKey: "1-1-1",
      inning: 1,
      battingOrder: 1,
      badgeLabel: "LIVE",
      isPendingPreview: false,
    });
    expect(res.topModel.totals.plateAppearances).toBe(0);
  });

  it("3アウト未満の進行中イニングでは残塁マーク(isResidual)・残塁数・解説モーダル残塁表記を付与しない（通常/LIVE/確定待・牽制除外を網羅検証）", () => {
    const doc = createInitialLiveReportDocument({
      myTeamName: "横浜ドリームズ",
      opponentName: "湘南スターズ",
      battingOrder: "first",
    });
    doc.activeInning = 1;
    doc.activeIsBottom = false;
    doc.isGameFinished = false;
    doc.nextMyOrder = 3;
    doc.halfInnings = [
      {
        inning: 1,
        isBottom: false,
        manualRunsOverride: null,
        entries: [
          makeBatterEntry({
            id: "ab-1",
            battingOrder: 1,
            batterName: "1番打者",
            playText: "レフト前ヒット",
            outsAfter: 0,
            runnersAfter: [1],
            runsScored: 0,
            pitches: ["ball", "in_play"],
          }),
          makeBatterEntry({
            id: "ab-2",
            battingOrder: 2,
            batterName: "2番打者",
            playText: "センターオーバー二塁打",
            outsAfter: 0,
            runnersAfter: [2, 3],
            runsScored: 0,
            pitches: ["strike", "in_play"],
          }),
        ],
      },
    ];

    // (A) 確定済み2打席のみ（次打者待ち: pendingInput = null）
    const resIdle = buildLiveScorebookPreviewBundle({
      doc,
      myTeamDisplayName: "横浜ドリームズ",
      viewedInning: 1,
      viewedIsBottom: false,
      pendingInput: null,
    });
    const idleCell1 = resIdle.topModel.cellsByKey["1-1-1"]!;
    const idleCell2 = resIdle.topModel.cellsByKey["1-1-2"]!;
    expect(idleCell1.isResidual).toBe(false);
    expect(idleCell1.residualBase).toBeUndefined();
    expect(idleCell2.isResidual).toBe(false);
    expect(idleCell2.residualBase).toBeUndefined();
    expect(resIdle.topModel.totals.leftOnBase).toBe(0);
    expect(resIdle.topModel.batterRows.every((r) => r.leftOnBase === 0)).toBe(
      true
    );
    expect(resIdle.topModel.inningSummaries[0]?.hasData).toBe(true);
    expect(resIdle.topModel.inningSummaries[0]?.isInProgress).toBe(true);
    expect(resIdle.topModel.inningSummaries[0]?.leftOnBase).toBe(0);
    const guideIdle1 = buildScorebookCellGuide(
      idleCell1,
      resIdle.topModel,
      DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES
    );
    expect(
      guideIdle1.diamondRows.some(
        (r) => r.symbolText === "ℓ" || r.title.includes("残塁")
      )
    ).toBe(false);

    // (B) 打席中投球・牽制のみ（LIVE）でも残塁を付けず、打者数・牽制除外も壊さない
    const resLivePitches = buildLiveScorebookPreviewBundle({
      doc,
      myTeamDisplayName: "横浜ドリームズ",
      viewedInning: 1,
      viewedIsBottom: false,
      pendingInput: {
        inning: 1,
        isBottom: false,
        battingOrder: 3,
        batterName: "3番打者",
        playText: "",
        outsBefore: 0,
        outsAfter: 0,
        runnersAfter: [2, 3],
        runsScored: 0,
        pitches: ["ball", "swinging_strike", "pickoff_1b"],
      },
    });
    expect(resLivePitches.activeTarget?.badgeLabel).toBe("LIVE");
    expect(resLivePitches.topModel.cellsByKey["1-1-1"]?.isResidual).toBe(false);
    expect(resLivePitches.topModel.cellsByKey["1-1-2"]?.isResidual).toBe(false);
    expect(resLivePitches.topModel.totals.leftOnBase).toBe(0);
    expect(resLivePitches.topModel.inningSummaries[0]?.isInProgress).toBe(true);
    expect(resLivePitches.topModel.pitcherTotals.battersFaced).toBe(2);
    expect(resLivePitches.topModel.pitcherTotals.pitchesCount).toBe(6);

    // (C) 結果選択済み・確定待（四球で無死満塁）でも3アウト未満なら残塁ゼロ
    const resPendingWalk = buildLiveScorebookPreviewBundle({
      doc,
      myTeamDisplayName: "横浜ドリームズ",
      viewedInning: 1,
      viewedIsBottom: false,
      pendingInput: {
        inning: 1,
        isBottom: false,
        battingOrder: 3,
        batterName: "3番打者",
        playText: "四球",
        outsBefore: 0,
        outsAfter: 0,
        runnersAfter: [1, 2, 3],
        runsScored: 0,
        resultCode: "walk",
        pitches: ["ball", "ball", "ball", "ball"],
      },
    });
    expect(resPendingWalk.activeTarget?.badgeLabel).toBe("確定待");
    expect(resPendingWalk.topModel.cellsByKey["1-1-1"]?.isResidual).toBe(false);
    expect(resPendingWalk.topModel.cellsByKey["1-1-2"]?.isResidual).toBe(false);
    expect(resPendingWalk.topModel.cellsByKey["1-1-3"]?.isResidual).toBe(false);
    expect(resPendingWalk.topModel.totals.leftOnBase).toBe(0);
    expect(resPendingWalk.topModel.inningSummaries[0]?.isInProgress).toBe(true);
  });

  it("3アウト到達（確定待ち含む）の瞬間に残塁マーク・残塁数・イニング終了斜線・三者均衡が反映される", () => {
    const doc = createInitialLiveReportDocument({
      myTeamName: "横浜ドリームズ",
      opponentName: "湘南スターズ",
      battingOrder: "first",
    });
    doc.activeInning = 1;
    doc.activeIsBottom = false;
    doc.isGameFinished = false;
    doc.nextMyOrder = 4;
    doc.halfInnings = [
      {
        inning: 1,
        isBottom: false,
        manualRunsOverride: null,
        entries: [
          makeBatterEntry({
            id: "ab-1",
            battingOrder: 1,
            batterName: "1番打者",
            playText: "レフト前ヒット",
            outsAfter: 0,
            runnersAfter: [1],
            runsScored: 0,
          }),
          makeBatterEntry({
            id: "ab-2",
            battingOrder: 2,
            batterName: "2番打者",
            playText: "空振り三振",
            outsAfter: 1,
            runnersAfter: [1],
            runsScored: 0,
          }),
          makeBatterEntry({
            id: "ab-3",
            battingOrder: 3,
            batterName: "3番打者",
            playText: "センターフライ",
            outsAfter: 2,
            runnersAfter: [1],
            runsScored: 0,
          }),
        ],
      },
    ];

    const res = buildLiveScorebookPreviewBundle({
      doc,
      myTeamDisplayName: "横浜ドリームズ",
      viewedInning: 1,
      viewedIsBottom: false,
      pendingInput: {
        inning: 1,
        isBottom: false,
        battingOrder: 4,
        batterName: "4番打者",
        playText: "ショートゴロ",
        outsBefore: 2,
        outsAfter: 3,
        runnersAfter: [],
        runsScored: 0,
        resultCode: "groundout",
        battedDirection: "遊",
        pitches: ["strike", "in_play"],
      },
    });

    const runnerCell = res.topModel.cellsByKey["1-1-1"]!;
    const outCell3 = res.topModel.cellsByKey["1-1-4"]!;
    expect(runnerCell.isResidual).toBe(true);
    expect(runnerCell.residualBase).toBe("1B");
    expect(outCell3.outNumber).toBe(3);
    expect(outCell3.isInningEndCell).toBe(true);
    expect(res.topModel.totals.leftOnBase).toBe(1);
    expect(res.topModel.inningSummaries[0]?.leftOnBase).toBe(1);
    expect(res.topModel.inningSummaries[0]?.isInProgress).toBeFalsy();
    expect(res.topModel.paBalanceVerified).toBe(true);
    const guide = buildScorebookCellGuide(
      runnerCell,
      res.topModel,
      DEFAULT_TEAM_SCOREBOOK_SYMBOL_RULES
    );
    expect(
      guide.diamondRows.some(
        (r) => r.symbolText === "ℓ" && r.title.includes("残塁")
      )
    ).toBe(true);
  });

  it("試合終了ON（サヨナラ・コールド等）では3アウト未満の最終回でも公式記録通り残塁マークが付与される", () => {
    const doc = createInitialLiveReportDocument({
      myTeamName: "横浜ドリームズ",
      opponentName: "湘南スターズ",
      battingOrder: "second",
    });
    doc.activeInning = 1;
    doc.activeIsBottom = true;
    doc.isGameFinished = true;
    doc.halfInnings = [
      {
        inning: 1,
        isBottom: false,
        manualRunsOverride: null,
        entries: [
          makeBatterEntry({
            id: "t-1",
            battingOrder: 1,
            batterName: "",
            playText: "ショートゴロ",
            outsAfter: 1,
            runnersAfter: [],
            runsScored: 0,
          }),
          makeBatterEntry({
            id: "t-2",
            battingOrder: 2,
            batterName: "",
            playText: "空振り三振",
            outsAfter: 2,
            runnersAfter: [],
            runsScored: 0,
          }),
          makeBatterEntry({
            id: "t-3",
            battingOrder: 3,
            batterName: "",
            playText: "センターフライ",
            outsAfter: 3,
            runnersAfter: [],
            runsScored: 0,
          }),
        ],
      },
      {
        inning: 1,
        isBottom: true,
        manualRunsOverride: null,
        entries: [
          makeBatterEntry({
            id: "b-1",
            battingOrder: 1,
            batterName: "1番打者",
            playText: "センターオーバー二塁打",
            outsAfter: 0,
            runnersAfter: [2],
            runsScored: 0,
          }),
          makeBatterEntry({
            id: "b-2",
            battingOrder: 2,
            batterName: "2番打者",
            playText: "空振り三振",
            outsAfter: 1,
            runnersAfter: [2],
            runsScored: 0,
          }),
          makeBatterEntry({
            id: "b-3",
            battingOrder: 3,
            batterName: "3番打者",
            playText: "ライト前サヨナラヒット",
            outsAfter: 1,
            runnersAfter: [1],
            runsScored: 1,
          }),
        ],
      },
    ];

    const res = buildLiveScorebookPreviewBundle({
      doc,
      myTeamDisplayName: "横浜ドリームズ",
      viewedInning: 1,
      viewedIsBottom: true,
      pendingInput: null,
    });

    expect(res.matchMeta.isMatchLive).toBe(false);
    expect(res.bottomModel.cellsByKey["1-1-3"]?.isResidual).toBe(true);
    expect(res.bottomModel.cellsByKey["1-1-3"]?.residualBase).toBe("1B");
    expect(res.bottomModel.totals.leftOnBase).toBe(1);
    expect(res.bottomModel.inningSummaries[0]?.isInProgress).toBeFalsy();
  });

  it("攻守切替時に空の後攻イニングを表示しても先攻の未3アウト残塁を誤付与せず、完了済み表と進行中裏を両立する", () => {
    // ケースA: 1回表1死1塁のまま裏（空）を表示しても1回表の残塁は付かない
    const docA = createInitialLiveReportDocument({
      myTeamName: "横浜ドリームズ",
      opponentName: "湘南スターズ",
      battingOrder: "first",
    });
    docA.activeInning = 1;
    docA.activeIsBottom = true;
    docA.isGameFinished = false;
    docA.halfInnings = [
      {
        inning: 1,
        isBottom: false,
        manualRunsOverride: null,
        entries: [
          makeBatterEntry({
            id: "a-1",
            battingOrder: 1,
            batterName: "1番打者",
            playText: "レフト前ヒット",
            outsAfter: 0,
            runnersAfter: [1],
            runsScored: 0,
          }),
          makeBatterEntry({
            id: "a-2",
            battingOrder: 2,
            batterName: "2番打者",
            playText: "空振り三振",
            outsAfter: 1,
            runnersAfter: [1],
            runsScored: 0,
          }),
        ],
      },
    ];

    const resA = buildLiveScorebookPreviewBundle({
      doc: docA,
      myTeamDisplayName: "横浜ドリームズ",
      viewedInning: 1,
      viewedIsBottom: true,
      pendingInput: null,
    });
    expect(resA.topModel.cellsByKey["1-1-1"]?.isResidual).toBe(false);
    expect(resA.topModel.totals.leftOnBase).toBe(0);

    // ケースB: 1回表が3アウト1残塁で完了、1回裏が1死2塁で攻撃中
    const docB = createInitialLiveReportDocument({
      myTeamName: "横浜ドリームズ",
      opponentName: "湘南スターズ",
      battingOrder: "first",
    });
    docB.activeInning = 1;
    docB.activeIsBottom = true;
    docB.isGameFinished = false;
    docB.halfInnings = [
      {
        inning: 1,
        isBottom: false,
        manualRunsOverride: null,
        entries: [
          makeBatterEntry({
            id: "bt-1",
            battingOrder: 1,
            batterName: "1番打者",
            playText: "レフト前ヒット",
            outsAfter: 0,
            runnersAfter: [1],
            runsScored: 0,
          }),
          makeBatterEntry({
            id: "bt-2",
            battingOrder: 2,
            batterName: "2番打者",
            playText: "空振り三振",
            outsAfter: 1,
            runnersAfter: [1],
            runsScored: 0,
          }),
          makeBatterEntry({
            id: "bt-3",
            battingOrder: 3,
            batterName: "3番打者",
            playText: "センターフライ",
            outsAfter: 2,
            runnersAfter: [1],
            runsScored: 0,
          }),
          makeBatterEntry({
            id: "bt-4",
            battingOrder: 4,
            batterName: "4番打者",
            playText: "ショートゴロ",
            outsAfter: 3,
            runnersAfter: [],
            runsScored: 0,
          }),
        ],
      },
      {
        inning: 1,
        isBottom: true,
        manualRunsOverride: null,
        entries: [
          makeBatterEntry({
            id: "bb-1",
            battingOrder: 1,
            batterName: "",
            playText: "センターオーバー二塁打",
            outsAfter: 0,
            runnersAfter: [2],
            runsScored: 0,
          }),
          makeBatterEntry({
            id: "bb-2",
            battingOrder: 2,
            batterName: "",
            playText: "見逃し三振",
            outsAfter: 1,
            runnersAfter: [2],
            runsScored: 0,
          }),
        ],
      },
    ];

    const resB = buildLiveScorebookPreviewBundle({
      doc: docB,
      myTeamDisplayName: "横浜ドリームズ",
      viewedInning: 1,
      viewedIsBottom: true,
      pendingInput: null,
    });
    expect(resB.topModel.cellsByKey["1-1-1"]?.isResidual).toBe(true);
    expect(resB.topModel.totals.leftOnBase).toBe(1);
    expect(resB.bottomModel.cellsByKey["1-1-1"]?.isResidual).toBe(false);
    expect(resB.bottomModel.totals.leftOnBase).toBe(0);
    expect(resB.bottomModel.inningSummaries[0]?.isInProgress).toBe(true);
  });

  it("試合進行中は未消化イニングに「0」を入れず、途中の勝敗・完投・完封判定も誤付与しない", () => {
    const doc = createInitialLiveReportDocument({
      myTeamName: "横浜ドリームズ",
      opponentName: "湘南スターズ",
      battingOrder: "first",
    });
    doc.activeInning = 2;
    doc.activeIsBottom = true;
    doc.isGameFinished = false;
    const threeOuts = (prefix: string) => [
      makeBatterEntry({
        id: `${prefix}-1`,
        battingOrder: 1,
        batterName: "選手A",
        playText: "ショートゴロ",
        outsAfter: 1,
        runnersAfter: [],
        runsScored: 0,
      }),
      makeBatterEntry({
        id: `${prefix}-2`,
        battingOrder: 2,
        batterName: "選手B",
        playText: "空振り三振",
        outsAfter: 2,
        runnersAfter: [],
        runsScored: 0,
      }),
      makeBatterEntry({
        id: `${prefix}-3`,
        battingOrder: 3,
        batterName: "選手C",
        playText: "センターフライ",
        outsAfter: 3,
        runnersAfter: [],
        runsScored: 0,
      }),
    ];

    doc.halfInnings = [
      { inning: 1, isBottom: false, manualRunsOverride: null, entries: threeOuts("1t") },
      {
        inning: 1,
        isBottom: true,
        manualRunsOverride: null,
        entries: [
          makeBatterEntry({
            id: "1b-1",
            battingOrder: 1,
            batterName: "",
            playText: "レフトオーバー本塁打",
            outsAfter: 0,
            runnersAfter: [],
            runsScored: 1,
          }),
          ...threeOuts("1b"),
        ],
      },
      { inning: 2, isBottom: false, manualRunsOverride: null, entries: threeOuts("2t") },
    ];

    const res = buildLiveScorebookPreviewBundle({
      doc,
      myTeamDisplayName: "横浜ドリームズ",
      viewedInning: 2,
      viewedIsBottom: true,
      pendingInput: null,
    });

    expect(res.matchMeta.isMatchLive).toBe(true);
    expect(res.matchMeta.topInningScores).toEqual([0, 0]);
    expect(res.matchMeta.bottomInningScores).toEqual([1]);
    expect(res.topModel.inningSummaries.find((s) => s.inning === 3)?.hasData).toBe(
      false
    );
    expect(
      res.topModel.pitcherRows.every(
        (p) => p.decision === "none" && !p.completeGame && !p.shutout
      )
    ).toBe(true);
    expect(
      res.bottomModel.pitcherRows.every(
        (p) => p.decision === "none" && !p.completeGame && !p.shutout
      )
    ).toBe(true);
    expect(res.topModel.pitcherTotals.teamShutout).toBe(false);
    expect(res.bottomModel.pitcherTotals.teamShutout).toBe(false);
  });

  it("後方互換レグレッション：終了済みスコアブック(inProgressInnings/isMatchLive未指定)ではサヨナラ3アウト未満でも残塁・勝敗判定が従来通り動作する", () => {
    const doc = createInitialLiveReportDocument({
      myTeamName: "横浜ドリームズ",
      opponentName: "湘南スターズ",
      battingOrder: "second",
    });
    doc.halfInnings = [
      {
        inning: 1,
        isBottom: false,
        manualRunsOverride: null,
        entries: [
          makeBatterEntry({
            id: "lt-1",
            battingOrder: 1,
            batterName: "",
            playText: "ショートゴロ",
            outsAfter: 1,
            runnersAfter: [],
            runsScored: 0,
          }),
          makeBatterEntry({
            id: "lt-2",
            battingOrder: 2,
            batterName: "",
            playText: "空振り三振",
            outsAfter: 2,
            runnersAfter: [],
            runsScored: 0,
          }),
          makeBatterEntry({
            id: "lt-3",
            battingOrder: 3,
            batterName: "",
            playText: "センターフライ",
            outsAfter: 3,
            runnersAfter: [],
            runsScored: 0,
          }),
        ],
      },
      {
        inning: 1,
        isBottom: true,
        manualRunsOverride: null,
        entries: [
          makeBatterEntry({
            id: "lb-1",
            battingOrder: 1,
            batterName: "1番打者",
            playText: "センターオーバー二塁打",
            outsAfter: 0,
            runnersAfter: [2],
            runsScored: 0,
          }),
          makeBatterEntry({
            id: "lb-2",
            battingOrder: 2,
            batterName: "2番打者",
            playText: "空振り三振",
            outsAfter: 1,
            runnersAfter: [2],
            runsScored: 0,
          }),
          makeBatterEntry({
            id: "lb-3",
            battingOrder: 3,
            batterName: "3番打者",
            playText: "ライト前サヨナラヒット",
            outsAfter: 1,
            runnersAfter: [1],
            runsScored: 1,
          }),
        ],
      },
    ];

    const draft = convertLiveReportToScorebookDraft({ doc });
    const matchMeta = {
      matchId: "legacy-finished-match",
      date: "2026-12-05",
      matchTypeLabel: "公式戦",
      topTeamName: "湘南スターズ",
      bottomTeamName: "横浜ドリームズ",
      scheduledInnings: 7,
      topInningScores: [0],
      bottomInningScores: [1],
      topTotalRuns: 0,
      bottomTotalRuns: 1,
      topTotalHits: draft.topStructure.totalHits,
      bottomTotalHits: draft.bottomStructure.totalHits,
      topTotalErrors: draft.topStructure.totalErrors,
      bottomTotalErrors: draft.bottomStructure.totalErrors,
    };

    const bottomModel = compileScorebookSheetModel(
      draft.bottomStructure,
      draft.bottomAtBats,
      matchMeta,
      {
        opponentAtBats: draft.topAtBats,
        opponentStructure: draft.topStructure,
      }
    );

    expect(bottomModel.cellsByKey["1-1-3"]?.isResidual).toBe(true);
    expect(bottomModel.cellsByKey["1-1-3"]?.residualBase).toBe("1B");
    expect(bottomModel.totals.leftOnBase).toBe(1);
    expect(bottomModel.pitcherRows[0]?.decision).toBe("loss");
  });
});

describe("Streamlined keypad smart single & foul fly helpers", () => {
  it("resolves dynamic single button preview labels from selected direction", () => {
    expect(resolveSmartSingleButtonPreview("左")).toBe("左前H");
    expect(resolveSmartSingleButtonPreview("中")).toBe("中前H");
    expect(resolveSmartSingleButtonPreview("右")).toBe("右前H");
    expect(resolveSmartSingleButtonPreview("左中")).toBe("左中H");
    expect(resolveSmartSingleButtonPreview("右中")).toBe("右中H");
    expect(resolveSmartSingleButtonPreview("遊")).toBe("内野安打");
    expect(resolveSmartSingleButtonPreview("投")).toBe("内野安打");
    expect(resolveSmartSingleButtonPreview("投前")).toBe("内野安打");
    expect(resolveSmartSingleButtonPreview("三遊間")).toBe("ヒット");
    expect(resolveSmartSingleButtonPreview("左線")).toBe("ヒット");
    expect(resolveSmartSingleButtonPreview("")).toBe("ヒット");
  });

  it("generates direction-aware singles and foul flyouts from unified buttons", () => {
    const cfHit = buildBattedPlayCandidates("中", "hit", 0, []);
    expect(cfHit[0]?.playText).toBe("中前ヒット");

    const ssInfieldHit = buildBattedPlayCandidates("遊", "hit", 1, [1]);
    expect(ssInfieldHit[0]?.playText).toBe("遊内野安打");
    expect(ssInfieldHit[0]?.runnersAfter).toEqual([1, 2]);

    const holeHit = buildBattedPlayCandidates("三遊間", "hit", 0, []);
    expect(holeHit[0]?.playText).toBe("三遊間ヒット");

    const gapHit = buildBattedPlayCandidates("左中", "hit", 0, []);
    expect(gapHit[0]?.playText).toBe("左中間ヒット");

    const hardSingleOverride = buildBattedPlayCandidates("遊", "hit", 0, [], "hit_hard");
    expect(hardSingleOverride[0]?.playText).toBe("遊強襲ヒット");

    expect(buildBattedPlayCandidates("一邪", "flyout", 0, [])[0]?.playText).toBe("一邪飛");
    expect(buildBattedPlayCandidates("捕邪", "flyout", 0, [])[0]?.playText).toBe("捕邪飛");
    expect(buildBattedPlayCandidates("三邪", "flyout", 0, [])[0]?.playText).toBe("三邪飛");
  });

  it("round-trips unified hit and foul fly entries via inferPadSelectionFromPlayEntry", () => {
    const cfSingle = makeBatterEntry({
      resultCode: "hit",
      battedDirection: "中",
      playText: "中前ヒット",
      outsAfter: 0,
      runnersAfter: [1],
      runsScored: 0,
    });
    const infCf = inferPadSelectionFromPlayEntry(cfSingle, 0, []);
    expect(infCf.direction).toBe("中");
    expect(infCf.battedCode).toBe("hit");
    expect(infCf.battedVariant).toBeNull();
    expect(infCf.customPlayText).toBeNull();

    const ssSingle = makeBatterEntry({
      resultCode: "hit",
      battedDirection: "遊",
      playText: "遊内野安打",
      outsAfter: 1,
      runnersAfter: [1, 2],
      runsScored: 0,
    });
    const infSs = inferPadSelectionFromPlayEntry(ssSingle, 1, [1]);
    expect(infSs.direction).toBe("遊");
    expect(infSs.battedCode).toBe("hit");
    expect(infSs.battedVariant).toBeNull();
    expect(infSs.customPlayText).toBeNull();

    const foulFly = makeBatterEntry({
      resultCode: "flyout",
      battedDirection: "一邪",
      playText: "一邪飛",
      outsAfter: 1,
      runnersAfter: [],
      runsScored: 0,
    });
    const infFoul = inferPadSelectionFromPlayEntry(foulFly, 0, []);
    expect(infFoul.direction).toBe("一邪");
    expect(infFoul.directionAnchor).toBe("一");
    expect(infFoul.battedCode).toBe("flyout");
    expect(infFoul.customPlayText).toBeNull();
  });
});

describe("resolveActiveDefenderSurnamesByPosition", () => {
  it("maps positions 1-9 to defender surnames in own defense half and ignores TR / future subs", () => {
    const doc = createInitialLiveReportDocument({
      myTeamName: "川崎中央",
      opponentName: "横浜ドリームズ",
      battingOrder: "first", // 自チーム先攻 → 裏(isBottom: true)が自チーム守備
    });
    doc.lineup = [
      { order: 1, position: "8", playerId: "p1", playerName: "石田 太郎", substitutions: [] },
      { order: 2, position: "9", playerId: "p2", playerName: "小西 健太", substitutions: [] },
      {
        order: 3,
        position: "7",
        playerId: "p3",
        playerName: "佐藤 翔",
        substitutions: [
          {
            id: "s-tr",
            inning: 1,
            isBottom: false,
            subType: "TR",
            oldName: "佐藤 翔",
            newName: "臨時代走 くん",
            newPosition: "7",
            playerId: "p-tr",
          },
          {
            id: "s-def-2",
            inning: 2,
            isBottom: true,
            subType: "DEF",
            oldName: "佐藤 翔",
            newName: "森本 翼",
            newPosition: "7",
            playerId: "p-sub",
          },
          {
            id: "s-def-4",
            inning: 4,
            isBottom: true,
            subType: "DEF",
            oldName: "森本 翼",
            newName: "未来 選手",
            newPosition: "7",
            playerId: "p-future",
          },
        ],
      },
      { order: 4, position: "3", playerId: "p4", playerName: "祖一 大輔", substitutions: [] },
      { order: 5, position: "2", playerId: "p5", playerName: "高原 蓮", substitutions: [] },
      { order: 6, position: "5", playerId: "p6", playerName: "當摩 陸", substitutions: [] },
      { order: 7, position: "6", playerId: "p7", playerName: "田中 陽", substitutions: [] },
      { order: 8, position: "4", playerId: "p8", playerName: "鈴木 悠", substitutions: [] },
      {
        order: 9,
        position: "1",
        playerId: "p9",
        playerName: "山本 颯",
        substitutions: [
          {
            id: "s-p-3",
            inning: 3,
            isBottom: true,
            subType: "P",
            oldName: "山本 颯",
            newName: "高橋 誠",
            newPosition: "1",
            playerId: "p-rel",
          },
        ],
      },
    ];

    const inn1Bottom = resolveActiveDefenderSurnamesByPosition(doc, 1, true);
    expect(inn1Bottom).toEqual({
      "1": "山本",
      "2": "高原",
      "3": "祖一",
      "4": "鈴木",
      "5": "當摩",
      "6": "田中",
      "7": "佐藤",
      "8": "石田",
      "9": "小西",
    });

    const inn2Bottom = resolveActiveDefenderSurnamesByPosition(doc, 2, true);
    expect(inn2Bottom["7"]).toBe("森本");
    expect(inn2Bottom["1"]).toBe("山本");

    const inn3Bottom = resolveActiveDefenderSurnamesByPosition(doc, 3, true);
    expect(inn3Bottom["7"]).toBe("森本");
    expect(inn3Bottom["1"]).toBe("高橋");
  });

  it("handles DH starter pitcher and DH relief pitcher entries for position 1", () => {
    const doc = createInitialLiveReportDocument({
      myTeamName: "川崎中央",
      opponentName: "横浜",
      battingOrder: "second", // 自チーム後攻 → 表(isBottom: false)が自チーム守備
    });
    doc.lineup = [
      { order: 1, position: "D", playerId: "d1", playerName: "大谷 翔平", substitutions: [] },
      { order: 2, position: "2", playerId: "d2", playerName: "高原 蓮", substitutions: [] },
    ];
    doc.dhStarterPitcher = {
      playerId: "dh-p1",
      playerName: "佐々木 朗希",
    };

    expect(resolveActiveDefenderSurnamesByPosition(doc, 1, false)).toEqual({
      "1": "佐々木",
      "2": "高原",
    });

    doc.halfInnings = [
      {
        inning: 3,
        isBottom: false,
        manualRunsOverride: null,
        entries: [
          {
            id: "sub-p-dh",
            entryType: "substitution",
            battingOrder: 0,
            batterName: "",
            playText: "",
            reactionText: "",
            outsAfter: 0,
            runnersAfter: [],
            runsScored: 0,
            chainedPlays: [],
            eventText: "投手交代 佐々木→宮城",
            subMeta: {
              subType: "P",
              slotOrder: 0,
              oldName: "佐々木 朗希",
              newName: "宮城 大弥",
              newPosition: "1",
              playerId: "dh-p2",
            },
          },
        ],
      },
    ];

    expect(resolveActiveDefenderSurnamesByPosition(doc, 3, false)["1"]).toBe(
      "宮城"
    );
  });

  it("uses opponentLineup in attack halves and returns empty map when opponent names are unregistered", () => {
    const doc = createInitialLiveReportDocument({
      myTeamName: "川崎中央",
      opponentName: "横浜",
      battingOrder: "first", // 表(isBottom: false)が自チーム攻撃
    });
    doc.lineup = [
      { order: 1, position: "8", playerId: "p1", playerName: "石田 太郎", substitutions: [] },
      { order: 2, position: "1", playerId: "p2", playerName: "山本 颯", substitutions: [] },
    ];

    // 相手守備未登録時は空（自チームの守備者名は絶対に混入させない）
    expect(resolveActiveDefenderSurnamesByPosition(doc, 1, false)).toEqual({});

    doc.opponentLineup = [
      { order: 1, position: "1", playerName: "相手エース 太郎" },
      { order: 2, position: "6", playerName: "守備名 次郎" },
      { order: 3, position: "D", playerName: "指名打者 三郎" },
    ];
    expect(resolveActiveDefenderSurnamesByPosition(doc, 1, false)).toEqual({
      "1": "相手エース",
      "6": "守備名",
    });
  });
});

