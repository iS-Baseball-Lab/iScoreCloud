// filepath: src/lib/liff/org-member-sync.ts
import { and, eq, inArray } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import {
  attendances,
  eventCarpoolRiders,
  eventEquipments,
  teamEquipments,
  teamGroupMembers,
  teamMembers,
  teamNoticeReads,
  teamFeeRecords,
  teamUmpireProfiles,
  teams,
} from "@/db/schema";
import { cleanupDeletedMemberPlayerLinks } from "@/lib/liff/admin-member-links";
import {
  evaluateEffectiveRolePermissions,
  parseTeamRoleDefinitions,
} from "@/lib/roles";
import { parseSubRolesList, type CallerTeamAccess } from "@/lib/team-access";

export interface SiblingSquadSummary {
  id: string;
  name: string;
  year: number;
  tier: string | null;
  isCurrent: boolean;
  canManage: boolean;
}

export interface LinkedSquadMemberState {
  teamId: string;
  teamName: string;
  year: number;
  tier: string | null;
  memberId: string;
  isAttendanceTarget: boolean;
  canManage: boolean;
}

export interface OrgSyncSourceMember {
  id: string;
  teamId: string;
  userId: string | null;
  name: string;
  nameKana: string | null;
  memberType: string;
  phone: string | null;
  email: string | null;
  avatarUrl?: string | null;
  role: string;
  subRoles: string[];
  orgMemberKey: string;
  attendanceGroup?: string | null;
}

export interface SiblingCandidateMemberRow {
  id: string;
  teamId: string;
  userId: string | null;
  name: string | null;
  memberType: string | null;
  role: string;
  subRoles: string | null;
  isOrgWide: boolean | number | null;
  orgMemberKey: string | null;
  isAttendanceTarget: boolean | number | null;
  attendanceGroup?: string | null;
  status: string;
}

export function isMemberOrgWideFlag(
  member: { isOrgWide?: boolean | number | null } | null | undefined
): boolean {
  if (!member) return false;
  return member.isOrgWide === true || member.isOrgWide === 1;
}

export function isMemberAttendanceTargetFlag(
  member:
    | {
        isAttendanceTarget?: boolean | number | null;
        attendanceGroup?: string | null;
      }
    | null
    | undefined
): boolean {
  if (!member) return true;
  if ((member.attendanceGroup || "").trim().toLowerCase() === "none") {
    return false;
  }
  return member.isAttendanceTarget !== false && member.isAttendanceTarget !== 0;
}

export function normalizeMemberNameKey(raw: string | null | undefined): string {
  return (raw || "").replace(/[\s\u3000]+/g, "").trim().toLowerCase();
}

export function normalizeSiblingAttendanceOverrides(
  raw: unknown
): Record<string, boolean> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = k.trim();
    if (!cleanKey) continue;
    if (typeof v === "boolean") {
      out[cleanKey] = v;
    }
  }
  return out;
}

/**
 * 同期先編成の役職定義（独自カスタム役職の有無）に合わせて安全に主役職・兼務ロールを解決する
 */
export function resolveSyncedRolesForTargetSquad(params: {
  sourceRole: string;
  sourceSubRoles: readonly string[];
  sourceMemberType: string;
  targetRolePermissionsJson: string | null | undefined;
  existingTargetRole?: string | null;
}): { role: string; subRoles: string[] } {
  const defs = parseTeamRoleDefinitions(params.targetRolePermissionsJson, null);
  const validSet = new Set(defs.map((d) => d.role.toLowerCase()));

  const normSourceRole = (params.sourceRole || "parent").trim().toLowerCase();
  const normExistingRole = (params.existingTargetRole || "").trim().toLowerCase();
  const fallbackRole =
    params.sourceMemberType === "staff"
      ? "staff"
      : params.sourceMemberType === "player"
      ? "player"
      : "parent";

  const role = validSet.has(normSourceRole)
    ? normSourceRole
    : normExistingRole && validSet.has(normExistingRole)
    ? normExistingRole
    : validSet.has(fallbackRole)
    ? fallbackRole
    : "parent";

  const subRoles = Array.from(
    new Set(
      params.sourceSubRoles
        .map((sr) => sr.trim().toLowerCase())
        .filter((sr) => sr && sr !== role && validSet.has(sr))
    )
  );

  return { role, subRoles };
}

/**
 * 同期先編成（sibling squad）の既存メンバー一覧から、同一人物とみなせる既存レコードを厳密優先順位で特定する
 * 1. `orgMemberKey` 一致
 * 2. `userId` 一致（両方非空の場合）
 * 3. 同一正規化氏名 かつ LINEアカウント衝突なし（相手の `userId` が未設定または同一）
 */
export function findMatchingSiblingMemberRow<T extends SiblingCandidateMemberRow>(
  candidates: readonly T[],
  source: {
    orgMemberKey: string;
    userId: string | null;
    name: string;
    memberType: string;
  }
): T | null {
  const activeOrPending = candidates.filter((c) => c.status !== "rejected");
  if (activeOrPending.length === 0) return null;

  if (source.orgMemberKey) {
    const byKey = activeOrPending.find(
      (c) => c.orgMemberKey && c.orgMemberKey === source.orgMemberKey
    );
    if (byKey) return byKey;
  }

  if (source.userId) {
    const byUser = activeOrPending.find(
      (c) => c.userId && c.userId === source.userId
    );
    if (byUser) return byUser;
  }

  const sourceNameKey = normalizeMemberNameKey(source.name);
  if (!sourceNameKey) return null;

  const byName = activeOrPending.find((c) => {
    if (normalizeMemberNameKey(c.name) !== sourceNameKey) return false;
    // 別LINEアカウントが既に紐付いている他人は絶対に衝突させない
    if (c.userId && source.userId && c.userId !== source.userId) return false;
    if (c.userId && !source.userId) return false;
    // 選手本人アカウントと保護者/スタッフの同名誤結合を防止
    if (source.memberType === "player" && c.memberType !== "player") return false;
    if (source.memberType !== "player" && c.memberType === "player") return false;
    return true;
  });

  return byName || null;
}

function parseSubLabelsMapSafe(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === "string" && v.trim()) {
          out[k] = v.trim();
        }
      }
      return out;
    }
  } catch {
    // ignore malformed json
  }
  return {};
}

/**
 * 単一編成内のメンバー1件と関連テーブル参照を安全に削除する（最後の管理者ロックアウト防止付）
 */
export async function deleteSingleSquadMemberSafely(
  db: DrizzleD1Database,
  params: {
    teamId: string;
    memberId: string;
    isSystemAdmin: boolean;
  }
): Promise<{ deleted: boolean; skippedReason?: string }> {
  const [teamRow, allActive] = await Promise.all([
    db
      .select({
        rolePermissionsJson: teams.rolePermissionsJson,
        memberSubLabels: teams.memberSubLabels,
      })
      .from(teams)
      .where(eq(teams.id, params.teamId))
      .get(),
    db
      .select()
      .from(teamMembers)
      .where(
        and(eq(teamMembers.teamId, params.teamId), eq(teamMembers.status, "active"))
      )
      .all(),
  ]);

  const target = allActive.find((m) => m.id === params.memberId);
  if (!target) {
    return { deleted: false, skippedReason: "not_found" };
  }

  const roleDefinitions = parseTeamRoleDefinitions(
    teamRow?.rolePermissionsJson,
    null
  );
  const remainingManagers = allActive.filter(
    (m) =>
      m.id !== params.memberId &&
      Boolean(m.userId) &&
      evaluateEffectiveRolePermissions(
        m.role,
        parseSubRolesList(m.subRoles),
        roleDefinitions
      ).canManageTeam
  );

  if (
    target.userId &&
    evaluateEffectiveRolePermissions(
      target.role,
      parseSubRolesList(target.subRoles),
      roleDefinitions
    ).canManageTeam &&
    remainingManagers.length === 0 &&
    !params.isSystemAdmin
  ) {
    return { deleted: false, skippedReason: "last_manager" };
  }

  const remainingActiveUserIds = new Set<string>(
    allActive
      .filter((m) => m.id !== params.memberId && Boolean(m.userId))
      .map((m) => m.userId as string)
  );
  await cleanupDeletedMemberPlayerLinks(db, {
    teamId: params.teamId,
    memberId: params.memberId,
    deletedUserId: target.userId,
    remainingActiveUserIds,
  });

  await Promise.all([
    db
      .delete(attendances)
      .where(eq(attendances.memberId, params.memberId))
      .catch(() => null),
    db
      .delete(eventCarpoolRiders)
      .where(eq(eventCarpoolRiders.memberId, params.memberId))
      .catch(() => null),
    db
      .delete(teamGroupMembers)
      .where(eq(teamGroupMembers.teamMemberId, params.memberId))
      .catch(() => null),
    db
      .update(eventEquipments)
      .set({ responsibleMemberId: null })
      .where(eq(eventEquipments.responsibleMemberId, params.memberId))
      .catch(() => null),
    db
      .update(teamEquipments)
      .set({ defaultMemberId: null })
      .where(
        and(
          eq(teamEquipments.teamId, params.teamId),
          eq(teamEquipments.defaultMemberId, params.memberId)
        )
      )
      .catch(() => null),
    db
      .delete(teamUmpireProfiles)
      .where(
        and(
          eq(teamUmpireProfiles.teamId, params.teamId),
          eq(teamUmpireProfiles.memberId, params.memberId)
        )
      )
      .catch(() => null),
    db
      .delete(teamNoticeReads)
      .where(
        and(
          eq(teamNoticeReads.teamId, params.teamId),
          eq(teamNoticeReads.memberId, params.memberId)
        )
      )
      .catch(() => null),
    db
      .delete(teamFeeRecords)
      .where(
        and(
          eq(teamFeeRecords.teamId, params.teamId),
          eq(teamFeeRecords.targetType, "member"),
          eq(teamFeeRecords.targetId, params.memberId),
          eq(teamFeeRecords.status, "unpaid")
        )
      )
      .catch(() => null),
  ]);

  if (teamRow?.memberSubLabels) {
    const subLabelsMap = parseSubLabelsMapSafe(teamRow.memberSubLabels);
    if (Object.prototype.hasOwnProperty.call(subLabelsMap, params.memberId)) {
      delete subLabelsMap[params.memberId];
      await db
        .update(teams)
        .set({ memberSubLabels: JSON.stringify(subLabelsMap) })
        .where(eq(teams.id, params.teamId));
    }
  }

  await db
    .delete(teamMembers)
    .where(
      and(
        eq(teamMembers.id, params.memberId),
        eq(teamMembers.teamId, params.teamId)
      )
    );

  return { deleted: true };
}

/**
 * 🌐 `isOrgWide = true` のメンバーを同一クラブ（organization）内の他編成へ自動同期する
 * - 既に該当編成に同一人物がいれば更新（その編成の出欠対象設定は明示指定がない限り維持）
 * - いなければ新規挿入（初期の出欠対象は `siblingAttendanceTargets[teamId]` -> `defaultOtherSquadsAttendanceTarget`）
 * - 呼び出し元が管理権限を持つ編成のみ更新してマルチテナント／権限境界を厳守する
 */
export async function syncOrgWideMemberAcrossSiblingSquads(
  db: DrizzleD1Database,
  params: {
    organizationId: string | null | undefined;
    source: OrgSyncSourceMember;
    access: CallerTeamAccess | null;
    defaultOtherSquadsAttendanceTarget?: boolean;
    siblingAttendanceTargets?: Record<string, boolean>;
  }
): Promise<{
  syncedCount: number;
  createdCount: number;
  updatedCount: number;
  skippedNoPermissionCount: number;
}> {
  const orgId = (params.organizationId || "").trim();
  if (!orgId) {
    return {
      syncedCount: 0,
      createdCount: 0,
      updatedCount: 0,
      skippedNoPermissionCount: 0,
    };
  }

  const orgSquads = await db
    .select({
      id: teams.id,
      rolePermissionsJson: teams.rolePermissionsJson,
    })
    .from(teams)
    .where(eq(teams.organizationId, orgId))
    .all();

  const siblingSquads = orgSquads.filter((sq) => sq.id !== params.source.teamId);
  if (siblingSquads.length === 0) {
    return {
      syncedCount: 0,
      createdCount: 0,
      updatedCount: 0,
      skippedNoPermissionCount: 0,
    };
  }

  const manageableSiblings = siblingSquads.filter(
    (sq) =>
      !params.access ||
      params.access.isSystemAdmin ||
      params.access.canManageTeamId(sq.id)
  );
  const skippedNoPermissionCount =
    siblingSquads.length - manageableSiblings.length;

  if (manageableSiblings.length === 0) {
    return {
      syncedCount: 0,
      createdCount: 0,
      updatedCount: 0,
      skippedNoPermissionCount,
    };
  }

  const siblingIds = manageableSiblings.map((sq) => sq.id);
  const allSiblingMembers: SiblingCandidateMemberRow[] = [];
  for (let i = 0; i < siblingIds.length; i += 80) {
    const chunk = siblingIds.slice(i, i + 80);
    const rows = await db
      .select({
        id: teamMembers.id,
        teamId: teamMembers.teamId,
        userId: teamMembers.userId,
        name: teamMembers.name,
        memberType: teamMembers.memberType,
        role: teamMembers.role,
        subRoles: teamMembers.subRoles,
        isOrgWide: teamMembers.isOrgWide,
        orgMemberKey: teamMembers.orgMemberKey,
        isAttendanceTarget: teamMembers.isAttendanceTarget,
        attendanceGroup: teamMembers.attendanceGroup,
        status: teamMembers.status,
      })
      .from(teamMembers)
      .where(inArray(teamMembers.teamId, chunk))
      .all();
    allSiblingMembers.push(...rows);
  }

  const membersByTeamId = new Map<string, SiblingCandidateMemberRow[]>();
  for (const row of allSiblingMembers) {
    const list = membersByTeamId.get(row.teamId) || [];
    list.push(row);
    membersByTeamId.set(row.teamId, list);
  }

  const overrides = params.siblingAttendanceTargets || {};
  const defaultOtherTarget =
    params.defaultOtherSquadsAttendanceTarget === true;

  let createdCount = 0;
  let updatedCount = 0;

  for (const sq of manageableSiblings) {
    const candidates = membersByTeamId.get(sq.id) || [];
    const existing = findMatchingSiblingMemberRow(candidates, {
      orgMemberKey: params.source.orgMemberKey,
      userId: params.source.userId,
      name: params.source.name,
      memberType: params.source.memberType,
    });

    const resolvedRoles = resolveSyncedRolesForTargetSquad({
      sourceRole: params.source.role,
      sourceSubRoles: params.source.subRoles,
      sourceMemberType: params.source.memberType,
      targetRolePermissionsJson: sq.rolePermissionsJson,
      existingTargetRole: existing?.role,
    });

    const hasExplicitOverride = Object.prototype.hasOwnProperty.call(
      overrides,
      sq.id
    );

    if (existing) {
      // 既存の他編成管理者レコードを誤って0名ロックアウトにしないよう、
      // 相手の編成で唯一のLINE連携管理者が管理権限を失う変更だけは相手側の既存役職を保護する
      let nextRole = resolvedRoles.role;
      let nextSubRoles = resolvedRoles.subRoles;

      const targetRoleDefs = parseTeamRoleDefinitions(
        sq.rolePermissionsJson,
        null
      );
      const existingCanManage =
        Boolean(existing.userId) &&
        evaluateEffectiveRolePermissions(
          existing.role,
          parseSubRolesList(existing.subRoles),
          targetRoleDefs
        ).canManageTeam;
      const nextCanManage =
        Boolean(params.source.userId || existing.userId) &&
        evaluateEffectiveRolePermissions(
          nextRole,
          nextSubRoles,
          targetRoleDefs
        ).canManageTeam;

      if (existingCanManage && !nextCanManage) {
        const hasOtherManager = candidates.some(
          (c) =>
            c.id !== existing.id &&
            c.status === "active" &&
            Boolean(c.userId) &&
            evaluateEffectiveRolePermissions(
              c.role,
              parseSubRolesList(c.subRoles),
              targetRoleDefs
            ).canManageTeam
        );
        if (!hasOtherManager) {
          nextRole = existing.role;
          nextSubRoles = parseSubRolesList(existing.subRoles);
        }
      }

      const updatePayload: Partial<typeof teamMembers.$inferInsert> = {
        name: params.source.name,
        nameKana: params.source.nameKana,
        memberType: params.source.memberType,
        phone: params.source.phone,
        email: params.source.email,
        role: nextRole,
        subRoles: nextSubRoles.length > 0 ? JSON.stringify(nextSubRoles) : null,
        isOrgWide: true,
        orgMemberKey: params.source.orgMemberKey,
        status: "active",
      };
      if (params.source.avatarUrl !== undefined) {
        updatePayload.avatarUrl = params.source.avatarUrl;
      }
      if (params.source.userId && (!existing.userId || existing.userId === params.source.userId)) {
        updatePayload.userId = params.source.userId;
      }
      if (hasExplicitOverride) {
        const nextTarget = Boolean(overrides[sq.id]);
        updatePayload.isAttendanceTarget = nextTarget;
        if (nextTarget && (existing.attendanceGroup || "").trim().toLowerCase() === "none") {
          updatePayload.attendanceGroup = null;
        } else if (!nextTarget) {
          updatePayload.attendanceGroup = "none";
        }
      }

      await db
        .update(teamMembers)
        .set(updatePayload)
        .where(and(eq(teamMembers.id, existing.id), eq(teamMembers.teamId, sq.id)));
      updatedCount += 1;
    } else {
      const nextAttendanceTarget = hasExplicitOverride
        ? Boolean(overrides[sq.id])
        : defaultOtherTarget;
      const initialSiblingGroup = nextAttendanceTarget
        ? params.source.attendanceGroup &&
          params.source.attendanceGroup !== "none"
          ? params.source.attendanceGroup
          : null
        : "none";

      await db.insert(teamMembers).values({
        id: `tm_${crypto.randomUUID().replace(/-/g, "")}`,
        teamId: sq.id,
        userId: params.source.userId,
        name: params.source.name,
        nameKana: params.source.nameKana,
        memberType: params.source.memberType,
        phone: params.source.phone,
        email: params.source.email,
        avatarUrl: params.source.avatarUrl ?? null,
        role: resolvedRoles.role,
        subRoles:
          resolvedRoles.subRoles.length > 0
            ? JSON.stringify(resolvedRoles.subRoles)
            : null,
        isOrgWide: true,
        orgMemberKey: params.source.orgMemberKey,
        isAttendanceTarget: nextAttendanceTarget,
        attendanceGroup: initialSiblingGroup,
        status: "active",
        joinedAt: new Date(),
      });
      createdCount += 1;
    }
  }

  return {
    syncedCount: createdCount + updatedCount,
    createdCount,
    updatedCount,
    skippedNoPermissionCount,
  };
}

/**
 * 🔓 `isOrgWide` を OFF（この編成のみ）に切り替えた際の他編成同期解除処理
 * - デフォルト (`removeFromSiblingSquads: false`): 他編成のデータは残しつつ `isOrgWide = false, orgMemberKey = null` で同期を解除
 * - `removeFromSiblingSquads: true`: 管理権限のある他編成から該当メンバーを安全に削除（最後の管理者編成は連携解除のみに留める）
 */
export async function unlinkOrgWideMemberFromSiblingSquads(
  db: DrizzleD1Database,
  params: {
    organizationId: string | null | undefined;
    currentTeamId: string;
    orgMemberKey: string | null | undefined;
    access: CallerTeamAccess | null;
    removeFromSiblingSquads: boolean;
  }
): Promise<{ unlinkedCount: number; removedCount: number; protectedCount: number }> {
  const orgId = (params.organizationId || "").trim();
  const key = (params.orgMemberKey || "").trim();
  if (!orgId || !key) {
    return { unlinkedCount: 0, removedCount: 0, protectedCount: 0 };
  }

  const orgSquads = await db
    .select({ id: teams.id })
    .from(teams)
    .where(eq(teams.organizationId, orgId))
    .all();

  const siblingIds = orgSquads
    .map((sq) => sq.id)
    .filter(
      (id) =>
        id !== params.currentTeamId &&
        (!params.access ||
          params.access.isSystemAdmin ||
          params.access.canManageTeamId(id))
    );

  if (siblingIds.length === 0) {
    return { unlinkedCount: 0, removedCount: 0, protectedCount: 0 };
  }

  const siblingRows: Array<{ id: string; teamId: string }> = [];
  for (let i = 0; i < siblingIds.length; i += 80) {
    const chunk = siblingIds.slice(i, i + 80);
    const rows = await db
      .select({ id: teamMembers.id, teamId: teamMembers.teamId })
      .from(teamMembers)
      .where(
        and(
          inArray(teamMembers.teamId, chunk),
          eq(teamMembers.orgMemberKey, key)
        )
      )
      .all();
    siblingRows.push(...rows);
  }

  let unlinkedCount = 0;
  let removedCount = 0;
  let protectedCount = 0;

  for (const row of siblingRows) {
    if (params.removeFromSiblingSquads) {
      const res = await deleteSingleSquadMemberSafely(db, {
        teamId: row.teamId,
        memberId: row.id,
        isSystemAdmin: Boolean(params.access?.isSystemAdmin),
      });
      if (res.deleted) {
        removedCount += 1;
      } else {
        protectedCount += 1;
        await db
          .update(teamMembers)
          .set({ isOrgWide: false, orgMemberKey: null })
          .where(and(eq(teamMembers.id, row.id), eq(teamMembers.teamId, row.teamId)));
        unlinkedCount += 1;
      }
    } else {
      await db
        .update(teamMembers)
        .set({ isOrgWide: false, orgMemberKey: null })
        .where(and(eq(teamMembers.id, row.id), eq(teamMembers.teamId, row.teamId)));
      unlinkedCount += 1;
    }
  }

  return { unlinkedCount, removedCount, protectedCount };
}

/**
 * 🆕 同一クラブ内に新しい編成（squad）を作成した際、既存編成で `isOrgWide = true` に設定されている
 * 全メンバーを自動で新編成へ連携・複製する
 */
export async function propagateOrgWideMembersToNewSquad(
  db: DrizzleD1Database,
  params: {
    organizationId: string;
    newTeamId: string;
    newTeamRolePermissionsJson?: string | null;
    alreadyAddedUserIds: Set<string>;
  }
): Promise<{ propagatedCount: number; addedOrgKeys: Set<string> }> {
  const existingSquads = await db
    .select({ id: teams.id })
    .from(teams)
    .where(eq(teams.organizationId, params.organizationId))
    .all();

  const sourceTeamIds = existingSquads
    .map((s) => s.id)
    .filter((id) => id !== params.newTeamId);

  if (sourceTeamIds.length === 0) {
    return { propagatedCount: 0, addedOrgKeys: new Set() };
  }

  const orgWideRows: Array<typeof teamMembers.$inferSelect> = [];
  for (let i = 0; i < sourceTeamIds.length; i += 80) {
    const chunk = sourceTeamIds.slice(i, i + 80);
    const rows = await db
      .select()
      .from(teamMembers)
      .where(
        and(
          inArray(teamMembers.teamId, chunk),
          eq(teamMembers.isOrgWide, true),
          eq(teamMembers.status, "active")
        )
      )
      .all();
    orgWideRows.push(...rows);
  }

  if (orgWideRows.length === 0) {
    return { propagatedCount: 0, addedOrgKeys: new Set() };
  }

  // 同一人物（orgMemberKey / userId / name）でグルーピングし、代表プロファイルと出欠対象の傾向を集約
  const grouped = new Map<
    string,
    {
      canonical: typeof teamMembers.$inferSelect;
      anyAttendanceTrue: boolean;
      allAttendanceTrue: boolean;
    }
  >();

  for (const row of orgWideRows) {
    const groupKey =
      (row.orgMemberKey && `key:${row.orgMemberKey}`) ||
      (row.userId && `uid:${row.userId}`) ||
      `name:${normalizeMemberNameKey(row.name)}`;
    const rowAtt = isMemberAttendanceTargetFlag(row);
    const prev = grouped.get(groupKey);
    if (!prev) {
      grouped.set(groupKey, {
        canonical: row,
        anyAttendanceTrue: rowAtt,
        allAttendanceTrue: rowAtt,
      });
    } else {
      // LINE連携済みレコードがあれば代表として優先
      if (!prev.canonical.userId && row.userId) {
        prev.canonical = row;
      }
      prev.anyAttendanceTrue = prev.anyAttendanceTrue || rowAtt;
      prev.allAttendanceTrue = prev.allAttendanceTrue && rowAtt;
    }
  }

  const addedOrgKeys = new Set<string>();
  let propagatedCount = 0;

  for (const entry of grouped.values()) {
    const src = entry.canonical;
    const effectiveKey =
      (src.orgMemberKey || "").trim() || crypto.randomUUID();
    // すでに新編成の作成者として userId 登録済みの場合も、isOrgWide と orgMemberKey を揃える
    if (src.userId && params.alreadyAddedUserIds.has(src.userId)) {
      await db
        .update(teamMembers)
        .set({
          isOrgWide: true,
          orgMemberKey: effectiveKey,
          nameKana: src.nameKana ?? undefined,
          phone: src.phone ?? undefined,
          email: src.email ?? undefined,
        })
        .where(
          and(
            eq(teamMembers.teamId, params.newTeamId),
            eq(teamMembers.userId, src.userId)
          )
        );
      addedOrgKeys.add(effectiveKey);
      continue;
    }

    const resolvedRoles = resolveSyncedRolesForTargetSquad({
      sourceRole: src.role,
      sourceSubRoles: parseSubRolesList(src.subRoles),
      sourceMemberType: src.memberType || "staff",
      targetRolePermissionsJson: params.newTeamRolePermissionsJson ?? null,
    });

    // 全既存編成で出欠対象ONの人のみ新編成でもON、1編成でもOFFなら掛け持ち想定でOFFを初期値にする
    const defaultAttendanceTargetForNewSquad = entry.allAttendanceTrue;

    await db.insert(teamMembers).values({
      id: `tm_${crypto.randomUUID().replace(/-/g, "")}`,
      teamId: params.newTeamId,
      userId: src.userId,
      name: src.name,
      nameKana: src.nameKana,
      memberType: src.memberType || "staff",
      phone: src.phone,
      email: src.email,
      avatarUrl: src.avatarUrl,
      role: resolvedRoles.role,
      subRoles:
        resolvedRoles.subRoles.length > 0
          ? JSON.stringify(resolvedRoles.subRoles)
          : null,
      isOrgWide: true,
      orgMemberKey: effectiveKey,
      isAttendanceTarget: defaultAttendanceTargetForNewSquad,
      attendanceGroup: defaultAttendanceTargetForNewSquad
        ? src.attendanceGroup && src.attendanceGroup !== "none"
          ? src.attendanceGroup
          : null
        : "none",
      status: "active",
      joinedAt: new Date(),
    });

    if (src.userId) {
      params.alreadyAddedUserIds.add(src.userId);
    }
    addedOrgKeys.add(effectiveKey);
    propagatedCount += 1;
  }

  return { propagatedCount, addedOrgKeys };
}

/**
 * 👤 本人プロフィール編集・LINEアカウント統合時に、同一 `orgMemberKey` の他編成レコードへ
 * 基本情報・LINE `userId` を軽量同期する
 */
export async function syncOrgWideMemberProfileFields(
  db: DrizzleD1Database,
  params: {
    currentTeamId: string;
    orgMemberKey: string | null | undefined;
    userId?: string | null;
    name?: string | null;
    nameKana?: string | null;
    phone?: string | null;
    email?: string | null;
    avatarUrl?: string | null;
    memberType?: string | null;
  }
): Promise<void> {
  const key = (params.orgMemberKey || "").trim();
  if (!key) return;

  const siblingRows = await db
    .select({
      id: teamMembers.id,
      teamId: teamMembers.teamId,
      userId: teamMembers.userId,
    })
    .from(teamMembers)
    .where(eq(teamMembers.orgMemberKey, key))
    .all();

  for (const row of siblingRows) {
    if (row.teamId === params.currentTeamId) continue;
    const patch: Partial<typeof teamMembers.$inferInsert> = {};
    if (params.name && params.name.trim()) patch.name = params.name.trim();
    if (params.nameKana !== undefined) patch.nameKana = params.nameKana;
    if (params.phone !== undefined) patch.phone = params.phone;
    if (params.email !== undefined) patch.email = params.email;
    if (params.avatarUrl !== undefined) patch.avatarUrl = params.avatarUrl;
    if (params.memberType && params.memberType.trim()) {
      patch.memberType = params.memberType.trim();
    }
    if (params.userId && (!row.userId || row.userId === params.userId)) {
      patch.userId = params.userId;
      patch.status = "active";
    }
    if (Object.keys(patch).length > 0) {
      await db
        .update(teamMembers)
        .set(patch)
        .where(and(eq(teamMembers.id, row.id), eq(teamMembers.teamId, row.teamId)));
    }
  }
}
