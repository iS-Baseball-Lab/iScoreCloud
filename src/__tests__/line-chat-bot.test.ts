// filepath: src/__tests__/line-chat-bot.test.ts
import { describe, expect, it } from "vitest";
import {
  buildAttendanceConfirmFlexMessage,
  buildCarpoolFlexMessage,
  buildDutyFlexMessage,
  buildEventDetailFlexMessage,
  buildFamilyPickerFlexMessage,
  buildFaqRulesFlexMessage,
  buildFeesFlexMessage,
  buildLiffAppUrl,
  buildMatchesFlexMessage,
  buildMenuFlexMessage,
  buildNoticesFlexMessage,
  buildPlayerStatsFlexMessage,
  buildSpecialEventsFlexMessage,
  buildTeamPickerFlexMessage,
  buildUnansweredSummaryMessage,
  buildUnlinkedUserFlexMessage,
  buildUpcomingEventsCarouselMessage,
  buildVenuesFlexMessage,
  buildWeekendSummaryFlexMessage,
  decodeChatPostback,
  encodeChatPostback,
  parseDirectChatIntent,
  resolveAttendanceStatusButtonColor,
  resolveAttendanceStatusTextColor,
  resolveDefaultAttendStatusForGroup,
  resolveStatusBadgeInfo,
  resolveThisWeekBriefDateWindowJst,
  type ActiveTeamSummary,
  type DirectChatEventSummary,
  type DirectChatTeamSnapshot,
  type LineFlexMessage,
} from "@/lib/line/chat-bot";
import { DEFAULT_GROUP_STATUS_SUMMARY_CONFIG } from "@/lib/liff/group-attendance";
import type { NoticeDetailItem } from "@/lib/liff/notices-schema";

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
  organizationId: "org-1111",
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
    needsSnack: true,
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

describe("LINE 1対1トークチャットボット（全部入り）", () => {
  it("全14インテントのキーワードを正確に判定する（優先順位・全角半角・ゆらぎ対応）", () => {
    expect(parseDirectChatIntent("今週末")).toBe("weekend");
    expect(parseDirectChatIntent("明日のまとめ")).toBe("weekend");
    expect(parseDirectChatIntent("今週末の出欠確認")).toBe("attendance");
    expect(parseDirectChatIntent("出欠")).toBe("attendance");
    expect(parseDirectChatIntent("スケジュール教えて")).toBe("attendance");
    expect(parseDirectChatIntent("未回答")).toBe("unanswered");
    expect(parseDirectChatIntent("未入力チェック")).toBe("unanswered");
    expect(parseDirectChatIntent("配車")).toBe("carpool");
    expect(parseDirectChatIntent("何号車ですか")).toBe("carpool");
    expect(parseDirectChatIntent("試合結果")).toBe("matches");
    expect(parseDirectChatIntent("次の試合")).toBe("matches");
    expect(parseDirectChatIntent("当番")).toBe("duty");
    expect(parseDirectChatIntent("審判担当")).toBe("duty");
    expect(parseDirectChatIntent("お知らせ")).toBe("notices");
    expect(parseDirectChatIntent("未読連絡")).toBe("notices");
    expect(parseDirectChatIntent("球場マップ")).toBe("venues");
    expect(parseDirectChatIntent("駐車場")).toBe("venues");
    expect(parseDirectChatIntent("集金")).toBe("fees");
    expect(parseDirectChatIntent("会費の支払い")).toBe("fees");
    expect(parseDirectChatIntent("個人成績")).toBe("stats");
    expect(parseDirectChatIntent("打率")).toBe("stats");
    expect(parseDirectChatIntent("懇親会")).toBe("special_events");
    expect(parseDirectChatIntent("合宿イベント")).toBe("special_events");
    expect(parseDirectChatIntent("ルール")).toBe("faq_rules");
    expect(parseDirectChatIntent("雨天中止")).toBe("faq_rules");
    expect(parseDirectChatIntent("持ち物")).toBe("faq_rules");
    expect(parseDirectChatIntent("チーム切替")).toBe("teams");
    expect(parseDirectChatIntent("チーム")).toBe("teams");
    expect(parseDirectChatIntent("メニュー")).toBe("menu");
    expect(parseDirectChatIntent("HELP")).toBe("menu");
    expect(parseDirectChatIntent("？")).toBe("menu");
    expect(parseDirectChatIntent("こんにちは")).toBe("unknown");
  });

  it("全19種のPostbackペイロードが往復一致し300バイト以内に収まる", () => {
    const evId = "99999999-8888-7777-6666-555555555555";
    const actions = [
      { action: "weekend" as const, teamId: SAMPLE_TEAM.id },
      { action: "events" as const, teamId: SAMPLE_TEAM.id },
      { action: "unanswered" as const, teamId: SAMPLE_TEAM.id },
      { action: "carpool" as const, teamId: SAMPLE_TEAM.id },
      { action: "matches" as const, teamId: SAMPLE_TEAM.id },
      { action: "duty" as const, teamId: SAMPLE_TEAM.id },
      { action: "notices" as const, teamId: SAMPLE_TEAM.id },
      { action: "notice_ack" as const, teamId: SAMPLE_TEAM.id, noticeId: "ntc_1234567890" },
      { action: "venues" as const, teamId: SAMPLE_TEAM.id },
      { action: "fees" as const, teamId: SAMPLE_TEAM.id },
      { action: "stats" as const, teamId: SAMPLE_TEAM.id },
      { action: "special_events" as const, teamId: SAMPLE_TEAM.id },
      { action: "faq_rules" as const, teamId: SAMPLE_TEAM.id, query: "雨" },
      { action: "detail" as const, teamId: SAMPLE_TEAM.id, eventId: evId },
      { action: "pick" as const, teamId: SAMPLE_TEAM.id, eventId: evId },
      {
        action: "set" as const,
        teamId: SAMPLE_TEAM.id,
        eventId: evId,
        targetKind: "p" as const,
        targetId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        status: "duty" as const,
      },
      {
        action: "set_all" as const,
        teamId: SAMPLE_TEAM.id,
        eventId: evId,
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

    expect(decodeChatPostback("a=st&t=t1&e=e1&k=x&id=p1&s=duty")).toBeNull();
    expect(decodeChatPostback("a=st&t=t1&e=e1&k=p&id=p1&s=invalid")).toBeNull();
    expect(decodeChatPostback("a=na&t=t1")).toBeNull();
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

  it("LIFF URLビルダーが追加クエリを含めて優先順位通りに組み立てる", () => {
    expect(
      buildLiffAppUrl(
        {
          NEXT_PUBLIC_LINE_MINIAPP_URL: "https://miniapp.line.me/2009221282-abc/",
          NEXT_PUBLIC_LIFF_ID: "2009221282-xyz",
          BETTER_AUTH_URL: "https://iscorecloud.com",
        },
        "/matches",
        "team-1",
        { id: "m-99" }
      )
    ).toBe("https://miniapp.line.me/2009221282-abc/matches?teamId=team-1&id=m-99");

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
        { BETTER_AUTH_URL: "https://iscorecloud.com/" },
        "/schedule",
        "team-1"
      )
    ).toBe("https://iscorecloud.com/liff/schedule?teamId=team-1");
  });

  it("出欠・メニュー・チーム選択のFlexメッセージがLINE仕様をすべて満たす", () => {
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
        teams: [
          SAMPLE_TEAM,
          { ...SAMPLE_TEAM, id: "team-2", displayName: "〇〇クラブ（Bチーム）" },
        ],
        targetAction: "carpool",
        appUrl: scheduleUrl,
      })
    );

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

    const familyEv = makeSampleEvent(2);
    const familySnapshot: DirectChatTeamSnapshot = {
      team: SAMPLE_TEAM,
      statusConfig: DEFAULT_GROUP_STATUS_SUMMARY_CONFIG,
      familyTargets: familyEv.familyStatuses.map((f) => f.target),
      events: [familyEv, { ...familyEv, id: "event-2", dateLabel: "5/17(日)" }],
    };
    assertValidFlexMessage(
      buildUpcomingEventsCarouselMessage({
        snapshot: familySnapshot,
        hasMultipleTeams: true,
        scheduleUrl,
      })
    );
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

  it("全部入り10機能（今週末・配車・試合・当番・お知らせ・球場・集金・成績・特別イベント・FAQ）の全FlexカードがLINE仕様を満たす", () => {
    const baseUrl = "https://iscorecloud.com/liff";
    const sampleEv = makeSampleEvent(2);

    // 1. 今週末まとめ（データあり＆空）
    assertValidFlexMessage(
      buildWeekendSummaryFlexMessage({
        team: SAMPLE_TEAM,
        cards: [
          {
            event: sampleEv,
            myCarText: "1号車 佐藤(山田 太郎)",
            matchLine: "vs △△クラブ",
            myRoles: ["審判", "LINE速報"],
            guideLines: ["🕒 集合：07:30", "👕 服装：白ユニフォーム"],
            venueRuleLines: ["🅿️ 駐車：チーム5台まで", "👟 スパイク：ポイントのみ"],
            mapUrl: "https://www.google.com/maps/search/?api=1&query=test",
          },
        ],
        hasMultipleTeams: true,
        scheduleUrl: `${baseUrl}/schedule`,
      })
    );
    assertValidFlexMessage(
      buildWeekendSummaryFlexMessage({
        team: SAMPLE_TEAM,
        cards: [],
        hasMultipleTeams: false,
        scheduleUrl: `${baseUrl}/schedule`,
      })
    );

    // 2. 配車確認
    assertValidFlexMessage(
      buildCarpoolFlexMessage({
        team: SAMPLE_TEAM,
        cards: [
          {
            eventId: sampleEv.id,
            dateLabel: "5/16(土)",
            timeLabel: "08:30〜12:00",
            title: "練習試合",
            location: "〇〇市民グラウンド",
            cars: [
              {
                carNo: 1,
                driverName: "佐藤 父",
                carLabel: "セレナ(白)",
                carType: "normal",
                riderNames: ["山田 太郎", "鈴木 一郎"],
                equipmentNames: ["キャッチャー防具"],
                hasReturnDiff: true,
                isMyFamilyCar: true,
                myFamilyMatchedNames: ["山田 太郎"],
              },
            ],
          },
        ],
        hasMultipleTeams: false,
        carpoolUrl: `${baseUrl}/carpool`,
      })
    );

    // 3. 試合結果・予定
    assertValidFlexMessage(
      buildMatchesFlexMessage({
        team: SAMPLE_TEAM,
        items: [
          {
            id: "m1",
            isoDate: "2026-05-10",
            dateLabel: "5/10(日)",
            opponent: "△△クラブ",
            status: "finished",
            matchTypeLabel: "公式戦",
            tournamentName: "春季大会",
            venueName: "〇〇球場",
            myScore: 5,
            opponentScore: 3,
            myInningScores: [1, 0, 2, 0, 2, 0, 0],
            opponentInningScores: [0, 1, 0, 2, 0, 0, 0],
            currentInning: 7,
            isBottom: true,
            youtubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            gatherTime: null,
            uniform: null,
            mealLabel: null,
            myRoles: ["スコアラー"],
            detailUrl: `${baseUrl}/matches?id=m1`,
          },
        ],
        hasMultipleTeams: false,
        matchesListUrl: `${baseUrl}/matches`,
      })
    );

    // 4. 当番・役割
    assertValidFlexMessage(
      buildDutyFlexMessage({
        team: SAMPLE_TEAM,
        items: [
          {
            dateLabel: "5/16(土)",
            title: "vs △△クラブ",
            subtitle: "🏟️ 〇〇球場",
            dutyGroup: "1班",
            myRoles: ["審判"],
            roleLines: ["・審判：山田 父", "・スコアラー：佐藤 母"],
            detailUrl: `${baseUrl}/matches?id=m2`,
          },
        ],
        hasMultipleTeams: false,
        scheduleUrl: `${baseUrl}/schedule`,
      })
    );

    // 5. お知らせ（1タップ既読ボタン付き）
    const mockNotice: NoticeDetailItem = {
      id: "ntc_001",
      teamId: SAMPLE_TEAM.id,
      title: "週末の雨天判断について",
      content: "朝6時30分に判断してご連絡します。",
      category: "urgent",
      categoryLabel: "緊急・重要連絡",
      categoryShortLabel: "重要連絡",
      categoryIcon: "🚨",
      isPinned: true,
      isEffectivelyPinned: true,
      pinUntilDate: null,
      targetScope: "all",
      targetScopeLabel: "全員",
      targetScopeShortLabel: "全員",
      targetMemberIds: [],
      requireAck: true,
      imageUrl: null,
      pdfUrl: null,
      pdfName: null,
      createdByUserId: "u1",
      createdByName: "監督",
      createdAtSec: 1700000000,
      updatedAtSec: 1700000000,
      createdAtLabel: "5/15 20:00",
      isMyTarget: true,
      myConfirmed: false,
      myConfirmedAtLabel: null,
      targetCount: 20,
      confirmedCount: 12,
      unconfirmedCount: 8,
      confirmedRecipients: [],
      unconfirmedRecipients: [],
      extraConfirmedStamps: [],
    };
    const noticeMsg = buildNoticesFlexMessage({
      team: SAMPLE_TEAM,
      items: [mockNotice],
      hasMultipleTeams: false,
      noticesUrl: `${baseUrl}/notices`,
    });
    assertValidFlexMessage(noticeMsg);
    expect(JSON.stringify(noticeMsg.contents)).toContain("a=na");

    // 6. 球場・アクセス
    assertValidFlexMessage(
      buildVenuesFlexMessage({
        team: SAMPLE_TEAM,
        items: [
          {
            name: "〇〇市民グラウンド",
            contextBadge: "5/16(土) 練習試合",
            address: "東京都〇〇区1-2-3",
            ruleLines: ["🅿️ 駐車：5台まで", "👟 スパイク：ポイントのみ"],
            mapUrl: "https://www.google.com/maps/search/?api=1&query=test",
          },
        ],
        hasMultipleTeams: false,
        groundsUrl: `${baseUrl}/grounds`,
      })
    );

    // 7. 集金・会費
    assertValidFlexMessage(
      buildFeesFlexMessage({
        team: SAMPLE_TEAM,
        items: [
          {
            eventTitle: "5月分部費",
            dueDate: "2026-05-25",
            targetName: "山田 太郎",
            amount: 3000,
            status: "unpaid",
            paymentGuide: "練習日に会計まで",
          },
        ],
        hasMultipleTeams: false,
        feesUrl: `${baseUrl}/fees`,
      })
    );

    // 8. 個人成績
    assertValidFlexMessage(
      buildPlayerStatsFlexMessage({
        team: SAMPLE_TEAM,
        cards: [
          {
            playerId: "p1",
            playerName: "山田 太郎",
            uniformNumber: "10",
            games: 5,
            pa: 18,
            ab: 15,
            hits: 6,
            doubles: 2,
            triples: 0,
            homeRuns: 1,
            walks: 3,
            hbp: 0,
            strikeouts: 2,
            steals: 4,
            avgText: ".400",
            obpText: ".500",
            pitchGames: 2,
            pitchOuts: 10,
            pitchStrikeouts: 5,
            pitchWalks: 2,
            pitchRuns: 0,
            eraText: null,
            growthUrl: `${baseUrl}/players/growth?playerId=p1`,
          },
        ],
        teamSummary: { wins: 3, losses: 1, draws: 1, runsFor: 25, runsAgainst: 12 },
        hasMultipleTeams: false,
        statsUrl: `${baseUrl}/stats`,
      })
    );

    // 9. 特別イベント
    assertValidFlexMessage(
      buildSpecialEventsFlexMessage({
        team: SAMPLE_TEAM,
        cards: [
          {
            title: "夏合宿 2026",
            dateText: "8/1(土) 09:00〜",
            location: "〇〇スポーツセンター",
            deadlineDate: "2026-06-30",
            myResponded: false,
            importantNotice: "アレルギー確認あり",
          },
        ],
        hasMultipleTeams: false,
        eventsUrl: `${baseUrl}/events`,
      })
    );

    // 10. ルール・FAQ
    assertValidFlexMessage(
      buildFaqRulesFlexMessage({
        team: SAMPLE_TEAM,
        query: "雨",
        entries: [
          {
            kind: "faq",
            title: "雨天時はどうなりますか？",
            body: "当日の朝6:30までに公式LINEと掲示板で連絡します。",
            isImportant: false,
          },
        ],
        hasMultipleTeams: false,
        rulesUrl: `${baseUrl}/rules`,
        faqUrl: `${baseUrl}/faq`,
      })
    );
  });

  it("6分割リッチメニュー定義がLINE API仕様（2500x1686・6枠完全敷き詰め・キーワード連動）を満たす", async () => {
    const { buildSixPanelRichMenuDefinition } = await import("@/lib/line/rich-menu");
    const def = buildSixPanelRichMenuDefinition("https://liff.line.me/2009221282-abc");

    expect(def.size).toEqual({ width: 2500, height: 1686 });
    expect(def.selected).toBe(true);
    expect(def.chatBarText.length).toBeLessThanOrEqual(14);
    expect(def.areas).toHaveLength(6);

    // 総面積が 2500 x 1686 と完全一致（隙間・はみ出しゼロ）
    const totalArea = def.areas.reduce(
      (sum, a) => sum + a.bounds.width * a.bounds.height,
      0
    );
    expect(totalArea).toBe(2500 * 1686);

    // 枠AはLIFF起動URI、枠B〜Fはチャットボットのインテントと完全連動
    expect(def.areas[0].action).toEqual({
      type: "uri",
      label: "アプリ起動",
      uri: "https://liff.line.me/2009221282-abc",
    });

    const expectedIntents = ["weekend", "attendance", "carpool", "matches", "menu"];
    def.areas.slice(1).forEach((area, idx) => {
      expect(area.action.type).toBe("message");
      if (area.action.type === "message") {
        expect(parseDirectChatIntent(area.action.text)).toBe(expectedIntents[idx]);
      }
    });

    expect(() => buildSixPanelRichMenuDefinition("http://insecure.example.com")).toThrow();
  });

  it("チーム編成切替Postback(switch_team)とミニアプリ⇄チャット双方向優先解決ロジックが正確に動作する", async () => {
    const { resolvePreferredTeamForClient } = await import(
      "@/lib/user-active-team-logic"
    );

    // switch_team Postback の往復エンコード・デコード
    const swEncoded = encodeChatPostback({
      action: "switch_team",
      teamId: SAMPLE_TEAM.id,
      nextAction: "carpool",
    });
    expect(swEncoded.length).toBeLessThanOrEqual(300);
    expect(decodeChatPostback(swEncoded)).toEqual({
      action: "switch_team",
      teamId: SAMPLE_TEAM.id,
      nextAction: "carpool",
    });

    const swMenuOnly = encodeChatPostback({
      action: "switch_team",
      teamId: SAMPLE_TEAM.id,
    });
    expect(decodeChatPostback(swMenuOnly)).toEqual({
      action: "switch_team",
      teamId: SAMPLE_TEAM.id,
    });

    // チーム選択カードが現在選択中チームに ✅ を付け switch_team を出力する
    const pickerMsg = buildTeamPickerFlexMessage({
      teams: [
        SAMPLE_TEAM,
        { ...SAMPLE_TEAM, id: "team-b", displayName: "〇〇クラブ（Bチーム）" },
      ],
      targetAction: "events",
      appUrl: "https://iscorecloud.com/liff",
      currentTeamId: SAMPLE_TEAM.id,
    });
    assertValidFlexMessage(pickerMsg);
    expect(JSON.stringify(pickerMsg.contents)).toContain("a=sw");
    expect(JSON.stringify(pickerMsg.contents)).toContain("✅");

    // 1. チャット側で新しく切り替えた（serverUpdatedAt > localUpdatedAt）場合はミニアプリ側へ自動反映
    expect(
      resolvePreferredTeamForClient({
        allowedTeamIds: ["team-a", "team-b"],
        localTeamId: "team-a",
        localUpdatedAt: 1000,
        serverTeamId: "team-b",
        serverUpdatedAt: 2000,
      })
    ).toEqual({
      selectedTeamId: "team-b",
      adoptedFromServer: true,
      shouldSeedServer: false,
    });

    // 2. ミニアプリ側で新しく切り替えた（localUpdatedAt > serverUpdatedAt）場合はローカルを維持しサーバーへ同期指示
    expect(
      resolvePreferredTeamForClient({
        allowedTeamIds: ["team-a", "team-b"],
        localTeamId: "team-a",
        localUpdatedAt: 3000,
        serverTeamId: "team-b",
        serverUpdatedAt: 2000,
      })
    ).toEqual({
      selectedTeamId: "team-a",
      adoptedFromServer: false,
      shouldSeedServer: true,
    });

    // 3. URLクエリで明示的にチーム指定（ディープリンク）された場合はURL指定を優先
    expect(
      resolvePreferredTeamForClient({
        allowedTeamIds: ["team-a", "team-b"],
        urlTeamId: "team-a",
        localTeamId: "team-b",
        localUpdatedAt: 1000,
        serverTeamId: "team-b",
        serverUpdatedAt: 2000,
      })
    ).toEqual({
      selectedTeamId: "team-a",
      adoptedFromServer: false,
      shouldSeedServer: false,
    });

    // 4. 権限外のチームIDがサーバーに残っていても安全に弾かれ、所属チームのみ選ばれる
    expect(
      resolvePreferredTeamForClient({
        allowedTeamIds: ["team-a"],
        localTeamId: null,
        serverTeamId: "unauthorized-team",
        serverUpdatedAt: 9999,
      })
    ).toEqual({
      selectedTeamId: "team-a",
      adoptedFromServer: false,
      shouldSeedServer: true,
    });
  });

  it("今週末まとめの対象期間が今週（当日〜今週日曜JST）のみに制限され、翌週分を含まない", () => {
    // 水曜 (2026-12-02 12:00 JST) → 2026-12-02 〜 2026-12-06(日)
    const wed = resolveThisWeekBriefDateWindowJst(
      new Date("2026-12-02T03:00:00Z"),
      "今週末まとめ"
    );
    expect(wed).toEqual({
      startIso: "2026-12-02",
      endIso: "2026-12-06",
      windowLabel: "今週（〜12/6(日)）",
    });

    // 今週分のみフィルタすると翌週月曜(2026-12-07)・翌週末(2026-12-12)は除外される
    const sampleDates = ["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-12"];
    expect(
      sampleDates.filter((d) => d >= wed.startIso && d <= wed.endIso)
    ).toEqual(["2026-12-05", "2026-12-06"]);

    // 土曜 (2026-12-05 09:00 JST) → 2026-12-05 〜 2026-12-06(日)
    expect(
      resolveThisWeekBriefDateWindowJst(new Date("2026-12-05T00:00:00Z"))
    ).toEqual({
      startIso: "2026-12-05",
      endIso: "2026-12-06",
      windowLabel: "今週（〜12/6(日)）",
    });

    // 日曜 (2026-12-06 09:00 JST) → 当日のみ（翌週を含まない）
    expect(
      resolveThisWeekBriefDateWindowJst(new Date("2026-12-06T00:00:00Z"))
    ).toEqual({
      startIso: "2026-12-06",
      endIso: "2026-12-06",
      windowLabel: "今週（12/6(日)）",
    });

    // 月曜 (2026-12-07 09:00 JST) → 2026-12-07 〜 2026-12-13(日)
    expect(
      resolveThisWeekBriefDateWindowJst(new Date("2026-12-07T00:00:00Z"))
    ).toEqual({
      startIso: "2026-12-07",
      endIso: "2026-12-13",
      windowLabel: "今週（〜12/13(日)）",
    });

    // 「今日」「明日」明示時は該当1日のみ
    expect(
      resolveThisWeekBriefDateWindowJst(
        new Date("2026-12-02T03:00:00Z"),
        "今日"
      )
    ).toEqual({
      startIso: "2026-12-02",
      endIso: "2026-12-02",
      windowLabel: "本日 12/2(水)",
    });
    expect(
      resolveThisWeekBriefDateWindowJst(
        new Date("2026-12-02T03:00:00Z"),
        "明日"
      )
    ).toEqual({
      startIso: "2026-12-03",
      endIso: "2026-12-03",
      windowLabel: "明日 12/3(木)",
    });

    // 今週0件時は対象期間と「来週以降の予定・出欠を見る」ボタンが表示される
    const emptyMsg = buildWeekendSummaryFlexMessage({
      team: SAMPLE_TEAM,
      cards: [],
      hasMultipleTeams: false,
      scheduleUrl: "https://iscorecloud.com/liff/schedule?teamId=team-a-id",
      windowLabel: wed.windowLabel,
    });
    assertValidFlexMessage(emptyMsg);
    expect(emptyMsg.altText).toContain("今週（〜12/6(日)）");
    const serialized = JSON.stringify(emptyMsg.contents);
    expect(serialized).toContain("今週（〜12/6(日)）");
    expect(serialized).toContain("来週以降の予定・出欠を見る");
    expect(serialized).toContain(`a=ev&t=${SAMPLE_TEAM.id}`);
  });

  it("出欠ボタン・ステータス文字色がミニアプリの出欠表カラーと一致する", () => {
    // ミニアプリ共通カラー：◎=red-500(#EF4444), ○=blue-600(#2563EB), ▲=amber-500(#F59E0B), △=emerald-600(#059669), ×=slate-600(#475569)
    expect(resolveAttendanceStatusButtonColor("duty", false)).toBe("#EF4444");
    expect(resolveAttendanceStatusButtonColor("help", false)).toBe("#2563EB");
    expect(resolveAttendanceStatusButtonColor("setup", false)).toBe("#F59E0B");
    expect(resolveAttendanceStatusButtonColor("game", false)).toBe("#059669");
    expect(resolveAttendanceStatusButtonColor("absent", false)).toBe("#475569");
    expect(resolveAttendanceStatusButtonColor("pending", false)).toBe("#64748B");

    // 選択中ステータスは同色相の濃いトーンになる
    expect(resolveAttendanceStatusButtonColor("duty", true)).toBe("#DC2626");
    expect(resolveAttendanceStatusButtonColor("help", true)).toBe("#1D4ED8");
    expect(resolveAttendanceStatusButtonColor("setup", true)).toBe("#D97706");
    expect(resolveAttendanceStatusButtonColor("game", true)).toBe("#047857");
    expect(resolveAttendanceStatusButtonColor("absent", true)).toBe("#334155");

    // テキスト表示色もミニアプリと同色相
    expect(resolveAttendanceStatusTextColor("duty")).toBe("#DC2626");
    expect(resolveAttendanceStatusTextColor("help")).toBe("#2563EB");
    expect(resolveAttendanceStatusTextColor("setup")).toBe("#D97706");
    expect(resolveAttendanceStatusTextColor("game")).toBe("#059669");
    expect(resolveAttendanceStatusTextColor("absent")).toBe("#475569");

    // 家族ピッカーFlexカードのボタン色がミニアプリと一致することを検証
    const picker = buildFamilyPickerFlexMessage({
      team: SAMPLE_TEAM,
      ev: makeSampleEvent(2),
      statusConfig: DEFAULT_GROUP_STATUS_SUMMARY_CONFIG,
      hasMultipleTeams: false,
      scheduleUrl: "https://iscorecloud.com/liff/schedule?teamId=team-a-id",
    });
    assertValidFlexMessage(picker);

    const buttons: Array<{ label: string; color?: string }> = [];
    const collectButtons = (node: unknown) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        node.forEach(collectButtons);
        return;
      }
      const obj = node as Record<string, unknown>;
      if (obj.type === "button" && obj.action && typeof obj.action === "object") {
        const act = obj.action as Record<string, unknown>;
        buttons.push({
          label: String(act.label || ""),
          color: typeof obj.color === "string" ? obj.color : undefined,
        });
      }
      Object.values(obj).forEach(collectButtons);
    };
    collectButtons(picker.contents);

    expect(buttons.find((b) => b.label === "◎出席")?.color).toBe("#EF4444");
    expect(buttons.find((b) => b.label === "◎当番")?.color).toBe("#EF4444");
    // 山田 花子は現在 status="help" 選択中のため blue-700(#1D4ED8)
    expect(buttons.find((b) => b.label === "○ヘルプ")?.color).toBe("#1D4ED8");
    expect(buttons.find((b) => b.label === "▲設営撤収")?.color).toBe("#F59E0B");
    expect(buttons.find((b) => b.label === "△試合のみ")?.color).toBe("#059669");
    expect(buttons.find((b) => b.label === "×欠席")?.color).toBe("#475569");
    expect(buttons.find((b) => b.label === "◎ 全員参加")?.color).toBe("#EF4444");
    expect(buttons.find((b) => b.label === "× 全員欠席")?.color).toBe("#475569");
  });
});
