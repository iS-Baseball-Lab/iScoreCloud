// filepath: src/lib/liff/carpool-history.ts
import { formatCarpoolJstDateAndTime } from "@/lib/liff/carpool-route";
import type { ConvoyAvailableEventOption } from "@/types/carpool-convoy";

const JST_OFFSET_MS = 9 * 3600_000;

function toEpochMs(value: Date | number | string): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  return new Date(value).getTime();
}

export function getJstYear(ms: number): number {
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  return new Date(safeMs + JST_OFFSET_MS).getUTCFullYear();
}

export function getJstTodayStartMs(nowMs: number = Date.now()): number {
  const jst = new Date(nowMs + JST_OFFSET_MS);
  return (
    Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate()) -
    JST_OFFSET_MS
  );
}

export function isPastCarpoolEvent(
  startAt: Date | number | string,
  nowMs: number = Date.now()
): boolean {
  const ms = toEpochMs(startAt);
  if (!Number.isFinite(ms)) return false;
  return ms < getJstTodayStartMs(nowMs);
}

export function formatCarpoolHistoryDateMeta(
  startAt: Date | number | string,
  nowMs: number = Date.now()
): {
  dateKey: string;
  shortDateLabel: string;
  fullDateLabel: string;
  isPast: boolean;
} {
  const rawMs = toEpochMs(startAt);
  const ms = Number.isFinite(rawMs) ? rawMs : nowMs;
  const jst = new Date(ms + JST_OFFSET_MS);
  const yyyy = jst.getUTCFullYear();
  const mm = String(jst.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(jst.getUTCDate()).padStart(2, "0");
  const base = formatCarpoolJstDateAndTime(ms);
  const currentYear = getJstYear(nowMs);
  const shortDateLabel =
    yyyy === currentYear ? base.shortDateLabel : `${yyyy}/${base.shortDateLabel}`;

  return {
    dateKey: `${yyyy}-${mm}-${dd}`,
    shortDateLabel,
    fullDateLabel: base.dateLabel,
    isPast: ms < getJstTodayStartMs(nowMs),
  };
}

export interface CarpoolEventSummaryInput {
  id: string;
  title: string;
  startAt: Date | number | string;
  location?: string | null;
}

export function buildSortedCarpoolAvailableEvents(
  eventsList: ReadonlyArray<CarpoolEventSummaryInput>,
  carCountByEventId: ReadonlyMap<string, number>,
  nowMs: number = Date.now()
): ConvoyAvailableEventOption[] {
  const withCars = eventsList
    .map((ev) => {
      const carCount = carCountByEventId.get(ev.id) || 0;
      return {
        ev,
        carCount,
        startMs: toEpochMs(ev.startAt),
      };
    })
    .filter((entry) => entry.carCount > 0);

  const todayStartMs = getJstTodayStartMs(nowMs);

  const upcoming = withCars
    .filter((entry) => !Number.isFinite(entry.startMs) || entry.startMs >= todayStartMs)
    .sort((a, b) => a.startMs - b.startMs);

  const past = withCars
    .filter((entry) => Number.isFinite(entry.startMs) && entry.startMs < todayStartMs)
    .sort((a, b) => b.startMs - a.startMs);

  return [...upcoming, ...past].map(({ ev, carCount }) => {
    const meta = formatCarpoolHistoryDateMeta(ev.startAt, nowMs);
    return {
      eventId: ev.id,
      title: ev.title,
      dateKey: meta.dateKey,
      dateLabel: meta.shortDateLabel,
      fullDateLabel: meta.fullDateLabel,
      destination: (ev.location || "").trim() || undefined,
      carCount,
      isPast: meta.isPast,
    };
  });
}
