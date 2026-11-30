// filepath: src/__tests__/umpire-hub.test.ts
import { describe, expect, it } from "vitest";
import {
  MECHANICS_RUNNER_OPTIONS,
  resolveMechanicsScenario,
} from "@/lib/liff/umpire-mechanics-data";
import {
  UMPIRE_CHEATSHEET_CASES,
  filterCheatSheetCases,
} from "@/lib/liff/umpire-cheatsheet-data";
import {
  buildDemoUmpireHubBundle,
  buildUmpireTrackRecordCsv,
  classifyUmpireMemberCategories,
  computeMemberUmpireTrackRecords,
  isMemberVisibleInUmpireSkillList,
  parseTeamUmpireSettings,
  resolveEffectiveMatchUmpirePlan,
  syncMatchDayOpsWithUmpirePlan,
} from "@/lib/liff/umpire-schema";
import { QUICK_MENU_CATALOG } from "@/lib/liff/quick-menu-settings";
import { getBottomNavLabel } from "@/lib/liff/bottom-nav-settings";

describe("umpire-mechanics-data (2・3・4人制立ち位置・ローテーション)", () => {
  it("resolves JSBB 2-umpire starting positions (none=A, r1=B, r2+=C) and fair/foul line ownership", () => {
    const noneScenario = resolveMechanicsScenario(2, "none", "pre_pitch");
    expect(noneScenario.umpires.find((u) => u.roleKey === "U1")?.positionCode).toBe(
      "A"
    );
    expect(noneScenario.fairFoul.rightFieldLine).toBe("U1");
    expect(noneScenario.fairFoul.leftFieldLine).toBe("P");

    const r1Scenario = resolveMechanicsScenario(2, "r1", "pre_pitch");
    expect(r1Scenario.umpires.find((u) => u.roleKey === "U1")?.positionCode).toBe(
      "B"
    );
    // 2人制・走者ありは一塁線奥も含め球審がフェア/ファウル全責任を持つ
    expect(r1Scenario.fairFoul.rightFieldLine).toBe("P");

    for (const rid of ["r2", "r3", "r12", "r13", "r23", "full"] as const) {
      const sc = resolveMechanicsScenario(2, rid, "pre_pitch");
      expect(sc.umpires.find((u) => u.roleKey === "U1")?.positionCode).toBe("C");
      expect(sc.fairFoul.rightFieldLine).toBe("P");
    }
  });

  it("resolves JSBB 3-umpire starting positions (none=A&D, r1=A&C counter-clockwise ready, r2+=B&D)", () => {
    const noneScenario = resolveMechanicsScenario(3, "none", "pre_pitch");
    expect(noneScenario.umpires.find((u) => u.roleKey === "1B")?.positionCode).toBe(
      "A"
    );
    expect(noneScenario.umpires.find((u) => u.roleKey === "3B")?.positionCode).toBe(
      "D"
    );

    const r1Rotation = resolveMechanicsScenario(
      3,
      "r1",
      "outfield_hit_rotation"
    );
    const pUmp = r1Rotation.umpires.find((u) => u.roleKey === "P");
    const u1Ump = r1Rotation.umpires.find((u) => u.roleKey === "1B");
    const u3Ump = r1Rotation.umpires.find((u) => u.roleKey === "3B");
    expect(u1Ump?.positionCode).toBe("A");
    expect(u3Ump?.positionCode).toBe("C");
    // 反時計回りローテーション移動ベクトルが設定されていること
    expect(pUmp?.moveToX).toBeDefined();
    expect(u1Ump?.moveToX).toBeDefined();
    expect(r1Rotation.fairFoul.leftFieldLine).toBe("P");
    expect(r1Rotation.fairFoul.rightFieldLine).toBe("1B");

    const r12Scenario = resolveMechanicsScenario(3, "r12", "pre_pitch");
    expect(r12Scenario.umpires.find((u) => u.roleKey === "1B")?.positionCode).toBe(
      "B"
    );
    expect(r12Scenario.umpires.find((u) => u.roleKey === "3B")?.positionCode).toBe(
      "D"
    );
    expect(r12Scenario.fairFoul.rightFieldLine).toBe("P");
    expect(r12Scenario.fairFoul.leftFieldLine).toBe("3B");
  });

  it("resolves 4-umpire positions across all 8 runner situations", () => {
    expect(MECHANICS_RUNNER_OPTIONS).toHaveLength(8);
    const none4 = resolveMechanicsScenario(4, "none", "pre_pitch");
    expect(none4.umpires).toHaveLength(4);
    expect(none4.umpires.find((u) => u.roleKey === "2B")?.positionCode).toBe(
      "2B外"
    );

    const r1_4 = resolveMechanicsScenario(4, "r1", "pre_pitch");
    expect(r1_4.umpires.find((u) => u.roleKey === "2B")?.positionCode).toBe("B");
    expect(r1_4.umpires.find((u) => u.roleKey === "1B")?.positionCode).toBe("A");
    expect(r1_4.umpires.find((u) => u.roleKey === "3B")?.positionCode).toBe("D");

    const full4 = resolveMechanicsScenario(4, "full", "pre_pitch");
    expect(full4.umpires.find((u) => u.roleKey === "2B")?.positionCode).toBe("C");
  });
});

describe("umpire-cheatsheet-data (判定カンペ検索・分類)", () => {
  it("provides comprehensive cheat sheet cases and filters by category and keyword", () => {
    expect(UMPIRE_CHEATSHEET_CASES.length).toBeGreaterThanOrEqual(12);

    const iffHits = filterCheatSheetCases("all", "インフィールドフライ");
    expect(iffHits.some((c) => c.id === "cs-infield-fly")).toBe(true);

    const pitchLimitHits = filterCheatSheetCases("youth_local", "70球");
    expect(pitchLimitHits).toHaveLength(1);
    expect(pitchLimitHits[0]?.id).toBe("cs-youth-pitch-lightning");

    const overthrowHits = filterCheatSheetCases("pitch_balk", "テイクツーベース");
    expect(overthrowHits.some((c) => c.id === "cs-overthrow-two-bases")).toBe(
      true
    );
  });
});

describe("umpire-schema (match_day_ops 双方向同期・派遣実績集計)", () => {
  it("non-destructively syncs match umpire crew plans into matches.match_day_ops", () => {
    const existingOps = {
      gatherTime: "07:45",
      uniform: "公式戦ユニフォーム",
      staffRoles: [
        {
          roleKey: "scorer",
          roleLabel: "スコアラー",
          assignees: ["佐藤 ママ"],
        },
        {
          roleKey: "umpire",
          roleLabel: "審判",
          assignees: ["旧担当"],
        },
      ],
    };

    const synced = syncMatchDayOpsWithUmpirePlan(existingOps, {
      crewSize: 3,
      arrangementMode: "mutual",
      slots: [
        {
          position: "P",
          source: "my_team",
          memberId: "m-1",
          assigneeName: "田中 パパ",
        },
        {
          position: "1B",
          source: "my_team",
          memberId: "m-2",
          assigneeName: "鈴木 パパ",
        },
        {
          position: "3B",
          source: "opponent",
          memberId: null,
          assigneeName: "",
        },
      ],
      groundRuleMemo: "70球制限確認",
    });

    expect(synced.gatherTime).toBe("07:45");
    expect(synced.uniform).toBe("公式戦ユニフォーム");

    const scorer = synced.staffRoles?.find((r) => r.roleKey === "scorer");
    expect(scorer?.assignees).toEqual(["佐藤 ママ"]);

    const umpire = synced.staffRoles?.find((r) => r.roleKey === "umpire");
    expect(umpire?.assignees).toEqual(["田中 パパ", "鈴木 パパ"]);
    expect(umpire?.isNone).toBeUndefined();
    expect(umpire?.note).toContain("3人制");
    expect(umpire?.note).toContain("球審:田中 パパ");

    // 連盟派遣のみに変更した場合は isNone: true になること
    const leagueOnlyOps = syncMatchDayOpsWithUmpirePlan(synced, {
      crewSize: 4,
      arrangementMode: "league_assigned",
      slots: [],
      groundRuleMemo: "",
    });
    const noneUmpire = leagueOnlyOps.staffRoles?.find(
      (r) => r.roleKey === "umpire"
    );
    expect(noneUmpire?.isNone).toBe(true);
    expect(noneUmpire?.assignees).toEqual([]);
  });

  it("hydrates fallback assignees from match_day_ops when match_umpire_plans row is absent", () => {
    const fallbackPlan = resolveEffectiveMatchUmpirePlan({
      match: {
        id: "m-10",
        date: "2026-11-20",
        opponent: "イーグルス",
        matchType: "practice",
        status: "scheduled",
        battingOrder: "second",
        matchDayOps: JSON.stringify({
          staffRoles: [
            {
              roleKey: "umpire",
              roleLabel: "審判",
              assignees: ["鈴木 パパ"],
            },
          ],
        }),
      },
      savedPlan: null,
      adultMembers: [{ id: "mem-suzuki", name: "鈴木 パパ" }],
    });

    expect(fallbackPlan.hasExplicitPlan).toBe(false);
    expect(fallbackPlan.crewSize).toBe(2);
    expect(fallbackPlan.myTeamAssigneeNames).toEqual(["鈴木 パパ"]);
    expect(fallbackPlan.slots[0]?.memberId).toBe("mem-suzuki");
  });

  it("aggregates team matches, league dispatches, and clinics while excluding rainout and cancelled items", () => {
    const demo = buildDemoUmpireHubBundle("2026-11-01");
    const records = computeMemberUmpireTrackRecords({
      adultMembers: demo.adultMembers,
      skillProfiles: demo.skillProfiles,
      matchPlans: [
        ...demo.matchPlans,
        {
          ...demo.matchPlans[0],
          matchId: "rainout-match",
          status: "rainout",
        },
      ],
      dispatches: [
        ...demo.dispatches,
        {
          ...demo.dispatches[0],
          id: "cancelled-disp",
          status: "cancelled",
        },
      ],
      yearFilter: "2026",
      todayDateKey: "2026-11-01",
    });

    const tanaka = records.find((r) => r.memberId === "demo-m-2");
    expect(tanaka).toBeDefined();
    // 自チーム1試合(1B) + 連盟派遣2試合(P) = 計3試合、講習1回
    expect(tanaka?.teamMatchGames).toBe(1);
    expect(tanaka?.dispatchGames).toBe(2);
    expect(tanaka?.totalGames).toBe(3);
    expect(tanaka?.plateCount).toBe(2);
    expect(tanaka?.baseCount).toBe(1);
    expect(tanaka?.clinicCount).toBe(1);

    const csv = buildUmpireTrackRecordCsv(records);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("田中 パパ");
  });

  it("registers /liff/umpire under player_docs (ルール・資料) without disturbing baseball_board adjacency", () => {
    const umpItem = QUICK_MENU_CATALOG.find((i) => i.id === "umpire");
    expect(umpItem?.href).toBe("/liff/umpire");
    expect(umpItem?.category).toBe("player_docs");
    expect(getBottomNavLabel("umpire")).toBe("審判サポート");

    const linksIdx = QUICK_MENU_CATALOG.findIndex((i) => i.id === "links");
    const umpIdx = QUICK_MENU_CATALOG.findIndex((i) => i.id === "umpire");
    expect(umpIdx).toBe(linksIdx + 1);

    const relatedIdx = QUICK_MENU_CATALOG.findIndex(
      (i) => i.id === "related_teams"
    );
    const boardIdx = QUICK_MENU_CATALOG.findIndex(
      (i) => i.id === "baseball_board"
    );
    expect(boardIdx).toBe(relatedIdx + 1);
  });

  it("classifies member categories (staff/father/mother/player/other) and filters skill list according to TeamUmpireSettings", () => {
    const demo = buildDemoUmpireHubBundle("2026-11-01");
    const defaultSettings = parseTeamUmpireSettings(null);
    expect(defaultSettings.enabledSkillCategories).toEqual([
      "staff",
      "father",
      "other",
    ]);

    const profileMap = new Map(
      demo.skillProfiles.map((p) => [p.memberId, p])
    );

    const defaultVisibleIds = demo.adultMembers
      .filter((m) =>
        isMemberVisibleInUmpireSkillList({
          member: m,
          profile: profileMap.get(m.id) || null,
          settings: defaultSettings,
        })
      )
      .map((m) => m.id);

    // 標準設定（スタッフ・父・その他）では監督・パパ・OBは表示され、母（スコアラー兼務含む）や選手は非表示
    expect(defaultVisibleIds).toContain("demo-m-1"); // 山下 監督 (staff)
    expect(defaultVisibleIds).toContain("demo-m-2"); // 田中 パパ (staff & father, role: umpire)
    expect(defaultVisibleIds).toContain("demo-m-4"); // 鈴木 パパ (father)
    expect(defaultVisibleIds).toContain("demo-m-11"); // 中村 OB (other)
    expect(defaultVisibleIds).not.toContain("demo-m-9"); // 佐藤 ママ (mother + scorer)
    expect(defaultVisibleIds).not.toContain("player:demo-p-1"); // 鈴木 蓮 (player)

    // 「母」と「選手」をONにすると両方表示される
    const withMotherAndPlayer = parseTeamUmpireSettings({
      enabledSkillCategories: ["staff", "father", "mother", "player"],
    });
    const expandedVisibleIds = demo.adultMembers
      .filter((m) =>
        isMemberVisibleInUmpireSkillList({
          member: m,
          profile: profileMap.get(m.id) || null,
          settings: withMotherAndPlayer,
        })
      )
      .map((m) => m.id);
    expect(expandedVisibleIds).toContain("demo-m-9");
    expect(expandedVisibleIds).toContain("player:demo-p-1");

    // 氏名のキーワードなし保護者でも手動カテゴリー上書き（memberCategory: "mother"）で正確に母として扱われる
    const ambiguousParent = classifyUmpireMemberCategories({
      memberType: "parent",
      role: "parent",
      name: "佐藤 美咲",
      hasKids: true,
      categoryOverride: "mother",
    });
    expect(ambiguousParent.effectiveCategories).toEqual(["mother"]);
    expect(ambiguousParent.primaryCategory).toBe("mother");

    // 父のみ有効にしても、役職「審判」メンバーは alwaysIncludeUmpireRole=true により常時表示される
    const pureUmpireStaff = {
      id: "m-ump-staff",
      name: "佐々木 審判員",
      nameKana: "ささき",
      memberType: "other",
      role: "umpire",
      subRoles: [],
      isFatherOrStaff: true,
      isMe: false,
      ...classifyUmpireMemberCategories({
        memberType: "other",
        role: "umpire",
        name: "佐々木 審判員",
        hasKids: false,
      }),
    };
    expect(
      isMemberVisibleInUmpireSkillList({
        member: pureUmpireStaff,
        profile: null,
        settings: parseTeamUmpireSettings({
          enabledSkillCategories: ["father"],
          alwaysIncludeUmpireRole: true,
        }),
      })
    ).toBe(true);
  });

  it("escapes CSV formula injection prefixes (=, +, -, @) in buildUmpireTrackRecordCsv", () => {
    const demo = buildDemoUmpireHubBundle("〇〇チーム");
    const firstRec = demo.trackRecords[0]!;
    const csv = buildUmpireTrackRecordCsv([
      {
        ...firstRec,
        memberName: "=CMD|' /C calc'!A0",
      },
    ]);
    expect(csv).toContain("'=CMD");
  });
});
