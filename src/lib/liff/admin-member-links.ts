// filepath: src/lib/liff/admin-member-links.ts

import { and, eq, inArray } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { parentChildRelations, players, user } from "@/db/schema";

export interface SyncAdminMemberPlayerLinksParams {
  teamId: string;
  memberId: string;
  memberUserId: string | null | undefined;
  memberName: string;
  /** 指定時のみ親子紐付け（parent_child_relations）を差分同期する（undefined時は既存維持） */
  childIds?: string[];
  /** 指定時のみ選手本人紐付け（players.user_id）を更新する（null/""で解除、undefined時は既存維持） */
  selfPlayerId?: string | null;
}

export interface SyncAdminMemberPlayerLinksResult {
  linkedChildCount?: number;
  linkedSelfPlayerId?: string | null;
  selfLinkSkippedNoLine?: boolean;
}

/**
 * 管理者によるメンバー承認・追加・編集時に、
 * ① お子様（親子・兄弟：`parent_child_relations`）
 * ② 選手本人データ（1対1：`players.user_id`）
 * の紐付けを同一チームスコープ内で安全に差分同期する
 */
export async function syncAdminMemberPlayerLinks(
  db: DrizzleD1Database,
  params: SyncAdminMemberPlayerLinksParams
): Promise<SyncAdminMemberPlayerLinksResult> {
  const { teamId, memberId, memberUserId, memberName, childIds, selfPlayerId } =
    params;

  if (childIds === undefined && selfPlayerId === undefined) {
    return {};
  }

  const teamPlayers = await db
    .select({ id: players.id })
    .from(players)
    .where(eq(players.teamId, teamId))
    .all();
  const validPlayerIdSet = new Set<string>(teamPlayers.map((p) => p.id));

  const result: SyncAdminMemberPlayerLinksResult = {};

  // 1. 親子・兄弟紐付け（parent_child_relations）の差分同期
  if (Array.isArray(childIds)) {
    const desiredChildIds = Array.from(
      new Set(
        childIds
          .map((id) => String(id || "").trim())
          .filter((id) => id.length > 0 && validPlayerIdSet.has(id))
      )
    );
    const desiredSet = new Set<string>(desiredChildIds);

    const existingRels = await db
      .select({
        id: parentChildRelations.id,
        childId: parentChildRelations.childId,
      })
      .from(parentChildRelations)
      .where(
        and(
          eq(parentChildRelations.teamId, teamId),
          eq(parentChildRelations.parentId, memberId)
        )
      )
      .all();

    const toDeleteIds = existingRels
      .filter((r) => !desiredSet.has(r.childId))
      .map((r) => r.id);

    if (toDeleteIds.length > 0) {
      await db
        .delete(parentChildRelations)
        .where(
          and(
            eq(parentChildRelations.teamId, teamId),
            inArray(parentChildRelations.id, toDeleteIds)
          )
        );
    }

    const existingChildSet = new Set<string>(
      existingRels.map((r) => r.childId)
    );
    for (const cid of desiredChildIds) {
      if (existingChildSet.has(cid)) continue;
      await db.insert(parentChildRelations).values({
        id: `pcr_${crypto.randomUUID().replace(/-/g, "")}`,
        teamId,
        parentId: memberId,
        childId: cid,
        createdAt: new Date(),
      });
    }

    result.linkedChildCount = desiredChildIds.length;
  }

  // 2. 選手本人アカウント紐付け（players.user_id）の同期
  if (selfPlayerId !== undefined) {
    const rawRequestedPlayerId =
      typeof selfPlayerId === "string" ? selfPlayerId.trim() : "";
    const desiredSelfPlayerId =
      rawRequestedPlayerId && validPlayerIdSet.has(rawRequestedPlayerId)
        ? rawRequestedPlayerId
        : null;
    const cleanUserId = (memberUserId || "").trim();

    if (!cleanUserId) {
      if (desiredSelfPlayerId) {
        result.selfLinkSkippedNoLine = true;
      }
      result.linkedSelfPlayerId = null;
    } else {
      // まず当該ユーザーIDが既に同チーム内の別選手に付いていれば解除（1アカウント＝1選手保証）
      await db
        .update(players)
        .set({ userId: null })
        .where(
          and(eq(players.teamId, teamId), eq(players.userId, cleanUserId))
        );

      if (desiredSelfPlayerId) {
        // `players.user_id` の `user.id` 外部キー制約を満たす行を保証
        try {
          const uRow = await db
            .select({ id: user.id })
            .from(user)
            .where(eq(user.id, cleanUserId))
            .get();
          if (!uRow) {
            await db.insert(user).values({
              id: cleanUserId,
              name: (memberName || "LINEユーザー").trim(),
              email: `${cleanUserId}@line.user`,
              emailVerified: false,
              role: "GUEST",
              createdAt: new Date(),
              updatedAt: new Date(),
            });
          }
        } catch {
          // 並列挿入済みの場合は継続
        }

        await db
          .update(players)
          .set({ userId: cleanUserId })
          .where(
            and(
              eq(players.id, desiredSelfPlayerId),
              eq(players.teamId, teamId)
            )
          );
      }

      result.linkedSelfPlayerId = desiredSelfPlayerId;
    }
  }

  return result;
}

/**
 * メンバー除籍（削除）時に孤立する親子紐付けおよび選手本人紐付けを安全にクリーンアップする
 */
export async function cleanupDeletedMemberPlayerLinks(
  db: DrizzleD1Database,
  params: {
    teamId: string;
    memberId: string;
    deletedUserId: string | null | undefined;
    remainingActiveUserIds: ReadonlySet<string>;
  }
): Promise<void> {
  const { teamId, memberId, deletedUserId, remainingActiveUserIds } = params;

  await db
    .delete(parentChildRelations)
    .where(
      and(
        eq(parentChildRelations.teamId, teamId),
        eq(parentChildRelations.parentId, memberId)
      )
    );

  const cleanUid = (deletedUserId || "").trim();
  if (cleanUid && !remainingActiveUserIds.has(cleanUid)) {
    await db
      .update(players)
      .set({ userId: null })
      .where(and(eq(players.teamId, teamId), eq(players.userId, cleanUid)));
  }
}
