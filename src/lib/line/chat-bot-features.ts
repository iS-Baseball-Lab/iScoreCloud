// filepath: src/lib/line/chat-bot-features.ts
/* 💡 iScoreCloud LINE公式アカウント 1対1トーク 全部入り機能エンジン
   1. 🎒 今週末まとめ（予定・出欠・配車・当番・弁当・球場規定を一発確認）
   2. 🚗 配車確認（自分・お子様の号車を最上部ハイライト＋道具積載）
   3. ⚾ 試合結果・試合予定（LIVE優先・イニングスコア・動画リンク・しおり）
   4. 🧢 当番・役割担当（自分の担当枠を強調表示）
   5. 📢 お知らせ・未読連絡（1タップ「確認しました（既読）」対応）
   6. 🏟️ 球場・駐車場・スパイク規定・Googleマップ1タップ起動
   7. 💴 集金・会費状況（本人・家族専用プライバシー保護）
   8. 📊 わが子・本人の個人成績サマリー（公認野球規則エンジン準拠）
   9. 🎉 特別イベント・合宿・懇親会の確認
   10. ❓ チームルール・FAQ検索 */

import { drizzle } from "drizzle-orm/d1";
import { and, asc, desc, eq, gte, inArray, or } from "drizzle-orm";
import * as schema from "@/db/schema";
import {
  classifyAtBatResultToken,
  formatOfficialBaseballRate,
} from "@/lib/liff/baseball-official-rules";
import {
  ATTENDANCE_GROUP_META,
} from "@/lib/liff/group-attendance";
import {
  findMyAssignedStaffRoles,
  getFilledStaffRoles,
  parseMatchDayOpsJson,
  resolveEffectiveMealLabel,
  type LiffMyMatchIdentity,
} from "@/lib/liff/match-day-ops";
import {
  buildNoticeDetailItemsFromRaw,
  buildTeamNoticeRecipients,
  type NoticeDetailItem,
  type NoticeRosterPlayerInput,
} from "@/lib/liff/notices-schema";
import {
  formatJstEventDateTimeLabels,
  resolveJstClockParts,
} from "@/lib/line/weekend-reminder";
import { loadTeamPlayerConditionPeriodsMap } from "@/lib/player-roster-cleanup";
import { parseTeamRoleDefinitions } from "@/lib/roles";
import type { WorkerEnv } from "@/types/api";
import {
  buildAccentBar,
  buildDarkHeader,
  buildEmptyFeatureFlexMessage,
  buildGoogleMapsSearchUrl,
  buildLiffAppUrl,
  buildStandardQuickReply,
  COLOR_ABSENT,
  COLOR_AMBER,
  COLOR_BORDER,
  COLOR_GOOGLE_BLUE,
  COLOR_LINE_GREEN,
  COLOR_MUTED,
  COLOR_PRIMARY,
  COLOR_SLATE_BTN,
  COLOR_SURFACE,
  COLOR_TEAL,
  COLOR_TEXT,
  COLOR_YOUTUBE_RED,
  encodeChatPostback,
  formatNameList,
  JST_OFFSET_MS,
  MAX_CAROUSEL_EVENTS,
  resolveAttendanceStatusTextColor,
  safeFlexText,
  sanitizeHttpsUri,
  truncateLabel,
  type ActiveTeamSummary,
  type DirectChatEventSummary,
  type DirectChatFamilyTarget,
  type DirectChatTeamSnapshot,
  type LineFlexMessage,
} from "./chat-bot-shared";

const {
  teams,
  events,
  matches,
  venues,
  tournaments,
  eventCarpools,
  eventCarpoolRiders,
  memberCars,
  eventEquipments,
  teamEquipments,
  players,
  teamMembers,
  parentChildRelations,
  teamNotices,
  teamNoticeReads,
  teamFeeEvents,
  teamFeeRecords,
  teamSpecialEvents,
  teamSpecialEventResponses,
  teamRules,
  teamFaqs,
  atBats,
  baseAdvances,
} = schema;

export interface FeatureHandlerContext {
  env: WorkerEnv;
  team: ActiveTeamSummary;
  candidateUserIds: string[];
  validDbUserId: string | null;
  hasMultipleTeams: boolean;
  now: Date;
  snapshot: DirectChatTeamSnapshot | null;
  rawText?: string;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 内部共通ヘルパー
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function getStartOfTodayJstUtc(now: Date): Date {
  const jst = new Date(now.getTime() + JST_OFFSET_MS);
  const startUtcMs =
    Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate(), 0, 0, 0) -
    JST_OFFSET_MS;
  return new Date(startUtcMs);
}

function normalizeMatchIsoDate(raw: string | null | undefined): string {
  const trimmed = (raw || "").trim();
  const m = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (!m) return trimmed.slice(0, 10);
  return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
}

function formatShortDateJa(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate || "-";
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const wd = ["日", "月", "火", "水", "木", "金", "土"][dt.getUTCDay()] || "";
  return `${Number(m[2])}/${Number(m[3])}(${wd})`;
}

function parseInningScoreArray(raw: string | null | undefined): Array<number | null> {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((v) =>
        typeof v === "number" && Number.isFinite(v) ? v : null
      );
    }
  } catch {}
  return [];
}

function resolveUserMatchIdentityNames(
  familyTargets: readonly DirectChatFamilyTarget[]
): LiffMyMatchIdentity | null {
  const ownMember = familyTargets.find((t) => t.kind === "m");
  const childNames = familyTargets
    .filter((t) => t.kind === "p")
    .map((t) => t.name.trim())
    .filter(Boolean);
  const memberName = ownMember?.name?.trim() || null;
  if (!memberName && childNames.length === 0) return null;
  return {
    memberId: ownMember?.id || null,
    memberName,
    displayName: memberName || childNames[0] || null,
    childNames,
  };
}

function buildVenueConditionSummary(venue: {
  parkingInfo?: string | null;
  spikeRule?: string | null;
  surfaceType?: string | null;
  notes?: string | null;
}): string[] {
  const lines: string[] = [];
  if (venue.parkingInfo?.trim()) {
    lines.push(`🅿️ 駐車：${truncateLabel(venue.parkingInfo.trim(), 50)}`);
  }
  if (venue.spikeRule?.trim()) {
    lines.push(`👟 スパイク：${truncateLabel(venue.spikeRule.trim(), 40)}`);
  } else if (venue.surfaceType?.trim()) {
    const surfaceLabel =
      venue.surfaceType === "turf"
        ? "人工芝"
        : venue.surfaceType === "grass"
          ? "天然芝"
          : venue.surfaceType === "dirt"
            ? "土グラウンド"
            : venue.surfaceType;
    lines.push(`🏟️ グラウンド：${surfaceLabel}`);
  }
  if (venue.notes?.trim()) {
    lines.push(`⚠️ 注意：${truncateLabel(venue.notes.trim(), 55)}`);
  }
  return lines;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 2. 🚗 配車確認データ取得 ＆ Flex ビルダー
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export interface ChatCarpoolCarItem {
  carNo: number;
  driverName: string;
  carLabel: string;
  carType: string;
  riderNames: string[];
  equipmentNames: string[];
  hasReturnDiff: boolean;
  isMyFamilyCar: boolean;
  myFamilyMatchedNames: string[];
}

export interface ChatCarpoolEventCard {
  eventId: string;
  dateLabel: string;
  timeLabel: string;
  title: string;
  location: string | null;
  cars: ChatCarpoolCarItem[];
}

async function loadUpcomingCarpoolEventCards(params: {
  d1: D1Database;
  teamId: string;
  familyTargets: readonly DirectChatFamilyTarget[];
  now: Date;
  eventIdsOverride?: string[];
}): Promise<ChatCarpoolEventCard[]> {
  const { d1, teamId, familyTargets, now, eventIdsOverride } = params;
  const db = drizzle(d1, { schema });
  const startOfToday = getStartOfTodayJstUtc(now);

  const upcomingEvents = eventIdsOverride
    ? eventIdsOverride.length > 0
      ? await db
          .select()
          .from(events)
          .where(and(eq(events.teamId, teamId), inArray(events.id, eventIdsOverride)))
          .orderBy(asc(events.startAt))
          .all()
      : []
    : await db
        .select()
        .from(events)
        .where(and(eq(events.teamId, teamId), gte(events.startAt, startOfToday)))
        .orderBy(asc(events.startAt))
        .limit(10)
        .all();

  const activeEvents = upcomingEvents.filter((ev) => ev.status !== "rainout");
  if (activeEvents.length === 0) return [];
  const evIds = activeEvents.map((e) => e.id);

  const [carpoolsRaw, membersRaw, playersRaw, carsRaw, eqAssignRaw, eqMasterRaw] =
    await Promise.all([
      db
        .select()
        .from(eventCarpools)
        .where(inArray(eventCarpools.eventId, evIds))
        .all(),
      db
        .select({ id: teamMembers.id, name: teamMembers.name })
        .from(teamMembers)
        .where(eq(teamMembers.teamId, teamId))
        .all(),
      db
        .select({ id: players.id, name: players.name })
        .from(players)
        .where(eq(players.teamId, teamId))
        .all(),
      db
        .select({
          id: memberCars.id,
          name: memberCars.name,
          color: memberCars.color,
          carType: memberCars.carType,
        })
        .from(memberCars)
        .where(eq(memberCars.teamId, teamId))
        .all(),
      db
        .select()
        .from(eventEquipments)
        .where(inArray(eventEquipments.eventId, evIds))
        .all(),
      db
        .select({ id: teamEquipments.id, name: teamEquipments.name })
        .from(teamEquipments)
        .where(eq(teamEquipments.teamId, teamId))
        .all(),
    ]);

  if (carpoolsRaw.length === 0) return [];

  const cpIds = carpoolsRaw.map((c) => c.id);
  const ridersRaw = await db
    .select()
    .from(eventCarpoolRiders)
    .where(inArray(eventCarpoolRiders.carpoolId, cpIds))
    .all();

  const memberNameById = new Map(membersRaw.map((m) => [m.id, m.name || "メンバー"]));
  const playerNameById = new Map(playersRaw.map((p) => [p.id, p.name || "選手"]));
  const carInfoById = new Map(carsRaw.map((c) => [c.id, c]));
  const eqNameById = new Map(eqMasterRaw.map((e) => [e.id, e.name]));

  const myPlayerIds = new Set(
    familyTargets.filter((t) => t.kind === "p").map((t) => t.id)
  );
  const myMemberIds = new Set(
    familyTargets.filter((t) => t.kind === "m").map((t) => t.id)
  );

  const cards: ChatCarpoolEventCard[] = [];

  for (const ev of activeEvents) {
    const evCarpools = carpoolsRaw.filter((cp) => cp.eventId === ev.id);
    if (evCarpools.length === 0) continue;

    const dt = formatJstEventDateTimeLabels(
      new Date(ev.startAt),
      ev.endAt ? new Date(ev.endAt) : null
    );

    const cars: ChatCarpoolCarItem[] = evCarpools.map((cp, idx) => {
      const driverName = memberNameById.get(cp.driverId) || "運転手";
      const carInfo = cp.carId ? carInfoById.get(cp.carId) : null;
      const carLabel = carInfo
        ? `${carInfo.name}${carInfo.color ? `(${carInfo.color})` : ""}`
        : `${driverName}号`;
      const carType = cp.carType || carInfo?.carType || "normal";

      const cpRiders = ridersRaw.filter((r) => r.carpoolId === cp.id);
      const riderNames: string[] = [];
      const matchedNames: string[] = [];

      if (myMemberIds.has(cp.driverId)) {
        matchedNames.push(`${driverName}(運転)`);
      }

      for (const r of cpRiders) {
        if (r.playerId) {
          const pName = playerNameById.get(r.playerId) || "選手";
          riderNames.push(pName);
          if (myPlayerIds.has(r.playerId)) matchedNames.push(pName);
        } else if (r.memberId) {
          const mName = memberNameById.get(r.memberId) || "メンバー";
          riderNames.push(mName);
          if (myMemberIds.has(r.memberId)) matchedNames.push(mName);
        }
      }

      const eqNames = eqAssignRaw
        .filter((ea) => ea.eventId === ev.id && ea.carpoolId === cp.id)
        .map((ea) => eqNameById.get(ea.equipmentId))
        .filter((n): n is string => Boolean(n));

      return {
        carNo: idx + 1,
        driverName,
        carLabel,
        carType,
        riderNames,
        equipmentNames: eqNames,
        hasReturnDiff: Boolean(cp.returnRidersJson && cp.returnRidersJson.trim().length > 2),
        isMyFamilyCar: matchedNames.length > 0,
        myFamilyMatchedNames: matchedNames,
      };
    });

    cards.push({
      eventId: ev.id,
      dateLabel: dt.dateLabel,
      timeLabel: dt.timeLabel,
      title: ev.title,
      location: ev.location || null,
      cars,
    });
  }

  return cards.slice(0, MAX_CAROUSEL_EVENTS);
}

export function buildCarpoolFlexMessage(params: {
  team: ActiveTeamSummary;
  cards: ChatCarpoolEventCard[];
  hasMultipleTeams: boolean;
  carpoolUrl: string;
}): LineFlexMessage {
  const { team, cards, hasMultipleTeams, carpoolUrl } = params;
  if (cards.length === 0) {
    return buildEmptyFeatureFlexMessage({
      eyebrow: "🚗 配車確認",
      title: team.displayName,
      message: "今後の予定で確定済みの配車はまだありません。\n配車管理画面から号車編成を確認・作成できます。",
      accentColor: COLOR_TEAL,
      ctaLabel: "🚗 配車管理を開く",
      ctaUrl: carpoolUrl,
      teamId: team.id,
      hasMultipleTeams,
    });
  }

  const bubbles = cards.map((card) => {
    const myCars = card.cars.filter((c) => c.isMyFamilyCar);
    const bodyItems: Record<string, unknown>[] = [];

    if (myCars.length > 0) {
      const highlightRows: Record<string, unknown>[] = [
        {
          type: "text",
          text: "⭐ あなた・ご家族の乗車号車",
          size: "xxs",
          weight: "bold",
          color: "#0F766E",
        },
      ];
      for (const mc of myCars) {
        const tag =
          mc.carType === "cargo" ? "📦" : mc.carType === "bus" ? "🚌" : "🚗";
        highlightRows.push({
          type: "text",
          text: `${tag} ${mc.carNo}号車 ${mc.driverName}（${mc.carLabel}）\n対象：${mc.myFamilyMatchedNames.join("・")}`,
          size: "xs",
          weight: "bold",
          color: COLOR_TEXT,
          wrap: true,
          margin: "xs",
        });
      }
      bodyItems.push({
        type: "box",
        layout: "vertical",
        backgroundColor: "#F0FDFA",
        borderWidth: "1px",
        borderColor: "#5EEAD4",
        cornerRadius: "8px",
        paddingAll: "10px",
        contents: highlightRows,
      });
    }

    for (const car of card.cars.slice(0, 6)) {
      const tag =
        car.carType === "cargo"
          ? "📦道具車"
          : car.carType === "bus"
            ? "🚌バス"
            : "🚗";
      const lines: Record<string, unknown>[] = [
        {
          type: "text",
          text: `${car.carNo}号車 ${tag} ${car.driverName}（${truncateLabel(car.carLabel, 14)}）`,
          size: "xs",
          weight: "bold",
          color: car.isMyFamilyCar ? "#0F766E" : COLOR_TEXT,
          wrap: true,
        },
        {
          type: "text",
          text: `乗車：${formatNameList(car.riderNames, 10)}`,
          size: "xs",
          color: COLOR_MUTED,
          wrap: true,
          margin: "xs",
        },
      ];
      if (car.equipmentNames.length > 0) {
        lines.push({
          type: "text",
          text: `📦 道具：${formatNameList(car.equipmentNames, 6)}`,
          size: "xxs",
          color: COLOR_AMBER,
          wrap: true,
          margin: "xs",
        });
      }
      if (car.hasReturnDiff) {
        lines.push({
          type: "text",
          text: "※帰り便は乗車変更あり（アプリで確認）",
          size: "xxs",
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
        paddingAll: "8px",
        contents: lines,
      });
    }

    return {
      type: "bubble",
      size: "kilo",
      header: buildDarkHeader({
        eyebrow: `🚗 配車確認 ・ ${card.dateLabel}`,
        title: card.title,
        subtitle: `${card.timeLabel}${card.location ? ` ＠${card.location}` : ""}（全${card.cars.length}台）`,
        accentColor: COLOR_TEAL,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(COLOR_TEAL),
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
        paddingAll: "10px",
        contents: [
          {
            type: "button",
            style: "primary",
            color: COLOR_TEAL,
            height: "sm",
            action: {
              type: "uri",
              label: "🚗 配車・隊列マップを開く",
              uri: carpoolUrl,
            },
          },
        ],
      },
    };
  });

  return {
    type: "flex",
    altText: `【${team.displayName}】配車確認（${cards.length}件）`,
    contents:
      bubbles.length === 1 ? bubbles[0] : { type: "carousel", contents: bubbles },
    quickReply: buildStandardQuickReply({ teamId: team.id, hasMultipleTeams }),
  };
}

export async function loadAndBuildCarpoolMessage(
  ctx: FeatureHandlerContext
): Promise<LineFlexMessage> {
  const cards = await loadUpcomingCarpoolEventCards({
    d1: ctx.env.DB,
    teamId: ctx.team.id,
    familyTargets: ctx.snapshot?.familyTargets || [],
    now: ctx.now,
  });
  return buildCarpoolFlexMessage({
    team: ctx.team,
    cards,
    hasMultipleTeams: ctx.hasMultipleTeams,
    carpoolUrl: buildLiffAppUrl(ctx.env, "/carpool", ctx.team.id),
  });
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 3. ⚾ 試合結果・試合予定
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export interface ChatMatchCardItem {
  id: string;
  isoDate: string;
  dateLabel: string;
  opponent: string;
  status: string;
  matchTypeLabel: string;
  tournamentName: string | null;
  venueName: string | null;
  myScore: number;
  opponentScore: number;
  myInningScores: Array<number | null>;
  opponentInningScores: Array<number | null>;
  currentInning: number;
  isBottom: boolean;
  youtubeUrl: string | null;
  gatherTime: string | null;
  uniform: string | null;
  mealLabel: string | null;
  myRoles: string[];
  detailUrl: string;
}

export function buildMatchesFlexMessage(params: {
  team: ActiveTeamSummary;
  items: ChatMatchCardItem[];
  hasMultipleTeams: boolean;
  matchesListUrl: string;
}): LineFlexMessage {
  const { team, items, hasMultipleTeams, matchesListUrl } = params;
  if (items.length === 0) {
    return buildEmptyFeatureFlexMessage({
      eyebrow: "⚾ 試合結果・予定",
      title: team.displayName,
      message: "登録されている試合はまだありません。\nアプリから試合予定やスコアを登録できます。",
      accentColor: COLOR_PRIMARY,
      ctaLabel: "⚾ 試合一覧を開く",
      ctaUrl: matchesListUrl,
      teamId: team.id,
      hasMultipleTeams,
    });
  }

  const bubbles = items.map((m) => {
    const isLive = m.status === "live";
    const isFinished = m.status === "finished";
    const isRainout = m.status === "rainout";

    let badgeText = "試合予定";
    let accent = COLOR_PRIMARY;
    if (isLive) {
      badgeText = `🔴 LIVE ${m.currentInning}回${m.isBottom ? "裏" : "表"}`;
      accent = COLOR_ABSENT;
    } else if (isFinished) {
      if (m.myScore > m.opponentScore) {
        badgeText = "🔵 WIN";
        accent = COLOR_PRIMARY;
      } else if (m.myScore < m.opponentScore) {
        badgeText = "🔴 LOSE";
        accent = COLOR_ABSENT;
      } else {
        badgeText = "⚪ DRAW";
        accent = COLOR_SLATE_BTN;
      }
    } else if (isRainout) {
      badgeText = "☔ 雨天中止";
      accent = COLOR_SLATE_BTN;
    }

    const bodyItems: Record<string, unknown>[] = [];

    if (isLive || isFinished) {
      const scoreLines: Record<string, unknown>[] = [
        {
          type: "box",
          layout: "horizontal",
          contents: [
            {
              type: "text",
              text: badgeText,
              size: "xs",
              weight: "bold",
              color: accent,
              flex: 2,
            },
            {
              type: "text",
              text: `${m.myScore} - ${m.opponentScore}`,
              size: "xl",
              weight: "bold",
              color: COLOR_TEXT,
              align: "end",
              flex: 3,
            },
          ],
        },
      ];

      const maxInn = Math.max(
        m.myInningScores.length,
        m.opponentInningScores.length
      );
      if (maxInn > 0) {
        const myRow = m.myInningScores
          .slice(0, 7)
          .map((v) => (v === null ? "-" : String(v)))
          .join(" ");
        const oppRow = m.opponentInningScores
          .slice(0, 7)
          .map((v) => (v === null ? "-" : String(v)))
          .join(" ");
        scoreLines.push({
          type: "text",
          text: `自：${myRow} ｜ 計 ${m.myScore}\n相：${oppRow} ｜ 計 ${m.opponentScore}`,
          size: "xs",
          color: COLOR_MUTED,
          wrap: true,
          margin: "sm",
        });
      }

      bodyItems.push({
        type: "box",
        layout: "vertical",
        backgroundColor: COLOR_SURFACE,
        cornerRadius: "8px",
        paddingAll: "10px",
        contents: scoreLines,
      });
    } else {
      const infoLines: string[] = [];
      if (m.gatherTime) infoLines.push(`🕒 集合：${m.gatherTime}`);
      if (m.uniform) infoLines.push(`👕 服装：${m.uniform}`);
      if (m.mealLabel) infoLines.push(`🍙 昼食：${m.mealLabel}`);
      if (infoLines.length === 0) {
        infoLines.push("詳細・しおりは下のボタンから確認できます。");
      }
      bodyItems.push({
        type: "box",
        layout: "vertical",
        backgroundColor: COLOR_SURFACE,
        cornerRadius: "8px",
        paddingAll: "10px",
        contents: [
          {
            type: "text",
            text: infoLines.join("\n"),
            size: "xs",
            color: COLOR_TEXT,
            wrap: true,
          },
        ],
      });
    }

    if (m.myRoles.length > 0) {
      bodyItems.push({
        type: "box",
        layout: "vertical",
        backgroundColor: "#FEF3C7",
        cornerRadius: "8px",
        paddingAll: "8px",
        contents: [
          {
            type: "text",
            text: `⭐ あなたの担当：${m.myRoles.join(" / ")}`,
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
          type: "uri",
          label: isFinished ? "📊 試合詳細・スコアを見る" : "📋 試合しおりを開く",
          uri: m.detailUrl,
        },
      },
    ];

    const validYt = sanitizeHttpsUri(m.youtubeUrl);
    if (validYt) {
      footerButtons.push({
        type: "button",
        style: "primary",
        color: COLOR_YOUTUBE_RED,
        height: "sm",
        action: {
          type: "uri",
          label: "▶ YouTube試合動画を見る",
          uri: validYt,
        },
      });
    }

    const subtitleParts: string[] = [];
    if (m.tournamentName) subtitleParts.push(`🏆 ${m.tournamentName}`);
    if (m.venueName) subtitleParts.push(`🏟️ ${m.venueName}`);

    return {
      type: "bubble",
      size: "kilo",
      header: buildDarkHeader({
        eyebrow: `${m.dateLabel} ・ ${m.matchTypeLabel}`,
        title: `vs ${m.opponent}`,
        subtitle: subtitleParts.join("  ") || team.displayName,
        accentColor: accent,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(accent),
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
    };
  });

  return {
    type: "flex",
    altText: `【${team.displayName}】試合結果・試合予定（${items.length}件）`,
    contents:
      bubbles.length === 1 ? bubbles[0] : { type: "carousel", contents: bubbles },
    quickReply: buildStandardQuickReply({ teamId: team.id, hasMultipleTeams }),
  };
}

export async function loadAndBuildMatchesMessage(
  ctx: FeatureHandlerContext
): Promise<LineFlexMessage> {
  const db = drizzle(ctx.env.DB, { schema });
  const todayIso = resolveJstClockParts(ctx.now).isoDate;
  const identityNames = resolveUserMatchIdentityNames(
    ctx.snapshot?.familyTargets || []
  );

  const rows = await db
    .select({
      id: matches.id,
      opponent: matches.opponent,
      date: matches.date,
      matchType: matches.matchType,
      status: matches.status,
      myScore: matches.myScore,
      opponentScore: matches.opponentScore,
      myInningScores: matches.myInningScores,
      opponentInningScores: matches.opponentInningScores,
      currentInning: matches.currentInning,
      isBottom: matches.isBottom,
      youtubeUrl: matches.youtubeUrl,
      matchDayOps: matches.matchDayOps,
      venueName: venues.name,
      tournamentName: tournaments.name,
    })
    .from(matches)
    .leftJoin(venues, eq(matches.venueId, venues.id))
    .leftJoin(tournaments, eq(matches.tournamentId, tournaments.id))
    .where(eq(matches.teamId, ctx.team.id))
    .orderBy(desc(matches.date))
    .limit(25)
    .all();

  const liveList = rows.filter((r) => r.status === "live");
  const upcomingList = rows
    .filter(
      (r) =>
        r.status === "scheduled" && normalizeMatchIsoDate(r.date) >= todayIso
    )
    .sort((a, b) =>
      normalizeMatchIsoDate(a.date).localeCompare(normalizeMatchIsoDate(b.date))
    );
  const finishedList = rows
    .filter((r) => r.status === "finished")
    .sort((a, b) =>
      normalizeMatchIsoDate(b.date).localeCompare(normalizeMatchIsoDate(a.date))
    );

  // LIVE最優先 → 今後の予定最大2件 → 直近の試合結果で合計最大5件
  const picked = [
    ...liveList.slice(0, 2),
    ...upcomingList.slice(0, 2),
    ...finishedList.slice(0, 5),
  ];
  const deduped: typeof rows = [];
  const seen = new Set<string>();
  for (const r of picked) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    deduped.push(r);
    if (deduped.length >= MAX_CAROUSEL_EVENTS) break;
  }

  const items: ChatMatchCardItem[] = deduped.map((r) => {
    const isoDate = normalizeMatchIsoDate(r.date);
    const ops = parseMatchDayOpsJson(r.matchDayOps);
    const myRoles = findMyAssignedStaffRoles(ops, identityNames).map(
      (sr) => sr.roleLabel
    );
    const baseMealLabel = resolveEffectiveMealLabel(ops, null);
    const mealLabel =
      baseMealLabel && ops.mealNote?.trim()
        ? `${baseMealLabel}（${ops.mealNote.trim()}）`
        : baseMealLabel || ops.mealNote?.trim() || null;
    const matchTypeLabel =
      r.matchType === "official"
        ? "公式戦"
        : r.matchType === "exchange"
          ? "交流戦"
          : "練習試合";

    return {
      id: r.id,
      isoDate,
      dateLabel: formatShortDateJa(isoDate),
      opponent: r.opponent,
      status: r.status,
      matchTypeLabel,
      tournamentName: r.tournamentName || null,
      venueName: r.venueName || null,
      myScore: r.myScore,
      opponentScore: r.opponentScore,
      myInningScores: parseInningScoreArray(r.myInningScores),
      opponentInningScores: parseInningScoreArray(r.opponentInningScores),
      currentInning: r.currentInning,
      isBottom: Boolean(r.isBottom),
      youtubeUrl: r.youtubeUrl || null,
      gatherTime: ops.gatherTime?.trim() || null,
      uniform: ops.uniform?.trim() || null,
      mealLabel,
      myRoles,
      detailUrl: buildLiffAppUrl(ctx.env, "/matches", ctx.team.id, { id: r.id }),
    };
  });

  return buildMatchesFlexMessage({
    team: ctx.team,
    items,
    hasMultipleTeams: ctx.hasMultipleTeams,
    matchesListUrl: buildLiffAppUrl(ctx.env, "/matches", ctx.team.id),
  });
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 4. 🧢 当番・役割担当確認
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export interface ChatDutyCardItem {
  dateLabel: string;
  title: string;
  subtitle: string | null;
  dutyGroup: string | null;
  myRoles: string[];
  roleLines: string[];
  detailUrl: string;
}

export function buildDutyFlexMessage(params: {
  team: ActiveTeamSummary;
  items: ChatDutyCardItem[];
  hasMultipleTeams: boolean;
  scheduleUrl: string;
}): LineFlexMessage {
  const { team, items, hasMultipleTeams, scheduleUrl } = params;
  if (items.length === 0) {
    return buildEmptyFeatureFlexMessage({
      eyebrow: "🧢 当番・役割担当",
      title: team.displayName,
      message: "今後の予定・試合で設定されている当番班や試合運営役割はまだありません。",
      accentColor: COLOR_AMBER,
      ctaLabel: "📅 スケジュールを開く",
      ctaUrl: scheduleUrl,
      teamId: team.id,
      hasMultipleTeams,
    });
  }

  const bubbles = items.map((item) => {
    const bodyItems: Record<string, unknown>[] = [];
    if (item.myRoles.length > 0) {
      bodyItems.push({
        type: "box",
        layout: "vertical",
        backgroundColor: "#FEF3C7",
        borderWidth: "1px",
        borderColor: "#FCD34D",
        cornerRadius: "8px",
        paddingAll: "10px",
        contents: [
          {
            type: "text",
            text: `⭐ あなたの担当：${item.myRoles.join(" / ")}`,
            size: "xs",
            weight: "bold",
            color: "#92400E",
            wrap: true,
          },
        ],
      });
    }

    if (item.dutyGroup) {
      bodyItems.push({
        type: "box",
        layout: "vertical",
        backgroundColor: COLOR_SURFACE,
        cornerRadius: "8px",
        paddingAll: "10px",
        contents: [
          {
            type: "text",
            text: `📋 当番班：${item.dutyGroup}`,
            size: "xs",
            weight: "bold",
            color: COLOR_TEXT,
            wrap: true,
          },
        ],
      });
    }

    if (item.roleLines.length > 0) {
      bodyItems.push({
        type: "box",
        layout: "vertical",
        backgroundColor: COLOR_SURFACE,
        cornerRadius: "8px",
        paddingAll: "10px",
        spacing: "xs",
        contents: [
          {
            type: "text",
            text: "🧢 試合当日の役割分担",
            size: "xxs",
            weight: "bold",
            color: COLOR_MUTED,
          },
          {
            type: "text",
            text: item.roleLines.join("\n"),
            size: "xs",
            color: COLOR_TEXT,
            wrap: true,
          },
        ],
      });
    }

    return {
      type: "bubble",
      size: "kilo",
      header: buildDarkHeader({
        eyebrow: `🧢 当番・役割 ・ ${item.dateLabel}`,
        title: item.title,
        subtitle: item.subtitle || team.displayName,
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
            contents: bodyItems,
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          {
            type: "button",
            style: "primary",
            color: COLOR_PRIMARY,
            height: "sm",
            action: {
              type: "uri",
              label: "📋 詳細を開く",
              uri: item.detailUrl,
            },
          },
        ],
      },
    };
  });

  return {
    type: "flex",
    altText: `【${team.displayName}】当番・役割担当（${items.length}件）`,
    contents:
      bubbles.length === 1 ? bubbles[0] : { type: "carousel", contents: bubbles },
    quickReply: buildStandardQuickReply({ teamId: team.id, hasMultipleTeams }),
  };
}

export async function loadAndBuildDutyMessage(
  ctx: FeatureHandlerContext
): Promise<LineFlexMessage> {
  const db = drizzle(ctx.env.DB, { schema });
  const todayIso = resolveJstClockParts(ctx.now).isoDate;
  const identityNames = resolveUserMatchIdentityNames(
    ctx.snapshot?.familyTargets || []
  );
  const scheduleUrl = buildLiffAppUrl(ctx.env, "/schedule", ctx.team.id);

  const upcomingMatches = await db
    .select({
      id: matches.id,
      opponent: matches.opponent,
      date: matches.date,
      status: matches.status,
      matchDayOps: matches.matchDayOps,
      venueName: venues.name,
    })
    .from(matches)
    .leftJoin(venues, eq(matches.venueId, venues.id))
    .where(eq(matches.teamId, ctx.team.id))
    .all();

  const items: ChatDutyCardItem[] = [];

  // 1. 今後の試合の役割担当
  const scheduledMatches = upcomingMatches
    .filter(
      (m) =>
        (m.status === "scheduled" || m.status === "live") &&
        normalizeMatchIsoDate(m.date) >= todayIso
    )
    .sort((a, b) =>
      normalizeMatchIsoDate(a.date).localeCompare(normalizeMatchIsoDate(b.date))
    );

  const coveredDates = new Set<string>();

  for (const m of scheduledMatches) {
    const isoDate = normalizeMatchIsoDate(m.date);
    const ops = parseMatchDayOpsJson(m.matchDayOps);
    const filled = getFilledStaffRoles(ops);
    const sameDayEv = (ctx.snapshot?.events || []).find(
      (e) => e.isoDate === isoDate
    );
    const dutyGroup =
      sameDayEv?.dutyGroup && sameDayEv.dutyGroup !== "なし"
        ? sameDayEv.dutyGroup
        : null;

    if (filled.length === 0 && !dutyGroup) continue;

    coveredDates.add(isoDate);
    const myRoles = findMyAssignedStaffRoles(ops, identityNames).map(
      (r) => r.roleLabel
    );
    const roleLines = filled.map(
      (r) => `・${r.roleLabel}：${r.assignees.join("・")}`
    );

    items.push({
      dateLabel: formatShortDateJa(isoDate),
      title: `vs ${m.opponent}`,
      subtitle: m.venueName ? `🏟️ ${m.venueName}` : null,
      dutyGroup,
      myRoles,
      roleLines,
      detailUrl: buildLiffAppUrl(ctx.env, "/matches", ctx.team.id, { id: m.id }),
    });
  }

  // 2. 試合以外の予定で当番班が設定されているもの
  for (const ev of ctx.snapshot?.events || []) {
    if (coveredDates.has(ev.isoDate)) continue;
    if (!ev.dutyGroup || ev.dutyGroup === "なし") continue;
    items.push({
      dateLabel: ev.dateLabel,
      title: ev.title,
      subtitle: `${ev.timeLabel}${ev.location ? ` ＠${ev.location}` : ""}`,
      dutyGroup: ev.dutyGroup,
      myRoles: [],
      roleLines: [],
      detailUrl: scheduleUrl,
    });
  }

  return buildDutyFlexMessage({
    team: ctx.team,
    items: items.slice(0, MAX_CAROUSEL_EVENTS),
    hasMultipleTeams: ctx.hasMultipleTeams,
    scheduleUrl,
  });
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 1. 🎒 今週末まとめ（当日しおり一発確認）
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export interface ChatWeekendBriefCard {
  event: DirectChatEventSummary;
  myCarText: string | null;
  matchLine: string | null;
  myRoles: string[];
  guideLines: string[];
  venueRuleLines: string[];
  mapUrl: string | null;
}

function addDaysToIsoDate(isoDate: string, deltaDays: number): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  const dt = new Date(
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays)
  );
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${d}`;
}

/**
 * 「今週末まとめ」の対象日付範囲（JST基準）を算出する。
 * - 通常（今週末・週末・まとめ・リッチメニュー等）：今日 〜 今週日曜日（翌週月曜以降は完全に除外）
 * - 「今日」「本日」明示時：本日のみ
 * - 「明日」明示時：明日のみ
 */
export function resolveThisWeekBriefDateWindowJst(
  now: Date,
  rawText?: string
): {
  startIso: string;
  endIso: string;
  windowLabel: string;
} {
  const clock = resolveJstClockParts(now);
  const normalized = (rawText || "").normalize("NFKC").trim();

  if (/(今日|本日)/.test(normalized) && !/週末/.test(normalized)) {
    return {
      startIso: clock.isoDate,
      endIso: clock.isoDate,
      windowLabel: `本日 ${formatShortDateJa(clock.isoDate)}`,
    };
  }

  if (/明日/.test(normalized) && !/週末/.test(normalized)) {
    const tomorrowIso = addDaysToIsoDate(clock.isoDate, 1);
    return {
      startIso: tomorrowIso,
      endIso: tomorrowIso,
      windowLabel: `明日 ${formatShortDateJa(tomorrowIso)}`,
    };
  }

  const daysUntilSunday = clock.dayOfWeek === 0 ? 0 : 7 - clock.dayOfWeek;
  const endIso = addDaysToIsoDate(clock.isoDate, daysUntilSunday);
  const windowLabel =
    daysUntilSunday === 0
      ? `今週（${formatShortDateJa(endIso)}）`
      : `今週（〜${formatShortDateJa(endIso)}）`;

  return {
    startIso: clock.isoDate,
    endIso,
    windowLabel,
  };
}

export function buildWeekendSummaryFlexMessage(params: {
  team: ActiveTeamSummary;
  cards: ChatWeekendBriefCard[];
  hasMultipleTeams: boolean;
  scheduleUrl: string;
  windowLabel?: string;
}): LineFlexMessage {
  const { team, cards, hasMultipleTeams, scheduleUrl, windowLabel } = params;
  const resolvedWindowLabel = windowLabel || "今週";

  if (cards.length === 0) {
    return {
      type: "flex",
      altText: `【${team.displayName}】${resolvedWindowLabel}の登録予定はありません`,
      contents: {
        type: "bubble",
        header: buildDarkHeader({
          eyebrow: "🎒 今週末まとめ",
          title: team.displayName,
          subtitle: `対象：${resolvedWindowLabel}`,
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
              contents: [
                {
                  type: "text",
                  text: `${resolvedWindowLabel}に登録されている予定はありません。\n来週以降の予定や出欠確認は下のボタンから見られます。`,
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
          spacing: "xs",
          paddingAll: "10px",
          contents: [
            {
              type: "button",
              style: "primary",
              color: COLOR_PRIMARY,
              height: "sm",
              action: {
                type: "postback",
                label: "📅 来週以降の予定・出欠を見る",
                data: encodeChatPostback({ action: "events", teamId: team.id }),
                displayText: "来週以降の予定・出欠を見る",
              },
            },
            {
              type: "button",
              style: "secondary",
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
      quickReply: buildStandardQuickReply({
        teamId: team.id,
        hasMultipleTeams,
      }),
    };
  }

  const bubbles = cards.map((c) => {
    const ev = c.event;
    const bodyItems: Record<string, unknown>[] = [];

    // 自分・家族の出欠
    if (ev.familyStatuses.length > 0) {
      const famRows: Record<string, unknown>[] = ev.familyStatuses
        .slice(0, 4)
        .map((fs) => {
          const icon = ATTENDANCE_GROUP_META[fs.target.groupKey]?.icon || "👤";
          return {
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
                color: resolveAttendanceStatusTextColor(fs.status),
                align: "end",
                flex: 2,
              },
            ],
          };
        });
      bodyItems.push({
        type: "box",
        layout: "vertical",
        backgroundColor: "#F8FAFC",
        borderWidth: "1px",
        borderColor: COLOR_BORDER,
        cornerRadius: "8px",
        paddingAll: "10px",
        contents: [
          {
            type: "text",
            text: "📋 出欠状況（あなた・ご家族）",
            size: "xxs",
            weight: "bold",
            color: COLOR_MUTED,
          },
          ...famRows,
        ],
      });
    }

    // 乗る号車 & 自分の担当
    const personalHighlights: string[] = [];
    if (c.myCarText) personalHighlights.push(`🚗 配車：${c.myCarText}`);
    if (c.myRoles.length > 0) {
      personalHighlights.push(`⭐ あなたの担当：${c.myRoles.join(" / ")}`);
    }
    if (ev.dutyGroup && ev.dutyGroup !== "なし") {
      personalHighlights.push(`🧢 当番班：${ev.dutyGroup}`);
    }
    if (personalHighlights.length > 0) {
      bodyItems.push({
        type: "box",
        layout: "vertical",
        backgroundColor: "#F0FDFA",
        borderWidth: "1px",
        borderColor: "#5EEAD4",
        cornerRadius: "8px",
        paddingAll: "10px",
        contents: [
          {
            type: "text",
            text: personalHighlights.join("\n"),
            size: "xs",
            weight: "bold",
            color: COLOR_TEXT,
            wrap: true,
          },
        ],
      });
    }

    // 当日しおり・持ち物・球場規定
    const opsLines: string[] = [];
    if (c.matchLine) opsLines.push(`⚾ 試合：${c.matchLine}`);
    const mealParts: string[] = [];
    if (ev.needsLunch) mealParts.push("🍙弁当あり");
    if (ev.needsSnack) mealParts.push("🍌補食あり");
    if (mealParts.length > 0) opsLines.push(mealParts.join(" / "));
    opsLines.push(...c.guideLines);
    opsLines.push(...c.venueRuleLines);
    if (ev.importantNotice?.trim()) {
      opsLines.push(`⚠️ 特記：${truncateLabel(ev.importantNotice.trim(), 60)}`);
    }
    if (opsLines.length > 0) {
      bodyItems.push({
        type: "box",
        layout: "vertical",
        backgroundColor: COLOR_SURFACE,
        cornerRadius: "8px",
        paddingAll: "10px",
        contents: [
          {
            type: "text",
            text: opsLines.join("\n"),
            size: "xs",
            color: COLOR_TEXT,
            wrap: true,
          },
        ],
      });
    }

    const footerButtons: Record<string, unknown>[] = [];
    if (ev.familyStatuses.length > 0) {
      footerButtons.push({
        type: "button",
        style: "primary",
        color: COLOR_LINE_GREEN,
        height: "sm",
        action: {
          type: "postback",
          label: "📝 出欠を回答・変更",
          data: encodeChatPostback({
            action: "pick",
            teamId: team.id,
            eventId: ev.id,
          }),
          displayText: `${ev.dateLabel} 出欠回答`,
        },
      });
    }
    if (c.mapUrl) {
      footerButtons.push({
        type: "button",
        style: "primary",
        color: COLOR_GOOGLE_BLUE,
        height: "sm",
        action: {
          type: "uri",
          label: "🗺️ Googleマップで開く",
          uri: c.mapUrl,
        },
      });
    }
    footerButtons.push({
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
        displayText: `${ev.dateLabel} みんなの回答`,
      },
    });

    return {
      type: "bubble",
      size: "kilo",
      header: buildDarkHeader({
        eyebrow: `🎒 当日まとめ ・ ${ev.dateLabel}`,
        title: ev.title,
        subtitle: `🕒 ${ev.timeLabel}${ev.location ? `  📍 ${ev.location}` : ""}`,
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
    };
  });

  return {
    type: "flex",
    altText: `【${team.displayName}】${resolvedWindowLabel}まとめ（${cards.length}件）`,
    contents:
      bubbles.length === 1 ? bubbles[0] : { type: "carousel", contents: bubbles },
    quickReply: buildStandardQuickReply({ teamId: team.id, hasMultipleTeams }),
  };
}

export async function loadAndBuildWeekendSummaryMessage(
  ctx: FeatureHandlerContext
): Promise<LineFlexMessage> {
  const scheduleUrl = buildLiffAppUrl(ctx.env, "/schedule", ctx.team.id);
  const weekWindow = resolveThisWeekBriefDateWindowJst(ctx.now, ctx.rawText);
  const upcomingEvents = (ctx.snapshot?.events || [])
    .filter(
      (ev) =>
        ev.isoDate >= weekWindow.startIso && ev.isoDate <= weekWindow.endIso
    )
    .slice(0, MAX_CAROUSEL_EVENTS);
  if (upcomingEvents.length === 0) {
    return buildWeekendSummaryFlexMessage({
      team: ctx.team,
      cards: [],
      hasMultipleTeams: ctx.hasMultipleTeams,
      scheduleUrl,
      windowLabel: weekWindow.windowLabel,
    });
  }

  const db = drizzle(ctx.env.DB, { schema });
  const familyTargets = ctx.snapshot?.familyTargets || [];
  const identityNames = resolveUserMatchIdentityNames(familyTargets);

  const [carpoolCards, teamMatches, teamVenues] = await Promise.all([
    loadUpcomingCarpoolEventCards({
      d1: ctx.env.DB,
      teamId: ctx.team.id,
      familyTargets,
      now: ctx.now,
      eventIdsOverride: upcomingEvents.map((e) => e.id),
    }),
    db
      .select({
        id: matches.id,
        opponent: matches.opponent,
        date: matches.date,
        status: matches.status,
        matchDayOps: matches.matchDayOps,
        venueId: matches.venueId,
      })
      .from(matches)
      .where(eq(matches.teamId, ctx.team.id))
      .all(),
    db
      .select()
      .from(venues)
      .where(
        ctx.team.organizationId
          ? or(
              eq(venues.teamId, ctx.team.id),
              eq(venues.organizationId, ctx.team.organizationId)
            )
          : eq(venues.teamId, ctx.team.id)
      )
      .all(),
  ]);

  const carpoolByEventId = new Map(carpoolCards.map((c) => [c.eventId, c]));
  const venueById = new Map(teamVenues.map((v) => [v.id, v]));

  const cards: ChatWeekendBriefCard[] = upcomingEvents.map((ev) => {
    const cp = carpoolByEventId.get(ev.id);
    const myCars = cp ? cp.cars.filter((c) => c.isMyFamilyCar) : [];
    const myCarText =
      myCars.length > 0
        ? myCars
            .map(
              (mc) =>
                `${mc.carNo}号車 ${mc.driverName}(${mc.myFamilyMatchedNames.join("・")})`
            )
            .join(" / ")
        : cp && cp.cars.length > 0
          ? `全${cp.cars.length}台編成済み`
          : null;

    const sameDayMatch = teamMatches.find(
      (m) =>
        m.status !== "rainout" && normalizeMatchIsoDate(m.date) === ev.isoDate
    );
    const ops = sameDayMatch ? parseMatchDayOpsJson(sameDayMatch.matchDayOps) : null;
    const myRoles = ops
      ? findMyAssignedStaffRoles(ops, identityNames).map((r) => r.roleLabel)
      : [];

    const guideLines: string[] = [];
    if (ops?.gatherTime?.trim()) guideLines.push(`🕒 集合：${ops.gatherTime.trim()}`);
    if (ops?.uniform?.trim()) guideLines.push(`👕 服装：${ops.uniform.trim()}`);
    if (ops?.belongingsNote?.trim()) {
      guideLines.push(`🎒 持物：${truncateLabel(ops.belongingsNote.trim(), 40)}`);
    }

    const matchedVenue =
      (sameDayMatch?.venueId ? venueById.get(sameDayMatch.venueId) : null) ||
      (ev.location
        ? teamVenues.find(
            (v) =>
              v.name === ev.location ||
              (ev.location && v.name && ev.location.includes(v.name)) ||
              (v.shortName && ev.location && ev.location.includes(v.shortName))
          ) || null
        : null);

    const venueRuleLines = matchedVenue
      ? buildVenueConditionSummary(matchedVenue)
      : [];
    const mapUrl =
      sanitizeHttpsUri(matchedVenue?.mapUrl) ||
      (matchedVenue?.address
        ? buildGoogleMapsSearchUrl(matchedVenue.address)
        : ev.location
          ? buildGoogleMapsSearchUrl(ev.location)
          : null);

    return {
      event: ev,
      myCarText,
      matchLine: sameDayMatch ? `vs ${sameDayMatch.opponent}` : null,
      myRoles,
      guideLines,
      venueRuleLines,
      mapUrl,
    };
  });

  return buildWeekendSummaryFlexMessage({
    team: ctx.team,
    cards,
    hasMultipleTeams: ctx.hasMultipleTeams,
    scheduleUrl,
    windowLabel: weekWindow.windowLabel,
  });
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 5. 📢 お知らせ・未読連絡 ＋ 1タップ既読
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

async function loadTeamNoticesForChat(params: {
  d1: D1Database;
  teamId: string;
  candidateUserIds: string[];
  now: Date;
}): Promise<{
  items: NoticeDetailItem[];
  myRecipientKey: string | null;
  myDisplayName: string;
}> {
  const { d1, teamId, candidateUserIds, now } = params;
  const db = drizzle(d1, { schema });
  const todayKey = resolveJstClockParts(now).isoDate;

  const [teamRow, noticeRows, readRows, memberRows, playerRows, relationRows, periodsByPlayer] =
    await Promise.all([
      db
        .select({ rolePermissionsJson: teams.rolePermissionsJson })
        .from(teams)
        .where(eq(teams.id, teamId))
        .get(),
      db
        .select()
        .from(teamNotices)
        .where(eq(teamNotices.teamId, teamId))
        .orderBy(desc(teamNotices.isPinned), desc(teamNotices.createdAt))
        .limit(15)
        .all(),
      db
        .select()
        .from(teamNoticeReads)
        .where(eq(teamNoticeReads.teamId, teamId))
        .all(),
      db
        .select({
          id: teamMembers.id,
          userId: teamMembers.userId,
          name: teamMembers.name,
          nameKana: teamMembers.nameKana,
          memberType: teamMembers.memberType,
          role: teamMembers.role,
          subRoles: teamMembers.subRoles,
          status: teamMembers.status,
        })
        .from(teamMembers)
        .where(eq(teamMembers.teamId, teamId))
        .all(),
      db
        .select({
          id: players.id,
          name: players.name,
          nameKana: players.nameKana,
          uniformNumber: players.uniformNumber,
          userId: players.userId,
          isActive: players.isActive,
          conditionStatus: players.conditionStatus,
        })
        .from(players)
        .where(eq(players.teamId, teamId))
        .all(),
      db
        .select({
          parentId: parentChildRelations.parentId,
          childId: parentChildRelations.childId,
        })
        .from(parentChildRelations)
        .where(eq(parentChildRelations.teamId, teamId))
        .all(),
      loadTeamPlayerConditionPeriodsMap(d1, teamId),
    ]);

  const enrichedPlayers: NoticeRosterPlayerInput[] = playerRows.map((p) => ({
    ...p,
    conditionPeriods: periodsByPlayer.get(p.id) || [],
  }));

  const roleDefinitions = parseTeamRoleDefinitions(
    teamRow?.rolePermissionsJson,
    null
  );

  const roster = buildTeamNoticeRecipients({
    teamMembers: memberRows,
    players: enrichedPlayers,
    relations: relationRows,
    candidateUserIds,
    callerPrimaryUserId: candidateUserIds[0],
    todayKey,
    roleDefinitions,
  });

  const items = buildNoticeDetailItemsFromRaw({
    noticeRows,
    readRows,
    recipients: roster.recipients,
    myRecipientKey: roster.myRecipientKey,
    candidateUserIds,
    todayKey,
  });

  return {
    items,
    myRecipientKey: roster.myRecipientKey,
    myDisplayName: roster.myDisplayName,
  };
}

export function buildNoticesFlexMessage(params: {
  team: ActiveTeamSummary;
  items: NoticeDetailItem[];
  hasMultipleTeams: boolean;
  noticesUrl: string;
}): LineFlexMessage {
  const { team, items, hasMultipleTeams, noticesUrl } = params;
  // 未確認を優先して先頭に表示（最大5件）
  const sorted = [...items].sort((a, b) => {
    const aUnread = a.requireAck && a.isMyTarget && !a.myConfirmed ? 1 : 0;
    const bUnread = b.requireAck && b.isMyTarget && !b.myConfirmed ? 1 : 0;
    if (aUnread !== bUnread) return bUnread - aUnread;
    if (a.isEffectivelyPinned !== b.isEffectivelyPinned) {
      return a.isEffectivelyPinned ? -1 : 1;
    }
    return b.createdAtSec - a.createdAtSec;
  });

  const picked = sorted.slice(0, MAX_CAROUSEL_EVENTS);
  if (picked.length === 0) {
    return buildEmptyFeatureFlexMessage({
      eyebrow: "📢 お知らせ・連絡板",
      title: team.displayName,
      message: "現在投稿されているお知らせはありません。",
      accentColor: COLOR_PRIMARY,
      ctaLabel: "📢 お知らせ掲示板を開く",
      ctaUrl: noticesUrl,
      teamId: team.id,
      hasMultipleTeams,
    });
  }

  const bubbles = picked.map((n) => {
    const needsMyAck = n.requireAck && n.isMyTarget && !n.myConfirmed;
    const accent =
      n.category === "urgent"
        ? COLOR_ABSENT
        : needsMyAck
          ? COLOR_AMBER
          : COLOR_PRIMARY;

    const statusLine = n.requireAck
      ? n.myConfirmed
        ? `✅ 確認済み（全体 ${n.confirmedCount}/${n.targetCount}名）`
        : n.isMyTarget
          ? `🔴 未確認です（全体 ${n.confirmedCount}/${n.targetCount}名）`
          : `確認状況：${n.confirmedCount}/${n.targetCount}名`
      : "お知らせ連絡";

    const footerButtons: Record<string, unknown>[] = [];
    if (needsMyAck) {
      footerButtons.push({
        type: "button",
        style: "primary",
        color: COLOR_LINE_GREEN,
        height: "sm",
        action: {
          type: "postback",
          label: "✅ 確認しました（既読）",
          data: encodeChatPostback({
            action: "notice_ack",
            teamId: team.id,
            noticeId: n.id,
          }),
          displayText: `「${truncateLabel(n.title, 18)}」を確認しました`,
        },
      });
    }
    footerButtons.push({
      type: "button",
      style: "secondary",
      height: "sm",
      action: {
        type: "uri",
        label: "📢 全文・添付資料を開く",
        uri: noticesUrl,
      },
    });

    return {
      type: "bubble",
      size: "kilo",
      header: buildDarkHeader({
        eyebrow: `${n.categoryIcon} ${n.categoryShortLabel}${n.isEffectivelyPinned ? " 📌重要" : ""}`,
        title: n.title,
        subtitle: `${n.createdAtLabel}${n.createdByName ? ` ・ ${n.createdByName}` : ""}`,
        accentColor: accent,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(accent),
          {
            type: "box",
            layout: "vertical",
            paddingAll: "12px",
            spacing: "sm",
            contents: [
              {
                type: "text",
                text: truncateLabel(n.content, 160),
                size: "xs",
                color: COLOR_TEXT,
                wrap: true,
              },
              {
                type: "box",
                layout: "vertical",
                backgroundColor: needsMyAck ? "#FEF3C7" : COLOR_SURFACE,
                cornerRadius: "8px",
                paddingAll: "8px",
                contents: [
                  {
                    type: "text",
                    text: statusLine,
                    size: "xs",
                    weight: "bold",
                    color: needsMyAck
                      ? "#92400E"
                      : n.myConfirmed
                        ? "#047857"
                        : COLOR_MUTED,
                    wrap: true,
                  },
                ],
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
        contents: footerButtons,
      },
    };
  });

  return {
    type: "flex",
    altText: `【${team.displayName}】お知らせ・未読連絡（${picked.length}件）`,
    contents:
      bubbles.length === 1 ? bubbles[0] : { type: "carousel", contents: bubbles },
    quickReply: buildStandardQuickReply({ teamId: team.id, hasMultipleTeams }),
  };
}

export async function loadAndBuildNoticesMessage(
  ctx: FeatureHandlerContext
): Promise<LineFlexMessage> {
  const { items } = await loadTeamNoticesForChat({
    d1: ctx.env.DB,
    teamId: ctx.team.id,
    candidateUserIds: ctx.candidateUserIds,
    now: ctx.now,
  });
  return buildNoticesFlexMessage({
    team: ctx.team,
    items,
    hasMultipleTeams: ctx.hasMultipleTeams,
    noticesUrl: buildLiffAppUrl(ctx.env, "/notices", ctx.team.id),
  });
}

export async function acknowledgeNoticeAndBuildReply(
  ctx: FeatureHandlerContext,
  noticeId: string
): Promise<LineFlexMessage> {
  const db = drizzle(ctx.env.DB, { schema });
  const noticesUrl = buildLiffAppUrl(ctx.env, "/notices", ctx.team.id);
  const { items, myRecipientKey, myDisplayName } = await loadTeamNoticesForChat({
    d1: ctx.env.DB,
    teamId: ctx.team.id,
    candidateUserIds: ctx.candidateUserIds,
    now: ctx.now,
  });

  const targetNotice = items.find((n) => n.id === noticeId);
  if (!targetNotice || !myRecipientKey) {
    return buildEmptyFeatureFlexMessage({
      eyebrow: "📢 お知らせ確認",
      title: ctx.team.displayName,
      message: "対象のお知らせが見つかりませんでした。掲示板から最新状況をご確認ください。",
      accentColor: COLOR_SLATE_BTN,
      ctaLabel: "📢 お知らせ掲示板を開く",
      ctaUrl: noticesUrl,
      teamId: ctx.team.id,
      hasMultipleTeams: ctx.hasMultipleTeams,
    });
  }

  await db
    .insert(teamNoticeReads)
    .values({
      id: `ntcr_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
      noticeId: targetNotice.id,
      teamId: ctx.team.id,
      memberId: myRecipientKey,
      userId: ctx.validDbUserId || ctx.candidateUserIds[0] || null,
      readerName: (myDisplayName || "メンバー").slice(0, 60),
      confirmedAt: ctx.now,
    })
    .onConflictDoNothing();

  const remainingUnread = items.filter(
    (n) =>
      n.id !== targetNotice.id &&
      n.requireAck &&
      n.isMyTarget &&
      !n.myConfirmed
  ).length;

  return {
    type: "flex",
    altText: `✅ 「${targetNotice.title}」を確認済みにしました`,
    contents: {
      type: "bubble",
      header: buildDarkHeader({
        eyebrow: "✅ 確認スタンプを登録しました",
        title: targetNotice.title,
        subtitle: ctx.team.displayName,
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
                text:
                  remainingUnread > 0
                    ? `ほかに未確認のお知らせが ${remainingUnread}件 あります。`
                    : "未確認のお知らせはすべて確認済みです！",
                size: "sm",
                weight: "bold",
                color: remainingUnread > 0 ? COLOR_AMBER : "#047857",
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
        contents: [
          ...(remainingUnread > 0
            ? [
                {
                  type: "button",
                  style: "primary",
                  color: COLOR_PRIMARY,
                  height: "sm",
                  action: {
                    type: "postback",
                    label: `📢 残りの未読を見る（${remainingUnread}件）`,
                    data: encodeChatPostback({
                      action: "notices",
                      teamId: ctx.team.id,
                    }),
                    displayText: "残りのお知らせを見る",
                  },
                },
              ]
            : []),
          {
            type: "button",
            style: "secondary",
            height: "sm",
            action: {
              type: "uri",
              label: "📢 お知らせ掲示板を開く",
              uri: noticesUrl,
            },
          },
        ],
      },
    },
    quickReply: buildStandardQuickReply({
      teamId: ctx.team.id,
      hasMultipleTeams: ctx.hasMultipleTeams,
    }),
  };
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 6. 🏟️ 球場・駐車場・Googleマップ起動
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export interface ChatVenueCardItem {
  name: string;
  contextBadge: string;
  address: string | null;
  ruleLines: string[];
  mapUrl: string;
}

export function buildVenuesFlexMessage(params: {
  team: ActiveTeamSummary;
  items: ChatVenueCardItem[];
  hasMultipleTeams: boolean;
  groundsUrl: string;
}): LineFlexMessage {
  const { team, items, hasMultipleTeams, groundsUrl } = params;
  if (items.length === 0) {
    return buildEmptyFeatureFlexMessage({
      eyebrow: "🏟️ 球場・グラウンド案内",
      title: team.displayName,
      message: "登録されている球場や会場情報が見つかりませんでした。\n球場マスタから駐車場・スパイク規定を登録できます。",
      accentColor: COLOR_GOOGLE_BLUE,
      ctaLabel: "🏟️ 球場・グラウンドを開く",
      ctaUrl: groundsUrl,
      teamId: team.id,
      hasMultipleTeams,
    });
  }

  const bubbles = items.map((v) => {
    const infoLines: string[] = [];
    if (v.address) infoLines.push(`📍 ${v.address}`);
    infoLines.push(...v.ruleLines);
    if (infoLines.length === 0) {
      infoLines.push("Googleマップで場所・ルートを確認できます。");
    }

    return {
      type: "bubble",
      size: "kilo",
      header: buildDarkHeader({
        eyebrow: `🏟️ ${v.contextBadge}`,
        title: v.name,
        subtitle: team.displayName,
        accentColor: COLOR_GOOGLE_BLUE,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(COLOR_GOOGLE_BLUE),
          {
            type: "box",
            layout: "vertical",
            paddingAll: "12px",
            contents: [
              {
                type: "box",
                layout: "vertical",
                backgroundColor: COLOR_SURFACE,
                cornerRadius: "8px",
                paddingAll: "10px",
                contents: [
                  {
                    type: "text",
                    text: infoLines.join("\n"),
                    size: "xs",
                    color: COLOR_TEXT,
                    wrap: true,
                  },
                ],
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
        contents: [
          {
            type: "button",
            style: "primary",
            color: COLOR_GOOGLE_BLUE,
            height: "sm",
            action: {
              type: "uri",
              label: "🗺️ Googleマップで開く",
              uri: v.mapUrl,
            },
          },
          {
            type: "button",
            style: "secondary",
            height: "sm",
            action: {
              type: "uri",
              label: "🏟️ 球場一覧をアプリで見る",
              uri: groundsUrl,
            },
          },
        ],
      },
    };
  });

  return {
    type: "flex",
    altText: `【${team.displayName}】球場・アクセス案内（${items.length}件）`,
    contents:
      bubbles.length === 1 ? bubbles[0] : { type: "carousel", contents: bubbles },
    quickReply: buildStandardQuickReply({ teamId: team.id, hasMultipleTeams }),
  };
}

export async function loadAndBuildVenuesMessage(
  ctx: FeatureHandlerContext
): Promise<LineFlexMessage> {
  const db = drizzle(ctx.env.DB, { schema });
  const todayIso = resolveJstClockParts(ctx.now).isoDate;
  const groundsUrl = buildLiffAppUrl(ctx.env, "/grounds", ctx.team.id);

  const [allVenues, upcomingMatches] = await Promise.all([
    db
      .select()
      .from(venues)
      .where(
        ctx.team.organizationId
          ? or(
              eq(venues.teamId, ctx.team.id),
              eq(venues.organizationId, ctx.team.organizationId)
            )
          : eq(venues.teamId, ctx.team.id)
      )
      .all(),
    db
      .select({
        date: matches.date,
        opponent: matches.opponent,
        status: matches.status,
        venueId: matches.venueId,
      })
      .from(matches)
      .where(eq(matches.teamId, ctx.team.id))
      .all(),
  ]);

  const venueById = new Map(allVenues.map((v) => [v.id, v]));
  const items: ChatVenueCardItem[] = [];
  const seenNames = new Set<string>();

  const pushVenue = (
    name: string,
    contextBadge: string,
    venueRow: (typeof allVenues)[number] | null
  ) => {
    const clean = name.trim();
    if (!clean || seenNames.has(clean)) return;
    seenNames.add(clean);
    items.push({
      name: clean,
      contextBadge,
      address: venueRow?.address?.trim() || null,
      ruleLines: venueRow ? buildVenueConditionSummary(venueRow) : [],
      mapUrl:
        sanitizeHttpsUri(venueRow?.mapUrl) ||
        buildGoogleMapsSearchUrl(venueRow?.address?.trim() || clean),
    });
  };

  // 1. 今後の試合会場を優先
  for (const m of upcomingMatches
    .filter(
      (x) =>
        (x.status === "scheduled" || x.status === "live") &&
        normalizeMatchIsoDate(x.date) >= todayIso
    )
    .sort((a, b) =>
      normalizeMatchIsoDate(a.date).localeCompare(normalizeMatchIsoDate(b.date))
    )) {
    const v = m.venueId ? venueById.get(m.venueId) || null : null;
    if (v) {
      pushVenue(
        v.name,
        `${formatShortDateJa(normalizeMatchIsoDate(m.date))} vs ${m.opponent}`,
        v
      );
    }
  }

  // 2. 今後の予定の会場
  for (const ev of ctx.snapshot?.events || []) {
    if (!ev.location) continue;
    const matched =
      allVenues.find(
        (v) =>
          v.name === ev.location ||
          ev.location!.includes(v.name) ||
          (v.shortName && ev.location!.includes(v.shortName))
      ) || null;
    pushVenue(matched?.name || ev.location, `${ev.dateLabel} ${ev.title}`, matched);
  }

  // 3. チーム登録済み球場マスタで補完
  for (const v of allVenues) {
    if (items.length >= MAX_CAROUSEL_EVENTS) break;
    pushVenue(
      v.name,
      v.category === "home" ? "ホームグラウンド" : "登録球場",
      v
    );
  }

  return buildVenuesFlexMessage({
    team: ctx.team,
    items: items.slice(0, MAX_CAROUSEL_EVENTS),
    hasMultipleTeams: ctx.hasMultipleTeams,
    groundsUrl,
  });
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 7. 💴 集金・会費確認（本人・家族専用プライバシー保護）
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export interface ChatFeeRecordItem {
  eventTitle: string;
  dueDate: string | null;
  targetName: string;
  amount: number;
  status: string;
  paymentGuide: string | null;
}

export function buildFeesFlexMessage(params: {
  team: ActiveTeamSummary;
  items: ChatFeeRecordItem[];
  hasMultipleTeams: boolean;
  feesUrl: string;
}): LineFlexMessage {
  const { team, items, hasMultipleTeams, feesUrl } = params;
  if (items.length === 0) {
    return buildEmptyFeatureFlexMessage({
      eyebrow: "💴 集金・会費確認（本人・家族専用）",
      title: team.displayName,
      message: "現在、受付中の集金明細はありません。\n過去の履歴や詳細は集金画面から確認できます。",
      accentColor: COLOR_LINE_GREEN,
      ctaLabel: "💴 集金・会費画面を開く",
      ctaUrl: feesUrl,
      teamId: team.id,
      hasMultipleTeams,
    });
  }

  const unpaidCount = items.filter((i) => i.status === "unpaid").length;
  const rows: Record<string, unknown>[] = items.slice(0, 6).map((item) => {
    const statusBadge =
      item.status === "confirmed"
        ? "✅ 受領確認済み"
        : item.status === "reported"
          ? "🟡 申告済み（確認待ち）"
          : "🔴 未払い";
    const statusColor =
      item.status === "confirmed"
        ? "#047857"
        : item.status === "reported"
          ? COLOR_AMBER
          : COLOR_ABSENT;

    const lines: Record<string, unknown>[] = [
      {
        type: "box",
        layout: "horizontal",
        contents: [
          {
            type: "text",
            text: truncateLabel(item.eventTitle, 18),
            size: "xs",
            weight: "bold",
            color: COLOR_TEXT,
            flex: 3,
          },
          {
            type: "text",
            text: `¥${item.amount.toLocaleString("ja-JP")}`,
            size: "xs",
            weight: "bold",
            color: COLOR_TEXT,
            align: "end",
            flex: 2,
          },
        ],
      },
      {
        type: "text",
        text: `対象：${item.targetName}${item.dueDate ? ` ／ 期限：${item.dueDate}` : ""}`,
        size: "xxs",
        color: COLOR_MUTED,
        wrap: true,
        margin: "xs",
      },
      {
        type: "text",
        text: statusBadge,
        size: "xs",
        weight: "bold",
        color: statusColor,
        margin: "xs",
      },
    ];
    if (item.status === "unpaid" && item.paymentGuide?.trim()) {
      lines.push({
        type: "text",
        text: `案内：${truncateLabel(item.paymentGuide.trim(), 55)}`,
        size: "xxs",
        color: COLOR_MUTED,
        wrap: true,
        margin: "xs",
      });
    }
    return {
      type: "box",
      layout: "vertical",
      backgroundColor: item.status === "unpaid" ? "#FFF1F2" : COLOR_SURFACE,
      cornerRadius: "8px",
      paddingAll: "10px",
      contents: lines,
    };
  });

  return {
    type: "flex",
    altText: `【${team.displayName}】集金・会費状況（未払い ${unpaidCount}件）`,
    contents: {
      type: "bubble",
      header: buildDarkHeader({
        eyebrow: "💴 集金・会費（あなた・ご家族分のみ）",
        title: team.displayName,
        subtitle:
          unpaidCount > 0
            ? `未払い ${unpaidCount}件 ／ 全 ${items.length}件`
            : `すべて支払い・申告済み（全 ${items.length}件）`,
        accentColor: unpaidCount > 0 ? COLOR_ABSENT : COLOR_LINE_GREEN,
      }),
      body: {
        type: "box",
        layout: "vertical",
        paddingAll: "0px",
        contents: [
          buildAccentBar(unpaidCount > 0 ? COLOR_ABSENT : COLOR_LINE_GREEN),
          {
            type: "box",
            layout: "vertical",
            paddingAll: "12px",
            spacing: "sm",
            contents: rows,
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          {
            type: "button",
            style: "primary",
            color: COLOR_LINE_GREEN,
            height: "sm",
            action: {
              type: "uri",
              label: "💴 支払申告・詳細を開く",
              uri: feesUrl,
            },
          },
        ],
      },
    },
    quickReply: buildStandardQuickReply({ teamId: team.id, hasMultipleTeams }),
  };
}

export async function loadAndBuildFeesMessage(
  ctx: FeatureHandlerContext
): Promise<LineFlexMessage> {
  const db = drizzle(ctx.env.DB, { schema });
  const feesUrl = buildLiffAppUrl(ctx.env, "/fees", ctx.team.id);
  const familyTargets = ctx.snapshot?.familyTargets || [];

  const openEvents = await db
    .select()
    .from(teamFeeEvents)
    .where(and(eq(teamFeeEvents.teamId, ctx.team.id), eq(teamFeeEvents.status, "open")))
    .orderBy(asc(teamFeeEvents.dueDate), desc(teamFeeEvents.createdAt))
    .all();

  if (openEvents.length === 0 || familyTargets.length === 0) {
    return buildFeesFlexMessage({
      team: ctx.team,
      items: [],
      hasMultipleTeams: ctx.hasMultipleTeams,
      feesUrl,
    });
  }

  const eventIds = openEvents.map((e) => e.id);
  const eventById = new Map(openEvents.map((e) => [e.id, e]));
  const targetKeys = new Set(
    familyTargets.map((t) => `${t.kind === "p" ? "player" : "member"}:${t.id}`)
  );

  const records = await db
    .select()
    .from(teamFeeRecords)
    .where(
      and(
        eq(teamFeeRecords.teamId, ctx.team.id),
        inArray(teamFeeRecords.feeEventId, eventIds)
      )
    )
    .all();

  // 🔒 厳格プライバシー隔離：本人・家族の対象IDに一致する明細のみ抽出
  const myRecords = records.filter((r) =>
    targetKeys.has(`${r.targetType}:${r.targetId}`)
  );

  const items: ChatFeeRecordItem[] = myRecords
    .map((r) => {
      const ev = eventById.get(r.feeEventId);
      return {
        eventTitle: ev?.title || "集金",
        dueDate: ev?.dueDate || null,
        targetName: r.targetName,
        amount: r.amount,
        status: r.status,
        paymentGuide: ev?.paymentGuide || null,
      };
    })
    .sort((a, b) => {
      const rank = (s: string) => (s === "unpaid" ? 0 : s === "reported" ? 1 : 2);
      return rank(a.status) - rank(b.status);
    });

  return buildFeesFlexMessage({
    team: ctx.team,
    items,
    hasMultipleTeams: ctx.hasMultipleTeams,
    feesUrl,
  });
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 8. 📊 わが子・本人の個人成績サマリー
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export interface ChatPlayerStatsCard {
  playerId: string;
  playerName: string;
  uniformNumber: string | null;
  games: number;
  pa: number;
  ab: number;
  hits: number;
  doubles: number;
  triples: number;
  homeRuns: number;
  walks: number;
  hbp: number;
  strikeouts: number;
  steals: number;
  avgText: string;
  obpText: string;
  pitchGames: number;
  pitchOuts: number;
  pitchStrikeouts: number;
  pitchWalks: number;
  pitchRuns: number;
  eraText: string | null;
  growthUrl: string;
}

export function buildPlayerStatsFlexMessage(params: {
  team: ActiveTeamSummary;
  cards: ChatPlayerStatsCard[];
  teamSummary: { wins: number; losses: number; draws: number; runsFor: number; runsAgainst: number } | null;
  hasMultipleTeams: boolean;
  statsUrl: string;
}): LineFlexMessage {
  const { team, cards, teamSummary, hasMultipleTeams, statsUrl } = params;
  if (cards.length === 0) {
    const summaryText = teamSummary
      ? `チーム通算：${teamSummary.wins}勝 ${teamSummary.losses}敗 ${teamSummary.draws}分（得点 ${teamSummary.runsFor} / 失点 ${teamSummary.runsAgainst}）\n※紐付いている選手の個人成績が見つからなかったため、チーム成績を表示しています。`
      : "まだ集計済みの成績データがありません。スコアブックを取り込むと自動で成績が集計されます。";
    return buildEmptyFeatureFlexMessage({
      eyebrow: "📊 成績サマリー",
      title: team.displayName,
      message: summaryText,
      accentColor: COLOR_PRIMARY,
      ctaLabel: "📊 チーム成績を見る",
      ctaUrl: statsUrl,
      teamId: team.id,
      hasMultipleTeams,
    });
  }

  const bubbles = cards.map((c) => {
    const bodyItems: Record<string, unknown>[] = [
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
            text: `🏏 打撃成績（${c.games}試合）`,
            size: "xxs",
            weight: "bold",
            color: COLOR_MUTED,
          },
          {
            type: "box",
            layout: "horizontal",
            contents: [
              {
                type: "text",
                text: `打率 ${c.avgText}`,
                size: "lg",
                weight: "bold",
                color: COLOR_PRIMARY,
                flex: 1,
              },
              {
                type: "text",
                text: `出塁率 ${c.obpText}`,
                size: "sm",
                weight: "bold",
                color: COLOR_TEXT,
                align: "end",
                gravity: "bottom",
                flex: 1,
              },
            ],
          },
          {
            type: "text",
            text: `打席 ${c.pa} / 打数 ${c.ab} / 安打 ${c.hits}（二${c.doubles} 三${c.triples} 本${c.homeRuns}）`,
            size: "xs",
            color: COLOR_TEXT,
            wrap: true,
          },
          {
            type: "text",
            text: `四死球 ${c.walks + c.hbp} / 三振 ${c.strikeouts} / 盗塁 ${c.steals}`,
            size: "xs",
            color: COLOR_MUTED,
            wrap: true,
          },
        ],
      },
    ];

    if (c.pitchGames > 0) {
      const fullInn = Math.floor(c.pitchOuts / 3);
      const remOuts = c.pitchOuts % 3;
      const ipText = remOuts === 0 ? `${fullInn}回` : `${fullInn}回${remOuts}/3`;
      bodyItems.push({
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
            text: `⚾ 投手成績（${c.pitchGames}登板）`,
            size: "xxs",
            weight: "bold",
            color: COLOR_MUTED,
          },
          {
            type: "text",
            text: `投球回 ${ipText} / 奪三振 ${c.pitchStrikeouts} / 四死球 ${c.pitchWalks}${c.eraText ? ` / 防御率(目安) ${c.eraText}` : ""}`,
            size: "xs",
            weight: "bold",
            color: COLOR_TEXT,
            wrap: true,
          },
        ],
      });
    }

    return {
      type: "bubble",
      size: "kilo",
      header: buildDarkHeader({
        eyebrow: "📊 個人成績サマリー",
        title: `${c.uniformNumber ? `#${c.uniformNumber} ` : ""}${c.playerName}`,
        subtitle: team.displayName,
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
        contents: [
          {
            type: "button",
            style: "primary",
            color: COLOR_PRIMARY,
            height: "sm",
            action: {
              type: "uri",
              label: "📈 成長レポートを見る",
              uri: c.growthUrl,
            },
          },
          {
            type: "button",
            style: "secondary",
            height: "sm",
            action: {
              type: "uri",
              label: "📊 チーム全成績を見る",
              uri: statsUrl,
            },
          },
        ],
      },
    };
  });

  return {
    type: "flex",
    altText: `【${team.displayName}】個人成績サマリー`,
    contents:
      bubbles.length === 1 ? bubbles[0] : { type: "carousel", contents: bubbles },
    quickReply: buildStandardQuickReply({ teamId: team.id, hasMultipleTeams }),
  };
}

export async function loadAndBuildPlayerStatsMessage(
  ctx: FeatureHandlerContext
): Promise<LineFlexMessage> {
  const db = drizzle(ctx.env.DB, { schema });
  const statsUrl = buildLiffAppUrl(ctx.env, "/stats", ctx.team.id);

  const finishedMatches = await db
    .select({
      id: matches.id,
      myScore: matches.myScore,
      opponentScore: matches.opponentScore,
      innings: matches.innings,
    })
    .from(matches)
    .where(and(eq(matches.teamId, ctx.team.id), eq(matches.status, "finished")))
    .all();

  const teamSummary =
    finishedMatches.length > 0
      ? finishedMatches.reduce(
          (acc, m) => {
            if (m.myScore > m.opponentScore) acc.wins += 1;
            else if (m.myScore < m.opponentScore) acc.losses += 1;
            else acc.draws += 1;
            acc.runsFor += m.myScore;
            acc.runsAgainst += m.opponentScore;
            return acc;
          },
          { wins: 0, losses: 0, draws: 0, runsFor: 0, runsAgainst: 0 }
        )
      : null;

  const myPlayers = (ctx.snapshot?.familyTargets || []).filter(
    (t) => t.kind === "p"
  );
  if (myPlayers.length === 0 || finishedMatches.length === 0) {
    return buildPlayerStatsFlexMessage({
      team: ctx.team,
      cards: [],
      teamSummary,
      hasMultipleTeams: ctx.hasMultipleTeams,
      statsUrl,
    });
  }

  const finishedIds = finishedMatches.map((m) => m.id);
  const myPlayerIds = myPlayers.map((p) => p.id);

  const [battingRows, pitchingRows, advanceRows] = await Promise.all([
    db
      .select({
        matchId: atBats.matchId,
        batterId: atBats.batterId,
        result: atBats.result,
      })
      .from(atBats)
      .where(
        and(
          inArray(atBats.matchId, finishedIds),
          inArray(atBats.batterId, myPlayerIds)
        )
      )
      .all(),
    db
      .select({
        matchId: atBats.matchId,
        pitcherId: atBats.pitcherId,
        result: atBats.result,
      })
      .from(atBats)
      .where(
        and(
          inArray(atBats.matchId, finishedIds),
          inArray(atBats.pitcherId, myPlayerIds)
        )
      )
      .all(),
    db
      .select({
        matchId: baseAdvances.matchId,
        runnerId: baseAdvances.runnerId,
        reason: baseAdvances.reason,
        isOut: baseAdvances.isOut,
      })
      .from(baseAdvances)
      .where(
        and(
          inArray(baseAdvances.matchId, finishedIds),
          inArray(baseAdvances.runnerId, myPlayerIds)
        )
      )
      .all(),
  ]);

  const cards: ChatPlayerStatsCard[] = myPlayers.slice(0, 5).map((p) => {
    const pBats = battingRows.filter((b) => b.batterId === p.id);
    const pPitch = pitchingRows.filter((b) => b.pitcherId === p.id);
    const pAdv = advanceRows.filter((a) => a.runnerId === p.id);

    const gameSet = new Set<string>();
    let pa = 0;
    let ab = 0;
    let hits = 0;
    let doubles = 0;
    let triples = 0;
    let homeRuns = 0;
    let walks = 0;
    let hbp = 0;
    let strikeouts = 0;
    let sacFlies = 0;

    for (const row of pBats) {
      gameSet.add(row.matchId);
      const cls = classifyAtBatResultToken(row.result, null);
      if (cls.isUnfinishedRunnerOut) continue;
      pa += 1;
      if (cls.isOfficialAtBat) ab += 1;
      if (cls.isHit) hits += 1;
      if (cls.isDouble) doubles += 1;
      if (cls.isTriple) triples += 1;
      if (cls.isHomeRun) homeRuns += 1;
      if (cls.isWalk) walks += 1;
      if (cls.isHbp) hbp += 1;
      if (cls.isStrikeout) strikeouts += 1;
      if (cls.isSacFly) sacFlies += 1;
    }

    const steals = pAdv.filter(
      (a) => !a.isOut && (a.reason === "steal" || a.reason === "盗塁")
    ).length;

    const pitchGameSet = new Set<string>();
    let pitchOuts = 0;
    let pitchStrikeouts = 0;
    let pitchWalks = 0;
    for (const row of pPitch) {
      pitchGameSet.add(row.matchId);
      const cls = classifyAtBatResultToken(row.result, null);
      if (cls.isStrikeout) {
        pitchStrikeouts += 1;
        pitchOuts += 1;
      } else if (cls.isWalk || cls.isHbp) {
        pitchWalks += 1;
      } else if (
        !cls.isHit &&
        !cls.isErrorReach &&
        !cls.isFieldersChoiceReach &&
        !cls.isUnfinishedRunnerOut
      ) {
        pitchOuts += cls.isDoublePlay ? 2 : 1;
      }
    }

    const avgText = formatOfficialBaseballRate(hits, ab, ".000");
    const obpDenom = ab + walks + hbp + sacFlies;
    const obpText = formatOfficialBaseballRate(
      hits + walks + hbp,
      obpDenom,
      ".000"
    );

    return {
      playerId: p.id,
      playerName: p.name,
      uniformNumber: p.uniformNumber || null,
      games: gameSet.size,
      pa,
      ab,
      hits,
      doubles,
      triples,
      homeRuns,
      walks,
      hbp,
      strikeouts,
      steals,
      avgText,
      obpText,
      pitchGames: pitchGameSet.size,
      pitchOuts,
      pitchStrikeouts,
      pitchWalks,
      pitchRuns: 0,
      eraText: null,
      growthUrl: buildLiffAppUrl(ctx.env, "/players/growth", ctx.team.id, {
        playerId: p.id,
      }),
    };
  });

  return buildPlayerStatsFlexMessage({
    team: ctx.team,
    cards,
    teamSummary,
    hasMultipleTeams: ctx.hasMultipleTeams,
    statsUrl,
  });
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 9. 🎉 特別イベント・合宿・懇親会
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export interface ChatSpecialEventCard {
  title: string;
  dateText: string;
  location: string | null;
  deadlineDate: string | null;
  myResponded: boolean;
  importantNotice: string | null;
}

export function buildSpecialEventsFlexMessage(params: {
  team: ActiveTeamSummary;
  cards: ChatSpecialEventCard[];
  hasMultipleTeams: boolean;
  eventsUrl: string;
}): LineFlexMessage {
  const { team, cards, hasMultipleTeams, eventsUrl } = params;
  if (cards.length === 0) {
    return buildEmptyFeatureFlexMessage({
      eyebrow: "🎉 特別イベント・行事",
      title: team.displayName,
      message: "現在募集中の特別イベント（合宿・懇親会・アンケート等）はありません。",
      accentColor: COLOR_AMBER,
      ctaLabel: "🎉 特別イベントを開く",
      ctaUrl: eventsUrl,
      teamId: team.id,
      hasMultipleTeams,
    });
  }

  const bubbles = cards.map((c) => {
    const infoLines: string[] = [`📅 日程：${c.dateText}`];
    if (c.location) infoLines.push(`📍 会場：${c.location}`);
    if (c.deadlineDate) infoLines.push(`⏰ 回答期限：${c.deadlineDate}`);
    if (c.importantNotice) {
      infoLines.push(`⚠️ ${truncateLabel(c.importantNotice, 50)}`);
    }

    return {
      type: "bubble",
      size: "kilo",
      header: buildDarkHeader({
        eyebrow: "🎉 特別イベント・行事",
        title: c.title,
        subtitle: team.displayName,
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
            contents: [
              {
                type: "box",
                layout: "vertical",
                backgroundColor: COLOR_SURFACE,
                cornerRadius: "8px",
                paddingAll: "10px",
                contents: [
                  {
                    type: "text",
                    text: infoLines.join("\n"),
                    size: "xs",
                    color: COLOR_TEXT,
                    wrap: true,
                  },
                ],
              },
              {
                type: "box",
                layout: "vertical",
                backgroundColor: c.myResponded ? "#ECFDF5" : "#FEF3C7",
                cornerRadius: "8px",
                paddingAll: "8px",
                contents: [
                  {
                    type: "text",
                    text: c.myResponded
                      ? "✅ 回答済みです"
                      : "⏳ まだ回答が登録されていません",
                    size: "xs",
                    weight: "bold",
                    color: c.myResponded ? "#047857" : "#92400E",
                    wrap: true,
                  },
                ],
              },
            ],
          },
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        paddingAll: "10px",
        contents: [
          {
            type: "button",
            style: "primary",
            color: COLOR_LINE_GREEN,
            height: "sm",
            action: {
              type: "uri",
              label: c.myResponded ? "📝 回答を確認・変更する" : "📝 イベントに回答する",
              uri: eventsUrl,
            },
          },
        ],
      },
    };
  });

  return {
    type: "flex",
    altText: `【${team.displayName}】特別イベント・行事（${cards.length}件）`,
    contents:
      bubbles.length === 1 ? bubbles[0] : { type: "carousel", contents: bubbles },
    quickReply: buildStandardQuickReply({ teamId: team.id, hasMultipleTeams }),
  };
}

export async function loadAndBuildSpecialEventsMessage(
  ctx: FeatureHandlerContext
): Promise<LineFlexMessage> {
  const db = drizzle(ctx.env.DB, { schema });
  const eventsUrl = buildLiffAppUrl(ctx.env, "/events", ctx.team.id);

  const rawOpenEvents = await db
    .select()
    .from(teamSpecialEvents)
    .where(
      and(
        eq(teamSpecialEvents.teamId, ctx.team.id),
        eq(teamSpecialEvents.status, "open")
      )
    )
    .orderBy(asc(teamSpecialEvents.eventDate), desc(teamSpecialEvents.createdAt))
    .all();

  const todayJstParts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const todayJstKey = `${todayJstParts.find((p) => p.type === "year")?.value || "2026"}-${
    todayJstParts.find((p) => p.type === "month")?.value || "01"
  }-${todayJstParts.find((p) => p.type === "day")?.value || "01"}`;

  const openEvents = rawOpenEvents
    .filter((ev) => !ev.publishDate || ev.publishDate <= todayJstKey)
    .slice(0, MAX_CAROUSEL_EVENTS);

  if (openEvents.length === 0) {
    return buildSpecialEventsFlexMessage({
      team: ctx.team,
      cards: [],
      hasMultipleTeams: ctx.hasMultipleTeams,
      eventsUrl,
    });
  }

  const evIds = openEvents.map((e) => e.id);
  const responses = await db
    .select({
      specialEventId: teamSpecialEventResponses.specialEventId,
      householdKey: teamSpecialEventResponses.householdKey,
      updatedByUserId: teamSpecialEventResponses.updatedByUserId,
      memberEntriesJson: teamSpecialEventResponses.memberEntriesJson,
    })
    .from(teamSpecialEventResponses)
    .where(
      and(
        eq(teamSpecialEventResponses.teamId, ctx.team.id),
        inArray(teamSpecialEventResponses.specialEventId, evIds)
      )
    )
    .all();

  const candidateSet = new Set(ctx.candidateUserIds);
  const familyIds = (ctx.snapshot?.familyTargets || []).map((t) => t.id);

  const cards: ChatSpecialEventCard[] = openEvents.map((ev) => {
    const evResps = responses.filter((r) => r.specialEventId === ev.id);
    const myResponded = evResps.some((r) => {
      if (r.updatedByUserId && candidateSet.has(r.updatedByUserId)) return true;
      return familyIds.some(
        (fid) =>
          r.memberEntriesJson.includes(fid) || r.householdKey.includes(fid)
      );
    });
    const dateText = ev.eventDate
      ? `${formatShortDateJa(ev.eventDate)}${ev.startTime ? ` ${ev.startTime}〜` : ""}`
      : ev.mode === "survey"
        ? ev.groupTitle
          ? `📋 アンケート（${ev.groupTitle}）`
          : "📋 アンケート"
        : ev.mode === "date_poll"
          ? "日程調整中"
          : "日程未定";

    return {
      title: ev.title,
      dateText,
      location: ev.location || null,
      deadlineDate: ev.deadlineDate || null,
      myResponded,
      importantNotice: ev.importantNotice || null,
    };
  });

  return buildSpecialEventsFlexMessage({
    team: ctx.team,
    cards,
    hasMultipleTeams: ctx.hasMultipleTeams,
    eventsUrl,
  });
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 10. ❓ チームルール・FAQ検索
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export interface ChatRuleFaqEntry {
  kind: "rule" | "faq";
  title: string;
  body: string;
  isImportant: boolean;
}

export function buildFaqRulesFlexMessage(params: {
  team: ActiveTeamSummary;
  query: string | null;
  entries: ChatRuleFaqEntry[];
  hasMultipleTeams: boolean;
  rulesUrl: string;
  faqUrl: string;
}): LineFlexMessage {
  const { team, query, entries, hasMultipleTeams, rulesUrl, faqUrl } = params;
  if (entries.length === 0) {
    return buildEmptyFeatureFlexMessage({
      eyebrow: "❓ ルール・よくある質問",
      title: team.displayName,
      message: query
        ? `「${query}」に一致するルールやFAQは見つかりませんでした。一覧画面からご確認ください。`
        : "登録されているチームルール・FAQはまだありません。",
      accentColor: COLOR_AMBER,
      ctaLabel: "❓ FAQ・ルールを開く",
      ctaUrl: faqUrl,
      teamId: team.id,
      hasMultipleTeams,
    });
  }

  const bubbles = entries.slice(0, MAX_CAROUSEL_EVENTS).map((e) => ({
    type: "bubble",
    size: "kilo",
    header: buildDarkHeader({
      eyebrow:
        e.kind === "rule"
          ? e.isImportant
            ? "⚠️ 重要ルール"
            : "📘 チームルール"
          : "❓ よくある質問（FAQ）",
      title: e.title,
      subtitle: query ? `検索：${query}` : team.displayName,
      accentColor: e.isImportant ? COLOR_ABSENT : COLOR_AMBER,
    }),
    body: {
      type: "box",
      layout: "vertical",
      paddingAll: "0px",
      contents: [
        buildAccentBar(e.isImportant ? COLOR_ABSENT : COLOR_AMBER),
        {
          type: "box",
          layout: "vertical",
          paddingAll: "12px",
          contents: [
            {
              type: "text",
              text: truncateLabel(e.body, 220),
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
      contents: [
        {
          type: "button",
          style: "secondary",
          height: "sm",
          action: {
            type: "uri",
            label: e.kind === "rule" ? "📘 ルール一覧を開く" : "❓ FAQ一覧を開く",
            uri: e.kind === "rule" ? rulesUrl : faqUrl,
          },
        },
      ],
    },
  }));

  return {
    type: "flex",
    altText: `【${team.displayName}】ルール・FAQ（${entries.length}件）`,
    contents:
      bubbles.length === 1 ? bubbles[0] : { type: "carousel", contents: bubbles },
    quickReply: buildStandardQuickReply({ teamId: team.id, hasMultipleTeams }),
  };
}

export async function loadAndBuildFaqRulesMessage(
  ctx: FeatureHandlerContext,
  explicitQuery?: string | null
): Promise<LineFlexMessage> {
  const db = drizzle(ctx.env.DB, { schema });
  const rulesUrl = buildLiffAppUrl(ctx.env, "/rules", ctx.team.id);
  const faqUrl = buildLiffAppUrl(ctx.env, "/faq", ctx.team.id);

  const [rulesRows, faqRows] = await Promise.all([
    db
      .select()
      .from(teamRules)
      .where(
        ctx.team.organizationId
          ? or(
              eq(teamRules.teamId, ctx.team.id),
              eq(teamRules.organizationId, ctx.team.organizationId)
            )
          : eq(teamRules.teamId, ctx.team.id)
      )
      .orderBy(desc(teamRules.isImportant), desc(teamRules.priority))
      .limit(25)
      .all(),
    db
      .select()
      .from(teamFaqs)
      .where(
        ctx.team.organizationId
          ? or(
              eq(teamFaqs.teamId, ctx.team.id),
              eq(teamFaqs.organizationId, ctx.team.organizationId)
            )
          : eq(teamFaqs.teamId, ctx.team.id)
      )
      .orderBy(desc(teamFaqs.createdAt))
      .limit(25)
      .all(),
  ]);

  const rawSearch = (explicitQuery ?? ctx.rawText ?? "").normalize("NFKC").trim();
  const isGenericTrigger =
    !rawSearch || /^(ルール|faq|よくある質問|規定|規約)$/i.test(rawSearch);
  const searchToken = isGenericTrigger ? "" : rawSearch.toLowerCase();

  const allEntries: ChatRuleFaqEntry[] = [
    ...rulesRows.map((r) => ({
      kind: "rule" as const,
      title: r.title,
      body: r.content,
      isImportant: Boolean(r.isImportant),
    })),
    ...faqRows.map((f) => ({
      kind: "faq" as const,
      title: f.question,
      body: f.answer,
      isImportant: false,
    })),
  ];

  let filtered = allEntries;
  if (searchToken) {
    const matched = allEntries.filter(
      (e) =>
        e.title.toLowerCase().includes(searchToken) ||
        e.body.toLowerCase().includes(searchToken)
    );
    if (matched.length > 0) {
      filtered = matched;
    }
  }

  return buildFaqRulesFlexMessage({
    team: ctx.team,
    query: searchToken || null,
    entries: filtered.slice(0, MAX_CAROUSEL_EVENTS),
    hasMultipleTeams: ctx.hasMultipleTeams,
    rulesUrl,
    faqUrl,
  });
}
