// filepath: src/__tests__/line-chat-bot.test.ts
import { describe, expect, it } from "vitest";
import {
  buildAttendanceConfirmFlexMessage,
  buildEventDetailFlexMessage,
  buildFamilyPickerFlexMessage,
  buildLiffAppUrl,
  buildMenuFlexMessage,
  buildTeamPickerFlexMessage,
  buildUnansweredSummaryMessage,
  buildUnlinkedUserFlexMessage,
  buildUpcomingEventsCarouselMessage,
  decodeChatPostback,
  encodeChatPostback,
  parseDirectChatIntent,
  resolveDefaultAttendStatusForGroup,
  resolveStatusBadgeInfo,
  type ActiveTeamSummary,
  type DirectChatEventSummary,
  type DirectChatTeamSnapshot,
  type LineFlexMessage,
} from "@/lib/line/chat-bot";
import { DEFAULT_GROUP_STATUS_SUMMARY_CONFIG } from "@/lib/liff/group-attendance";

function assertValidFlexMessage(msg: LineFlexMessage): void {
  expect(msg.type).toBe("flex");
  expect(msg.altText.trim().length).toBeGreaterThan(0);
  expect(msg.altText.length).toBeLessThanOrEqual(400);

  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (obj.type === "text") {
      expect(typeof obj.text).toBe("string");
      expect((obj.text as string).trim().length).toBeGreaterThan(0);
    }
    if (obj.type === "postback") {
      expect(typeof obj.label).toBe("string");
      expect((obj.label as string).length).toBeLessThanOrEqual(40);
      expect(typeof obj.data).toBe("string");
      expect((obj.data as string).length).toBeLessThanOrEqual(300);
      expect(decodeChatPostback(obj.data as string)).not.toBeNull();
    }
    if (obj.type === "uri") {
      expect(typeof obj.uri).toBe("string");
      expect((obj.uri as string).startsWith("https://")).toBe(true);
    }
    for (const val of Object.values(obj)) {
      walk(val);
    }
  };

  walk(msg.contents);

  if (msg.quickReply) {
    expect(msg.quickReply.items.length).toBeGreaterThan(0);
    expect(msg.quickReply.items.length).toBeLessThanOrEqual(13);
    for (const item of msg.quickReply.items) {
      expect(item.action.label.length).toBeLessThanOrEqual(20);
      if (item.action.type === "postback") {
        expect(decodeChatPostback(item.action.data)).not.toBeNull();
      }
    }
  }
}

const SAMPLE_TEAM: ActiveTeamSummary = {
  id: "11111111-2222-3333-4444-555555555555",
  teamName: "2026年度 Aチーム",
  orgName: "〇〇クラブ",
  displayName: "〇〇クラブ（2026年度 Aチーム）",
};

function makeSampleEvent(familyCount: 1 | 2): DirectChatEventSummary {
  const familyStatuses: DirectChatEventSummary["familyStatuses"] = [
    {
      target: {
        kind: "p",
        id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        name: "山田 太郎",
        groupKey: "player",
        uniformNumber: "10",
      },
      status: "pending",
      statusMark: "⏳",
      statusLabel: "未回答",
    },
  ];
  if (familyCount === 2) {
    familyStatuses.push({
      target: {
        kind: "m",
        id: "ffffffff-1111-2222-3333-444444444444",
        name: "山田 花子",
        groupKey: "mother",
        role: "parent",
      },
      status: "help",
      statusMark: "○",
      statusLabel: "ヘルプ",
    });
  }

  return {
    id: "99999999-8888-7777-6666-555555555555",
    teamId: SAMPLE_TEAM.id,
    title: "練習試合 vs △△クラブ",
    dateLabel: "5/16(土)",
    timeLabel: "08:30〜12:00",
    isoDate: "2026-05-16",
    location: "〇〇市民グラウンド",
    targetGroup: "Aチーム",
    dutyGroup: "1班",
    needsLunch: true,
    importantNotice: "ユニフォームは白で集合",
    carCount: 3,
    carOfferCount: 4,
    groupCounts: {
      player: { total: 12, present: 9, absent: 1, pending: 2, duty: 8, help: 0, setup: 0, game: 1 },
      mother: { total: 10, present: 6, absent: 1, pending: 3, duty: 2, help: 4, setup: 0, game: 0 },
      father: { total: 8, present: 4, absent: 2, pending: 2, duty: 1, help: 2, setup: 1, game: 0 },
      staff: { total: 3, present: 3, absent: 0, pending: 0, duty: 2, help: 1, setup: 0, game: 0 },
    },
    familyStatuses,
    unansweredPlayerNames: ["山田 太郎", "佐藤 次郎"],
    rosterEntries: [
      {
        kind: "p",
        id: "p1",
        name: "鈴木 一郎",
        groupKey: "player",
        status: "duty",
        statusMark: "◎",
        statusLabel: "出席",
        hasCar: false,
      },
      {
        kind: "p",
        id: "p2",
        name: "高橋 三郎",
        groupKey: "player",
        status: "absent",
        statusMark: "×",
        statusLabel: "欠席",
        hasCar: false,
      },
      {
        kind: "p",
        id: "p3",
        name: "山田 太郎",
        groupKey: "player",
        status: "pending",
        statusMark: "⏳",
        statusLabel: "未回答",
        hasCar: false,
      },
      {
        kind: "m",
        id: "m1",
        name: "山田 花子",
        groupKey: "mother",
        status: "help",
        statusMark: "○",
        statusLabel: "ヘルプ",
        hasCar: true,
      },
    ],
  };
}

describe("LINE 1対1トークチャットボット", () => {
  it("キーワードから意図を正確に判定する（全角・半角・ゆらぎ対応）", () => {
    expect(parseDirectChatIntent("出欠")).toBe("attendance");
    expect(parseDirectChatIntent("今週末の出欠確認")).toBe("attendance");
    expect(parseDirectChatIntent("スケジュール教えて")).toBe("attendance");
    expect(parseDirectChatIntent("未回答")).toBe("unanswered");
    expect(parseDirectChatIntent("未入力チェック")).toBe("unanswered");
    expect(parseDirectChatIntent("チーム切替")).toBe("teams");
    expect(parseDirectChatIntent("チーム")).toBe("teams");
    expect(parseDirectChatIntent("メニュー")).toBe("menu");
    expect(parseDirectChatIntent("HELP")).toBe("menu");
    expect(parseDirectChatIntent("？")).toBe("menu");
    expect(parseDirectChatIntent("こんにちは")).toBe("unknown");
  });

  it("Postbackペイロードのエンコード・デコードが往復一致し300バイト以内に収まる", () => {
    const actions = [
      { action: "events" as const, teamId: SAMPLE_TEAM.id },
      { action: "unanswered" as const, teamId: SAMPLE_TEAM.id },
      { action: "detail" as const, teamId: SAMPLE_TEAM.id, eventId: "99999999-8888-7777-6666-555555555555" },
      { action: "pick" as const, teamId: SAMPLE_TEAM.id, eventId: "99999999-8888-7777-6666-555555555555" },
      {
        action: "set" as const,
        teamId: SAMPLE_TEAM.id,
        eventId: "99999999-8888-7777-6666-555555555555",
        targetKind: "p" as const,
        targetId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        status: "duty" as const,
      },
      {
        action: "set_all" as const,
        teamId: SAMPLE_TEAM.id,
        eventId: "99999999-8888-7777-6666-555555555555",
        mode: "attend" as const,
      },
      { action: "teams" as const },
      { action: "menu" as const, teamId: SAMPLE_TEAM.id },
    ];

    for (const act of actions) {
      const encoded = encodeChatPostback(act);
      expect(encoded.length).toBeLessThanOrEqual(300);
      expect(decodeChatPostback(encoded)).toEqual(act);
    }

    // 不正ペイロードは拒否される
    expect(decodeChatPostback("a=st&t=t1&e=e1&k=x&id=p1&s=duty")).toBeNull();
    expect(decodeChatPostback("a=st&t=t1&e=e1&k=p&id=p1&s=invalid")).toBeNull();
    expect(decodeChatPostback("a=sa&t=t1&e=e1&s=other")).toBeNull();
    expect(decodeChatPostback("")).toBeNull();
  });

  it("全員参加時の既定ステータスは選手=出席(duty)・大人=ヘルプ(help)になる", () => {
    expect(
      resolveDefaultAttendStatusForGroup("player", DEFAULT_GROUP_STATUS_SUMMARY_CONFIG)
    ).toBe("duty");
    expect(
      resolveDefaultAttendStatusForGroup("mother", DEFAULT_GROUP_STATUS_SUMMARY_CONFIG)
    ).toBe("help");
    expect(
      resolveDefaultAttendStatusForGroup("father", DEFAULT_GROUP_STATUS_SUMMARY_CONFIG)
    ).toBe("help");
    expect(
      resolveDefaultAttendStatusForGroup("staff", DEFAULT_GROUP_STATUS_SUMMARY_CONFIG)
    ).toBe("help");

    expect(
      resolveStatusBadgeInfo("player", "duty", DEFAULT_GROUP_STATUS_SUMMARY_CONFIG)
    ).toEqual({ mark: "◎", label: "出席", isAttending: true });
    expect(
      resolveStatusBadgeInfo("mother", "pending", DEFAULT_GROUP_STATUS_SUMMARY_CONFIG)
    ).toEqual({ mark: "⏳", label: "未回答", isAttending: false });
  });

  it("LIFF URLビルダーがミニアプリURL > LIFF ID > Web URLの順で正しく組み立てる", () => {
    expect(
      buildLiffAppUrl(
        {
          NEXT_PUBLIC_LINE_MINIAPP_URL: "https://miniapp.line.me/2009221282-abc/",
          NEXT_PUBLIC_LIFF_ID: "2009221282-xyz",
          BETTER_AUTH_URL: "https://iscorecloud.com",
        },
        "/schedule",
        "team-1"
      )
    ).toBe("https://miniapp.line.me/2009221282-abc/schedule?teamId=team-1");

    expect(
      buildLiffAppUrl(
        {
          NEXT_PUBLIC_LIFF_ID: "2009221282-xyz",
          BETTER_AUTH_URL: "https://iscorecloud.com",
        },
        "/schedule",
        "team-1"
      )
    ).toBe("https://liff.line.me/2009221282-xyz/schedule?teamId=team-1");

    expect(
      buildLiffAppUrl(
        {
          BETTER_AUTH_URL: "https://iscorecloud.com/",
        },
        "/schedule",
        "team-1"
      )
    ).toBe("https://iscorecloud.com/liff/schedule?teamId=team-1");
  });

  it("各種Flex MessageビルダーがLINE API仕様（空文字禁止・Postback長・ラベル長）をすべて満たす", () => {
    const scheduleUrl = "https://iscorecloud.com/liff/schedule?teamId=t1";

    assertValidFlexMessage(buildUnlinkedUserFlexMessage(scheduleUrl, true));
    assertValidFlexMessage(buildUnlinkedUserFlexMessage(scheduleUrl, false));

    assertValidFlexMessage(
      buildMenuFlexMessage({
        team: SAMPLE_TEAM,
        hasMultipleTeams: true,
        appUrl: scheduleUrl,
        isFollowEvent: true,
      })
    );

    assertValidFlexMessage(
      buildTeamPickerFlexMessage({
        teams: [SAMPLE_TEAM, { ...SAMPLE_TEAM, id: "team-2", displayName: "〇〇クラブ（Bチーム）" }],
        targetAction: "events",
        appUrl: scheduleUrl,
      })
    );

    // 1人対象（カード直下に1タップ回答ボタン）
    const singleEv = makeSampleEvent(1);
    const singleSnapshot: DirectChatTeamSnapshot = {
      team: SAMPLE_TEAM,
      statusConfig: DEFAULT_GROUP_STATUS_SUMMARY_CONFIG,
      familyTargets: singleEv.familyStatuses.map((f) => f.target),
      events: [singleEv],
    };
    const singleCarousel = buildUpcomingEventsCarouselMessage({
      snapshot: singleSnapshot,
      hasMultipleTeams: false,
      scheduleUrl,
    });
    assertValidFlexMessage(singleCarousel);
    expect(JSON.stringify(singleCarousel.contents)).toContain("a=st");

    // 複数家族対象（全員参加/全員欠席 + 個別回答）
    const familyEv = makeSampleEvent(2);
    const familySnapshot: DirectChatTeamSnapshot = {
      team: SAMPLE_TEAM,
      statusConfig: DEFAULT_GROUP_STATUS_SUMMARY_CONFIG,
      familyTargets: familyEv.familyStatuses.map((f) => f.target),
      events: [familyEv, { ...familyEv, id: "event-2", dateLabel: "5/17(日)" }],
    };
    const familyCarousel = buildUpcomingEventsCarouselMessage({
      snapshot: familySnapshot,
      hasMultipleTeams: true,
      scheduleUrl,
    });
    assertValidFlexMessage(familyCarousel);
    expect((familyCarousel.contents as { type: string }).type).toBe("carousel");
    expect(JSON.stringify(familyCarousel.contents)).toContain("a=sa");

    assertValidFlexMessage(
      buildFamilyPickerFlexMessage({
        team: SAMPLE_TEAM,
        ev: familyEv,
        statusConfig: DEFAULT_GROUP_STATUS_SUMMARY_CONFIG,
        hasMultipleTeams: true,
        scheduleUrl,
      })
    );

    assertValidFlexMessage(
      buildAttendanceConfirmFlexMessage({
        team: SAMPLE_TEAM,
        ev: familyEv,
        updatedItems: [
          { name: "山田 太郎", groupKey: "player", mark: "◎", label: "出席" },
        ],
        hasMultipleTeams: false,
        scheduleUrl,
      })
    );

    assertValidFlexMessage(
      buildEventDetailFlexMessage({
        team: SAMPLE_TEAM,
        ev: familyEv,
        hasMultipleTeams: false,
        scheduleUrl,
      })
    );

    assertValidFlexMessage(
      buildUnansweredSummaryMessage({
        snapshot: familySnapshot,
        hasMultipleTeams: false,
        scheduleUrl,
      })
    );
  });
});
