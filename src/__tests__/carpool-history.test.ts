// filepath: src/__tests__/carpool-history.test.ts
import { describe, expect, it } from "vitest";
import {
  buildSortedCarpoolAvailableEvents,
  formatCarpoolHistoryDateMeta,
  getJstTodayStartMs,
  isPastCarpoolEvent,
} from "@/lib/liff/carpool-history";

describe("carpool-history", () => {
  // 2026-08-30 12:00:00 JST = 2026-08-30T03:00:00Z
  const NOW_MS = Date.parse("2026-08-30T03:00:00Z");

  it("computes JST today start and detects past events around midnight boundary", () => {
    const todayStart = getJstTodayStartMs(NOW_MS);
    expect(todayStart).toBe(Date.parse("2026-08-29T15:00:00Z"));

    // 2026-08-29 23:59:59 JST -> past
    expect(isPastCarpoolEvent("2026-08-29T14:59:59Z", NOW_MS)).toBe(true);
    // 2026-08-30 00:00:00 JST -> today (not past)
    expect(isPastCarpoolEvent("2026-08-29T15:00:00Z", NOW_MS)).toBe(false);
    // Later on 2026-08-30 JST -> not past
    expect(isPastCarpoolEvent("2026-08-30T00:00:00Z", NOW_MS)).toBe(false);
  });

  it("formats same-year dates without year prefix and different-year dates with year prefix", () => {
    const sameYear = formatCarpoolHistoryDateMeta("2026-08-30T00:00:00Z", NOW_MS);
    expect(sameYear.dateKey).toBe("2026-08-30");
    expect(sameYear.shortDateLabel).toBe("8/30(日)");
    expect(sameYear.fullDateLabel).toBe("2026年8月30日(日)");
    expect(sameYear.isPast).toBe(false);

    const prevYear = formatCarpoolHistoryDateMeta("2025-11-03T00:00:00Z", NOW_MS);
    expect(prevYear.dateKey).toBe("2025-11-03");
    expect(prevYear.shortDateLabel).toBe("2025/11/3(月)");
    expect(prevYear.fullDateLabel).toBe("2025年11月3日(月)");
    expect(prevYear.isPast).toBe(true);
  });

  it("filters out 0-car events, keeps more than 12 items, and sorts upcoming asc then past desc", () => {
    const events = [
      {
        id: "zero-car",
        title: "配車なし",
        startAt: "2026-09-01T00:00:00Z",
        location: "球場A",
      },
      {
        id: "up-2",
        title: "今後の遠征2",
        startAt: "2026-09-12T00:00:00Z",
        location: "球場B",
      },
      {
        id: "up-1",
        title: "今後の遠征1",
        startAt: "2026-09-05T00:00:00Z",
        location: "球場C",
      },
    ];
    const counts = new Map<string, number>([
      ["zero-car", 0],
      ["up-2", 2],
      ["up-1", 3],
    ]);

    // Add 18 past events (total 20 events with cars > 12 cap check)
    for (let i = 1; i <= 18; i++) {
      const id = `past-${i}`;
      const dayMs = Date.parse("2026-08-29T00:00:00Z") - (i - 1) * 7 * 86_400_000;
      events.push({
        id,
        title: `過去の遠征${i}`,
        startAt: new Date(dayMs).toISOString(),
        location: `過去球場${i}`,
      });
      counts.set(id, (i % 4) + 1);
    }

    const result = buildSortedCarpoolAvailableEvents(events, counts, NOW_MS);
    expect(result).toHaveLength(20);
    expect(result.some((r) => r.eventId === "zero-car")).toBe(false);

    // Upcoming first, ascending (nearest first)
    expect(result[0].eventId).toBe("up-1");
    expect(result[0].isPast).toBe(false);
    expect(result[0].destination).toBe("球場C");
    expect(result[1].eventId).toBe("up-2");
    expect(result[1].isPast).toBe(false);

    // Past next, descending (most recent first)
    expect(result[2].eventId).toBe("past-1");
    expect(result[2].isPast).toBe(true);
    expect(result[19].eventId).toBe("past-18");
    expect(result[19].isPast).toBe(true);
  });
});
