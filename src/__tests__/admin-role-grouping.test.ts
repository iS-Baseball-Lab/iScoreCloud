// filepath: src/__tests__/admin-role-grouping.test.ts
import { describe, expect, it } from "vitest";
import {
  normalizeAttendanceGroupOverride,
  parseTeamRoleDefinitions,
  resolveAdultMemberGroupAffiliation,
  resolvePrimaryStaffRoleKey,
  ROLES,
  toStoredAttendanceGroup,
  type TeamRoleDefinition,
} from "@/lib/roles";
import {
  classifyTeamAttendanceRosters,
  isMemberAttendanceTarget,
  resolveInitialAttendanceBoardGroup,
} from "@/lib/liff/group-attendance";
import { buildTeamNoticeRecipients } from "@/lib/liff/notices-schema";
import {
  buildTeamHouseholdUnits,
  buildTeamResponseUnits,
} from "@/lib/liff/special-events-schema";
import { classifyUmpireMemberCategories } from "@/lib/liff/umpire-schema";

function buildCustomRoleDefs(
  overrides: Record<
    string,
    Partial<TeamRoleDefinition["permissions"]>
  >
): TeamRoleDefinition[] {
  const base = parseTeamRoleDefinitions(null, null);
  return base.map((def) => {
    const patch = overrides[def.role];
    if (!patch) return def;
    return {
      ...def,
      permissions: {
        ...def.permissions,
        ...patch,
      },
    };
  });
}

describe("IT管理者 (admin) group classification & concurrent role resolution", () => {
  it("excludes pure IT管理者 from both スタッフ and 保護者 regardless of memberType", () => {
    for (const memberType of ["staff", "parent", "other"] as const) {
      const res = resolveAdultMemberGroupAffiliation({
        role: ROLES.ADMIN,
        subRoles: [],
        memberType,
        name: "システム 太郎",
        hasKids: false,
      });
      expect(res.hasAdminRole).toBe(true);
      expect(res.includeInStaff).toBe(false);
      expect(res.includeInParent).toBe(false);
      expect(res.primaryGroup).toBe("none");
    }
  });

  it("places IT管理者 with staff concurrent roles into スタッフ only", () => {
    for (const staffRole of [
      ROLES.STAFF,
      ROLES.COACH,
      ROLES.MANAGER,
      ROLES.SCORER,
      ROLES.UMPIRE,
    ] as const) {
      const res = resolveAdultMemberGroupAffiliation({
        role: ROLES.ADMIN,
        subRoles: [staffRole],
        memberType: "other",
        name: "兼任 指導者",
        hasKids: false,
      });
      expect(res.includeInStaff).toBe(true);
      expect(res.includeInParent).toBe(false);
      expect(res.primaryGroup).toBe("staff");
      expect(res.staffRoleKeys).toEqual([staffRole]);
    }

    const primaryStaff = resolveAdultMemberGroupAffiliation({
      role: ROLES.MANAGER,
      subRoles: JSON.stringify([ROLES.ADMIN]),
      memberType: "staff",
      name: "監督 太郎",
      hasKids: false,
    });
    expect(primaryStaff.includeInStaff).toBe(true);
    expect(primaryStaff.includeInParent).toBe(false);
    expect(primaryStaff.primaryGroup).toBe("staff");
    expect(resolvePrimaryStaffRoleKey(primaryStaff.staffRoleKeys)).toBe(
      ROLES.MANAGER
    );
  });

  it("places IT管理者 with parent concurrent role (or vice versa) into 保護者 only", () => {
    const adminWithParent = resolveAdultMemberGroupAffiliation({
      role: ROLES.ADMIN,
      subRoles: [ROLES.PARENT],
      memberType: "staff",
      name: "保護者 代表",
      hasKids: false,
    });
    expect(adminWithParent.includeInStaff).toBe(false);
    expect(adminWithParent.includeInParent).toBe(true);
    expect(adminWithParent.primaryGroup).toBe("parent");

    const parentWithAdmin = resolveAdultMemberGroupAffiliation({
      role: ROLES.PARENT,
      subRoles: JSON.stringify([ROLES.ADMIN]),
      memberType: "parent",
      name: "佐藤 母",
      hasKids: false,
    });
    expect(parentWithAdmin.includeInStaff).toBe(false);
    expect(parentWithAdmin.includeInParent).toBe(true);
    expect(parentWithAdmin.primaryGroup).toBe("parent");
    expect(parentWithAdmin.isMother).toBe(true);

    const adminWithKidsOnly = resolveAdultMemberGroupAffiliation({
      role: ROLES.ADMIN,
      subRoles: [],
      memberType: "staff",
      name: "田中 父",
      hasKids: true,
    });
    expect(adminWithKidsOnly.includeInStaff).toBe(false);
    expect(adminWithKidsOnly.includeInParent).toBe(true);
    expect(adminWithKidsOnly.primaryGroup).toBe("parent");
  });

  it("picks the higher-permission group when IT管理者 holds BOTH staff and parent roles", () => {
    // Default permissions: staff (4 perms) > parent (1 perm) -> staff
    const defaultBoth = resolveAdultMemberGroupAffiliation({
      role: ROLES.ADMIN,
      subRoles: [ROLES.STAFF, ROLES.PARENT],
      memberType: "parent",
      name: "兼任 太郎",
      hasKids: true,
    });
    expect(defaultBoth.includeInStaff).toBe(true);
    expect(defaultBoth.includeInParent).toBe(false);
    expect(defaultBoth.primaryGroup).toBe("staff");

    // Custom permissions: parent has more enabled axes than staff -> parent
    const parentMorePermsDefs = buildCustomRoleDefs({
      parent: {
        canManageOps: true,
        canManagePlayers: true,
        canEditSchedule: true,
        canEditCarpool: true,
        canMutate: true,
      },
      staff: {
        canManagePlayers: false,
        canEditSchedule: false,
        canEditCarpool: true,
        canMutate: true,
      },
    });
    const customParentWins = resolveAdultMemberGroupAffiliation({
      role: ROLES.ADMIN,
      subRoles: [ROLES.STAFF, ROLES.PARENT],
      memberType: "staff",
      name: "兼任 次郎",
      hasKids: false,
      roleDefinitions: parentMorePermsDefs,
    });
    expect(customParentWins.includeInStaff).toBe(false);
    expect(customParentWins.includeInParent).toBe(true);
    expect(customParentWins.primaryGroup).toBe("parent");

    // Tied enabled permission count (both have 2 perms): authority weight breaks tie
    const tiedCountParentHigherWeightDefs = buildCustomRoleDefs({
      parent: {
        canManagePlayers: true, // weight 16
        canMutate: true,        // weight 1 => total 17
      },
      staff: {
        canManagePlayers: false,
        canEditSchedule: false,
        canEditCarpool: true,   // weight 2
        canMutate: true,        // weight 1 => total 3
      },
    });
    const tiedParentWins = resolveAdultMemberGroupAffiliation({
      role: ROLES.ADMIN,
      subRoles: [ROLES.STAFF, ROLES.PARENT],
      memberType: "parent",
      name: "重み 次郎",
      hasKids: false,
      roleDefinitions: tiedCountParentHigherWeightDefs,
    });
    expect(tiedParentWins.primaryGroup).toBe("parent");
    expect(tiedParentWins.includeInStaff).toBe(false);
    expect(tiedParentWins.includeInParent).toBe(true);

    const tiedCountStaffHigherWeightDefs = buildCustomRoleDefs({
      parent: {
        canEditSchedule: true,  // weight 4
        canMutate: true,        // weight 1 => total 5
      },
      staff: {
        canManagePlayers: false,
        canEditSchedule: false,
        canEditCarpool: false,
        canEditScore: true,     // weight 8
        canMutate: true,        // weight 1 => total 9
      },
    });
    const tiedStaffWins = resolveAdultMemberGroupAffiliation({
      role: ROLES.ADMIN,
      subRoles: [ROLES.STAFF, ROLES.PARENT],
      memberType: "parent",
      name: "重み 三郎",
      hasKids: false,
      roleDefinitions: tiedCountStaffHigherWeightDefs,
    });
    expect(tiedStaffWins.primaryGroup).toBe("staff");
    expect(tiedStaffWins.includeInStaff).toBe(true);
    expect(tiedStaffWins.includeInParent).toBe(false);
  });

  it("handles viewer/player early exit, keeps non-admin parents out of スタッフ by default, and keeps pure manager staff-only", () => {
    const viewer = resolveAdultMemberGroupAffiliation({
      role: ROLES.VIEWER,
      memberType: "parent",
      name: "OB 太郎",
      hasKids: false,
    });
    expect(viewer.includeInStaff).toBe(false);
    expect(viewer.includeInParent).toBe(false);
    expect(viewer.primaryGroup).toBe("none");

    const dadCoach = resolveAdultMemberGroupAffiliation({
      role: ROLES.COACH,
      memberType: "staff",
      name: "山田 父",
      hasKids: true,
    });
    expect(dadCoach.includeInStaff).toBe(false);
    expect(dadCoach.includeInParent).toBe(true);
    expect(dadCoach.primaryGroup).toBe("parent");
    expect(dadCoach.resolvedAttendanceGroup).toBe("father");

    const pureManagerNoKeyword = resolveAdultMemberGroupAffiliation({
      role: ROLES.MANAGER,
      memberType: "staff",
      name: "田中 一郎",
      hasKids: false,
    });
    expect(pureManagerNoKeyword.includeInStaff).toBe(true);
    expect(pureManagerNoKeyword.includeInParent).toBe(false);
    expect(pureManagerNoKeyword.primaryGroup).toBe("staff");

    const customHeadCoachDefs = parseTeamRoleDefinitions(
      JSON.stringify({
        version: 1,
        customRoles: [
          {
            role: "custom_head_coach",
            label: "ヘッドコーチ",
            permissions: {
              canManageOps: true,
              canEditScore: true,
              canMutate: true,
            },
          },
        ],
      }),
      null
    );
    const adminWithCustomStaffAndParent = resolveAdultMemberGroupAffiliation({
      role: ROLES.ADMIN,
      subRoles: ["custom_head_coach", ROLES.PARENT],
      memberType: "parent",
      name: "佐藤 太郎",
      hasKids: false,
      roleDefinitions: customHeadCoachDefs,
    });
    expect(adminWithCustomStaffAndParent.staffRoleKeys).toEqual(["custom_head_coach"]);
    expect(adminWithCustomStaffAndParent.primaryGroup).toBe("staff");
    expect(adminWithCustomStaffAndParent.includeInStaff).toBe(true);
    expect(adminWithCustomStaffAndParent.includeInParent).toBe(false);
  });

  it("applies exact IT管理者 rules in classifyTeamAttendanceRosters", () => {
    const parentHeavyDefs = buildCustomRoleDefs({
      parent: {
        canManageOps: true,
        canManagePlayers: true,
        canEditSchedule: true,
        canEditCarpool: true,
        canMutate: true,
      },
      staff: {
        canManagePlayers: false,
        canEditSchedule: false,
        canEditCarpool: true,
        canMutate: true,
      },
    });

    const commonInput = {
      players: [{ id: "p1", name: "山田 太郎", isActive: true, conditionStatus: "active" }],
      teamMembers: [
        {
          id: "m_pure_admin",
          name: "純粋 IT管理者",
          memberType: "staff",
          role: "admin",
          subRoles: null,
          status: "active",
        },
        {
          id: "m_admin_staff",
          name: "兼務スタッフ IT管理者",
          memberType: "other",
          role: "admin",
          subRoles: JSON.stringify(["staff"]),
          status: "active",
        },
        {
          id: "m_admin_parent",
          name: "兼務保護者 IT管理者",
          memberType: "staff",
          role: "admin",
          subRoles: JSON.stringify(["parent"]),
          status: "active",
        },
        {
          id: "m_parent_admin_mom",
          name: "山田 母",
          memberType: "parent",
          role: "parent",
          subRoles: JSON.stringify(["admin"]),
          status: "active",
        },
        {
          id: "m_admin_both",
          name: "両方兼務 IT管理者",
          memberType: "parent",
          role: "admin",
          subRoles: JSON.stringify(["staff", "parent"]),
          status: "active",
        },
      ],
      relations: [{ parentId: "m_parent_admin_mom", childId: "p1" }],
      dateKey: "2026-06-01",
      todayKey: "2026-06-01",
    };

    const defaultRosters = classifyTeamAttendanceRosters(commonInput);
    expect(defaultRosters.staffIds).toEqual(["m_admin_staff", "m_admin_both"]);
    expect(defaultRosters.fatherIds).toEqual(["m_admin_parent"]);
    expect(defaultRosters.motherIds).toEqual(["m_parent_admin_mom"]);
    expect(defaultRosters.uniqueAllIds).not.toContain("m_pure_admin");

    const customRosters = classifyTeamAttendanceRosters({
      ...commonInput,
      roleDefinitions: parentHeavyDefs,
    });
    expect(customRosters.staffIds).toEqual(["m_admin_staff"]);
    expect(customRosters.fatherIds).toEqual(["m_admin_parent", "m_admin_both"]);
    expect(customRosters.motherIds).toEqual(["m_parent_admin_mom"]);
    expect(customRosters.uniqueAllIds).not.toContain("m_pure_admin");
  });

  it("applies exact IT管理者 rules in buildTeamNoticeRecipients", () => {
    const parentHeavyDefs = buildCustomRoleDefs({
      parent: {
        canManageOps: true,
        canManagePlayers: true,
        canEditSchedule: true,
        canEditCarpool: true,
        canMutate: true,
      },
      staff: {
        canManagePlayers: false,
        canEditSchedule: false,
        canEditCarpool: true,
        canMutate: true,
      },
    });

    const baseMembers = [
      { id: "m_pure_admin", name: "純粋 IT管理者", memberType: "staff", role: "admin", status: "active" },
      { id: "m_admin_staff", name: "兼務スタッフ IT管理者", memberType: "other", role: "admin", subRoles: '["coach"]', status: "active" },
      { id: "m_admin_parent", name: "兼務保護者 IT管理者", memberType: "staff", role: "admin", subRoles: '["parent"]', status: "active" },
      { id: "m_admin_both", name: "両方兼務 IT管理者", memberType: "parent", role: "admin", subRoles: '["staff","parent"]', status: "active" },
    ];

    const defaultRes = buildTeamNoticeRecipients({
      teamMembers: baseMembers,
      players: [],
      relations: [],
      candidateUserIds: [],
      todayKey: "2026-06-01",
    });
    expect(defaultRes.recipients.find((r) => r.memberKey === "m_pure_admin")?.group).toBe("other");
    expect(defaultRes.recipients.find((r) => r.memberKey === "m_admin_staff")?.group).toBe("staff");
    expect(defaultRes.recipients.find((r) => r.memberKey === "m_admin_parent")?.group).toBe("parent");
    expect(defaultRes.recipients.find((r) => r.memberKey === "m_admin_both")?.group).toBe("staff");

    const customRes = buildTeamNoticeRecipients({
      teamMembers: baseMembers,
      players: [],
      relations: [],
      candidateUserIds: [],
      todayKey: "2026-06-01",
      roleDefinitions: parentHeavyDefs,
    });
    expect(customRes.recipients.find((r) => r.memberKey === "m_admin_both")?.group).toBe("parent");
  });

  it("applies exact IT管理者 rules in buildTeamHouseholdUnits & buildTeamResponseUnits without fake self-unit", () => {
    const parentHeavyDefs = buildCustomRoleDefs({
      parent: {
        canManageOps: true,
        canManagePlayers: true,
        canEditSchedule: true,
        canEditCarpool: true,
        canMutate: true,
      },
      staff: {
        canManagePlayers: false,
        canEditSchedule: false,
        canEditCarpool: true,
        canMutate: true,
      },
    });

    const teamMembers = [
      { id: "m_pure_admin", userId: "u_pure_admin", name: "純粋 IT管理者", memberType: "staff", role: "admin", status: "active" },
      { id: "m_admin_staff", userId: "u_admin_staff", name: "兼務スタッフ IT管理者", memberType: "other", role: "admin", subRoles: '["staff"]', status: "active" },
      { id: "m_admin_parent", userId: "u_admin_parent", name: "兼務保護者 IT管理者", memberType: "staff", role: "admin", subRoles: '["parent"]', status: "active" },
      { id: "m_admin_both", userId: "u_admin_both", name: "両方兼務 IT管理者", memberType: "parent", role: "admin", subRoles: '["staff","parent"]', status: "active" },
    ];

    const hhDefault = buildTeamHouseholdUnits({
      players: [],
      teamMembers,
      relations: [],
      candidateUserIds: ["u_pure_admin"],
      callerUserName: "純粋 IT管理者",
      includeStaff: true,
    });
    // 純粋IT管理者はスタッフにも家族にも入らず、擬似 self-unit も生成されない
    expect(hhDefault.units.some((u) => u.householdKey === "hh_m_m_pure_admin")).toBe(false);
    expect(hhDefault.units.some((u) => u.householdKey === "hh_self_u_pure_admin")).toBe(false);
    expect(hhDefault.myHouseholdKey).toBeNull();

    expect(
      hhDefault.units.find((u) => u.householdKey === "hh_m_m_admin_staff")?.sortCategory
    ).toBe("staff");
    expect(
      hhDefault.units.find((u) => u.householdKey === "hh_m_m_admin_parent")?.sortCategory
    ).toBe("family");
    expect(
      hhDefault.units.find((u) => u.householdKey === "hh_m_m_admin_both")?.sortCategory
    ).toBe("staff");

    const hhCustom = buildTeamHouseholdUnits({
      players: [],
      teamMembers,
      relations: [],
      includeStaff: true,
      roleDefinitions: parentHeavyDefs,
    });
    expect(
      hhCustom.units.find((u) => u.householdKey === "hh_m_m_admin_both")?.sortCategory
    ).toBe("family");

    const indDefault = buildTeamResponseUnits({
      players: [],
      teamMembers,
      relations: [],
      candidateUserIds: ["u_pure_admin"],
      callerUserName: "純粋 IT管理者",
      includeStaff: true,
      responseUnit: "individual",
    });
    expect(indDefault.units.some((u) => u.householdKey === "ind_m_m_pure_admin")).toBe(false);
    expect(indDefault.units.some((u) => u.householdKey === "hh_self_u_pure_admin")).toBe(false);
    expect(indDefault.myHouseholdKey).toBeNull();
  });

  it("applies exact IT管理者 rules in classifyUmpireMemberCategories", () => {
    const parentHeavyDefs = buildCustomRoleDefs({
      parent: {
        canManageOps: true,
        canManagePlayers: true,
        canEditSchedule: true,
        canEditCarpool: true,
        canMutate: true,
      },
      staff: {
        canManagePlayers: false,
        canEditSchedule: false,
        canEditCarpool: true,
        canMutate: true,
      },
    });

    expect(
      classifyUmpireMemberCategories({
        role: "admin",
        subRoles: [],
        memberType: "staff",
        name: "純粋 IT管理者",
        hasKids: false,
      }).effectiveCategories
    ).toEqual(["other"]);

    expect(
      classifyUmpireMemberCategories({
        role: "admin",
        subRoles: ["staff"],
        memberType: "other",
        name: "兼務スタッフ IT管理者",
        hasKids: false,
      }).effectiveCategories
    ).toEqual(["staff"]);

    expect(
      classifyUmpireMemberCategories({
        role: "admin",
        subRoles: ["parent"],
        memberType: "staff",
        name: "兼務保護者 母",
        hasKids: false,
      }).effectiveCategories
    ).toEqual(["mother"]);

    expect(
      classifyUmpireMemberCategories({
        role: "admin",
        subRoles: ["parent"],
        memberType: "staff",
        name: "兼務保護者 父",
        hasKids: false,
      }).effectiveCategories
    ).toEqual(["father"]);

    expect(
      classifyUmpireMemberCategories({
        role: "admin",
        subRoles: ["staff", "parent"],
        memberType: "parent",
        name: "両方兼務 太郎",
        hasKids: false,
      }).effectiveCategories
    ).toEqual(["staff"]);

    expect(
      classifyUmpireMemberCategories({
        role: "admin",
        subRoles: ["staff", "parent"],
        memberType: "parent",
        name: "両方兼務 太郎",
        hasKids: false,
        roleDefinitions: parentHeavyDefs,
      }).effectiveCategories
    ).toEqual(["father"]);
  });

  it("never places non-admin parents with scorer/umpire/coach/staff/custom subRoles into スタッフ", () => {
    const customParentOfficerDefs = parseTeamRoleDefinitions(
      JSON.stringify({
        version: 1,
        customRoles: [
          {
            role: "custom_officer",
            label: "父母会役員",
            permissions: {
              canManageOps: true,
              canEditSchedule: true,
              canMutate: true,
            },
          },
        ],
      }),
      null
    );

    for (const subRole of [
      ROLES.SCORER,
      ROLES.UMPIRE,
      ROLES.COACH,
      ROLES.STAFF,
      ROLES.MANAGER,
      "custom_officer",
    ]) {
      const mom = resolveAdultMemberGroupAffiliation({
        role: ROLES.PARENT,
        subRoles: [subRole],
        memberType: "parent",
        name: "鈴木 母",
        hasKids: true,
        roleDefinitions: customParentOfficerDefs,
      });
      expect(mom.includeInStaff).toBe(false);
      expect(mom.includeInParent).toBe(true);
      expect(mom.primaryGroup).toBe("parent");
      expect(mom.isMother).toBe(true);
      expect(mom.resolvedAttendanceGroup).toBe("mother");

      const dad = resolveAdultMemberGroupAffiliation({
        role: ROLES.PARENT,
        subRoles: [subRole],
        memberType: "parent",
        name: "伊藤 一郎",
        hasKids: false,
        roleDefinitions: customParentOfficerDefs,
      });
      expect(dad.includeInStaff).toBe(false);
      expect(dad.includeInParent).toBe(true);
      expect(dad.primaryGroup).toBe("parent");
      expect(dad.isMother).toBe(false);
      expect(dad.resolvedAttendanceGroup).toBe("father");
    }

    const rosters = classifyTeamAttendanceRosters({
      players: [
        { id: "p1", name: "鈴木 翔太", isActive: true, conditionStatus: "active" },
      ],
      teamMembers: [
        {
          id: "m_mom_scorer",
          name: "鈴木 母",
          memberType: "parent",
          role: "parent",
          subRoles: JSON.stringify(["scorer", "umpire"]),
          status: "active",
        },
        {
          id: "m_dad_coach",
          name: "鈴木 父",
          memberType: "staff",
          role: "coach",
          subRoles: JSON.stringify(["parent"]),
          status: "active",
        },
        {
          id: "m_pure_coach",
          name: "中村 コーチ",
          memberType: "staff",
          role: "coach",
          subRoles: null,
          status: "active",
        },
      ],
      relations: [
        { parentId: "m_mom_scorer", childId: "p1" },
        { parentId: "m_dad_coach", childId: "p1" },
      ],
      dateKey: "2026-06-01",
      todayKey: "2026-06-01",
      roleDefinitions: customParentOfficerDefs,
    });

    expect(rosters.motherIds).toEqual(["m_mom_scorer"]);
    expect(rosters.fatherIds).toEqual(["m_dad_coach"]);
    expect(rosters.staffIds).toEqual(["m_pure_coach"]);
  });

  it("supports explicit attendanceGroup overrides (mother/father/staff/none/auto) and isAttendanceTarget sync", () => {
    expect(normalizeAttendanceGroupOverride(null, true)).toBe("auto");
    expect(normalizeAttendanceGroupOverride("auto", true)).toBe("auto");
    expect(normalizeAttendanceGroupOverride("mother", true)).toBe("mother");
    expect(normalizeAttendanceGroupOverride("father", true)).toBe("father");
    expect(normalizeAttendanceGroupOverride("staff", true)).toBe("staff");
    expect(normalizeAttendanceGroupOverride("none", true)).toBe("none");
    expect(normalizeAttendanceGroupOverride("staff", false)).toBe("none");
    expect(normalizeAttendanceGroupOverride(null, 0)).toBe("none");

    expect(toStoredAttendanceGroup("auto")).toBeNull();
    expect(toStoredAttendanceGroup("mother")).toBe("mother");
    expect(toStoredAttendanceGroup("father")).toBe("father");
    expect(toStoredAttendanceGroup("staff")).toBe("staff");
    expect(toStoredAttendanceGroup("none")).toBe("none");

    expect(isMemberAttendanceTarget({ isAttendanceTarget: true, attendanceGroup: "none" })).toBe(false);
    expect(isMemberAttendanceTarget({ isAttendanceTarget: true, attendanceGroup: "staff" })).toBe(true);

    // Pure IT管理者 forced to staff / mother / father
    expect(
      resolveAdultMemberGroupAffiliation({
        role: ROLES.ADMIN,
        memberType: "other",
        name: "システム 太郎",
        attendanceGroup: "staff",
      }).resolvedAttendanceGroup
    ).toBe("staff");

    // Parent forced to staff
    const momAsStaff = resolveAdultMemberGroupAffiliation({
      role: ROLES.PARENT,
      memberType: "parent",
      name: "田中 母",
      hasKids: true,
      attendanceGroup: "staff",
    });
    expect(momAsStaff.includeInStaff).toBe(true);
    expect(momAsStaff.includeInParent).toBe(false);
    expect(momAsStaff.resolvedAttendanceGroup).toBe("staff");

    // Pure coach set to 表示しない ("none")
    const hiddenCoach = resolveAdultMemberGroupAffiliation({
      role: ROLES.COACH,
      memberType: "staff",
      name: "顧問 先生",
      attendanceGroup: "none",
    });
    expect(hiddenCoach.includeInStaff).toBe(false);
    expect(hiddenCoach.includeInParent).toBe(false);
    expect(hiddenCoach.primaryGroup).toBe("none");
    expect(hiddenCoach.resolvedAttendanceGroup).toBe("none");

    // Viewer explicitly placed into staff
    const viewerStaff = resolveAdultMemberGroupAffiliation({
      role: ROLES.VIEWER,
      memberType: "other",
      name: "OB コーチ",
      attendanceGroup: "staff",
    });
    expect(viewerStaff.includeInStaff).toBe(true);
    expect(viewerStaff.resolvedAttendanceGroup).toBe("staff");

    const rosterOverride = classifyTeamAttendanceRosters({
      players: [{ id: "p1", name: "田中 健太", isActive: true, conditionStatus: "active" }],
      teamMembers: [
        {
          id: "m_dad_to_staff",
          name: "田中 父",
          memberType: "parent",
          role: "parent",
          attendanceGroup: "staff",
          isAttendanceTarget: true,
          status: "active",
        },
        {
          id: "m_admin_to_mother",
          name: "山田 システム",
          memberType: "other",
          role: "admin",
          attendanceGroup: "mother",
          isAttendanceTarget: true,
          status: "active",
        },
        {
          id: "m_mom_hidden",
          name: "佐藤 母",
          memberType: "parent",
          role: "parent",
          attendanceGroup: "none",
          isAttendanceTarget: true,
          status: "active",
        },
        {
          id: "m_coach_to_father",
          name: "高橋 コーチ",
          memberType: "staff",
          role: "coach",
          attendanceGroup: "father",
          isAttendanceTarget: true,
          status: "active",
        },
      ],
      relations: [{ parentId: "m_dad_to_staff", childId: "p1" }],
      dateKey: "2026-06-01",
      todayKey: "2026-06-01",
    });

    expect(rosterOverride.staffIds).toEqual(["m_dad_to_staff"]);
    expect(rosterOverride.motherIds).toEqual(["m_admin_to_mother"]);
    expect(rosterOverride.fatherIds).toEqual(["m_coach_to_father"]);
    expect(rosterOverride.excludedAttendanceMemberIds.has("m_mom_hidden")).toBe(true);
    expect(rosterOverride.uniqueAllIds).not.toContain("m_mom_hidden");
  });

  it("resolves initial attendance board tab for father, mother, staff, player, and hidden/admin members", () => {
    const baseLists = {
      fatherIds: ["m_father"],
      motherIds: ["m_mother"],
      staffIds: ["m_staff"],
    };

    expect(
      resolveInitialAttendanceBoardGroup({
        ...baseLists,
        myMemberId: "m_father",
      })
    ).toBe("father");

    expect(
      resolveInitialAttendanceBoardGroup({
        ...baseLists,
        myMemberId: "m_mother",
      })
    ).toBe("mother");

    expect(
      resolveInitialAttendanceBoardGroup({
        ...baseLists,
        myMemberId: "m_staff",
      })
    ).toBe("staff");

    // 選手本人アカウント（team_members レコードあり）
    expect(
      resolveInitialAttendanceBoardGroup({
        ...baseLists,
        myMemberId: "tm_player",
        isSelfPlayerAccount: true,
      })
    ).toBe("player");

    // 選手本人アカウント（players テーブルのみ紐付けで myMemberId が null）
    expect(
      resolveInitialAttendanceBoardGroup({
        ...baseLists,
        myMemberId: null,
        isSelfPlayerAccount: true,
      })
    ).toBe("player");

    // 出欠「表示しない」および純粋 IT管理者（どの成人グループにも属さない）→ 選手タブを開く
    expect(
      resolveInitialAttendanceBoardGroup({
        ...baseLists,
        myMemberId: "m_hidden_or_admin",
        isSelfPlayerAccount: false,
      })
    ).toBe("player");
  });
});
