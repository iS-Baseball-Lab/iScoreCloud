// filepath: src/api/events/index.ts
/* 💡 iScoreCloud 規約: 
   1. 統一されたDBアクセス: drizzle(c.env.DB, { schema }) を使用。
   2. CRUD 処理を適切に実装し、ULIDまたはUUIDでイベントIDを採番する。 */

import { Hono } from 'hono';
import { drizzle } from 'drizzle-orm/d1';
import { eq, and, inArray } from 'drizzle-orm';
import { attendances, events } from '@/db/schema/attendance';
import {
  carpoolLiveLocations,
  eventCarpoolRiders,
  eventCarpools,
  eventCarpoolSettings,
} from '@/db/schema/carpool';
import { eventEquipments } from '@/db/schema/equipment';
import { ensureEventColumns } from '@/lib/db-helper';
import type { WorkerEnv } from '@/types/api';

const app = new Hono<{ Bindings: WorkerEnv }>();

async function cleanupDeletedEventChildren(
  db: ReturnType<typeof drizzle>,
  teamId: string,
  eventId: string
): Promise<void> {
  const existingCarpools = await db
    .select({ id: eventCarpools.id })
    .from(eventCarpools)
    .where(eq(eventCarpools.eventId, eventId));
  const cpIds = existingCarpools.map((cp) => cp.id);
  const CHUNK = 80;
  for (let i = 0; i < cpIds.length; i += CHUNK) {
    await db
      .delete(eventCarpoolRiders)
      .where(inArray(eventCarpoolRiders.carpoolId, cpIds.slice(i, i + CHUNK)));
  }

  await db.batch([
    db
      .delete(carpoolLiveLocations)
      .where(
        and(
          eq(carpoolLiveLocations.eventId, eventId),
          eq(carpoolLiveLocations.teamId, teamId)
        )
      ),
    db.delete(eventEquipments).where(eq(eventEquipments.eventId, eventId)),
    db.delete(eventCarpools).where(eq(eventCarpools.eventId, eventId)),
    db
      .delete(eventCarpoolSettings)
      .where(eq(eventCarpoolSettings.eventId, eventId)),
    db.delete(attendances).where(eq(attendances.eventId, eventId)),
  ]);
}

/**
 * 📅 チーム別イベント一覧取得
 */
app.get('/:teamId', async (c) => {
  const teamId = c.req.param('teamId');
  await ensureEventColumns(c.env.DB);
  const db = drizzle(c.env.DB);

  try {
    // 直近の予定を降順（新しい日付が上）または昇順（近い未来が上）で取得
    // 伝助出欠表などでは日付が左から右に並ぶため、日付の昇順で並べるのが適切
    const results = await db.select()
      .from(events)
      .where(eq(events.teamId, teamId))
      .orderBy(events.startAt);

    return c.json({
      success: true,
      data: results
    });
  } catch (err: unknown) {
    console.error(`[Fetch Events Error]:`, err);
    const errorMsg = err instanceof Error ? err.message : "Internal Server Error";
    return c.json({ success: false, error: errorMsg }, 500);
  }
});

/**
 * 📅 イベント新規登録
 */
app.post('/:teamId', async (c) => {
  const teamId = c.req.param('teamId');
  if (teamId === 'demo-team') {
    const body = await c.req.json().catch(() => ({}));
    return c.json({
      success: true,
      isDemo: true,
      data: { id: `demo-event-${Date.now()}`, teamId: 'demo-team', ...body },
    });
  }
  await ensureEventColumns(c.env.DB);
  const db = drizzle(c.env.DB);

  try {
    const body = await c.req.json();
    const { title, startAt, endAt, eventType, amType, pmType, description, importantNotice, location, dutyGroup, pmStartAt, pmEndAt, pmLocation, targetGroup, needsLunch, needsSnack, status, activityGroups } = body;

    if (!title || !startAt) {
      return c.json({ success: false, error: "タイトルと開始日時は必須です。" }, 400);
    }

    const eventId = `event_${crypto.randomUUID().replace(/-/g, '')}`;
    const resolvedEventType = eventType || 'practice';
    const hasInitialPm = Boolean(pmStartAt || pmLocation || (pmType && pmType !== 'off'));

    const result = await db.insert(events)
      .values({
        id: eventId,
        teamId,
        title,
        startAt: new Date(startAt),
        endAt: endAt ? new Date(endAt) : null,
        eventType: resolvedEventType,
        amType: amType || resolvedEventType,
        pmType: pmType || (hasInitialPm ? resolvedEventType : 'off'),
        description: description || '',
        importantNotice: typeof importantNotice === 'string' ? importantNotice.trim() : '',
        location: location || '',
        dutyGroup: dutyGroup || null,
        pmStartAt: pmStartAt ? new Date(pmStartAt) : null,
        pmEndAt: pmEndAt ? new Date(pmEndAt) : null,
        pmLocation: pmLocation || null,
        targetGroup: targetGroup || null,
        needsLunch: needsLunch !== undefined ? Boolean(needsLunch) : false,
        needsSnack: needsSnack !== undefined ? Boolean(needsSnack) : false,
        status: status || 'scheduled',
        activityGroups: activityGroups ? (typeof activityGroups === "string" ? activityGroups : JSON.stringify(activityGroups)) : null,
      })
      .returning();

    return c.json({
      success: true,
      data: result[0]
    });
  } catch (err: unknown) {
    console.error(`[Create Event Error]:`, err);
    const errorMsg = err instanceof Error ? err.message : "Internal Server Error";
    return c.json({ success: false, error: errorMsg }, 500);
  }
});

/**
 * 📅 イベント編集
 */
app.patch('/:teamId/:eventId', async (c) => {
  const teamId = c.req.param('teamId');
  const eventId = c.req.param('eventId');
  if (teamId === 'demo-team' || eventId.startsWith('demo-')) {
    return c.json({ success: true, isDemo: true, data: { id: eventId, teamId } });
  }
  await ensureEventColumns(c.env.DB);
  const db = drizzle(c.env.DB);

  try {
    const body = await c.req.json();
    const { 
      title, startAt, endAt, eventType, description, importantNotice, location, dutyGroup, 
      pmStartAt, pmEndAt, pmLocation, targetGroup, needsLunch, needsSnack, status, activityGroups,
      amTime, pmTime, amLocation, amType, pmType, dateStr
    } = body;

    const existingEvent = await db.select().from(events).where(and(eq(events.id, eventId), eq(events.teamId, teamId))).get();
    if (!existingEvent) {
      return c.json({ success: false, error: "指定されたイベントが見つかりません。" }, 404);
    }

    const baseDateStr =
      typeof dateStr === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
        ? dateStr
        : existingEvent.startAt
          ? new Date(existingEvent.startAt).toISOString().split("T")[0]
          : new Date().toISOString().split("T")[0];

    const updateFields: Partial<typeof events.$inferInsert> = {};
    if (title !== undefined) updateFields.title = title;
    if (eventType !== undefined) updateFields.eventType = eventType;
    if (description !== undefined) updateFields.description = description;
    if (importantNotice !== undefined) {
      updateFields.importantNotice = typeof importantNotice === "string" ? importantNotice.trim() : "";
    }
    if (location !== undefined) {
      updateFields.location = location;
    } else if (amLocation !== undefined && amType !== "off") {
      updateFields.location = amLocation || "";
    }
    if (dutyGroup !== undefined) updateFields.dutyGroup = dutyGroup;
    if (targetGroup !== undefined) updateFields.targetGroup = targetGroup;
    if (needsLunch !== undefined) updateFields.needsLunch = Boolean(needsLunch);
    if (needsSnack !== undefined) updateFields.needsSnack = Boolean(needsSnack);
    if (status !== undefined) updateFields.status = status;
    if (amType !== undefined) updateFields.amType = amType;
    if (pmType !== undefined) {
      updateFields.pmType = pmType;
    } else if (
      amType !== undefined &&
      existingEvent.pmType == null &&
      (existingEvent.pmStartAt || existingEvent.pmLocation)
    ) {
      updateFields.pmType = existingEvent.eventType || "practice";
    }

    // 時間のスマート計算
    if (amTime && typeof amTime === "string" && amType !== "off") {
      const times = amTime.match(/\d{1,2}:\d{2}/g);
      if (times && times.length >= 2) {
        updateFields.startAt = new Date(`${baseDateStr}T${times[0].padStart(5, "0")}:00`);
        updateFields.endAt = new Date(`${baseDateStr}T${times[1].padStart(5, "0")}:00`);
      } else if (times && times.length === 1) {
        updateFields.startAt = new Date(`${baseDateStr}T${times[0].padStart(5, "0")}:00`);
      }
    } else if (amType === "off") {
      updateFields.endAt = null;
      if (pmTime && typeof pmTime === "string") {
        const pTimes = pmTime.match(/\d{1,2}:\d{2}/g);
        if (pTimes && pTimes.length >= 1) {
          updateFields.startAt = new Date(`${baseDateStr}T${pTimes[0].padStart(5, "0")}:00`);
        }
      }
    } else if (startAt !== undefined) {
      updateFields.startAt = new Date(startAt);
      if (endAt !== undefined) updateFields.endAt = endAt ? new Date(endAt) : null;
    }

    if (pmType === "off") {
      updateFields.pmStartAt = null;
      updateFields.pmEndAt = null;
      updateFields.pmLocation = null;
    } else if (pmTime && typeof pmTime === "string") {
      const times = pmTime.match(/\d{1,2}:\d{2}/g);
      if (times && times.length >= 2) {
        updateFields.pmStartAt = new Date(`${baseDateStr}T${times[0].padStart(5, "0")}:00`);
        updateFields.pmEndAt = new Date(`${baseDateStr}T${times[1].padStart(5, "0")}:00`);
      } else if (times && times.length === 1) {
        updateFields.pmStartAt = new Date(`${baseDateStr}T${times[0].padStart(5, "0")}:00`);
      }
    } else if (pmStartAt !== undefined) {
      updateFields.pmStartAt = pmStartAt ? new Date(pmStartAt) : null;
      if (pmEndAt !== undefined) updateFields.pmEndAt = pmEndAt ? new Date(pmEndAt) : null;
    }

    if (pmLocation !== undefined && pmType !== "off") updateFields.pmLocation = pmLocation;
    if (activityGroups !== undefined) {
      updateFields.activityGroups = typeof activityGroups === "string" ? activityGroups : (activityGroups ? JSON.stringify(activityGroups) : null);
    }

    const result = await db.update(events)
      .set(updateFields)
      .where(and(eq(events.id, eventId), eq(events.teamId, teamId)))
      .returning();

    if (result.length === 0) {
      return c.json({ success: false, error: "指定されたイベントが見つかりません。" }, 404);
    }

    return c.json({
      success: true,
      data: result[0]
    });
  } catch (err: unknown) {
    console.error(`[Update Event Error]:`, err);
    const errorMsg = err instanceof Error ? err.message : "Internal Server Error";
    return c.json({ success: false, error: errorMsg }, 500);
  }
});

interface BulkEventInputItem {
  id?: string;
  title: string;
  startAt: string | number | Date;
  endAt?: string | number | Date | null;
  eventType?: string;
  amType?: string;
  pmType?: string;
  description?: string;
  importantNotice?: string;
  location?: string;
  dutyGroup?: string | null;
  pmStartAt?: string | number | Date | null;
  pmEndAt?: string | number | Date | null;
  pmLocation?: string | null;
  targetGroup?: string | null;
  needsLunch?: boolean;
  needsSnack?: boolean;
  status?: string;
  activityGroups?: unknown;
}

function normalizeEventSchemaType(
  raw: string | undefined
): "match" | "practice" | "meeting" | "camp" {
  if (raw === "match" || raw === "tournament") return "match";
  if (raw === "meeting") return "meeting";
  if (raw === "camp") return "camp";
  return "practice";
}

function normalizeEventSchemaStatus(
  raw: string | undefined
): "scheduled" | "rainout" {
  return raw === "rainout" || raw === "cancelled" ? "rainout" : "scheduled";
}

/**
 * 📅 イベント一括登録・更新・削除 (月間予定スケジューラー用)
 */
app.post('/:teamId/bulk', async (c) => {
  const teamId = c.req.param('teamId');
  if (teamId === 'demo-team') {
    return c.json({
      success: true,
      isDemo: true,
      message: '活動日予定を保存しました（デモ）。',
      data: [],
    });
  }
  await ensureEventColumns(c.env.DB);
  const db = drizzle(c.env.DB);

  try {
    const body = await c.req.json();
    const { events: eventList, deletedEventIds } = body as { 
      events: BulkEventInputItem[]; 
      deletedEventIds?: string[];
    };

    if (!Array.isArray(eventList)) {
      return c.json({ success: false, error: "events配列が必要です。" }, 400);
    }

    // 1. 削除対象IDのレコードを削除（関連する配車位置情報・イベント道具割当も確実に掃除）
    if (Array.isArray(deletedEventIds) && deletedEventIds.length > 0) {
      for (const delId of deletedEventIds) {
        if (delId && !delId.startsWith("new_") && !delId.startsWith("temp_")) {
          const targetEv = await db
            .select({ id: events.id })
            .from(events)
            .where(and(eq(events.id, delId), eq(events.teamId, teamId)))
            .get();
          if (targetEv) {
            await cleanupDeletedEventChildren(db, teamId, delId);
            await db.delete(events)
              .where(and(eq(events.id, delId), eq(events.teamId, teamId)));
          }
        }
      }
    }

    // 2. チームの既存イベント一覧を取得
    const existingEvents = await db.select()
      .from(events)
      .where(eq(events.teamId, teamId));

    const savedResults = [];

    for (const item of eventList) {
      const startAtDate = new Date(item.startAt);
      const hasItemPm = Boolean(item.pmStartAt || item.pmLocation || (item.pmType && item.pmType !== 'off'));
      const resolvedEventType = normalizeEventSchemaType(item.eventType);
      const resolvedStatus = normalizeEventSchemaStatus(item.status);

      // 既存レコードがあるか (明確なIDで突合)
      const existingRecord = (item.id && !item.id.startsWith("new_") && !item.id.startsWith("temp_")) 
        ? existingEvents.find(e => e.id === item.id)
        : null;

      if (existingRecord) {
        // 既存イベントの更新 (UPDATE)
        const updated = await db.update(events)
          .set({
            title: item.title,
            startAt: startAtDate,
            endAt: item.endAt ? new Date(item.endAt) : null,
            eventType: resolvedEventType,
            amType: item.amType || resolvedEventType,
            pmType: item.pmType || (hasItemPm ? resolvedEventType : 'off'),
            description: item.description || '',
            importantNotice: item.importantNotice !== undefined
              ? (typeof item.importantNotice === "string" ? item.importantNotice.trim() : "")
              : (existingRecord.importantNotice || ''),
            location: item.location || '',
            dutyGroup: item.dutyGroup || null,
            pmStartAt: item.pmStartAt ? new Date(item.pmStartAt) : null,
            pmEndAt: item.pmEndAt ? new Date(item.pmEndAt) : null,
            pmLocation: item.pmLocation || null,
            targetGroup: item.targetGroup || null,
            needsLunch: item.needsLunch !== undefined ? Boolean(item.needsLunch) : false,
            needsSnack: item.needsSnack !== undefined ? Boolean(item.needsSnack) : false,
            status: resolvedStatus,
            activityGroups: item.activityGroups ? (typeof item.activityGroups === "string" ? item.activityGroups : JSON.stringify(item.activityGroups)) : null,
          })
          .where(and(eq(events.id, existingRecord.id), eq(events.teamId, teamId)))
          .returning();
        if (updated.length > 0) savedResults.push(updated[0]);
      } else {
        // 新規イベント登録 (INSERT: 同日複数件でも個別に作成)
        const newId = `event_${crypto.randomUUID().replace(/-/g, '')}`;
        const created = await db.insert(events)
          .values({
            id: newId,
            teamId,
            title: item.title,
            startAt: startAtDate,
            endAt: item.endAt ? new Date(item.endAt) : null,
            eventType: resolvedEventType,
            amType: item.amType || resolvedEventType,
            pmType: item.pmType || (hasItemPm ? resolvedEventType : 'off'),
            description: item.description || '',
            importantNotice: typeof item.importantNotice === "string" ? item.importantNotice.trim() : '',
            location: item.location || '',
            dutyGroup: item.dutyGroup || null,
            pmStartAt: item.pmStartAt ? new Date(item.pmStartAt) : null,
            pmEndAt: item.pmEndAt ? new Date(item.pmEndAt) : null,
            pmLocation: item.pmLocation || null,
            targetGroup: item.targetGroup || null,
            needsLunch: item.needsLunch !== undefined ? Boolean(item.needsLunch) : false,
            needsSnack: item.needsSnack !== undefined ? Boolean(item.needsSnack) : false,
            status: resolvedStatus,
            activityGroups: item.activityGroups ? (typeof item.activityGroups === "string" ? item.activityGroups : JSON.stringify(item.activityGroups)) : null,
          })
          .returning();
        if (created.length > 0) savedResults.push(created[0]);
      }
    }

    return c.json({
      success: true,
      message: `${savedResults.length}件の活動日予定を保存しました。`,
      data: savedResults
    });
  } catch (err: unknown) {
    console.error(`[Bulk Save Events Error]:`, err);
    const errorMsg = err instanceof Error ? err.message : "Internal Server Error";
    return c.json({ success: false, error: errorMsg }, 500);
  }
});

/**
 * 📅 イベント削除
 */
app.delete('/:teamId/:eventId', async (c) => {
  const teamId = c.req.param('teamId');
  const eventId = c.req.param('eventId');
  if (teamId === 'demo-team' || eventId.startsWith('demo-')) {
    return c.json({ success: true, isDemo: true, message: "イベントを削除しました（デモ）。" });
  }
  const db = drizzle(c.env.DB);

  try {
    const existing = await db
      .select({ id: events.id })
      .from(events)
      .where(and(eq(events.id, eventId), eq(events.teamId, teamId)))
      .get();

    if (!existing) {
      return c.json({ success: false, error: "指定されたイベントが見つかりません。" }, 404);
    }

    await cleanupDeletedEventChildren(db, teamId, eventId);
    const result = await db.delete(events)
      .where(and(eq(events.id, eventId), eq(events.teamId, teamId)))
      .returning();

    if (result.length === 0) {
      return c.json({ success: false, error: "指定されたイベントが見つかりません。" }, 404);
    }

    return c.json({
      success: true,
      message: "イベントを削除しました。"
    });
  } catch (err: unknown) {
    console.error(`[Delete Event Error]:`, err);
    const errorMsg = err instanceof Error ? err.message : "Internal Server Error";
    return c.json({ success: false, error: errorMsg }, 500);
  }
});

export default app;


