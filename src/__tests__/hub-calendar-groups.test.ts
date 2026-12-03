// filepath: src/__tests__/hub-calendar-groups.test.ts
import { describe, expect, it } from "vitest";
import {
  buildHubCalendarDisplayGroups,
  parseHubCalendarActivityGroups,
  resolveActivityGroupLocationsWithVenueMap,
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
      showTargetBadge: false, // グループ名に「Aチーム」が含まれているため重複表示しない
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
      showTargetBadge: true, // 「グループ2」には含まれないため対象バッジを表示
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

  it("parses JSON string and legacy time/location/eventType format including 全体 target badge", () => {
    const rawJson = JSON.stringify([
      {
        id: "legacy-1",
        name: "試合組（遠征）",
        time: "08:00集合",
        location: "多摩川緑地野球場",
        eventType: "match",
        dutyGroup: "1班",
      },
      {
        id: "legacy-2",
        name: "低学年組",
        targetGroup: "全体",
        time: "09:00〜12:00",
        location: "学校グラウンド",
        eventType: "practice",
        dutyGroup: "なし",
      },
    ]);

    const groups = parseHubCalendarActivityGroups(rawJson);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({
      id: "legacy-1",
      name: "試合組（遠征）",
      type: "match",
      hasAm: true,
      amTime: "08:00集合",
      amLocation: "多摩川緑地野球場",
      hasPm: false,
      dutyGroup: "1班",
    });
    expect(groups[1]).toMatchObject({
      id: "legacy-2",
      name: "低学年組",
      targetGroup: "全体",
      showTargetBadge: true, // グループ名に含まれない「全体」も表示対象にする
      type: "practice",
      hasAm: true,
      amTime: "09:00〜12:00",
      amLocation: "学校グラウンド",
      hasPm: false,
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

describe("buildHubCalendarDisplayGroups", () => {
  it("wraps a single event without targetGroup as 1班 with 全体 and dutyGroup", () => {
    const groups = buildHubCalendarDisplayGroups({
      id: "ev-single-1",
      eventType: "practice",
      hasAm: true,
      amType: "practice",
      amTime: "08:00〜12:00",
      amLocation: "大師河原第3G",
      hasPm: true,
      pmType: "practice",
      pmTime: "13:00〜17:00",
      pmLocation: "大師河原第3G",
      dutyGroup: "2班",
    });

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      id: "ev-single-1_main",
      name: "全体",
      targetGroup: "全体",
      showTargetBadge: false,
      type: "practice",
      hasAm: true,
      amTime: "08:00〜12:00",
      amLocation: "大師河原第3G",
      hasPm: true,
      pmTime: "13:00〜17:00",
      pmLocation: "大師河原第3G",
      dutyGroup: "2班",
    });
  });

  it("handles single afternoon-only event and strips なし dutyGroup", () => {
    const groups = buildHubCalendarDisplayGroups({
      id: "ev-single-2",
      targetGroup: "Aチーム",
      eventType: "match",
      hasAm: false,
      amType: "off",
      hasPm: true,
      pmType: "match",
      pmTime: "13:30〜16:30",
      pmLocation: "等々力球場",
      dutyGroup: "なし",
    });

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      name: "Aチーム",
      targetGroup: "Aチーム",
      showTargetBadge: false,
      type: "match",
      hasAm: false,
      amTime: "",
      hasPm: true,
      pmTime: "13:30〜16:30",
      pmLocation: "等々力球場",
      dutyGroup: "",
    });
  });

  it("inherits parent dutyGroup when activityGroups has 1 item without dutyGroup", () => {
    const groups = buildHubCalendarDisplayGroups({
      id: "ev-one-group",
      dutyGroup: "3班",
      activityGroups: [
        {
          id: "only-grp",
          name: "Aチーム組",
          targetGroup: "Aチーム",
          hasAm: true,
          amType: "match",
          amTime: "09:00〜12:00",
          amLocation: "市民球場",
        },
      ],
    });

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      id: "only-grp",
      name: "Aチーム組",
      dutyGroup: "3班",
    });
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
