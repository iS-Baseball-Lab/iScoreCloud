// filepath: src/lib/user-active-team.ts
/* 💡 ユーザーの現在選択中チーム編成（ミニアプリ ⇄ LINE 1対1チャット双方向同期） */

import { drizzle } from "drizzle-orm/d1";
import { desc, inArray } from "drizzle-orm";
import { userActiveTeams } from "@/db/schema/auth";
import type {
  ActiveTeamSyncSource,
  PreferredActiveTeamRecord,
} from "./user-active-team-logic";

export * from "./user-active-team-logic";

function normalizeCandidateIds(
  rawIds: readonly (string | null | undefined)[]
): string[] {
  const out = new Set<string>();
  for (const raw of rawIds) {
    const clean = (raw || "").trim();
    if (clean && clean !== "cached-user") {
      out.add(clean);
    }
  }
  return Array.from(out);
}

/**
 * 連携済み全アカウントID群（Better-Auth userId / LINE userId 等）から
 * 最新の選択中チーム編成を取得する。
 */
export async function loadPreferredActiveTeam(
  d1: D1Database,
  candidateUserIds: readonly (string | null | undefined)[]
): Promise<PreferredActiveTeamRecord | null> {
  const ids = normalizeCandidateIds(candidateUserIds);
  if (ids.length === 0) return null;

  try {
    const db = drizzle(d1);
    const row = await db
      .select({
        teamId: userActiveTeams.teamId,
        source: userActiveTeams.source,
        updatedAt: userActiveTeams.updatedAt,
      })
      .from(userActiveTeams)
      .where(inArray(userActiveTeams.userId, ids))
      .orderBy(desc(userActiveTeams.updatedAt))
      .limit(1)
      .get();

    if (!row || !row.teamId || row.teamId === "demo-team") {
      return null;
    }

    return {
      teamId: row.teamId,
      source: row.source === "line_chat" ? "line_chat" : "liff",
      updatedAt: Number(row.updatedAt) || 0,
    };
  } catch (err) {
    console.warn("[loadPreferredActiveTeam warning]:", err);
    return null;
  }
}

/**
 * 連携済み全アカウントID群へ選択中チーム編成を一括Upsertする。
 * これにより Better-Auth セッション側と LINE Webhook 側の双方が常に最新の選択チームを参照できる。
 */
export async function savePreferredActiveTeam(
  d1: D1Database,
  candidateUserIds: readonly (string | null | undefined)[],
  teamId: string,
  source: ActiveTeamSyncSource,
  updatedAtMs: number = Date.now()
): Promise<PreferredActiveTeamRecord | null> {
  const cleanTeamId = (teamId || "").trim();
  if (!cleanTeamId || cleanTeamId === "demo-team") {
    return null;
  }

  const ids = normalizeCandidateIds(candidateUserIds);
  if (ids.length === 0) return null;

  const safeUpdatedAt = Math.max(1, Math.trunc(updatedAtMs));

  try {
    const db = drizzle(d1);
    const statements = ids.map((uid) =>
      db
        .insert(userActiveTeams)
        .values({
          userId: uid,
          teamId: cleanTeamId,
          source,
          updatedAt: safeUpdatedAt,
        })
        .onConflictDoUpdate({
          target: userActiveTeams.userId,
          set: {
            teamId: cleanTeamId,
            source,
            updatedAt: safeUpdatedAt,
          },
        })
    );

    if (statements.length === 1) {
      await statements[0];
    } else {
      await db.batch(statements as [typeof statements[0], ...typeof statements]);
    }

    return {
      teamId: cleanTeamId,
      source,
      updatedAt: safeUpdatedAt,
    };
  } catch (err) {
    console.warn("[savePreferredActiveTeam warning]:", err);
    return null;
  }
}
