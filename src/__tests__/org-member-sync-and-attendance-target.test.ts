// filepath: src/__tests__/org-member-sync-and-attendance-target.test.ts
import { describe, expect, it } from "vitest";
import {
  computeAdminMemberFilterSummary,
  filterAdminMembers,
  type AdminMemberListItem,
} from "@/lib/liff/admin-member-list";
import {
  classifyTeamAttendanceRosters,
  computeEventGroupAttendance,
  isMemberAttendanceTarget,
} from "@/lib/liff/group-attendance";
import {
  buildHubTickerFeed,
  DEFAULT_HUB_TICKER_CONFIG,
} from "@/lib/liff/hub-ticker";
import {
  findMatchingSiblingMemberRow,
  isMemberAttendanceTargetFlag,
  isMemberOrgWideFlag,
  normalizeSiblingAttendanceOverrides,
  resolveSyncedRolesForTargetSquad,
  type SiblingCandidateMemberRow,
} from "@/lib/liff/org-member-sync";
import { parseTeamRoleDefinitions, serializeTeamRolePermissionsJson } from "@/lib/roles";

describe("org-member-sync pure helpers", () => {
  it("normalizes boolean and sqlite integer flags safely", () => {
    expect(isMemberOrgWideFlag(null)).toBe(false);
    expect(isMemberOrgWideFlag({ isOrgWide: false })).toBe(false);
    expect(isMemberOrgWideFlag({ isOrgWide: 0 })).toBe(false);
    expect(isMemberOrgWideFlag({ isOrgWide: true })).toBe(true);
    expect(isMemberOrgWideFlag({ isOrgWide: 1 })).toBe(true);

    expect(isMemberAttendanceTargetFlag(null)).toBe(true);
    expect(isMemberAttendanceTargetFlag({ isAttendanceTarget: null })).toBe(true);
    expect(isMemberAttendanceTargetFlag({ isAttendanceTarget: true })).toBe(true);
    expect(isMemberAttendanceTargetFlag({ isAttendanceTarget: 1 })).toBe(true);
    expect(isMemberAttendanceTargetFlag({ isAttendanceTarget: false })).toBe(false);
    expect(isMemberAttendanceTargetFlag({ isAttendanceTarget: 0 })).toBe(false);
  });

  it("matches sibling member rows strictly by orgMemberKey -> userId -> safe name without colliding LINE users", () => {
    const candidates: SiblingCandidateMemberRow[] = [
      {
        id: "m_key",
        teamId: "team_b",
        userId: "u_1",
        name: "田中 監督",
        memberType: "staff",
        role: "manager",
        subRoles: null,
        isOrgWide: true,
        orgMemberKey: "key-1",
        isAttendanceTarget: false,
        status: "active",
      },
      {
        id: "m_uid",
        teamId: "team_b",
        userId: "u_2",
        name: "鈴木 事務局",
        memberType: "staff",
        role: "staff",
        subRoles: null,
        isOrgWide: false,
        orgMemberKey: null,
        isAttendanceTarget: true,
        status: "active",
      },
      {
        id: "m_manual",
        teamId: "team_b",
        userId: null,
        name: "佐藤 コーチ",
        memberType: "staff",
        role: "coach",
        subRoles: null,
        isOrgWide: false,
        orgMemberKey: null,
        isAttendanceTarget: true,
        status: "active",
      },
      {
        id: "m_other_line",
        teamId: "team_b",
        userId: "u_other",
        name: "高橋 太郎",
        memberType: "parent",
        role: "parent",
        subRoles: null,
        isOrgWide: false,
        orgMemberKey: null,
        isAttendanceTarget: true,
        status: "active",
      },
    ];

    // 1. orgMemberKey takes top priority even if name changed
    expect(
      findMatchingSiblingMemberRow(candidates, {
        orgMemberKey: "key-1",
        userId: "u_1",
        name: "田中 総監督",
        memberType: "staff",
      })?.id
    ).toBe("m_key");

    // 2. userId match
    expect(
      findMatchingSiblingMemberRow(candidates, {
        orgMemberKey: "key-new",
        userId: "u_2",
        name: "鈴木 会計",
        memberType: "staff",
      })?.id
    ).toBe("m_uid");

    // 3. manual row name match when target userId is null
    expect(
      findMatchingSiblingMemberRow(candidates, {
        orgMemberKey: "key-new-2",
        userId: "u_sato",
        name: "佐藤　コーチ",
        memberType: "staff",
      })?.id
    ).toBe("m_manual");

    // 4. never collide with a different LINE user who happens to share the same name
    expect(
      findMatchingSiblingMemberRow(candidates, {
        orgMemberKey: "key-new-3",
        userId: "u_different",
        name: "高橋 太郎",
        memberType: "parent",
      })
    ).toBeNull();

    // 5. never collide a manual source onto an already LINE-linked candidate
    expect(
      findMatchingSiblingMemberRow(candidates, {
        orgMemberKey: "key-new-4",
        userId: null,
        name: "高橋 太郎",
        memberType: "parent",
      })
    ).toBeNull();
  });

  it("maps custom roles safely when syncing to a sibling squad without that custom role", () => {
    const customDefs = parseTeamRoleDefinitions(null, null);
    customDefs.push({
      role: "custom_treasurer",
      isBuiltin: false,
      defaultLabel: "会計係",
      customLabel: "会計係",
      label: "会計係",
      badgeTone: "amber",
      summary: "会計",
      priority: 10,
      lockManageTeamOn: false,
      permissions: {
        canManageTeam: false,
        canManageOps: false,
        canManagePlayers: false,
        canEditScore: false,
        canEditSchedule: true,
        canEditCarpool: false,
        canMutate: true,
      },
    });
    const customJson = serializeTeamRolePermissionsJson(customDefs).json;

    // Target squad has the custom role -> preserve it
    expect(
      resolveSyncedRolesForTargetSquad({
        sourceRole: "custom_treasurer",
        sourceSubRoles: ["scorer", "coach"],
        sourceMemberType: "staff",
        targetRolePermissionsJson: customJson,
      })
    ).toEqual({
      role: "custom_treasurer",
      subRoles: ["scorer", "coach"],
    });

    // Target squad does NOT have custom_treasurer -> fall back to staff/existing role
    expect(
      resolveSyncedRolesForTargetSquad({
        sourceRole: "custom_treasurer",
        sourceSubRoles: ["scorer", "custom_missing"],
        sourceMemberType: "staff",
        targetRolePermissionsJson: null,
      })
    ).toEqual({
      role: "staff",
      subRoles: ["scorer"],
    });

    expect(
      normalizeSiblingAttendanceOverrides({
        team_b: true,
        team_c: false,
        invalid: "yes",
      })
    ).toEqual({ team_b: true, team_c: false });
  });
});

describe("isAttendanceTarget filtering in group attendance & hub ticker", () => {
  it("excludes non-attendance-target members from counts while keeping their linked children as targets", () => {
    expect(isMemberAttendanceTarget({ isAttendanceTarget: false })).toBe(false);
    expect(isMemberAttendanceTarget({ isAttendanceTarget: true })).toBe(true);

    const rosters = classifyTeamAttendanceRosters({
      players: [
        { id: "p1", name: "山田 翔太", isActive: true, conditionStatus: "active" },
        { id: "p2", name: "佐藤 蓮", isActive: true, conditionStatus: "active" },
      ],
      teamMembers: [
        {
          id: "m_director",
          name: "田中 総監督",
          memberType: "staff",
          role: "manager",
          status: "active",
          isAttendanceTarget: false,
        },
        {
          id: "m_coach",
          name: "鈴木 コーチ",
          memberType: "staff",
          role: "coach",
          status: "active",
          isAttendanceTarget: true,
        },
        {
          id: "m_dad_excluded",
          name: "山田 父",
          memberType: "parent",
          role: "admin",
          status: "active",
          isAttendanceTarget: false,
        },
        {
          id: "m_mom_active",
          name: "佐藤 母",
          memberType: "parent",
          role: "parent",
          status: "active",
          isAttendanceTarget: true,
        },
      ],
      relations: [
        { parentId: "m_dad_excluded", childId: "p1" },
        { parentId: "m_mom_active", childId: "p2" },
      ],
      dateKey: "2026-05-10",
      todayKey: "2026-05-01",
    });

    expect(rosters.playerIds).toEqual(["p1", "p2"]);
    expect(rosters.staffIds).toEqual(["m_coach"]);
    expect(rosters.fatherIds).toEqual([]);
    expect(rosters.motherIds).toEqual(["m_mom_active"]);
    expect(rosters.excludedAttendanceMemberIds.has("m_director")).toBe(true);
    expect(rosters.excludedAttendanceMemberIds.has("m_dad_excluded")).toBe(true);

    const summary = computeEventGroupAttendance(rosters, [
      { playerId: "p1", status: "duty" },
      { memberId: "m_coach", status: "help" },
      // Even if a stale attendance row exists for an excluded member, it must not inflate counts
      { memberId: "m_director", status: "duty" },
    ]);

    expect(summary.groupAttendCount.player.total).toBe(2);
    expect(summary.groupAttendCount.player.present).toBe(1);
    expect(summary.groupAttendCount.staff.total).toBe(1);
    expect(summary.groupAttendCount.staff.present).toBe(1);
    expect(summary.groupAttendCount.staff.pending).toBe(0);
    expect(summary.groupAttendCount.father.total).toBe(0);
    expect(summary.groupAttendCount.mother.total).toBe(1);
    expect(summary.groupAttendCount.mother.pending).toBe(1);
  });

  it("suppresses unanswered regular event ticker reminder when isMyAttendanceTarget is false", () => {
    const baseInput = {
      config: DEFAULT_HUB_TICKER_CONFIG,
      events: [
        {
          id: "ev-1",
          title: "通常練習",
          date: "5/10(日)",
          dateStr: "2026-05-10",
          myStatus: "pending" as const,
        },
      ],
      matches: [],
      specialEvents: [],
      canManage: false,
      nowDate: new Date("2026-05-05T00:00:00.000Z"),
    };

    const withTarget = buildHubTickerFeed({
      ...baseInput,
      serverContext: {
        activeConvoyCars: 0,
        convoyDestination: null,
        liveReport: null,
        latestAlbum: null,
        pendingMemberCount: 0,
        slogan: null,
        myMatchIdentity: null,
        isMyAttendanceTarget: true,
      },
    });
    expect(withTarget.some((it) => it.id.startsWith("my-unanswered-ev:"))).toBe(
      true
    );

    const withoutTarget = buildHubTickerFeed({
      ...baseInput,
      serverContext: {
        activeConvoyCars: 0,
        convoyDestination: null,
        liveReport: null,
        latestAlbum: null,
        pendingMemberCount: 0,
        slogan: null,
        myMatchIdentity: null,
        isMyAttendanceTarget: false,
      },
    });
    expect(
      withoutTarget.some((it) => it.id.startsWith("my-unanswered-ev:"))
    ).toBe(false);
  });
});

describe("admin-member-list org_wide and attendance_excluded filters", () => {
  const roleDefs = parseTeamRoleDefinitions(null, null);
  const members: AdminMemberListItem[] = [
    {
      memberId: "m1",
      userId: "u1",
      name: "田中 総監督",
      role: "manager",
      memberType: "staff",
      isLineLinked: true,
      isOrgWide: true,
      isAttendanceTarget: true,
    },
    {
      memberId: "m2",
      userId: "u2",
      name: "山田 事務局",
      role: "admin",
      memberType: "staff",
      isLineLinked: true,
      isOrgWide: true,
      isAttendanceTarget: false,
    },
    {
      memberId: "m3",
      userId: "u3",
      name: "佐藤 母",
      role: "parent",
      memberType: "parent",
      isLineLinked: true,
      isOrgWide: false,
      isAttendanceTarget: true,
    },
  ];

  it("computes counts and filters by org_wide, attendance_excluded, and keyword search", () => {
    const summary = computeAdminMemberFilterSummary(members, roleDefs);
    expect(summary.orgWideCount).toBe(2);
    expect(summary.attendanceExcludedCount).toBe(1);

    expect(
      filterAdminMembers(members, {
        filter: "org_wide",
        searchQuery: "",
        roleDefinitions: roleDefs,
      }).map((m) => m.memberId)
    ).toEqual(["m1", "m2"]);

    expect(
      filterAdminMembers(members, {
        filter: "attendance_excluded",
        searchQuery: "",
        roleDefinitions: roleDefs,
      }).map((m) => m.memberId)
    ).toEqual(["m2"]);

    expect(
      filterAdminMembers(members, {
        filter: "all",
        searchQuery: "出欠対象外",
        roleDefinitions: roleDefs,
      }).map((m) => m.memberId)
    ).toEqual(["m2"]);
  });
});
