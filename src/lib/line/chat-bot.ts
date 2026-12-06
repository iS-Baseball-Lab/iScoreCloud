// filepath: src/lib/line/chat-bot.ts
/* 💡 iScoreCloud LINE公式アカウント 1対1トーク応答＆ワンタップ出欠回答・全部入りオーケストレーター
   1. キーワード・ボタン（Postback / Quick Reply）で出欠・今週末まとめ・配車・試合・当番・お知らせ既読・球場・集金・成績・特別イベント・ルール/FAQへ即時応答。
   2. チームごとの `attendanceStatusConfig`・親子紐付け・休部期間除外（`classifyTeamAttendanceRosters`）を LIFF 本編と100%一致させる。
   3. 厳格なマルチチーム隔離：送信者の `lineUserId` に紐づく承認済み（active）所属チーム＆本人/家族メンバーのみ参照・更新を許可する。 */

import { drizzle } from "drizzle-orm/d1";
import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import * as schema from "@/db/schema";
import { ensureAllSchemasOnce } from "@/lib/db-helper";
import {
  ATTENDANCE_GROUP_META,
  classifyTeamAttendanceRosters,
  computeEventGroupAttendance,
  isMemberAttendanceTarget,
  normalizeGroupStatusSummaryConfig,
  type AttendanceGroupKey,
  type GroupStatusConfigSummary,
  type GroupStatusLabelItem,
  type NormalizedAttendanceBucket,
  type RosterPlayerRow,
  type RosterTeamMemberRow,
} from "@/lib/liff/group-attendance";
import {
  formatJstEventDateTimeLabels,
  resolveJstClockParts,
} from "@/lib/line/weekend-reminder";
import { loadTeamPlayerConditionPeriodsMap } from "@/lib/player-roster-cleanup";
import { parseTeamRoleDefinitions } from "@/lib/roles";
import { expandLinkedUserIds } from "@/lib/team-access";
import { sortMultiOrgTeamsForSwitcher } from "@/lib/liff/squad-sort";
import {
  loadPreferredActiveTeam,
  savePreferredActiveTeam,
} from "@/lib/user-active-team";
import type { WorkerEnv } from "@/types/api";
import type { LineWebhookEvent } from "@/types/match";
import {
  acknowledgeNoticeAndBuildReply,
  loadAndBuildCarpoolMessage,
  loadAndBuildDutyMessage,
  loadAndBuildFaqRulesMessage,
  loadAndBuildFeesMessage,
  loadAndBuildMatchesMessage,
  loadAndBuildNoticesMessage,
  loadAndBuildPlayerStatsMessage,
  loadAndBuildSpecialEventsMessage,
  loadAndBuildVenuesMessage,
  loadAndBuildWeekendSummaryMessage,
  type FeatureHandlerContext,
} from "./chat-bot-features";
import {
  buildAccentBar,
  buildDarkHeader,
  buildLiffAppUrl,
  buildStandardQuickReply,
  COLOR_AMBER,
  COLOR_BORDER,
  COLOR_LINE_GREEN,
  COLOR_MUTED,
  COLOR_PRIMARY,
  COLOR_SLATE_BTN,
  COLOR_STATUS_ABSENT,
  COLOR_STATUS_DUTY,
  COLOR_SURFACE,
  COLOR_TEAL,
  COLOR_TEXT,
  decodeChatPostback,
  encodeChatPostback,
  formatNameList,
  JST_OFFSET_MS,
  MAX_CAROUSEL_EVENTS,
  normalizeChatBucket,
  parseDirectChatIntent,
  resolveAttendanceStatusButtonColor,
  resolveAttendanceStatusTextColor,
  resolveDefaultAttendStatusForGroup,
  resolveEnabledStatusOptionsForGroup,
  resolveStatusBadgeInfo,
  sendLineReplyMessages,
  truncateLabel,
  type ActiveTeamSummary,
  type ChatAttendanceStatusValue,
  type DirectChatEventRosterEntry,
  type DirectChatEventSummary,
  type DirectChatFamilyTarget,
  type DirectChatIntent,
  type DirectChatTeamSnapshot,
  type LineFlexMessage,
  type TeamScopedMenuAction,
} from "./chat-bot-shared";

export * from "./chat-bot-shared";
export * from "./chat-bot-features";

const {
  teams,
  organizations,
  events,
  attendances,
  players,
  teamMembers,
  organizationMembers,
  parentChildRelations,
  eventCarpools,
  user: authUsers,
} = schema;

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Flex Message ビルダー（未連携・全部入りメニュー・チーム切替・出欠）
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export function buildUnlinkedUserFlexMessage(
  appUrl: string,
  isFollowEvent = false
): LineFlexMessage {
  const title = isFollowEvent
    ? "友だち追加ありがとうございます！"
    : "チーム連携がまだ完了していません";
  const bodyLines = isFollowEvent
    ? "iScoreCloud公式LINEでは、トーク上から出欠確認＆1タップ回答・今週末まとめ・配車・試合結果・当番・お知らせ確認まで完結できます。\nまずは下のボタンからアプリを開いてチームに参加（またはログイン）してください。"
    : "このLINEアカウントに紐づく承認済みチームが見つかりませんでした。\n下のボタンからアプリを開き、チーム招待リンクでの参加（または承認完了）後に「メニュー」と送ってください。";

  return {
    type: "flex",
    altText: `${title} - iScoreCloud`,
    contents: {
      type: "bubble",
      header: buildDarkHeader({
        eyebrow: "⚾ iScoreCloud 公式LINE",
        title,
        accentColor: COLOR_LINE_GREEN,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(COLOR_LINE_GREEN),
          {
            type: "box",
            layout: "vertical",
            paddingAll: "14px",
            spacing: "sm",
            contents: [
              {
                type: "text",
                text: bodyLines,
                size: "sm",
                color: COLOR_TEXT,
                wrap: true,
              },
            ],
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        paddingAll: "12px",
        contents: [
          {
            type: "button",
            style: "primary",
            color: COLOR_LINE_GREEN,
            height: "sm",
            action: {
              type: "uri",
              label: "📱 iScoreCloud を開く",
              uri: appUrl,
            },
          },
        ],
      },
    },
    quickReply: buildStandardQuickReply({ hasMultipleTeams: false }),
  };
}

export function buildMenuFlexMessage(params: {
  team: ActiveTeamSummary;
  hasMultipleTeams: boolean;
  appUrl: string;
  isFollowEvent?: boolean;
  isFallback?: boolean;
}): LineFlexMessage {
  const eyebrow = params.isFollowEvent
    ? "⚾ 友だち追加ありがとうございます！"
    : params.isFallback
      ? "⚾ トークメニュー案内"
      : "⚾ iScoreCloud チャットメニュー";

  const leadText = params.isFallback
    ? "下のボタンをタップするか、「今週末」「出欠」「配車」「試合」「当番」「お知らせ」などのキーワードを送るだけで確認・回答できます。"
    : "知りたい項目を1タップしてください。トーク上ですぐに確認・回答できます。";

  const makeRow = (
    left: { label: string; action: TeamScopedMenuAction; displayText: string; color?: string },
    right: { label: string; action: TeamScopedMenuAction; displayText: string; color?: string }
  ): Record<string, unknown> => ({
    type: "box",
    layout: "horizontal",
    spacing: "xs",
    contents: [
      {
        type: "button",
        style: left.color ? "primary" : "secondary",
        ...(left.color ? { color: left.color } : {}),
        height: "sm",
        flex: 1,
        adjustMode: "shrink-to-fit",
        action: {
          type: "postback",
          label: truncateLabel(left.label, 14),
          data: encodeChatPostback({ action: left.action, teamId: params.team.id }),
          displayText: left.displayText,
        },
      },
      {
        type: "button",
        style: right.color ? "primary" : "secondary",
        ...(right.color ? { color: right.color } : {}),
        height: "sm",
        flex: 1,
        adjustMode: "shrink-to-fit",
        action: {
          type: "postback",
          label: truncateLabel(right.label, 14),
          data: encodeChatPostback({ action: right.action, teamId: params.team.id }),
          displayText: right.displayText,
        },
      },
    ],
  });

  const footerContents: Record<string, unknown>[] = [
    makeRow(
      { label: "🎒 今週末まとめ", action: "weekend", displayText: "今週末まとめ", color: COLOR_LINE_GREEN },
      { label: "📅 出欠・1タップ", action: "events", displayText: "出欠確認・回答", color: COLOR_PRIMARY }
    ),
    makeRow(
      { label: "🚗 配車確認", action: "carpool", displayText: "配車確認", color: COLOR_TEAL },
      { label: "⚾ 試合結果・予定", action: "matches", displayText: "試合結果・予定", color: COLOR_PRIMARY }
    ),
    makeRow(
      { label: "🧢 当番・役割", action: "duty", displayText: "当番・役割" },
      { label: "📢 お知らせ・未読", action: "notices", displayText: "お知らせ確認" }
    ),
    makeRow(
      { label: "🏟️ 球場マップ", action: "venues", displayText: "球場・駐車場" },
      { label: "⏳ 未回答チェック", action: "unanswered", displayText: "未回答チェック" }
    ),
    makeRow(
      { label: "💴 集金・会費", action: "fees", displayText: "集金・会費確認" },
      { label: "📊 個人成績", action: "stats", displayText: "個人成績確認" }
    ),
    makeRow(
      { label: "🎉 特別イベント", action: "special_events", displayText: "特別イベント" },
      { label: "❓ ルール・FAQ", action: "faq_rules", displayText: "ルール・FAQ" }
    ),
  ];

  if (params.hasMultipleTeams) {
    footerContents.push({
      type: "button",
      style: "secondary",
      height: "sm",
      action: {
        type: "postback",
        label: "🔄 チームを切り替える",
        data: encodeChatPostback({ action: "teams" }),
        displayText: "チーム切替",
      },
    });
  }

  footerContents.push({
    type: "button",
    style: "secondary",
    height: "sm",
    action: {
      type: "uri",
      label: "📱 iScoreCloud アプリを開く",
      uri: params.appUrl,
    },
  });

  return {
    type: "flex",
    altText: `【${params.team.displayName}】チャットメニュー`,
    contents: {
      type: "bubble",
      header: buildDarkHeader({
        eyebrow,
        title: params.team.displayName,
        accentColor: COLOR_LINE_GREEN,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(COLOR_LINE_GREEN),
          {
            type: "box",
            layout: "vertical",
            paddingAll: "12px",
            spacing: "sm",
            contents: [
              {
                type: "text",
                text: leadText,
                size: "xs",
                color: COLOR_TEXT,
                wrap: true,
              },
            ],
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "xs",
        paddingAll: "10px",
        contents: footerContents,
      },
    },
    quickReply: buildStandardQuickReply({
      teamId: params.team.id,
      hasMultipleTeams: params.hasMultipleTeams,
    }),
  };
}

const TEAM_PICKER_TITLE_BY_ACTION: Record<TeamScopedMenuAction, string> = {
  weekend: "今週末まとめを見るチームを選択",
  events: "出欠確認・回答するチームを選択",
  unanswered: "未回答を確認するチームを選択",
  carpool: "配車を確認するチームを選択",
  matches: "試合結果・予定を見るチームを選択",
  duty: "当番・役割を確認するチームを選択",
  notices: "お知らせを見るチームを選択",
  venues: "球場・アクセスを見るチームを選択",
  fees: "集金・会費を確認するチームを選択",
  stats: "成績を確認するチームを選択",
  special_events: "特別イベントを見るチームを選択",
  faq_rules: "ルール・FAQを見るチームを選択",
  menu: "表示するチームを選択",
};

export function buildTeamPickerFlexMessage(params: {
  teams: ActiveTeamSummary[];
  targetAction: TeamScopedMenuAction;
  appUrl: string;
  currentTeamId?: string | null;
}): LineFlexMessage {
  const actionTitle =
    TEAM_PICKER_TITLE_BY_ACTION[params.targetAction] || "チームを選択";

  const buttons: Record<string, unknown>[] = params.teams
    .slice(0, 8)
    .map((team) => {
      const isCurrent = Boolean(
        params.currentTeamId && team.id === params.currentTeamId
      );
      const labelText = isCurrent
        ? `✅ ${truncateLabel(team.displayName, 17)}`
        : truncateLabel(team.displayName, 20);
      return {
        type: "button",
        style: "primary",
        color: isCurrent ? COLOR_LINE_GREEN : COLOR_PRIMARY,
        height: "sm",
        action: {
          type: "postback",
          label: labelText,
          data: encodeChatPostback({
            action: "switch_team",
            teamId: team.id,
            nextAction: params.targetAction,
          }),
          displayText: `${team.displayName} へ切替`,
        },
      };
    });

  buttons.push({
    type: "button",
    style: "secondary",
    height: "sm",
    action: {
      type: "uri",
      label: "📱 アプリで開く",
      uri: params.appUrl,
    },
  });

  return {
    type: "flex",
    altText: `${actionTitle}（${params.teams.length}チーム）`,
    contents: {
      type: "bubble",
      header: buildDarkHeader({
        eyebrow: "🔄 チーム編成の切替",
        title: actionTitle,
        subtitle: `所属編成：${params.teams.length}件`,
        accentColor: COLOR_PRIMARY,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(COLOR_PRIMARY),
          {
            type: "box",
            layout: "vertical",
            paddingAll: "14px",
            contents: [
              {
                type: "text",
                text: "選んだ編成は記憶され、明示的に切り替えるまで次回以降のチャット・ミニアプリ両方に自動反映されます。",
                size: "sm",
                color: COLOR_TEXT,
                wrap: true,
              },
            ],
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        paddingAll: "12px",
        contents: buttons,
      },
    },
    quickReply: buildStandardQuickReply({
      teamId: params.currentTeamId || null,
      hasMultipleTeams: true,
    }),
  };
}

function buildEventBubble(params: {
  ev: DirectChatEventSummary;
  team: ActiveTeamSummary;
  statusConfig: GroupStatusConfigSummary;
  scheduleUrl: string;
}): Record<string, unknown> {
  const { ev, team, statusConfig, scheduleUrl } = params;
  const targetTag =
    ev.targetGroup && ev.targetGroup !== "全体" ? ` [${ev.targetGroup}]` : "";
  const subtitleParts: string[] = [
    `🕒 ${ev.timeLabel}`,
    ev.location ? `📍 ${ev.location}` : "📍 場所未定",
  ];
  if (ev.needsLunch) subtitleParts.push("🍙 弁当あり");

  const bodyItems: Record<string, unknown>[] = [];

  if (ev.importantNotice && ev.importantNotice.trim()) {
    bodyItems.push({
      type: "box",
      layout: "vertical",
      backgroundColor: "#FEF3C7",
      cornerRadius: "8px",
      paddingAll: "8px",
      contents: [
        {
          type: "text",
          text: `⚠️ ${truncateLabel(ev.importantNotice.trim(), 60)}`,
          size: "xs",
          weight: "bold",
          color: "#92400E",
          wrap: true,
        },
      ],
    });
  }

  const pc = ev.groupCounts.player;
  const adultPresent =
    ev.groupCounts.mother.present +
    ev.groupCounts.father.present +
    ev.groupCounts.staff.present;
  const adultAbsent =
    ev.groupCounts.mother.absent +
    ev.groupCounts.father.absent +
    ev.groupCounts.staff.absent;
  const adultTotal =
    ev.groupCounts.mother.total +
    ev.groupCounts.father.total +
    ev.groupCounts.staff.total;

  const summaryRows: Record<string, unknown>[] = [
    {
      type: "text",
      text: `⚾ 選手：参加 ${pc.present} / 欠席 ${pc.absent} / 未回答 ${pc.pending}`,
      size: "xs",
      weight: "bold",
      color: COLOR_TEXT,
      wrap: true,
    },
  ];
  if (adultTotal > 0) {
    summaryRows.push({
      type: "text",
      text: `👥 大人：参加 ${adultPresent} / 欠席 ${adultAbsent}`,
      size: "xs",
      color: COLOR_MUTED,
      wrap: true,
      margin: "xs",
    });
  }
  const opsParts: string[] = [];
  if (ev.dutyGroup && ev.dutyGroup !== "なし") {
    opsParts.push(`当番:${ev.dutyGroup}`);
  }
  if (ev.carCount > 0) {
    opsParts.push(`配車確定:${ev.carCount}台`);
  } else if (ev.carOfferCount > 0) {
    opsParts.push(`車出し可:${ev.carOfferCount}台`);
  }
  if (opsParts.length > 0) {
    summaryRows.push({
      type: "text",
      text: `🚗 ${opsParts.join(" / ")}`,
      size: "xs",
      color: COLOR_MUTED,
      wrap: true,
      margin: "xs",
    });
  }

  bodyItems.push({
    type: "box",
    layout: "vertical",
    backgroundColor: COLOR_SURFACE,
    cornerRadius: "8px",
    paddingAll: "10px",
    contents: summaryRows,
  });

  if (ev.familyStatuses.length > 0) {
    const familyRows: Record<string, unknown>[] = [
      {
        type: "text",
        text: "あなたの回答状況",
        size: "xxs",
        weight: "bold",
        color: COLOR_MUTED,
      },
    ];
    for (const fs of ev.familyStatuses.slice(0, 5)) {
      const icon = ATTENDANCE_GROUP_META[fs.target.groupKey]?.icon || "👤";
      const statusColor = resolveAttendanceStatusTextColor(fs.status);
      familyRows.push({
        type: "box",
        layout: "horizontal",
        margin: "xs",
        contents: [
          {
            type: "text",
            text: `${icon} ${truncateLabel(fs.target.name, 14)}`,
            size: "xs",
            weight: "bold",
            color: COLOR_TEXT,
            flex: 3,
          },
          {
            type: "text",
            text: `${fs.statusMark} ${fs.statusLabel}`,
            size: "xs",
            weight: "bold",
            color: statusColor,
            align: "end",
            flex: 2,
          },
        ],
      });
    }
    bodyItems.push({
      type: "box",
      layout: "vertical",
      borderWidth: "1px",
      borderColor: COLOR_BORDER,
      cornerRadius: "8px",
      paddingAll: "10px",
      contents: familyRows,
    });
  }

  const footerContents: Record<string, unknown>[] = [];

  if (ev.familyStatuses.length === 1) {
    const single = ev.familyStatuses[0];
    const options = resolveEnabledStatusOptionsForGroup(
      single.target.groupKey,
      statusConfig
    );
    const nonAbsent = options.filter((o) => o.id !== "absent");
    const absentOpt = options.find((o) => o.id === "absent") || {
      id: "absent" as const,
      mark: "×",
      label: "欠席",
      enabled: true,
    };
    const quickButtons = [...nonAbsent.slice(0, 2), absentOpt];

    footerContents.push({
      type: "box",
      layout: "horizontal",
      spacing: "xs",
      contents: quickButtons.map((opt) => {
        const isCurrent = single.status === opt.id;
        return {
          type: "button",
          style: "primary",
          color: resolveAttendanceStatusButtonColor(opt.id, isCurrent),
          height: "sm",
          flex: 1,
          adjustMode: "shrink-to-fit",
          action: {
            type: "postback",
            label: truncateLabel(`${opt.mark}${opt.label}`, 10),
            data: encodeChatPostback({
              action: "set",
              teamId: team.id,
              eventId: ev.id,
              targetKind: single.target.kind,
              targetId: single.target.id,
              status: opt.id,
            }),
            displayText: `${ev.dateLabel} ${single.target.name}：${opt.mark} ${opt.label}`,
          },
        };
      }),
    });

    if (options.length > 3) {
      footerContents.push({
        type: "button",
        style: "secondary",
        height: "sm",
        action: {
          type: "postback",
          label: "📝 その他の区分で回答",
          data: encodeChatPostback({
            action: "pick",
            teamId: team.id,
            eventId: ev.id,
          }),
          displayText: `${ev.dateLabel} 出欠回答を開く`,
        },
      });
    }
  } else if (ev.familyStatuses.length >= 2) {
    footerContents.push({
      type: "box",
      layout: "horizontal",
      spacing: "xs",
      contents: [
        {
          type: "button",
          style: "primary",
          color: COLOR_STATUS_DUTY,
          height: "sm",
          flex: 1,
          action: {
            type: "postback",
            label: "◎ 全員参加",
            data: encodeChatPostback({
              action: "set_all",
              teamId: team.id,
              eventId: ev.id,
              mode: "attend",
            }),
            displayText: `${ev.dateLabel} 家族全員まとめて参加`,
          },
        },
        {
          type: "button",
          style: "primary",
          color: COLOR_STATUS_ABSENT,
          height: "sm",
          flex: 1,
          action: {
            type: "postback",
            label: "× 全員欠席",
            data: encodeChatPostback({
              action: "set_all",
              teamId: team.id,
              eventId: ev.id,
              mode: "absent",
            }),
            displayText: `${ev.dateLabel} 家族全員まとめて欠席`,
          },
        },
      ],
    });
    footerContents.push({
      type: "button",
      style: "primary",
      color: COLOR_PRIMARY,
      height: "sm",
      action: {
        type: "postback",
        label: "📝 家族ごとに回答・変更",
        data: encodeChatPostback({
          action: "pick",
          teamId: team.id,
          eventId: ev.id,
        }),
        displayText: `${ev.dateLabel} 家族ごとの出欠回答`,
      },
    });
  } else {
    footerContents.push({
      type: "button",
      style: "primary",
      color: COLOR_LINE_GREEN,
      height: "sm",
      action: {
        type: "uri",
        label: "📱 アプリで出欠回答",
        uri: scheduleUrl,
      },
    });
  }

  footerContents.push({
    type: "button",
    style: "secondary",
    height: "sm",
    action: {
      type: "postback",
      label: "👥 みんなの回答を見る",
      data: encodeChatPostback({
        action: "detail",
        teamId: team.id,
        eventId: ev.id,
      }),
      displayText: `${ev.dateLabel} みんなの回答を見る`,
    },
  });

  return {
    type: "bubble",
    size: "kilo",
    header: buildDarkHeader({
      eyebrow: `📅 ${ev.dateLabel} ・ ${truncateLabel(team.displayName, 20)}`,
      title: `${ev.title}${targetTag}`,
      subtitle: subtitleParts.join("  "),
      accentColor: COLOR_PRIMARY,
    }),
    body: {
      type: "box",
      layout: "vertical",
      paddingAll: "0px",
      contents: [
        buildAccentBar(COLOR_PRIMARY),
        {
          type: "box",
          layout: "vertical",
          paddingAll: "12px",
          spacing: "sm",
          contents: bodyItems,
        },
      ],
    },
    footer: {
      type: "box",
      layout: "vertical",
      spacing: "xs",
      paddingAll: "10px",
      contents: footerContents,
    },
  };
}

export function buildUpcomingEventsCarouselMessage(params: {
  snapshot: DirectChatTeamSnapshot;
  hasMultipleTeams: boolean;
  scheduleUrl: string;
}): LineFlexMessage {
  const { snapshot, hasMultipleTeams, scheduleUrl } = params;
  const quickReply = buildStandardQuickReply({
    teamId: snapshot.team.id,
    hasMultipleTeams,
  });

  if (snapshot.events.length === 0) {
    return {
      type: "flex",
      altText: `【${snapshot.team.displayName}】今後の登録予定はありません`,
      contents: {
        type: "bubble",
        header: buildDarkHeader({
          eyebrow: "📅 出欠確認・回答",
          title: snapshot.team.displayName,
          accentColor: COLOR_SLATE_BTN,
        }),
        body: {
          type: "box",
          layout: "vertical",
          paddingAll: "0px",
          contents: [
            buildAccentBar(COLOR_SLATE_BTN),
            {
              type: "box",
              layout: "vertical",
              paddingAll: "14px",
              contents: [
                {
                  type: "text",
                  text: "現在、今日以降の予定は登録されていません。\nアプリから新しい予定を追加できます。",
                  size: "sm",
                  color: COLOR_TEXT,
                  wrap: true,
                },
              ],
            },
          ],
        },
        footer: {
          type: "box",
          layout: "vertical",
          paddingAll: "12px",
          contents: [
            {
              type: "button",
              style: "primary",
              color: COLOR_LINE_GREEN,
              height: "sm",
              action: {
                type: "uri",
                label: "📱 スケジュールを開く",
                uri: scheduleUrl,
              },
            },
          ],
        },
      },
      quickReply,
    };
  }

  const bubbles = snapshot.events.slice(0, MAX_CAROUSEL_EVENTS).map((ev) =>
    buildEventBubble({
      ev,
      team: snapshot.team,
      statusConfig: snapshot.statusConfig,
      scheduleUrl,
    })
  );

  return {
    type: "flex",
    altText: `【${snapshot.team.displayName}】直近の予定・出欠（${bubbles.length}件）`,
    contents:
      bubbles.length === 1
        ? bubbles[0]
        : {
            type: "carousel",
            contents: bubbles,
          },
    quickReply,
  };
}

export function buildFamilyPickerFlexMessage(params: {
  team: ActiveTeamSummary;
  ev: DirectChatEventSummary;
  statusConfig: GroupStatusConfigSummary;
  hasMultipleTeams: boolean;
  scheduleUrl: string;
}): LineFlexMessage {
  const { team, ev, statusConfig, hasMultipleTeams, scheduleUrl } = params;
  const bodyBlocks: Record<string, unknown>[] = [];

  if (ev.familyStatuses.length === 0) {
    bodyBlocks.push({
      type: "text",
      text: "このチームに紐づく選手・メンバーが見つかりませんでした。アプリ画面から回答してください。",
      size: "sm",
      color: COLOR_TEXT,
      wrap: true,
    });
  } else {
    for (const fs of ev.familyStatuses.slice(0, 6)) {
      const icon = ATTENDANCE_GROUP_META[fs.target.groupKey]?.icon || "👤";
      const options = resolveEnabledStatusOptionsForGroup(
        fs.target.groupKey,
        statusConfig
      );
      const statusColor = resolveAttendanceStatusTextColor(fs.status);

      const rows: GroupStatusLabelItem[][] = [];
      for (let i = 0; i < options.length; i += 3) {
        rows.push(options.slice(i, i + 3));
      }

      const buttonRowNodes: Record<string, unknown>[] = rows.map((row) => ({
        type: "box",
        layout: "horizontal",
        spacing: "xs",
        margin: "xs",
        contents: row.map((opt) => {
          const isCurrent = fs.status === opt.id;
          return {
            type: "button",
            style: "primary",
            color: resolveAttendanceStatusButtonColor(opt.id, isCurrent),
            height: "sm",
            flex: 1,
            adjustMode: "shrink-to-fit",
            action: {
              type: "postback",
              label: truncateLabel(`${opt.mark}${opt.label}`, 10),
              data: encodeChatPostback({
                action: "set",
                teamId: team.id,
                eventId: ev.id,
                targetKind: fs.target.kind,
                targetId: fs.target.id,
                status: opt.id,
              }),
              displayText: `${ev.dateLabel} ${fs.target.name}：${opt.mark} ${opt.label}`,
            },
          };
        }),
      }));

      bodyBlocks.push({
        type: "box",
        layout: "vertical",
        backgroundColor: COLOR_SURFACE,
        cornerRadius: "8px",
        paddingAll: "10px",
        contents: [
          {
            type: "box",
            layout: "horizontal",
            contents: [
              {
                type: "text",
                text: `${icon} ${truncateLabel(fs.target.name, 16)}`,
                size: "sm",
                weight: "bold",
                color: COLOR_TEXT,
                flex: 3,
              },
              {
                type: "text",
                text: `現在：${fs.statusMark} ${fs.statusLabel}`,
                size: "xs",
                weight: "bold",
                color: statusColor,
                align: "end",
                flex: 2,
              },
            ],
          },
          ...buttonRowNodes,
        ],
      });
    }
  }

  const footerContents: Record<string, unknown>[] = [];
  if (ev.familyStatuses.length >= 2) {
    footerContents.push({
      type: "box",
      layout: "horizontal",
      spacing: "xs",
      contents: [
        {
          type: "button",
          style: "primary",
          color: COLOR_STATUS_DUTY,
          height: "sm",
          flex: 1,
          action: {
            type: "postback",
            label: "◎ 全員参加",
            data: encodeChatPostback({
              action: "set_all",
              teamId: team.id,
              eventId: ev.id,
              mode: "attend",
            }),
            displayText: `${ev.dateLabel} 家族全員まとめて参加`,
          },
        },
        {
          type: "button",
          style: "primary",
          color: COLOR_STATUS_ABSENT,
          height: "sm",
          flex: 1,
          action: {
            type: "postback",
            label: "× 全員欠席",
            data: encodeChatPostback({
              action: "set_all",
              teamId: team.id,
              eventId: ev.id,
              mode: "absent",
            }),
            displayText: `${ev.dateLabel} 家族全員まとめて欠席`,
          },
        },
      ],
    });
  }

  footerContents.push({
    type: "button",
    style: "secondary",
    height: "sm",
    action: {
      type: "uri",
      label: "🚗 車出し・コメントはアプリで",
      uri: scheduleUrl,
    },
  });

  return {
    type: "flex",
    altText: `【${ev.dateLabel} ${ev.title}】1タップ出欠回答`,
    contents: {
      type: "bubble",
      header: buildDarkHeader({
        eyebrow: `📝 1タップ出欠回答 ・ ${ev.dateLabel}`,
        title: ev.title,
        subtitle: `${ev.timeLabel}${ev.location ? ` ＠${ev.location}` : ""}`,
        accentColor: COLOR_LINE_GREEN,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(COLOR_LINE_GREEN),
          {
            type: "box",
            layout: "vertical",
            paddingAll: "12px",
            spacing: "sm",
            contents: bodyBlocks,
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "xs",
        paddingAll: "10px",
        contents: footerContents,
      },
    },
    quickReply: buildStandardQuickReply({
      teamId: team.id,
      hasMultipleTeams,
    }),
  };
}

export function buildAttendanceConfirmFlexMessage(params: {
  team: ActiveTeamSummary;
  ev: DirectChatEventSummary;
  updatedItems: Array<{
    name: string;
    groupKey: AttendanceGroupKey;
    mark: string;
    label: string;
  }>;
  hasMultipleTeams: boolean;
  scheduleUrl: string;
}): LineFlexMessage {
  const { team, ev, updatedItems, hasMultipleTeams, scheduleUrl } = params;
  const pc = ev.groupCounts.player;

  const updatedRows: Record<string, unknown>[] = updatedItems.map((item) => {
    const icon = ATTENDANCE_GROUP_META[item.groupKey]?.icon || "👤";
    return {
      type: "text",
      text: `${icon} ${item.name} ➔ ${item.mark} ${item.label}`,
      size: "sm",
      weight: "bold",
      color: COLOR_TEXT,
      wrap: true,
    };
  });

  const bodyItems: Record<string, unknown>[] = [
    {
      type: "box",
      layout: "vertical",
      backgroundColor: "#ECFDF5",
      borderWidth: "1px",
      borderColor: "#A7F3D0",
      cornerRadius: "8px",
      paddingAll: "10px",
      spacing: "xs",
      contents: updatedRows,
    },
    {
      type: "box",
      layout: "vertical",
      backgroundColor: COLOR_SURFACE,
      cornerRadius: "8px",
      paddingAll: "10px",
      contents: [
        {
          type: "text",
          text: `⚾ 最新の選手出欠：参加 ${pc.present} / 欠席 ${pc.absent} / 未回答 ${pc.pending}`,
          size: "xs",
          weight: "bold",
          color: COLOR_TEXT,
          wrap: true,
        },
      ],
    },
  ];

  const remainingUnanswered = ev.familyStatuses.filter(
    (fs) => fs.status === "pending"
  );
  if (remainingUnanswered.length > 0) {
    bodyItems.push({
      type: "box",
      layout: "vertical",
      backgroundColor: "#FEF3C7",
      cornerRadius: "8px",
      paddingAll: "8px",
      contents: [
        {
          type: "text",
          text: `⏳ ほかに未回答の家族：${remainingUnanswered
            .map((fs) => fs.target.name)
            .join("・")}`,
          size: "xs",
          weight: "bold",
          color: "#92400E",
          wrap: true,
        },
      ],
    });
  }

  const footerButtons: Record<string, unknown>[] = [
    {
      type: "button",
      style: "primary",
      color: COLOR_PRIMARY,
      height: "sm",
      action: {
        type: "postback",
        label:
          remainingUnanswered.length > 0
            ? "📝 ほかの家族も回答する"
            : "🔄 回答を変更する",
        data: encodeChatPostback({
          action: "pick",
          teamId: team.id,
          eventId: ev.id,
        }),
        displayText: `${ev.dateLabel} 回答を変更`,
      },
    },
    {
      type: "box",
      layout: "horizontal",
      spacing: "xs",
      contents: [
        {
          type: "button",
          style: "secondary",
          height: "sm",
          flex: 1,
          action: {
            type: "postback",
            label: "👥 出欠一覧",
            data: encodeChatPostback({
              action: "detail",
              teamId: team.id,
              eventId: ev.id,
            }),
            displayText: `${ev.dateLabel} みんなの回答`,
          },
        },
        {
          type: "button",
          style: "secondary",
          height: "sm",
          flex: 1,
          action: {
            type: "postback",
            label: "📅 ほかの予定",
            data: encodeChatPostback({ action: "events", teamId: team.id }),
            displayText: "ほかの予定を見る",
          },
        },
      ],
    },
    {
      type: "button",
      style: "secondary",
      height: "sm",
      action: {
        type: "uri",
        label: "🚗 車出し・コメントはアプリで",
        uri: scheduleUrl,
      },
    },
  ];

  const summaryShort = updatedItems
    .map((u) => `${u.name}:${u.mark}${u.label}`)
    .join(" / ");

  return {
    type: "flex",
    altText: `✅ 出欠を登録しました（${ev.dateLabel} ${summaryShort}）`,
    contents: {
      type: "bubble",
      header: buildDarkHeader({
        eyebrow: "✅ 出欠を登録しました",
        title: `${ev.dateLabel} ${ev.title}`,
        subtitle: team.displayName,
        accentColor: COLOR_LINE_GREEN,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(COLOR_LINE_GREEN),
          {
            type: "box",
            layout: "vertical",
            paddingAll: "12px",
            spacing: "sm",
            contents: bodyItems,
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "xs",
        paddingAll: "10px",
        contents: footerButtons,
      },
    },
    quickReply: buildStandardQuickReply({
      teamId: team.id,
      hasMultipleTeams,
    }),
  };
}

export function buildEventDetailFlexMessage(params: {
  team: ActiveTeamSummary;
  ev: DirectChatEventSummary;
  hasMultipleTeams: boolean;
  scheduleUrl: string;
}): LineFlexMessage {
  const { team, ev, hasMultipleTeams, scheduleUrl } = params;

  const playerEntries = ev.rosterEntries.filter((r) => r.kind === "p");
  const adultEntries = ev.rosterEntries.filter((r) => r.kind === "m");

  const playerPresent = playerEntries
    .filter((r) => r.status !== "absent" && r.status !== "pending")
    .map((r) =>
      r.status === "duty" ? r.name : `${r.name}(${r.statusMark})`
    );
  const playerAbsent = playerEntries
    .filter((r) => r.status === "absent")
    .map((r) => r.name);
  const playerPending = playerEntries
    .filter((r) => r.status === "pending")
    .map((r) => r.name);

  const adultPresent = adultEntries
    .filter((r) => r.status !== "absent" && r.status !== "pending")
    .map((r) => `${r.name}(${r.statusMark}${r.hasCar ? "🚗" : ""})`);
  const adultAbsent = adultEntries
    .filter((r) => r.status === "absent")
    .map((r) => r.name);
  const adultPendingCount = adultEntries.filter(
    (r) => r.status === "pending"
  ).length;

  const bodyBlocks: Record<string, unknown>[] = [
    {
      type: "box",
      layout: "vertical",
      backgroundColor: COLOR_SURFACE,
      cornerRadius: "8px",
      paddingAll: "10px",
      spacing: "xs",
      contents: [
        {
          type: "text",
          text: `⚾ 選手（参加 ${playerPresent.length} / 欠席 ${playerAbsent.length} / 未回答 ${playerPending.length}）`,
          size: "xs",
          weight: "bold",
          color: COLOR_TEXT,
        },
        {
          type: "text",
          text: `◎ 参加：${formatNameList(playerPresent)}`,
          size: "xs",
          color: "#047857",
          wrap: true,
        },
        {
          type: "text",
          text: `× 欠席：${formatNameList(playerAbsent)}`,
          size: "xs",
          color: COLOR_STATUS_ABSENT,
          wrap: true,
        },
        {
          type: "text",
          text: `⏳ 未回答：${formatNameList(playerPending)}`,
          size: "xs",
          color: COLOR_AMBER,
          wrap: true,
        },
      ],
    },
  ];

  if (adultEntries.length > 0) {
    bodyBlocks.push({
      type: "box",
      layout: "vertical",
      borderWidth: "1px",
      borderColor: COLOR_BORDER,
      cornerRadius: "8px",
      paddingAll: "10px",
      spacing: "xs",
      contents: [
        {
          type: "text",
          text: `👥 大人・スタッフ（参加 ${adultPresent.length} / 欠席 ${adultAbsent.length} / 未回答 ${adultPendingCount}）`,
          size: "xs",
          weight: "bold",
          color: COLOR_TEXT,
        },
        {
          type: "text",
          text: `参加：${formatNameList(adultPresent, 16)}`,
          size: "xs",
          color: COLOR_TEXT,
          wrap: true,
        },
        ...(adultAbsent.length > 0
          ? [
              {
                type: "text",
                text: `欠席：${formatNameList(adultAbsent, 12)}`,
                size: "xs",
                color: COLOR_MUTED,
                wrap: true,
              },
            ]
          : []),
      ],
    });
  }

  const footerContents: Record<string, unknown>[] = [];
  if (ev.familyStatuses.length > 0) {
    footerContents.push({
      type: "button",
      style: "primary",
      color: COLOR_LINE_GREEN,
      height: "sm",
      action: {
        type: "postback",
        label: "📝 自分の出欠を回答・変更",
        data: encodeChatPostback({
          action: "pick",
          teamId: team.id,
          eventId: ev.id,
        }),
        displayText: `${ev.dateLabel} 自分の出欠を回答`,
      },
    });
  }
  footerContents.push({
    type: "button",
    style: "secondary",
    height: "sm",
    action: {
      type: "uri",
      label: "📱 アプリで詳細・コメントを見る",
      uri: scheduleUrl,
    },
  });

  return {
    type: "flex",
    altText: `【${ev.dateLabel} ${ev.title}】出欠状況一覧（選手参加${playerPresent.length}名）`,
    contents: {
      type: "bubble",
      header: buildDarkHeader({
        eyebrow: `👥 出欠状況一覧 ・ ${ev.dateLabel}`,
        title: ev.title,
        subtitle: `${ev.timeLabel}${ev.location ? ` ＠${ev.location}` : ""}`,
        accentColor: COLOR_PRIMARY,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(COLOR_PRIMARY),
          {
            type: "box",
            layout: "vertical",
            paddingAll: "12px",
            spacing: "sm",
            contents: bodyBlocks,
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "xs",
        paddingAll: "10px",
        contents: footerContents,
      },
    },
    quickReply: buildStandardQuickReply({
      teamId: team.id,
      hasMultipleTeams,
    }),
  };
}

export function buildUnansweredSummaryMessage(params: {
  snapshot: DirectChatTeamSnapshot;
  hasMultipleTeams: boolean;
  scheduleUrl: string;
}): LineFlexMessage {
  const { snapshot, hasMultipleTeams, scheduleUrl } = params;
  const quickReply = buildStandardQuickReply({
    teamId: snapshot.team.id,
    hasMultipleTeams,
  });

  const targetEvents = snapshot.events.slice(0, MAX_CAROUSEL_EVENTS);
  const blocks: Record<string, unknown>[] = [];
  let firstUnansweredOwnEventId: string | null = null;

  if (targetEvents.length === 0) {
    blocks.push({
      type: "text",
      text: "今日以降の登録予定はありません。",
      size: "sm",
      color: COLOR_TEXT,
      wrap: true,
    });
  } else {
    for (const ev of targetEvents) {
      const hasOwnPending = ev.familyStatuses.some(
        (fs) => fs.status === "pending"
      );
      if (hasOwnPending && !firstUnansweredOwnEventId) {
        firstUnansweredOwnEventId = ev.id;
      }

      const unansweredText =
        ev.unansweredPlayerNames.length === 0
          ? "✅ 選手全員が回答済みです！"
          : `⏳ 未回答（${ev.unansweredPlayerNames.length}名）：${formatNameList(
              ev.unansweredPlayerNames,
              12
            )}`;

      blocks.push({
        type: "box",
        layout: "vertical",
        backgroundColor: COLOR_SURFACE,
        cornerRadius: "8px",
        paddingAll: "10px",
        spacing: "xs",
        contents: [
          {
            type: "text",
            text: `📅 ${ev.dateLabel} ${ev.title}`,
            size: "xs",
            weight: "bold",
            color: COLOR_TEXT,
            wrap: true,
          },
          {
            type: "text",
            text: unansweredText,
            size: "xs",
            weight: ev.unansweredPlayerNames.length > 0 ? "bold" : "regular",
            color:
              ev.unansweredPlayerNames.length > 0 ? COLOR_AMBER : "#047857",
            wrap: true,
          },
        ],
      });
    }
  }

  const footerContents: Record<string, unknown>[] = [];
  if (firstUnansweredOwnEventId) {
    footerContents.push({
      type: "button",
      style: "primary",
      color: COLOR_LINE_GREEN,
      height: "sm",
      action: {
        type: "postback",
        label: "📝 未回答の予定に今すぐ回答",
        data: encodeChatPostback({
          action: "pick",
          teamId: snapshot.team.id,
          eventId: firstUnansweredOwnEventId,
        }),
        displayText: "未回答の予定に回答する",
      },
    });
  }
  footerContents.push({
    type: "button",
    style: "primary",
    color: COLOR_PRIMARY,
    height: "sm",
    action: {
      type: "postback",
      label: "📅 予定・出欠一覧を見る",
      data: encodeChatPostback({
        action: "events",
        teamId: snapshot.team.id,
      }),
      displayText: "予定・出欠一覧を見る",
    },
  });
  footerContents.push({
    type: "button",
    style: "secondary",
    height: "sm",
    action: {
      type: "uri",
      label: "📱 アプリで出欠表を開く",
      uri: scheduleUrl,
    },
  });

  return {
    type: "flex",
    altText: `【${snapshot.team.displayName}】出欠未回答チェック`,
    contents: {
      type: "bubble",
      header: buildDarkHeader({
        eyebrow: "⏳ 出欠未回答チェック",
        title: snapshot.team.displayName,
        subtitle: `直近 ${targetEvents.length}件の予定（休部中を除く）`,
        accentColor: COLOR_AMBER,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(COLOR_AMBER),
          {
            type: "box",
            layout: "vertical",
            paddingAll: "12px",
            spacing: "sm",
            contents: blocks,
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        spacing: "xs",
        paddingAll: "10px",
        contents: footerContents,
      },
    },
    quickReply,
  };
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// DB データ取得 ＆ 厳格認可ロジック
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

async function resolveLineUserActiveTeams(
  d1: D1Database,
  lineUserId: string
): Promise<{
  candidateUserIds: string[];
  validDbUserId: string | null;
  activeTeams: ActiveTeamSummary[];
}> {
  await ensureAllSchemasOnce(d1);
  const db = drizzle(d1);
  const candidateUserIds = await expandLinkedUserIds(db, [lineUserId]);

  if (candidateUserIds.length === 0) {
    return { candidateUserIds: [], validDbUserId: null, activeTeams: [] };
  }

  const candidateSet = new Set(candidateUserIds);

  const [dbUsers, memberRows, createdTeamsRows, orgMemberRows, playerRows] =
    await db.batch([
      db
        .select({ id: authUsers.id })
        .from(authUsers)
        .where(inArray(authUsers.id, candidateUserIds)),
      db
        .select({
          teamId: teamMembers.teamId,
          role: teamMembers.role,
          status: teamMembers.status,
        })
        .from(teamMembers)
        .where(inArray(teamMembers.userId, candidateUserIds)),
      db
        .select({
          id: teams.id,
          organizationId: teams.organizationId,
          createdBy: teams.createdBy,
        })
        .from(teams)
        .where(inArray(teams.createdBy, candidateUserIds)),
      db
        .select({
          organizationId: organizationMembers.organizationId,
          role: organizationMembers.role,
          status: organizationMembers.status,
        })
        .from(organizationMembers)
        .where(inArray(organizationMembers.userId, candidateUserIds)),
      db
        .select({ teamId: players.teamId })
        .from(players)
        .where(inArray(players.userId, candidateUserIds)),
    ]);

  const validDbUserId = dbUsers[0]?.id ?? null;
  const activeTeamIds = new Set<string>();
  const blockedTeamIds = new Set<string>();

  for (const ct of createdTeamsRows) {
    if (ct.id && ct.createdBy && candidateSet.has(ct.createdBy)) {
      activeTeamIds.add(ct.id);
    }
  }

  for (const m of memberRows) {
    if (!m.teamId) continue;
    const st = (m.status || "active").toLowerCase();
    const role = (m.role || "parent").toLowerCase();
    if (st !== "active" || role === "pending") {
      blockedTeamIds.add(m.teamId);
      continue;
    }
    activeTeamIds.add(m.teamId);
  }

  const adminOrgIds: string[] = [];
  for (const om of orgMemberRows) {
    const st = (om.status || "active").toLowerCase();
    const r = (om.role || "").toUpperCase();
    if (
      st === "active" &&
      (r === "OWNER" || r === "ADMIN" || r === "MANAGER" || r === "IT_ADMIN")
    ) {
      adminOrgIds.push(om.organizationId);
    }
  }

  if (adminOrgIds.length > 0) {
    const orgTeams = await db
      .select({ id: teams.id })
      .from(teams)
      .where(inArray(teams.organizationId, adminOrgIds))
      .all();
    for (const ot of orgTeams) {
      activeTeamIds.add(ot.id);
    }
  }

  for (const p of playerRows) {
    if (p.teamId && !blockedTeamIds.has(p.teamId)) {
      activeTeamIds.add(p.teamId);
    }
  }

  activeTeamIds.delete("demo-team");

  const finalIds = Array.from(activeTeamIds);
  if (finalIds.length === 0) {
    return { candidateUserIds, validDbUserId, activeTeams: [] };
  }

  const teamRows = await db
    .select({
      id: teams.id,
      name: teams.name,
      year: teams.year,
      tier: teams.tier,
      sortOrder: teams.sortOrder,
      createdAt: teams.createdAt,
      organizationId: teams.organizationId,
      orgName: organizations.name,
    })
    .from(teams)
    .leftJoin(organizations, eq(teams.organizationId, organizations.id))
    .where(inArray(teams.id, finalIds))
    .all();

  const activeTeams: ActiveTeamSummary[] = sortMultiOrgTeamsForSwitcher(teamRows).map(
    (t) => ({
      id: t.id,
      teamName: t.name,
      orgName: t.orgName || null,
      organizationId: t.organizationId || null,
      displayName: t.orgName ? `${t.orgName}（${t.name}）` : t.name,
    })
  );

  return { candidateUserIds, validDbUserId, activeTeams };
}

function getStartOfTodayJstUtc(now: Date): Date {
  const jst = new Date(now.getTime() + JST_OFFSET_MS);
  const startUtcMs =
    Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate(), 0, 0, 0) -
    JST_OFFSET_MS;
  return new Date(startUtcMs);
}

async function loadDirectChatTeamSnapshot(params: {
  d1: D1Database;
  team: ActiveTeamSummary;
  candidateUserIds: string[];
  now: Date;
  specificEventId?: string | null;
}): Promise<DirectChatTeamSnapshot | null> {
  const { d1, team, candidateUserIds, now, specificEventId } = params;
  const db = drizzle(d1, { schema });
  const candidateSet = new Set(candidateUserIds);
  const startOfToday = getStartOfTodayJstUtc(now);
  const todayClock = resolveJstClockParts(now);

  const [
    teamConfigRow,
    upcomingEventsRaw,
    rosterPlayersRaw,
    rosterMembersRaw,
    relationsRaw,
    periodsByPlayerId,
  ] = await Promise.all([
    db
      .select({
        id: teams.id,
        attendanceStatusConfig: teams.attendanceStatusConfig,
        rolePermissionsJson: teams.rolePermissionsJson,
      })
      .from(teams)
      .where(eq(teams.id, team.id))
      .get(),
    specificEventId
      ? db
          .select()
          .from(events)
          .where(and(eq(events.teamId, team.id), eq(events.id, specificEventId)))
          .all()
      : db
          .select()
          .from(events)
          .where(
            and(eq(events.teamId, team.id), gte(events.startAt, startOfToday))
          )
          .orderBy(asc(events.startAt))
          .limit(10)
          .all(),
    db
      .select({
        id: players.id,
        name: players.name,
        uniformNumber: players.uniformNumber,
        userId: players.userId,
        isActive: players.isActive,
        conditionStatus: players.conditionStatus,
      })
      .from(players)
      .where(eq(players.teamId, team.id))
      .all(),
    db
      .select({
        id: teamMembers.id,
        userId: teamMembers.userId,
        name: teamMembers.name,
        memberType: teamMembers.memberType,
        role: teamMembers.role,
        subRoles: teamMembers.subRoles,
        status: teamMembers.status,
        isAttendanceTarget: teamMembers.isAttendanceTarget,
        attendanceGroup: teamMembers.attendanceGroup,
      })
      .from(teamMembers)
      .where(eq(teamMembers.teamId, team.id))
      .all(),
    db
      .select({
        parentId: parentChildRelations.parentId,
        childId: parentChildRelations.childId,
      })
      .from(parentChildRelations)
      .where(eq(parentChildRelations.teamId, team.id))
      .all(),
    loadTeamPlayerConditionPeriodsMap(d1, team.id),
  ]);

  if (!teamConfigRow) return null;

  const statusConfig = normalizeGroupStatusSummaryConfig(
    teamConfigRow.attendanceStatusConfig
  );

  const activeEvents = upcomingEventsRaw
    .filter((ev) => ev.status !== "rainout")
    .slice(0, MAX_CAROUSEL_EVENTS);
  const eventIds = activeEvents.map((ev) => ev.id);

  const [attRows, carCountRows] =
    eventIds.length > 0
      ? await Promise.all([
          db
            .select({
              eventId: attendances.eventId,
              playerId: attendances.playerId,
              memberId: attendances.memberId,
              userId: attendances.userId,
              status: attendances.status,
              hasCar: attendances.hasCar,
            })
            .from(attendances)
            .where(inArray(attendances.eventId, eventIds))
            .all(),
          db
            .select({
              eventId: eventCarpools.eventId,
              count: sql<number>`count(*)`,
            })
            .from(eventCarpools)
            .where(inArray(eventCarpools.eventId, eventIds))
            .groupBy(eventCarpools.eventId)
            .all(),
        ])
      : [[], []];

  const carCountByEvent = new Map<string, number>();
  for (const r of carCountRows) {
    carCountByEvent.set(r.eventId, Number(r.count) || 0);
  }

  const enrichedPlayers: RosterPlayerRow[] = rosterPlayersRaw.map((p) => ({
    ...p,
    conditionPeriods: periodsByPlayerId.get(p.id) || [],
  }));
  const enrichedMembers: RosterTeamMemberRow[] = rosterMembersRaw;

  const chatRoleDefinitions = parseTeamRoleDefinitions(
    teamConfigRow.rolePermissionsJson,
    null
  );

  const baseRoster = classifyTeamAttendanceRosters({
    players: enrichedPlayers,
    teamMembers: enrichedMembers,
    relations: relationsRaw,
    dateKey: todayClock.isoDate,
    todayKey: todayClock.isoDate,
    roleDefinitions: chatRoleDefinitions,
  });

  const playerById = new Map(rosterPlayersRaw.map((p) => [p.id, p]));
  const memberById = new Map(rosterMembersRaw.map((m) => [m.id, m]));

  const resolveMemberGroupKey = (memberId: string): AttendanceGroupKey => {
    if (baseRoster.staffIds.includes(memberId)) return "staff";
    if (baseRoster.motherIds.includes(memberId)) return "mother";
    return "father";
  };

  const ownMembers = rosterMembersRaw.filter(
    (m) =>
      m.userId &&
      candidateSet.has(m.userId) &&
      (m.status || "active").toLowerCase() === "active" &&
      (m.role || "").toLowerCase() !== "pending"
  );

  const familyPlayerIdSet = new Set<string>();
  for (const p of rosterPlayersRaw) {
    if (p.isActive !== false && p.userId && candidateSet.has(p.userId)) {
      familyPlayerIdSet.add(p.id);
    }
  }
  for (const om of ownMembers) {
    const childIds = baseRoster.parentToChildrenMap.get(om.id) || [];
    for (const cid of childIds) {
      const child = playerById.get(cid);
      if (child && child.isActive !== false) {
        familyPlayerIdSet.add(cid);
      }
    }
  }

  const familyTargets: DirectChatFamilyTarget[] = [];
  for (const pid of familyPlayerIdSet) {
    const p = playerById.get(pid);
    if (!p) continue;
    familyTargets.push({
      kind: "p",
      id: p.id,
      name: p.name || "選手",
      groupKey: "player",
      uniformNumber: p.uniformNumber || null,
    });
  }
  for (const om of ownMembers) {
    if (om.memberType === "player") continue;
    if (!isMemberAttendanceTarget(om)) continue;
    const isInAnyAttendanceGroup =
      baseRoster.staffIds.includes(om.id) ||
      baseRoster.motherIds.includes(om.id) ||
      baseRoster.fatherIds.includes(om.id) ||
      baseRoster.onLeaveMemberIds.has(om.id);
    if (!isInAnyAttendanceGroup) continue;
    familyTargets.push({
      kind: "m",
      id: om.id,
      name: om.name || "メンバー",
      groupKey: resolveMemberGroupKey(om.id),
      role: om.role || null,
    });
  }

  const eventSummaries: DirectChatEventSummary[] = activeEvents.map((ev) => {
    const dt = formatJstEventDateTimeLabels(
      new Date(ev.startAt),
      ev.endAt ? new Date(ev.endAt) : null
    );
    const evRoster = classifyTeamAttendanceRosters({
      players: enrichedPlayers,
      teamMembers: enrichedMembers,
      relations: relationsRaw,
      dateKey: dt.isoDate,
      todayKey: todayClock.isoDate,
      roleDefinitions: chatRoleDefinitions,
    });
    const evAtts = attRows.filter((a) => a.eventId === ev.id);
    const { groupAttendCount } = computeEventGroupAttendance(evRoster, evAtts);

    const statusByPlayerId = new Map<string, NormalizedAttendanceBucket>();
    const statusByMemberId = new Map<string, NormalizedAttendanceBucket>();
    const carByMemberId = new Set<string>();
    let carOfferCount = 0;

    for (const a of evAtts) {
      const bucket = normalizeChatBucket(a.status);
      if (a.playerId) {
        statusByPlayerId.set(a.playerId, bucket);
      } else if (a.memberId) {
        statusByMemberId.set(a.memberId, bucket);
        if (a.hasCar && bucket !== "absent" && bucket !== "pending") {
          carByMemberId.add(a.memberId);
          carOfferCount += 1;
        }
      }
    }

    const familyStatuses = familyTargets.map((target) => {
      const st =
        target.kind === "p"
          ? statusByPlayerId.get(target.id) || "pending"
          : statusByMemberId.get(target.id) || "pending";
      const badge = resolveStatusBadgeInfo(target.groupKey, st, statusConfig);
      return {
        target,
        status: st,
        statusMark: badge.mark,
        statusLabel: badge.label,
      };
    });

    const unansweredPlayerNames: string[] = [];
    const rosterEntries: DirectChatEventRosterEntry[] = [];

    for (const pid of evRoster.playerIds) {
      const p = playerById.get(pid);
      if (!p) continue;
      const st = statusByPlayerId.get(pid) || "pending";
      const badge = resolveStatusBadgeInfo("player", st, statusConfig);
      if (st === "pending") {
        unansweredPlayerNames.push(p.name || "選手");
      }
      rosterEntries.push({
        kind: "p",
        id: pid,
        name: p.name || "選手",
        groupKey: "player",
        status: st,
        statusMark: badge.mark,
        statusLabel: badge.label,
        hasCar: false,
      });
    }

    const adultGroups: Array<{ ids: string[]; groupKey: AttendanceGroupKey }> = [
      { ids: evRoster.staffIds, groupKey: "staff" },
      { ids: evRoster.motherIds, groupKey: "mother" },
      { ids: evRoster.fatherIds, groupKey: "father" },
    ];
    for (const grp of adultGroups) {
      for (const mid of grp.ids) {
        const m = memberById.get(mid);
        if (!m) continue;
        const st = statusByMemberId.get(mid) || "pending";
        const badge = resolveStatusBadgeInfo(grp.groupKey, st, statusConfig);
        rosterEntries.push({
          kind: "m",
          id: mid,
          name: m.name || "メンバー",
          groupKey: grp.groupKey,
          status: st,
          statusMark: badge.mark,
          statusLabel: badge.label,
          hasCar: carByMemberId.has(mid),
        });
      }
    }

    return {
      id: ev.id,
      teamId: ev.teamId,
      title: ev.title,
      dateLabel: dt.dateLabel,
      timeLabel: dt.timeLabel,
      isoDate: dt.isoDate,
      location: ev.location || null,
      targetGroup: ev.targetGroup || null,
      dutyGroup: ev.dutyGroup || null,
      needsLunch: Boolean(ev.needsLunch),
      needsSnack: Boolean(ev.needsSnack),
      importantNotice: ev.importantNotice || null,
      carCount: carCountByEvent.get(ev.id) || 0,
      carOfferCount,
      groupCounts: groupAttendCount,
      familyStatuses,
      unansweredPlayerNames,
      rosterEntries,
    };
  });

  return {
    team,
    statusConfig,
    familyTargets,
    events: eventSummaries,
  };
}

async function upsertDirectChatAttendanceRecord(params: {
  d1: D1Database;
  eventId: string;
  target: DirectChatFamilyTarget;
  status: ChatAttendanceStatusValue;
  validDbUserId: string | null;
}): Promise<void> {
  const { d1, eventId, target, status, validDbUserId } = params;
  const db = drizzle(d1, { schema });
  const now = new Date();

  if (target.kind === "p") {
    const existing = await db
      .select({ id: attendances.id })
      .from(attendances)
      .where(
        and(eq(attendances.eventId, eventId), eq(attendances.playerId, target.id))
      )
      .get();

    if (existing) {
      await db
        .update(attendances)
        .set({ status, updatedAt: now })
        .where(eq(attendances.id, existing.id));
    } else {
      try {
        await db.insert(attendances).values({
          id: `att_${crypto.randomUUID().replace(/-/g, "")}`,
          eventId,
          playerId: target.id,
          memberId: null,
          userId: validDbUserId,
          status,
          roleInEvent: "player",
          hasCar: false,
          carId: null,
          comment: null,
          updatedAt: now,
        });
      } catch {
        await db
          .update(attendances)
          .set({ status, updatedAt: now })
          .where(
            and(
              eq(attendances.eventId, eventId),
              eq(attendances.playerId, target.id)
            )
          );
      }
    }
  } else {
    const existing = await db
      .select({ id: attendances.id })
      .from(attendances)
      .where(
        and(eq(attendances.eventId, eventId), eq(attendances.memberId, target.id))
      )
      .get();

    if (existing) {
      await db
        .update(attendances)
        .set({ status, updatedAt: now })
        .where(eq(attendances.id, existing.id));
    } else {
      const roleInEvent = target.groupKey === "staff" ? "staff" : "parent";
      try {
        await db.insert(attendances).values({
          id: `att_${crypto.randomUUID().replace(/-/g, "")}`,
          eventId,
          playerId: null,
          memberId: target.id,
          userId: validDbUserId,
          status,
          roleInEvent,
          hasCar: false,
          carId: null,
          comment: null,
          updatedAt: now,
        });
      } catch {
        await db
          .update(attendances)
          .set({ status, updatedAt: now })
          .where(
            and(
              eq(attendances.eventId, eventId),
              eq(attendances.memberId, target.id)
            )
          );
      }
    }
  }
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// チーム向け機能ディスパッチ共通関数
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

async function executeTeamFeatureAction(params: {
  action: TeamScopedMenuAction;
  team: ActiveTeamSummary;
  env: WorkerEnv;
  candidateUserIds: string[];
  validDbUserId: string | null;
  hasMultipleTeams: boolean;
  now: Date;
  rawText?: string;
  explicitQuery?: string;
}): Promise<LineFlexMessage | null> {
  const {
    action,
    team,
    env,
    candidateUserIds,
    validDbUserId,
    hasMultipleTeams,
    now,
    rawText,
    explicitQuery,
  } = params;
  const scheduleUrl = buildLiffAppUrl(env, "/schedule", team.id);

  if (action === "menu") {
    return buildMenuFlexMessage({
      team,
      hasMultipleTeams,
      appUrl: scheduleUrl,
    });
  }

  // 出欠・家族情報が必要な機能はスナップショットを読み込む
  const needsSnapshot =
    action === "events" ||
    action === "unanswered" ||
    action === "weekend" ||
    action === "carpool" ||
    action === "matches" ||
    action === "duty" ||
    action === "venues" ||
    action === "fees" ||
    action === "stats" ||
    action === "special_events";

  const snapshot = needsSnapshot
    ? await loadDirectChatTeamSnapshot({
        d1: env.DB,
        team,
        candidateUserIds,
        now,
      })
    : null;

  const featureCtx: FeatureHandlerContext = {
    env,
    team,
    candidateUserIds,
    validDbUserId,
    hasMultipleTeams,
    now,
    snapshot,
    rawText,
  };

  switch (action) {
    case "events":
      return snapshot
        ? buildUpcomingEventsCarouselMessage({
            snapshot,
            hasMultipleTeams,
            scheduleUrl,
          })
        : null;
    case "unanswered":
      return snapshot
        ? buildUnansweredSummaryMessage({
            snapshot,
            hasMultipleTeams,
            scheduleUrl,
          })
        : null;
    case "weekend":
      return loadAndBuildWeekendSummaryMessage(featureCtx);
    case "carpool":
      return loadAndBuildCarpoolMessage(featureCtx);
    case "matches":
      return loadAndBuildMatchesMessage(featureCtx);
    case "duty":
      return loadAndBuildDutyMessage(featureCtx);
    case "notices":
      return loadAndBuildNoticesMessage(featureCtx);
    case "venues":
      return loadAndBuildVenuesMessage(featureCtx);
    case "fees":
      return loadAndBuildFeesMessage(featureCtx);
    case "stats":
      return loadAndBuildPlayerStatsMessage(featureCtx);
    case "special_events":
      return loadAndBuildSpecialEventsMessage(featureCtx);
    case "faq_rules":
      return loadAndBuildFaqRulesMessage(featureCtx, explicitQuery);
  }
}

function mapIntentToMenuAction(intent: DirectChatIntent): TeamScopedMenuAction | null {
  switch (intent) {
    case "weekend":
      return "weekend";
    case "attendance":
      return "events";
    case "unanswered":
      return "unanswered";
    case "carpool":
      return "carpool";
    case "matches":
      return "matches";
    case "duty":
      return "duty";
    case "notices":
      return "notices";
    case "venues":
      return "venues";
    case "fees":
      return "fees";
    case "stats":
      return "stats";
    case "special_events":
      return "special_events";
    case "faq_rules":
      return "faq_rules";
    case "menu":
      return "menu";
    default:
      return null;
  }
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// メインハンドラ（1対1トーク専用）
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export async function handleLineDirectUserEvent(
  event: LineWebhookEvent,
  env: WorkerEnv,
  now: Date = new Date()
): Promise<void> {
  const accessToken = (env.LINE_CHANNEL_ACCESS_TOKEN || "").trim();
  const replyToken = (event.replyToken || "").trim();
  const lineUserId = (event.source?.userId || "").trim();

  if (!accessToken || !replyToken || !lineUserId) {
    return;
  }

  const isFollow = event.type === "follow";
  const isTextMessage =
    event.type === "message" && event.message?.type === "text";
  const isPostback =
    event.type === "postback" && Boolean(event.postback?.data);

  if (!isFollow && !isTextMessage && !isPostback) {
    return;
  }

  const { candidateUserIds, validDbUserId, activeTeams } =
    await resolveLineUserActiveTeams(env.DB, lineUserId);
  const rootAppUrl = buildLiffAppUrl(env, "");

  if (activeTeams.length === 0) {
    await sendLineReplyMessages(
      replyToken,
      [buildUnlinkedUserFlexMessage(rootAppUrl, isFollow)],
      accessToken
    );
    return;
  }

  const hasMultipleTeams = activeTeams.length > 1;
  const teamById = new Map(activeTeams.map((t) => [t.id, t]));

  // 🔄 ミニアプリまたは前回チャットで選択済みの編成をロード（複数編成所属時のデフォルト）
  const preferredRecord = await loadPreferredActiveTeam(
    env.DB,
    candidateUserIds
  );
  const preferredActiveTeam = preferredRecord
    ? teamById.get(preferredRecord.teamId) || null
    : null;
  const resolvedDefaultTeam = preferredActiveTeam || activeTeams[0];

  // 1. 友だち追加イベント
  if (isFollow) {
    const msg = buildMenuFlexMessage({
      team: resolvedDefaultTeam,
      hasMultipleTeams,
      appUrl: buildLiffAppUrl(env, "/schedule", resolvedDefaultTeam.id),
      isFollowEvent: true,
    });
    await sendLineReplyMessages(replyToken, [msg], accessToken);
    return;
  }

  // 2. Postback（ボタンタップ）イベント
  if (isPostback && event.postback?.data) {
    const action = decodeChatPostback(event.postback.data);
    if (!action) {
      await sendLineReplyMessages(
        replyToken,
        [
          buildMenuFlexMessage({
            team: resolvedDefaultTeam,
            hasMultipleTeams,
            appUrl: buildLiffAppUrl(env, "/schedule", resolvedDefaultTeam.id),
            isFallback: true,
          }),
        ],
        accessToken
      );
      return;
    }

    if (action.action === "teams") {
      await sendLineReplyMessages(
        replyToken,
        [
          buildTeamPickerFlexMessage({
            teams: activeTeams,
            targetAction: "menu",
            appUrl: rootAppUrl,
            currentTeamId: resolvedDefaultTeam.id,
          }),
        ],
        accessToken
      );
      return;
    }

    if (action.action === "menu") {
      const team =
        (action.teamId ? teamById.get(action.teamId) : null) ||
        resolvedDefaultTeam;
      await sendLineReplyMessages(
        replyToken,
        [
          buildMenuFlexMessage({
            team,
            hasMultipleTeams,
            appUrl: buildLiffAppUrl(env, "/schedule", team.id),
          }),
        ],
        accessToken
      );
      return;
    }

    // 以下は teamId の所属認可を厳格検証
    const team = teamById.get(action.teamId);
    if (!team) {
      await sendLineReplyMessages(
        replyToken,
        [
          {
            type: "text",
            text: "このチームの操作権限が確認できませんでした。チームを選び直してください。",
            quickReply: buildStandardQuickReply({ hasMultipleTeams }),
          },
        ],
        accessToken
      );
      return;
    }

    // 🔄 明示的なチーム編成切替（D1へ永続保存 → 次回チャット＆ミニアプリ双方へ自動反映）
    if (action.action === "switch_team") {
      await savePreferredActiveTeam(
        env.DB,
        candidateUserIds,
        team.id,
        "line_chat"
      );
      const nextAction = action.nextAction || "menu";
      const nextMsg = await executeTeamFeatureAction({
        action: nextAction,
        team,
        env,
        candidateUserIds,
        validDbUserId,
        hasMultipleTeams,
        now,
      });
      const confirmNotice = {
        type: "text" as const,
        text: `🔄 表示編成を「${team.displayName}」に切り替えました。\n（次回以降のチャット・ミニアプリにも自動反映されます）`,
      };
      await sendLineReplyMessages(
        replyToken,
        nextMsg ? [confirmNotice, nextMsg] : [confirmNotice],
        accessToken
      );
      return;
    }

    // お知らせ 1タップ既読スタンプ
    if (action.action === "notice_ack") {
      const msg = await acknowledgeNoticeAndBuildReply(
        {
          env,
          team,
          candidateUserIds,
          validDbUserId,
          hasMultipleTeams,
          now,
          snapshot: null,
        },
        action.noticeId
      );
      await sendLineReplyMessages(replyToken, [msg], accessToken);
      return;
    }

    // チーム共通メニュー系アクション一括処理
    if (
      action.action === "weekend" ||
      action.action === "events" ||
      action.action === "unanswered" ||
      action.action === "carpool" ||
      action.action === "matches" ||
      action.action === "duty" ||
      action.action === "notices" ||
      action.action === "venues" ||
      action.action === "fees" ||
      action.action === "stats" ||
      action.action === "special_events" ||
      action.action === "faq_rules"
    ) {
      const msg = await executeTeamFeatureAction({
        action: action.action,
        team,
        env,
        candidateUserIds,
        validDbUserId,
        hasMultipleTeams,
        now,
        explicitQuery:
          action.action === "faq_rules" ? action.query : undefined,
      });
      if (msg) {
        await sendLineReplyMessages(replyToken, [msg], accessToken);
      }
      return;
    }

    const scheduleUrl = buildLiffAppUrl(env, "/schedule", team.id);

    if (action.action === "detail" || action.action === "pick") {
      const snapshot = await loadDirectChatTeamSnapshot({
        d1: env.DB,
        team,
        candidateUserIds,
        now,
        specificEventId: action.eventId,
      });
      const ev = snapshot?.events[0];
      if (!snapshot || !ev) {
        await sendLineReplyMessages(
          replyToken,
          [
            {
              type: "text",
              text: "指定された予定が見つかりませんでした（削除または中止された可能性があります）。",
              quickReply: buildStandardQuickReply({
                teamId: team.id,
                hasMultipleTeams,
              }),
            },
          ],
          accessToken
        );
        return;
      }

      const msg =
        action.action === "detail"
          ? buildEventDetailFlexMessage({
              team,
              ev,
              hasMultipleTeams,
              scheduleUrl,
            })
          : buildFamilyPickerFlexMessage({
              team,
              ev,
              statusConfig: snapshot.statusConfig,
              hasMultipleTeams,
              scheduleUrl,
            });
      await sendLineReplyMessages(replyToken, [msg], accessToken);
      return;
    }

    if (action.action === "set") {
      const snapshot = await loadDirectChatTeamSnapshot({
        d1: env.DB,
        team,
        candidateUserIds,
        now,
        specificEventId: action.eventId,
      });
      const ev = snapshot?.events[0];
      if (!snapshot || !ev) {
        await sendLineReplyMessages(
          replyToken,
          [
            {
              type: "text",
              text: "指定された予定が見つかりませんでした。",
              quickReply: buildStandardQuickReply({
                teamId: team.id,
                hasMultipleTeams,
              }),
            },
          ],
          accessToken
        );
        return;
      }

      const authorizedTarget = snapshot.familyTargets.find(
        (t) => t.kind === action.targetKind && t.id === action.targetId
      );
      if (!authorizedTarget) {
        await sendLineReplyMessages(
          replyToken,
          [
            {
              type: "text",
              text: "本人または家族以外の出欠はチャットから変更できません。",
              quickReply: buildStandardQuickReply({
                teamId: team.id,
                hasMultipleTeams,
              }),
            },
          ],
          accessToken
        );
        return;
      }

      await upsertDirectChatAttendanceRecord({
        d1: env.DB,
        eventId: ev.id,
        target: authorizedTarget,
        status: action.status,
        validDbUserId,
      });

      const refreshed = await loadDirectChatTeamSnapshot({
        d1: env.DB,
        team,
        candidateUserIds,
        now,
        specificEventId: ev.id,
      });
      const updatedEv = refreshed?.events[0] || ev;
      const badge = resolveStatusBadgeInfo(
        authorizedTarget.groupKey,
        normalizeChatBucket(action.status),
        snapshot.statusConfig
      );

      await sendLineReplyMessages(
        replyToken,
        [
          buildAttendanceConfirmFlexMessage({
            team,
            ev: updatedEv,
            updatedItems: [
              {
                name: authorizedTarget.name,
                groupKey: authorizedTarget.groupKey,
                mark: badge.mark,
                label: badge.label,
              },
            ],
            hasMultipleTeams,
            scheduleUrl,
          }),
        ],
        accessToken
      );
      return;
    }

    if (action.action === "set_all") {
      const snapshot = await loadDirectChatTeamSnapshot({
        d1: env.DB,
        team,
        candidateUserIds,
        now,
        specificEventId: action.eventId,
      });
      const ev = snapshot?.events[0];
      if (!snapshot || !ev || snapshot.familyTargets.length === 0) {
        await sendLineReplyMessages(
          replyToken,
          [
            {
              type: "text",
              text: "対象の予定または家族メンバーが見つかりませんでした。",
              quickReply: buildStandardQuickReply({
                teamId: team.id,
                hasMultipleTeams,
              }),
            },
          ],
          accessToken
        );
        return;
      }

      const updatedItems: Array<{
        name: string;
        groupKey: AttendanceGroupKey;
        mark: string;
        label: string;
      }> = [];

      for (const target of snapshot.familyTargets) {
        const nextStatus: ChatAttendanceStatusValue =
          action.mode === "absent"
            ? "absent"
            : resolveDefaultAttendStatusForGroup(
                target.groupKey,
                snapshot.statusConfig
              );
        await upsertDirectChatAttendanceRecord({
          d1: env.DB,
          eventId: ev.id,
          target,
          status: nextStatus,
          validDbUserId,
        });
        const badge = resolveStatusBadgeInfo(
          target.groupKey,
          normalizeChatBucket(nextStatus),
          snapshot.statusConfig
        );
        updatedItems.push({
          name: target.name,
          groupKey: target.groupKey,
          mark: badge.mark,
          label: badge.label,
        });
      }

      const refreshed = await loadDirectChatTeamSnapshot({
        d1: env.DB,
        team,
        candidateUserIds,
        now,
        specificEventId: ev.id,
      });

      await sendLineReplyMessages(
        replyToken,
        [
          buildAttendanceConfirmFlexMessage({
            team,
            ev: refreshed?.events[0] || ev,
            updatedItems,
            hasMultipleTeams,
            scheduleUrl,
          }),
        ],
        accessToken
      );
      return;
    }
  }

  // 3. テキストキーワード応答
  if (isTextMessage) {
    const rawText = event.message?.text || "";
    const intent = parseDirectChatIntent(rawText);

    if (intent === "teams") {
      if (hasMultipleTeams) {
        await sendLineReplyMessages(
          replyToken,
          [
            buildTeamPickerFlexMessage({
              teams: activeTeams,
              targetAction: "menu",
              appUrl: rootAppUrl,
              currentTeamId: resolvedDefaultTeam.id,
            }),
          ],
          accessToken
        );
      } else {
        const single = activeTeams[0];
        await sendLineReplyMessages(
          replyToken,
          [
            buildMenuFlexMessage({
              team: single,
              hasMultipleTeams: false,
              appUrl: buildLiffAppUrl(env, "/schedule", single.id),
            }),
          ],
          accessToken
        );
      }
      return;
    }

    const mappedAction = mapIntentToMenuAction(intent);
    if (mappedAction && mappedAction !== "menu") {
      // 複数編成所属かつまだ一度もミニアプリ／チャットで選択が保存されていない初回のみ選択カードを表示
      if (hasMultipleTeams && !preferredActiveTeam) {
        await sendLineReplyMessages(
          replyToken,
          [
            buildTeamPickerFlexMessage({
              teams: activeTeams,
              targetAction: mappedAction,
              appUrl: rootAppUrl,
              currentTeamId: null,
            }),
          ],
          accessToken
        );
        return;
      }

      const msg = await executeTeamFeatureAction({
        action: mappedAction,
        team: resolvedDefaultTeam,
        env,
        candidateUserIds,
        validDbUserId,
        hasMultipleTeams,
        now,
        rawText,
      });
      if (msg) {
        await sendLineReplyMessages(replyToken, [msg], accessToken);
      }
      return;
    }

    // menu または unknown
    await sendLineReplyMessages(
      replyToken,
      [
        buildMenuFlexMessage({
          team: resolvedDefaultTeam,
          hasMultipleTeams,
          appUrl: buildLiffAppUrl(env, "/schedule", resolvedDefaultTeam.id),
          isFallback: intent === "unknown",
        }),
      ],
      accessToken
    );
  }
}
