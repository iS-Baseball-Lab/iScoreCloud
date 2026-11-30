// filepath: src/api/attendance/index.ts
/* 💡 iScoreCloud 規約: 
   1. 統一されたDBアクセス: drizzle(c.env.DB) を使用。
   2. リレーションシップを leftJoin で安全にJOINし、伝助マトリックス向けの一括取得と個別取得に対応。 */

import { Hono } from 'hono';
import { drizzle } from 'drizzle-orm/d1';
import { eq, and, inArray } from 'drizzle-orm';
import { events, attendances } from '@/db/schema/attendance';
import { players, teamMembers } from '@/db/schema/team';
import { parentChildRelations } from '@/db/schema';
import { user } from '@/db/schema/auth';
import { ensureEventColumns } from '@/lib/db-helper';
import { parsePlayerProfileDetails } from '@/lib/liff/player-profile-schema';
import type { WorkerEnv } from '@/types/api';

const app = new Hono<{ Bindings: WorkerEnv }>();

/**
 * 📋 チーム全体の出欠統合データ（イベント、選手、メンバー、出欠レコード）の一括取得
 * GET /api/attendance?teamId=xxx
 */
app.get('/', async (c) => {
  const teamId = c.req.query('teamId');
  if (!teamId) {
    return c.json({ success: false, error: "teamId が必要です。" }, 400);
  }

  await ensureEventColumns(c.env.DB);
  const db = drizzle(c.env.DB);

  try {
    // 1. チームのイベント（日程）一覧を取得 (日付順)
    const teamEvents = await db.select()
      .from(events)
      .where(eq(events.teamId, teamId))
      .orderBy(events.startAt);

    // 2. チームの選手一覧を取得（非公開の conditionNote および hideWeight 指定の体重を除去）
    const rawPlayers = await db.select()
      .from(players)
      .where(eq(players.teamId, teamId));

    const sanitizedPlayers = rawPlayers.map((p) => {
      const profileDetails = parsePlayerProfileDetails(p.profileDetails);
      const { conditionNote: _conditionNote, ...playerPublic } = p;
      return {
        ...playerPublic,
        weight: profileDetails.hideWeight ? null : p.weight,
      };
    });

    // 3. チームの指導者・スタッフ・保護者メンバー一覧を取得 (active のみ・電話番号/メールアドレスは除去)
    const membersList = await db.select()
      .from(teamMembers)
      .leftJoin(user, eq(teamMembers.userId, user.id))
      .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.status, "active")));

    const playerUserIds = rawPlayers.map(p => p.userId).filter(Boolean);

    const formattedMembers = membersList
      .map(item => {
        const { phone: _phone, email: _email, ...memberPublic } = item.team_members;
        return {
          ...memberPublic,
          avatarUrl: item.team_members.avatarUrl || item.user?.image || null,
          authProviders: [] as string[],
        };
      })
      .filter(m => {
        if (m.memberType === 'player') return false;
        return !m.userId || !playerUserIds.includes(m.userId);
      });

    // 4. 全イベントIDのリスト（D1 の 100 バインド変数上限を回避するため 80 件ずつチャンク取得）
    const eventIds = teamEvents.map(e => e.id);

    interface AttendanceRecordSummary {
      id: string;
      eventId: string;
      playerId: string | null;
      memberId: string | null;
      userId: string | null;
      status: string | null;
      roleInEvent: string | null;
      hasCar: boolean | null;
      carId: string | null;
      comment: string | null;
      updatedAt: Date | null;
    }

    const attendanceRecords: AttendanceRecordSummary[] = [];
    const CHUNK_SIZE = 80;
    for (let i = 0; i < eventIds.length; i += CHUNK_SIZE) {
      const chunk = eventIds.slice(i, i + CHUNK_SIZE);
      const rows = await db.select({
        id: attendances.id,
        eventId: attendances.eventId,
        playerId: attendances.playerId,
        memberId: attendances.memberId,
        userId: attendances.userId,
        status: attendances.status,
        roleInEvent: attendances.roleInEvent,
        hasCar: attendances.hasCar,
        carId: attendances.carId,
        comment: attendances.comment,
        updatedAt: attendances.updatedAt,
      })
        .from(attendances)
        .where(inArray(attendances.eventId, chunk));
      attendanceRecords.push(...rows);
    }

    const relations = await db.select({
      parentId: parentChildRelations.parentId,
      childId: parentChildRelations.childId,
    })
      .from(parentChildRelations)
      .where(eq(parentChildRelations.teamId, teamId));

    return c.json({
      success: true,
      data: {
        events: teamEvents,
        players: sanitizedPlayers,
        members: formattedMembers,
        attendances: attendanceRecords,
        parentChildRelations: relations,
      }
    });

  } catch (err: unknown) {
    console.error(`[Fetch Team Attendance Error]:`, err);
    const errorMsg = err instanceof Error ? err.message : "Internal Server Error";
    return c.json({ success: false, error: errorMsg }, 500);
  }
});

/**
 * 📋 イベント単体の出欠一覧取得（後方互換性用）
 * GET /api/attendance/:eventId
 */
app.get('/:eventId', async (c) => {
  const eventId = c.req.param('eventId');
  const db = drizzle(c.env.DB);

  try {
    const results = await db.select({
      id: attendances.id,
      eventId: attendances.eventId,
      playerId: attendances.playerId,
      memberId: attendances.memberId,
      userId: attendances.userId,
      status: attendances.status,
      roleInEvent: attendances.roleInEvent,
      hasCar: attendances.hasCar,
      carId: attendances.carId,
      comment: attendances.comment,
      updatedAt: attendances.updatedAt,
      userName: user.name,
      userImage: user.image
    })
    .from(attendances)
    .leftJoin(user, eq(attendances.userId, user.id))
    .where(eq(attendances.eventId, eventId));

    return c.json({
      success: true,
      data: results
    });
  } catch (err: unknown) {
    console.error(`[Fetch Event Attendance Error]:`, err);
    const errorMsg = err instanceof Error ? err.message : "Internal Server Error";
    return c.json({ success: false, error: errorMsg }, 500);
  }
});

export default app;