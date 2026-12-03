// filepath: src/__tests__/hub-calendar-groups.test.ts
import { describe, expect, it } from "vitest";
import {
  parseHubCalendarActivityGroups,
  resolveActivityGroupLocationsWithVenueMap,
  resolveHubCalendarEventCategory,
  resolveHubCalendarEventDutyLabel,
} from "@/lib/liff/hub-calendar-groups";

describe("parseHubCalendarActivityGroups", () => {
  it("parses multi-group AM/PM schedules and suppresses duplicate targetGroup badges", () => {
    const groups = parseHubCalendarActivityGroups([
      {
        id: "grp-1",
        name: "Aチーム組",
        targetGroup: "Aチーム",
        hasAm: true,
        amType: "match",
        amTime: "08:00〜12:00",
        amLocation: "市民第1球場",
        hasPm: true,
        pmType: "practice",
        pmTime: "13:00〜17:00",
        pmLocation: "学校グラウンド",
        dutyGroup: "1班",
      },
      {
        id: "grp-2",
        name: "グループ2",
        targetGroup: "Bチーム",
        hasAm: false,
        amType: "off",
        hasPm: true,
        pmType: "practice",
        pmTime: "13:30〜16:30",
        pmLocation: "河川敷B面",
        dutyGroup: "2班",
      },
    ]);

    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({
      id: "grp-1",
      name: "Aチーム組",
      targetGroup: "Aチーム",
      showTargetBadge: false,
      type: "match",
      hasAm: true,
      amTime: "08:00〜12:00",
      amLocation: "市民第1球場",
      hasPm: true,
      pmTime: "13:00〜17:00",
      pmLocation: "学校グラウンド",
      dutyGroup: "1班",
    });

    expect(groups[1]).toMatchObject({
      id: "grp-2",
      name: "グループ2",
      targetGroup: "Bチーム",
      showTargetBadge: true,
      type: "practice",
      hasAm: false,
      amType: "off",
      amTime: "",
      amLocation: "",
      hasPm: true,
      pmType: "practice",
      pmTime: "13:30〜16:30",
      pmLocation: "河川敷B面",
      dutyGroup: "2班",
    });
  });

  it("suppresses 全体 targetGroup badges and parses legacy format", () => {
    const rawJson = JSON.stringify([
      {
        id: "legacy-1",
        name: "等々力組",
        targetGroup: "全体",
        time: "07:45〜12:00",
        location: "等々力球場",
        eventType: "practice",
        dutyGroup: "1班",
      },
      {
        id: "legacy-2",
        name: "練習組",
        targetGroup: "全体",
        time: "08:00〜12:00",
        location: "天神フリー",
        eventType: "practice",
        dutyGroup: "なし",
      },
    ]);

    const groups = parseHubCalendarActivityGroups(rawJson);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({
      id: "legacy-1",
      name: "等々力組",
      targetGroup: "全体",
      showTargetBadge: false,
      dutyGroup: "1班",
    });
    expect(groups[1]).toMatchObject({
      id: "legacy-2",
      name: "練習組",
      targetGroup: "全体",
      showTargetBadge: false,
      dutyGroup: "",
    });
  });

  it("handles invalid JSON or non-array inputs safely", () => {
    expect(parseHubCalendarActivityGroups(null)).toEqual([]);
    expect(parseHubCalendarActivityGroups(undefined)).toEqual([]);
    expect(parseHubCalendarActivityGroups("{bad json")).toEqual([]);
    expect(parseHubCalendarActivityGroups({})).toEqual([]);
  });
});

describe("resolveHubCalendarEventDutyLabel", () => {
  it("uses parent dutyGroup for single events and ignores なし", () => {
    expect(resolveHubCalendarEventDutyLabel([], "2班")).toBe("2班");
    expect(resolveHubCalendarEventDutyLabel([], "なし")).toBe("");
    expect(resolveHubCalendarEventDutyLabel([], null)).toBe("");
  });

  it("deduplicates and joins group duties, falling back to parent duty when groups have none", () => {
    expect(
      resolveHubCalendarEventDutyLabel(
        [{ dutyGroup: "1班" }, { dutyGroup: "" }],
        "4班"
      )
    ).toBe("1班");

    expect(
      resolveHubCalendarEventDutyLabel(
        [{ dutyGroup: "1班" }, { dutyGroup: "1班" }],
        null
      )
    ).toBe("1班");

    expect(
      resolveHubCalendarEventDutyLabel(
        [{ dutyGroup: "1班" }, { dutyGroup: "2班" }],
        null
      )
    ).toBe("1班・2班");

    expect(
      resolveHubCalendarEventDutyLabel(
        [{ dutyGroup: "" }, { dutyGroup: "" }],
        "3班"
      )
    ).toBe("3班");
  });
});

describe("resolveHubCalendarEventCategory", () => {
  it("prioritizes active AM/PM slot types over off slots", () => {
    expect(
      resolveHubCalendarEventCategory({
        hasAm: false,
        amType: "off",
        hasPm: true,
        pmType: "match",
        eventType: "practice",
      })
    ).toBe("match");

    expect(
      resolveHubCalendarEventCategory({
        hasAm: true,
        amType: "camp",
        hasPm: true,
        pmType: "practice",
      })
    ).toBe("camp");
  });
});

describe("resolveActivityGroupLocationsWithVenueMap", () => {
  it("resolves short venue aliases for location, amLocation, and pmLocation", () => {
    const venueMap = new Map<string, string>([
      ["市民第1", "市民第1球場"],
      ["学校G", "第一小学校グラウンド"],
    ]);

    const resolved = resolveActivityGroupLocationsWithVenueMap(
      [
        {
          id: "g1",
          name: "Aチーム組",
          amLocation: "市民第1",
          pmLocation: "学校G",
          location: "市民第1",
        },
        {
          id: "g2",
          name: "Bチーム組",
          amLocation: "未登録グラウンド",
        },
      ],
      venueMap
    );

    expect(resolved[0]).toMatchObject({
      amLocation: "市民第1球場",
      pmLocation: "第一小学校グラウンド",
      location: "市民第1球場",
    });
    expect(resolved[1]).toMatchObject({
      amLocation: "未登録グラウンド",
    });
  });
});
