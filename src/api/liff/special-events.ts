// filepath: src/api/liff/special-events.ts
import { Hono } from "hono";
import { and, desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import {
  parentChildRelations,
  playerConditionPeriods,
  players,
  teamMembers,
  teamSpecialEventResponses,
  teamSpecialEvents,
} from "@/db/schema";
import {
  buildDemoSpecialEventsBundle,
  buildSpecialEventHouseholdsAndSummary,
  buildSpecialEventTimeRangeLabel,
  buildTeamResponseUnits,
  evaluateSpecialEventResultAccess,
  formatDateKeyToJaLabel,
  normalizeCandidateDates,
  normalizeCompanionsList,
  normalizeDateVotesList,
  normalizeMemberAttendanceEntries,
  normalizeResultViewerMemberIds,
  normalizeSpecialEventCategory,
  normalizeSpecialEventFeeTiers,
  normalizeSpecialEventGroupTitle,
  normalizeSpecialEventMode,
  normalizeSpecialEventPublishDate,
  normalizeSpecialEventResponseUnit,
  normalizeSpecialEventResultsVisibility,
  normalizeSpecialEventStatus,
  normalizeSurveyAnswersMap,
  normalizeSurveyQuestions,
  redactSpecialEventForNonViewer,
  resolveHouseholdSortKana,
  resolveSpecialEventPublishState,
  resolveSpecialEventSortDateKey,
  toHubSpecialEventSummary,
  type HubSpecialEventSummary,
  type RawSpecialEventResponseRow,
  type SpecialEventDetailItem,
  type SpecialEventResponseUnit,
  type SpecialEventViewerCandidate,
  type TeamHouseholdUnit,
} from "@/lib/liff/special-events-schema";
import type { PlayerConditionPeriod } from "@/lib/liff/player-condition";
import { ensureAllSchemasOnce } from "@/lib/db-helper";
import {
  buildGoogleMapsEmbedFromUrl,
  expandGoogleMapsShortUrl,
  isGoogleMapsShortUrl,
  normalizeRawMapUrlInput,
} from "@/lib/google-maps";
import {
  parseMemberSubRoles,
  resolveAdultMemberGroupAffiliation,
  type TeamRoleDefinition,
} from "@/lib/roles";
import { resolveCallerTeamAccess, type CallerTeamAccess } from "@/lib/team-access";
import { validateSafeHttpUrl } from "@/lib/utils";
import type { WorkerEnv } from "@/types/api";

const liffSpecialEventsRouter = new Hono<{ Bindings: WorkerEnv }>();

const ROLE_JA_LABELS: Record<string, string> = {
  admin: "IT管理者",
  manager: "代表・監督",
  coach: "コーチ",
  scorer: "スコアラー",
  umpire: "審判",
  staff: "スタッフ",
  parent: "保護者",
  player: "選手",
  viewer: "関係者",
};

const MANAGER_ROLE_SET = new Set(["admin", "manager", "coach", "staff"]);

function resolveViewerCandidateRoleLabel(
  role?: string | null,
  memberType?: string | null
): string {
  const cleanRole = (role || "").trim().toLowerCase();
  if (cleanRole && ROLE_JA_LABELS[cleanRole]) {
    return ROLE_JA_LABELS[cleanRole];
  }
  if (memberType === "staff") return "スタッフ";
  if (memberType === "player") return "選手";
  return "保護者";
}

function buildViewerCandidatesFromTeamMembers(
  teamMembersList: ReadonlyArray<{
    id: string;
    name?: string | null;
    nameKana?: string | null;
    memberType?: string | null;
    role?: string | null;
    subRoles?: string | null;
    status?: string | null;
  }>,
  roleDefinitions?: ReadonlyArray<TeamRoleDefinition> | null
): SpecialEventViewerCandidate[] {
  const candidates: Array<SpecialEventViewerCandidate & { sortKey: string }> = [];
  for (const m of teamMembersList) {
    if (m.status && m.status !== "active") continue;
    const cleanName = (m.name || "").trim();
    if (!cleanName) continue;
    const cleanRole = (m.role || "parent").trim().toLowerCase();
    const subRoleList = parseMemberSubRoles(m.subRoles);
    const isManager =
      MANAGER_ROLE_SET.has(cleanRole) ||
      subRoleList.some((r) => MANAGER_ROLE_SET.has(r));
    const isStaff =
      resolveAdultMemberGroupAffiliation({
        role: cleanRole,
        subRoles: subRoleList,
        memberType: m.memberType,
        name: cleanName,
        hasKids: false,
        roleDefinitions,
      }).primaryGroup === "staff";
    const sortKey = resolveHouseholdSortKana({
      householdLabel: cleanName,
      explicitKanaList: [m.nameKana],
    });
    candidates.push({
      memberId: m.id,
      name: cleanName,
      nameKana: (m.nameKana || "").trim(),
      memberType: (m.memberType || "parent").trim(),
      role: cleanRole || "parent",
      roleLabel: resolveViewerCandidateRoleLabel(cleanRole, m.memberType),
      isManager,
      isStaff,
      sortKey,
    });
  }
  candidates.sort((a, b) => {
    const k = a.sortKey.localeCompare(b.sortKey, "ja");
    if (k !== 0) return k;
    return a.name.localeCompare(b.name, "ja");
  });
  return candidates.map(({ sortKey: _ignored, ...rest }) => rest);
}

function isTeamSpecialEventManager(
  access: CallerTeamAccess,
  teamId: string
): boolean {
  return (
    access.canManageTeamId(teamId) ||
    access.canManageOpsForTeam(teamId) ||
    access.canManagePlayersForTeam(teamId) ||
    access.canEditScheduleForTeam(teamId)
  );
}

function resolveCallerMemberIdsFromAccess(
  access: CallerTeamAccess,
  teamId: string,
  memberRows?: ReadonlyArray<{
    id: string;
    userId?: string | null;
    status?: string | null;
  }>
): string[] {
  const idSet = new Set<string>();
  const grantMemberId = access.teamRoles.get(teamId)?.memberId;
  if (grantMemberId) idSet.add(grantMemberId);
  if (memberRows && access.candidateUserIds.length > 0) {
    const candidateSet = new Set(access.candidateUserIds);
    for (const m of memberRows) {
      if (m.status && m.status !== "active") continue;
      if (m.userId && candidateSet.has(m.userId)) {
        idSet.add(m.id);
      }
    }
  }
  return Array.from(idSet);
}

function getTodayJstDateKey(): string {
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value || "2026";
  const m = parts.find((p) => p.type === "month")?.value || "01";
  const d = parts.find((p) => p.type === "day")?.value || "01";
  return `${y}-${m}-${d}`;
}

function sanitizeOptionalDateStr(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

function sanitizeOptionalTimeStr(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^\d{1,2}:\d{2}$/.test(trimmed)) return null;
  return trimmed.padStart(5, "0");
}

function sanitizeSafeOptionalUrl(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "";
  const extracted = normalizeRawMapUrlInput(raw);
  if (!extracted) return "";
  const candidate = extracted.slice(0, 2000);
  return validateSafeHttpUrl(candidate, { allowEmpty: false }).ok
    ? candidate
    : "";
}

async function resolveEmbedMapUrlAsync(rawUrl: string | null | undefined): Promise<string> {
  const cleaned = normalizeRawMapUrlInput(rawUrl);
  if (!cleaned) return "";
  const expanded = isGoogleMapsShortUrl(cleaned)
    ? await expandGoogleMapsShortUrl(cleaned)
    : cleaned;
  return buildGoogleMapsEmbedFromUrl(expanded);
}

function resolveSpecialEventDisplayRank(item: SpecialEventDetailItem): number {
  if (item.status === "open" && item.publishState === "published") return 0;
  if (item.publishState === "scheduled") return 1;
  if (item.status === "draft" || item.publishState === "draft") return 2;
  if (item.status === "closed") return 3;
  return 4;
}

function sortSpecialEventItems(
  items: SpecialEventDetailItem[]
): SpecialEventDetailItem[] {
  return [...items].sort((a, b) => {
    const rDiff =
      resolveSpecialEventDisplayRank(a) - resolveSpecialEventDisplayRank(b);
    if (rDiff !== 0) return rDiff;
    if (a.publishState === "scheduled" && b.publishState === "scheduled") {
      const aPub = a.publishDate || "9999-12-31";
      const bPub = b.publishDate || "9999-12-31";
      if (aPub !== bPub) return aPub.localeCompare(bPub);
    }
    const aDate = resolveSpecialEventSortDateKey(a);
    const bDate = resolveSpecialEventSortDateKey(b);
    if (a.status === "open" && aDate !== bDate) {
      return aDate.localeCompare(bDate);
    }
    if (aDate !== bDate) {
      return bDate.localeCompare(aDate);
    }
    return a.title.localeCompare(b.title, "ja");
  });
}

export interface RawSpecialEventDbRow {
  id: string;
  teamId: string;
  title: string;
  groupTitle?: string | null;
  category: string;
  mode: string;
  responseUnit?: string | null;
  status: string;
  publishDate?: string | null;
  eventDate: string | null;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  locationUrl: string | null;
  venueSiteUrl?: string | null;
  interimDeadlineDate?: string | null;
  deadlineDate: string | null;
  description: string | null;
  importantNotice?: string | null;
  includeStaff?: boolean | number | null;
  includePlayers?: boolean | number | null;
  allowCompanions: boolean | number;
  useFeeCalculation: boolean | number;
  feeTiersJson: string | null;
  candidateDatesJson: string | null;
  questionsJson: string | null;
  resultsVisibility?: string | null;
  resultViewerMemberIdsJson?: string | null;
  createdByUserId: string | null;
  createdByName: string | null;
}

export function buildSpecialEventDetailItemsFromRaw(params: {
  eventRows: readonly RawSpecialEventDbRow[];
  responseRows: readonly RawSpecialEventResponseRow[];
  players: ReadonlyArray<{
    id: string;
    name?: string | null;
    nameKana?: string | null;
    uniformNumber?: string | null;
    userId?: string | null;
    isActive?: boolean | number | null;
    conditionStatus?: string | null;
    conditionPeriods?: readonly PlayerConditionPeriod[];
  }>;
  teamMembers: ReadonlyArray<{
    id: string;
    userId?: string | null;
    name?: string | null;
    nameKana?: string | null;
    memberType?: string | null;
    role?: string | null;
    subRoles?: string | null;
    status?: string | null;
  }>;
  relations: ReadonlyArray<{
    parentId: string | null;
    childId: string | null;
  }>;
  candidateUserIds: readonly string[];
  callerMemberIds?: readonly string[];
  callerUserName: string;
  canManagePlayers: boolean;
  todayKey?: string;
  resolvedEmbedMapByEventId?: ReadonlyMap<string, string>;
  roleDefinitions?: ReadonlyArray<TeamRoleDefinition> | null;
}): {
  events: SpecialEventDetailItem[];
  myHouseholdKey: string | null;
} {
  const todayKey = params.todayKey || getTodayJstDateKey();
  const candidateIdSet = new Set(params.candidateUserIds);

  const callerMemberIdSet = new Set<string>(params.callerMemberIds || []);
  const memberNameById = new Map<string, string>();
  for (const m of params.teamMembers) {
    if (m.status && m.status !== "active") continue;
    const cleanName = (m.name || "").trim();
    if (cleanName) memberNameById.set(m.id, cleanName);
    if (m.userId && candidateIdSet.has(m.userId)) {
      callerMemberIdSet.add(m.id);
    }
  }
  const resolvedCallerMemberIds = Array.from(callerMemberIdSet);

  const unitsByDateCache = new Map<
    string,
    {
      units: TeamHouseholdUnit[];
      myHouseholdKey: string | null;
      myEditableHouseholdKeys: string[];
      excludedStaffHouseholdKeys: string[];
      excludedPlayerHouseholdKeys: string[];
      isCallerExcludedStaff: boolean;
      isCallerExcludedPlayer: boolean;
    }
  >();
  const getUnitsForDate = (
    dateKey: string | null,
    includeStaff: boolean,
    includePlayers: boolean,
    responseUnit: SpecialEventResponseUnit
  ) => {
    const k = `${dateKey || "__today__"}:${includeStaff ? "staff" : "nostaff"}:${
      includePlayers ? "player" : "noplayer"
    }:${responseUnit}`;
    const cached = unitsByDateCache.get(k);
    if (cached) return cached;
    const computed = buildTeamResponseUnits({
      players: params.players,
      teamMembers: params.teamMembers,
      relations: params.relations,
      candidateUserIds: params.candidateUserIds,
      callerUserName: params.callerUserName,
      dateKey: dateKey || todayKey,
      todayKey,
      includeStaff,
      includePlayers,
      responseUnit,
      roleDefinitions: params.roleDefinitions,
    });
    unitsByDateCache.set(k, computed);
    return computed;
  };

  const defaultUnitsBundle = getUnitsForDate(null, true, true, "household");
  const responsesByEventId = new Map<string, RawSpecialEventResponseRow[]>();
  for (const r of params.responseRows) {
    const list = responsesByEventId.get(r.specialEventId) || [];
    list.push(r);
    responsesByEventId.set(r.specialEventId, list);
  }

  const items: SpecialEventDetailItem[] = params.eventRows
    .map((row): SpecialEventDetailItem | null => {
      const category = normalizeSpecialEventCategory(row.category);
      const mode = normalizeSpecialEventMode(row.mode);
      const responseUnit = normalizeSpecialEventResponseUnit(row.responseUnit, mode);
      const groupTitle = normalizeSpecialEventGroupTitle(row.groupTitle);
      const status = normalizeSpecialEventStatus(row.status);
      const publishDate = normalizeSpecialEventPublishDate(row.publishDate);
      const publishEval = resolveSpecialEventPublishState(
        { status, publishDate },
        todayKey
      );
      const resultsVisibility = normalizeSpecialEventResultsVisibility(
        row.resultsVisibility
      );
      const resultViewerMemberIds =
        resultsVisibility === "selected_members"
          ? normalizeResultViewerMemberIds(row.resultViewerMemberIdsJson)
          : [];
      const resultViewerNames = resultViewerMemberIds
        .map((mid) => memberNameById.get(mid))
        .filter((n): n is string => Boolean(n));

      const accessEval = evaluateSpecialEventResultAccess({
        resultsVisibility,
        resultViewerMemberIds,
        createdByUserId: row.createdByUserId,
        candidateUserIds: params.candidateUserIds,
        callerMemberIds: resolvedCallerMemberIds,
        isTeamEventManager: params.canManagePlayers,
      });

      // 下書き・公開予約中（公開日前）は管理者・作成者以外には一切露出しない
      if (!publishEval.isPubliclyVisible && !accessEval.canManageThisEvent) {
        return null;
      }

      const includeStaff =
        mode === "survey" && responseUnit === "player"
          ? false
          : row.includeStaff === undefined || row.includeStaff === null
          ? true
          : row.includeStaff === true || row.includeStaff === 1;
      const includePlayers =
        mode === "survey" && responseUnit === "player"
          ? true
          : row.includePlayers === undefined || row.includePlayers === null
          ? true
          : row.includePlayers === true || row.includePlayers === 1;
      const allowCompanions =
        mode === "survey"
          ? false
          : row.allowCompanions === true || row.allowCompanions === 1;
      const useFeeCalculation =
        mode === "survey"
          ? false
          : row.useFeeCalculation === true || row.useFeeCalculation === 1;
      const feeTiers =
        mode === "survey" ? [] : normalizeSpecialEventFeeTiers(row.feeTiersJson);
      const candidateDates =
        mode === "survey" ? [] : normalizeCandidateDates(row.candidateDatesJson);
      const questions = normalizeSurveyQuestions(row.questionsJson);

      const unitsBundle = getUnitsForDate(
        row.eventDate,
        includeStaff,
        includePlayers,
        responseUnit
      );
      const evResponses = responsesByEventId.get(row.id) || [];

      const built = buildSpecialEventHouseholdsAndSummary({
        units: unitsBundle.units,
        responseRows: evResponses,
        mode,
        includeStaff,
        includePlayers,
        excludedStaffHouseholdKeys: unitsBundle.excludedStaffHouseholdKeys,
        excludedPlayerHouseholdKeys: unitsBundle.excludedPlayerHouseholdKeys,
        allowCompanions,
        useFeeCalculation,
        feeTiers,
        candidateDates,
        questions,
      });

      const householdByKey = new Map(
        built.households.map((h) => [h.householdKey, h])
      );
      const myEditableHouseholdKeys = unitsBundle.myEditableHouseholdKeys.filter(
        (k) => householdByKey.has(k)
      );
      const myEditableResponses = myEditableHouseholdKeys
        .map((k) => householdByKey.get(k))
        .filter((h): h is NonNullable<typeof h> => Boolean(h));
      const myRespondedCount = myEditableResponses.filter(
        (h) => h.hasResponded
      ).length;
      const myEditableCount = myEditableResponses.length;

      const myHouseholdResponse =
        myEditableResponses.find((h) => !h.hasResponded) ||
        (unitsBundle.myHouseholdKey
          ? householdByKey.get(unitsBundle.myHouseholdKey) || null
          : null) ||
        myEditableResponses[0] ||
        null;

      const resolvedEmbed =
        mode === "survey"
          ? ""
          : params.resolvedEmbedMapByEventId?.get(row.id) ||
            buildGoogleMapsEmbedFromUrl(row.locationUrl);

      const detailItem: SpecialEventDetailItem = {
        id: row.id,
        teamId: row.teamId,
        title: row.title,
        groupTitle,
        category,
        mode,
        responseUnit,
        status,
        publishDate,
        publishDateLabel: formatDateKeyToJaLabel(publishDate),
        publishState: publishEval.publishState,
        eventDate: mode === "rsvp" ? row.eventDate || null : null,
        eventDateLabel: mode === "rsvp" ? formatDateKeyToJaLabel(row.eventDate) : null,
        startTime: mode === "survey" ? null : row.startTime || null,
        endTime: mode === "survey" ? null : row.endTime || null,
        timeRangeLabel:
          mode === "survey"
            ? ""
            : buildSpecialEventTimeRangeLabel(row.startTime, row.endTime),
        location: mode === "survey" ? "" : row.location || "",
        locationUrl: mode === "survey" ? "" : row.locationUrl || "",
        venueSiteUrl: mode === "survey" ? "" : row.venueSiteUrl || "",
        embedMapUrl: resolvedEmbed || undefined,
        interimDeadlineDate: row.interimDeadlineDate || null,
        interimDeadlineDateLabel: formatDateKeyToJaLabel(row.interimDeadlineDate),
        deadlineDate: row.deadlineDate || null,
        deadlineDateLabel: formatDateKeyToJaLabel(row.deadlineDate),
        description: row.description || "",
        importantNotice: row.importantNotice || "",
        includeStaff,
        includePlayers,
        allowCompanions,
        useFeeCalculation,
        feeTiers,
        candidateDates,
        questions,
        resultsVisibility,
        resultViewerMemberIds,
        resultViewerNames,
        resultViewerCount: resultViewerMemberIds.length,
        canViewResults: accessEval.canViewResults,
        canManageThisEvent: accessEval.canManageThisEvent,
        createdByUserId: row.createdByUserId || null,
        createdByName: row.createdByName || null,
        canDelete: accessEval.canManageThisEvent,
        isMyHouseholdTarget: myEditableCount > 0,
        myHouseholdResponse,
        myEditableHouseholdKeys,
        myRespondedCount,
        myEditableCount,
        households: built.households,
        summary: built.summary,
      };

      return accessEval.canViewResults
        ? detailItem
        : redactSpecialEventForNonViewer(detailItem);
    })
    .filter((item): item is SpecialEventDetailItem => item !== null);

  return {
    events: sortSpecialEventItems(items),
    myHouseholdKey: defaultUnitsBundle.myHouseholdKey,
  };
}

export function buildHubSpecialEventSummariesFromRaw(
  params: Parameters<typeof buildSpecialEventDetailItemsFromRaw>[0]
): HubSpecialEventSummary[] {
  const { events } = buildSpecialEventDetailItemsFromRaw(params);
  return events
    .filter(
      (ev) => ev.status !== "archived" && ev.publishState === "published"
    )
    .map((ev) => toHubSpecialEventSummary(ev));
}

function buildConditionMapFromRows(
  rows: ReadonlyArray<{
    id: string;
    playerId: string;
    status: string;
    startDate: string;
    endDate: string | null;
  }>
): Map<string, PlayerConditionPeriod[]> {
  const map = new Map<string, PlayerConditionPeriod[]>();
  for (const r of rows) {
    if (
      r.status !== "restricted" &&
      r.status !== "rehab" &&
      r.status !== "on_leave"
    ) {
      continue;
    }
    const list = map.get(r.playerId) || [];
    list.push({
      id: r.id,
      playerId: r.playerId,
      status: r.status,
      startDate: r.startDate,
      endDate: r.endDate,
    });
    map.set(r.playerId, list);
  }
  return map;
}

function resolveCallerDisplayName(
  access: CallerTeamAccess,
  explicitName?: string | null
): string {
  return (
    (explicitName || "").trim() ||
    access.primaryUserName ||
    access.headerUserName ||
    access.sessionUser?.name ||
    "メンバー"
  );
}

/**
 * GET /api/liff/special-events/resolve-map?url=...
 * Googleマップ共有リンク（maps.app.goo.gl 短縮URLや <iframe> タグ含む）から埋め込み地図URLを解決する
 */
liffSpecialEventsRouter.get("/resolve-map", async (c) => {
  const rawUrl = c.req.query("url") || "";
  const normalizedUrl = sanitizeSafeOptionalUrl(rawUrl);
  if (!normalizedUrl) {
    return c.json({
      success: true,
      normalizedUrl: "",
      embedMapUrl: "",
    });
  }
  try {
    const embedMapUrl = await resolveEmbedMapUrlAsync(normalizedUrl);
    return c.json({
      success: true,
      normalizedUrl,
      embedMapUrl,
    });
  } catch {
    return c.json({
      success: true,
      normalizedUrl,
      embedMapUrl: buildGoogleMapsEmbedFromUrl(normalizedUrl),
    });
  }
});

/**
 * GET /api/liff/special-events?teamId=xxx
 */
liffSpecialEventsRouter.get("/", async (c) => {
  const teamId = (c.req.query("teamId") || "").trim();
  const queryUserName = c.req.query("userName") || "";

  try {
    if (!teamId || teamId === "demo-team") {
      const demo = buildDemoSpecialEventsBundle();
      return c.json({
        success: true,
        isDemo: true,
        myHouseholdKey: demo.myHouseholdKey,
        myMemberId: "demo-mother-1",
        viewerCandidates: demo.viewerCandidates,
        events: demo.events,
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.canAccessTeam(teamId)) {
      return c.json(
        {
          success: false,
          error: "このチームへのアクセス権限がありません",
          isForbidden: true,
        },
        403
      );
    }

    const db = drizzle(c.env.DB);
    const [
      eventRows,
      responseRows,
      playerRows,
      memberRows,
      relationRows,
      condPeriodRows,
    ] = await db.batch([
      db
        .select()
        .from(teamSpecialEvents)
        .where(eq(teamSpecialEvents.teamId, teamId))
        .orderBy(desc(teamSpecialEvents.createdAt)),
      db
        .select()
        .from(teamSpecialEventResponses)
        .where(eq(teamSpecialEventResponses.teamId, teamId)),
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
        .where(eq(players.teamId, teamId)),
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
        .where(eq(teamMembers.teamId, teamId)),
      db
        .select({
          parentId: parentChildRelations.parentId,
          childId: parentChildRelations.childId,
        })
        .from(parentChildRelations)
        .where(eq(parentChildRelations.teamId, teamId)),
      db
        .select({
          id: playerConditionPeriods.id,
          playerId: playerConditionPeriods.playerId,
          status: playerConditionPeriods.status,
          startDate: playerConditionPeriods.startDate,
          endDate: playerConditionPeriods.endDate,
        })
        .from(playerConditionPeriods)
        .where(eq(playerConditionPeriods.teamId, teamId)),
    ]);

    const condMap = buildConditionMapFromRows(condPeriodRows);
    const enrichedPlayers = playerRows.map((p) => ({
      ...p,
      conditionPeriods: condMap.get(p.id) || [],
    }));

    const resolvedEmbedEntries = await Promise.all(
      eventRows.map(async (ev) => {
        if (!ev.locationUrl) return [ev.id, ""] as const;
        const embed = await resolveEmbedMapUrlAsync(ev.locationUrl);
        return [ev.id, embed] as const;
      })
    );
    const resolvedEmbedMapByEventId = new Map<string, string>();
    for (const [evId, embed] of resolvedEmbedEntries) {
      if (embed) resolvedEmbedMapByEventId.set(evId, embed);
    }

    const isTeamManager = isTeamSpecialEventManager(access, teamId);
    const callerMemberIds = resolveCallerMemberIdsFromAccess(
      access,
      teamId,
      memberRows
    );

    const teamRoleDefinitions = access.getTeamRoleDefinitions?.(teamId);

    const built = buildSpecialEventDetailItemsFromRaw({
      eventRows,
      responseRows,
      players: enrichedPlayers,
      teamMembers: memberRows,
      relations: relationRows,
      candidateUserIds: access.candidateUserIds,
      callerMemberIds,
      callerUserName: resolveCallerDisplayName(access, queryUserName),
      canManagePlayers: isTeamManager,
      resolvedEmbedMapByEventId,
      roleDefinitions: teamRoleDefinitions,
    });

    const canCreateOrEditAny =
      isTeamManager || built.events.some((ev) => ev.canManageThisEvent);

    return c.json({
      success: true,
      isDemo: false,
      myHouseholdKey: built.myHouseholdKey,
      myMemberId: callerMemberIds[0] || null,
      viewerCandidates: canCreateOrEditAny
        ? buildViewerCandidatesFromTeamMembers(memberRows, teamRoleDefinitions)
        : [],
      events: built.events,
    });
  } catch (err: unknown) {
    console.error("[GET /api/liff/special-events Error]:", err);
    return c.json(
      {
        success: false,
        error: "行事・アンケート一覧の取得に失敗しました",
      },
      500
    );
  }
});

interface UpsertSpecialEventBody {
  teamId?: string;
  title?: string;
  groupTitle?: string | null;
  category?: string;
  mode?: string;
  responseUnit?: string | null;
  status?: string;
  publishDate?: string | null;
  eventDate?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  location?: string | null;
  locationUrl?: string | null;
  venueSiteUrl?: string | null;
  interimDeadlineDate?: string | null;
  deadlineDate?: string | null;
  description?: string | null;
  importantNotice?: string | null;
  includeStaff?: boolean;
  includePlayers?: boolean;
  allowCompanions?: boolean;
  useFeeCalculation?: boolean;
  feeTiers?: unknown;
  candidateDates?: unknown;
  questions?: unknown;
  resultsVisibility?: string;
  resultViewerMemberIds?: unknown;
  createdByName?: string;
}

/**
 * PATCH /api/liff/special-events/group-rename — 同一くくり（グループ名）の一括名称変更・解除
 */
liffSpecialEventsRouter.patch("/group-rename", async (c) => {
  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      oldGroupTitle?: string;
      newGroupTitle?: string | null;
    };
    const teamId = (body.teamId || "").trim();
    const oldGroupTitle = normalizeSpecialEventGroupTitle(body.oldGroupTitle);
    const newGroupTitle = normalizeSpecialEventGroupTitle(body.newGroupTitle);

    if (!teamId || !oldGroupTitle) {
      return c.json(
        { success: false, error: "対象のチームまたはくくり名が指定されていません" },
        400
      );
    }

    if (teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        oldGroupTitle,
        newGroupTitle,
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (
      !access.canEditScheduleForTeam(teamId) &&
      !access.canManagePlayersForTeam(teamId) &&
      !access.canManageTeamId(teamId)
    ) {
      return c.json(
        { success: false, error: "くくり名の変更権限がありません" },
        403
      );
    }

    const db = drizzle(c.env.DB);
    await db
      .update(teamSpecialEvents)
      .set({
        groupTitle: newGroupTitle,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(teamSpecialEvents.teamId, teamId),
          eq(teamSpecialEvents.groupTitle, oldGroupTitle)
        )
      );

    return c.json({
      success: true,
      oldGroupTitle,
      newGroupTitle,
    });
  } catch (err: unknown) {
    console.error("[PATCH /api/liff/special-events/group-rename Error]:", err);
    return c.json(
      { success: false, error: "くくり名の変更に失敗しました" },
      500
    );
  }
});

/**
 * POST /api/liff/special-events — 新規作成
 */
liffSpecialEventsRouter.post("/", async (c) => {
  try {
    const body = (await c.req.json()) as UpsertSpecialEventBody;
    const teamId = (body.teamId || "").trim();
    const title = (body.title || "").trim().slice(0, 100);

    if (!teamId) {
      return c.json({ success: false, error: "対象チームが指定されていません" }, 400);
    }
    if (!title) {
      return c.json({ success: false, error: "イベント・アンケート名を入力してください" }, 400);
    }

    const interimDeadlineDate = sanitizeOptionalDateStr(
      body.interimDeadlineDate
    );
    const deadlineDate = sanitizeOptionalDateStr(body.deadlineDate);
    if (
      interimDeadlineDate &&
      deadlineDate &&
      interimDeadlineDate > deadlineDate
    ) {
      return c.json(
        {
          success: false,
          error:
            "中間回答期限は、最終回答期限（最終日）と同じか前の日付を指定してください",
        },
        400
      );
    }

    if (teamId === "demo-team") {
      const demoLocationUrl = sanitizeSafeOptionalUrl(body.locationUrl);
      const demoVenueSiteUrl = sanitizeSafeOptionalUrl(body.venueSiteUrl);
      const demoEmbedMapUrl = demoLocationUrl
        ? await resolveEmbedMapUrlAsync(demoLocationUrl)
        : "";
      return c.json({
        success: true,
        isDemo: true,
        id: `demo-spev-${Date.now()}`,
        locationUrl: demoLocationUrl,
        venueSiteUrl: demoVenueSiteUrl,
        embedMapUrl: demoEmbedMapUrl || undefined,
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!isTeamSpecialEventManager(access, teamId)) {
      return c.json(
        { success: false, error: "行事・アンケートの作成権限がありません" },
        403
      );
    }

    const mode = normalizeSpecialEventMode(body.mode);
    const responseUnit = normalizeSpecialEventResponseUnit(
      body.responseUnit,
      mode
    );
    const groupTitle = normalizeSpecialEventGroupTitle(body.groupTitle);
    const category = normalizeSpecialEventCategory(
      body.category ?? (mode === "survey" ? "survey" : undefined)
    );
    const status = normalizeSpecialEventStatus(body.status);
    const publishDate = sanitizeOptionalDateStr(body.publishDate);
    if (
      status !== "draft" &&
      publishDate &&
      deadlineDate &&
      publishDate > deadlineDate
    ) {
      return c.json(
        {
          success: false,
          error:
            "公開予約日は、最終回答期限（最終日）と同じか前の日付を指定してください",
        },
        400
      );
    }
    const isSurveyOnly = mode === "survey";
    const eventDate = mode === "rsvp" ? sanitizeOptionalDateStr(body.eventDate) : null;
    const startTime = isSurveyOnly ? null : sanitizeOptionalTimeStr(body.startTime);
    const endTime = isSurveyOnly ? null : sanitizeOptionalTimeStr(body.endTime);
    const location = isSurveyOnly ? "" : (body.location || "").trim().slice(0, 120);
    const locationUrl = isSurveyOnly ? "" : sanitizeSafeOptionalUrl(body.locationUrl);
    const venueSiteUrl = isSurveyOnly ? "" : sanitizeSafeOptionalUrl(body.venueSiteUrl);
    const description = (body.description || "").trim().slice(0, 4000);
    const importantNotice = (body.importantNotice || "").trim().slice(0, 4000);
    const includeStaff =
      isSurveyOnly && responseUnit === "player"
        ? false
        : body.includeStaff !== false;
    const includePlayers =
      isSurveyOnly && responseUnit === "player"
        ? true
        : body.includePlayers !== false;
    const allowCompanions = isSurveyOnly ? false : body.allowCompanions !== false;
    const useFeeCalculation = isSurveyOnly ? false : body.useFeeCalculation !== false;
    const feeTiers = isSurveyOnly ? [] : normalizeSpecialEventFeeTiers(body.feeTiers);
    const candidateDates = isSurveyOnly
      ? []
      : normalizeCandidateDates(body.candidateDates);
    const questions = normalizeSurveyQuestions(body.questions);
    const resultsVisibility = normalizeSpecialEventResultsVisibility(
      body.resultsVisibility
    );
    const requestedViewerIds =
      resultsVisibility === "selected_members"
        ? normalizeResultViewerMemberIds(body.resultViewerMemberIds)
        : [];

    if (status !== "draft" && mode === "date_poll" && candidateDates.length === 0) {
      return c.json(
        {
          success: false,
          error: "候補日アンケートでは候補日を1つ以上追加してください",
        },
        400
      );
    }
    if (status !== "draft" && isSurveyOnly && questions.length === 0) {
      return c.json(
        {
          success: false,
          error: "単純アンケートでは設問を1つ以上追加してください",
        },
        400
      );
    }

    const db = drizzle(c.env.DB);
    let validatedViewerIds: string[] = [];
    if (resultsVisibility === "selected_members" && requestedViewerIds.length > 0) {
      const teamMemberRows = await db
        .select({ id: teamMembers.id, status: teamMembers.status })
        .from(teamMembers)
        .where(eq(teamMembers.teamId, teamId))
        .all();
      const validMemberIdSet = new Set(
        teamMemberRows
          .filter((m) => !m.status || m.status === "active")
          .map((m) => m.id)
      );
      validatedViewerIds = requestedViewerIds.filter((id) =>
        validMemberIdSet.has(id)
      );
    }

    const newId = `spev_${crypto.randomUUID().replace(/-/g, "")}`;
    const now = new Date();
    const creatorName = resolveCallerDisplayName(access, body.createdByName);

    await db.insert(teamSpecialEvents).values({
      id: newId,
      teamId,
      title,
      groupTitle,
      category,
      mode,
      responseUnit,
      status,
      publishDate,
      eventDate,
      startTime,
      endTime,
      location,
      locationUrl,
      venueSiteUrl,
      interimDeadlineDate,
      deadlineDate,
      description,
      importantNotice,
      includeStaff,
      includePlayers,
      allowCompanions,
      useFeeCalculation,
      feeTiersJson: JSON.stringify(feeTiers),
      candidateDatesJson: JSON.stringify(candidateDates),
      questionsJson: JSON.stringify(questions),
      resultsVisibility,
      resultViewerMemberIdsJson: JSON.stringify(validatedViewerIds),
      createdByUserId: access.primaryUserId || null,
      createdByName: creatorName.slice(0, 60),
      createdAt: now,
      updatedAt: now,
    });

    return c.json({
      success: true,
      id: newId,
      locationUrl,
      venueSiteUrl,
    });
  } catch (err: unknown) {
    console.error("[POST /api/liff/special-events Error]:", err);
    return c.json(
      { success: false, error: "行事・アンケートの作成に失敗しました" },
      500
    );
  }
});

/**
 * PUT /api/liff/special-events/:specialEventId — 更新（候補日決定による本出欠切替を含む）
 */
liffSpecialEventsRouter.put("/:specialEventId", async (c) => {
  const specialEventId = (c.req.param("specialEventId") || "").trim();

  try {
    const body = (await c.req.json()) as UpsertSpecialEventBody;

    if (specialEventId.startsWith("demo-") || body.teamId === "demo-team") {
      const demoInterim = sanitizeOptionalDateStr(body.interimDeadlineDate);
      const demoFinal = sanitizeOptionalDateStr(body.deadlineDate);
      if (demoInterim && demoFinal && demoInterim > demoFinal) {
        return c.json(
          {
            success: false,
            error:
              "中間回答期限は、最終回答期限（最終日）と同じか前の日付を指定してください",
          },
          400
        );
      }
      const demoLocationUrl =
        body.locationUrl !== undefined
          ? sanitizeSafeOptionalUrl(body.locationUrl)
          : undefined;
      const demoVenueSiteUrl =
        body.venueSiteUrl !== undefined
          ? sanitizeSafeOptionalUrl(body.venueSiteUrl)
          : undefined;
      const demoEmbedMapUrl =
        demoLocationUrl !== undefined
          ? demoLocationUrl
            ? await resolveEmbedMapUrlAsync(demoLocationUrl)
            : ""
          : undefined;
      return c.json({
        success: true,
        isDemo: true,
        id: specialEventId,
        locationUrl: demoLocationUrl,
        venueSiteUrl: demoVenueSiteUrl,
        embedMapUrl: demoEmbedMapUrl,
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const db = drizzle(c.env.DB);
    const existing = await db
      .select()
      .from(teamSpecialEvents)
      .where(eq(teamSpecialEvents.id, specialEventId))
      .get();

    if (!existing) {
      return c.json(
        { success: false, error: "対象の行事・アンケートが見つかりません" },
        404
      );
    }

    const access = await resolveCallerTeamAccess(c);
    const existingMemberRows = await db
      .select({
        id: teamMembers.id,
        userId: teamMembers.userId,
        status: teamMembers.status,
      })
      .from(teamMembers)
      .where(eq(teamMembers.teamId, existing.teamId))
      .all();

    const existingVisibility = normalizeSpecialEventResultsVisibility(
      existing.resultsVisibility
    );
    const existingViewerIds =
      existingVisibility === "selected_members"
        ? normalizeResultViewerMemberIds(existing.resultViewerMemberIdsJson)
        : [];
    const existingAccess = evaluateSpecialEventResultAccess({
      resultsVisibility: existingVisibility,
      resultViewerMemberIds: existingViewerIds,
      createdByUserId: existing.createdByUserId,
      candidateUserIds: access.candidateUserIds,
      callerMemberIds: resolveCallerMemberIdsFromAccess(
        access,
        existing.teamId,
        existingMemberRows
      ),
      isTeamEventManager: isTeamSpecialEventManager(access, existing.teamId),
    });

    if (!existingAccess.canManageThisEvent) {
      return c.json(
        {
          success: false,
          error:
            existingVisibility === "selected_members"
              ? "指定メンバー限定アンケートのため、作成者または許可された管理者のみ編集できます"
              : "行事・アンケートの編集権限がありません",
        },
        403
      );
    }

    const title =
      body.title !== undefined
        ? body.title.trim().slice(0, 100)
        : existing.title;
    if (!title) {
      return c.json({ success: false, error: "イベント・アンケート名を入力してください" }, 400);
    }

    const mode =
      body.mode !== undefined
        ? normalizeSpecialEventMode(body.mode)
        : normalizeSpecialEventMode(existing.mode);
    const responseUnit = normalizeSpecialEventResponseUnit(
      body.responseUnit !== undefined ? body.responseUnit : existing.responseUnit,
      mode
    );
    const groupTitle =
      body.groupTitle !== undefined
        ? normalizeSpecialEventGroupTitle(body.groupTitle)
        : normalizeSpecialEventGroupTitle(existing.groupTitle);
    const category =
      body.category !== undefined
        ? normalizeSpecialEventCategory(body.category)
        : normalizeSpecialEventCategory(existing.category);
    const status =
      body.status !== undefined
        ? normalizeSpecialEventStatus(body.status)
        : normalizeSpecialEventStatus(existing.status);
    const publishDate =
      body.publishDate !== undefined
        ? sanitizeOptionalDateStr(body.publishDate)
        : existing.publishDate || null;
    const isSurveyOnly = mode === "survey";

    const eventDate =
      mode === "rsvp"
        ? body.eventDate !== undefined
          ? sanitizeOptionalDateStr(body.eventDate)
          : existing.eventDate
        : null;
    const startTime = isSurveyOnly
      ? null
      : body.startTime !== undefined
      ? sanitizeOptionalTimeStr(body.startTime)
      : existing.startTime;
    const endTime = isSurveyOnly
      ? null
      : body.endTime !== undefined
      ? sanitizeOptionalTimeStr(body.endTime)
      : existing.endTime;
    const interimDeadlineDate =
      body.interimDeadlineDate !== undefined
        ? sanitizeOptionalDateStr(body.interimDeadlineDate)
        : existing.interimDeadlineDate;
    const deadlineDate =
      body.deadlineDate !== undefined
        ? sanitizeOptionalDateStr(body.deadlineDate)
        : existing.deadlineDate;
    if (
      interimDeadlineDate &&
      deadlineDate &&
      interimDeadlineDate > deadlineDate
    ) {
      return c.json(
        {
          success: false,
          error:
            "中間回答期限は、最終回答期限（最終日）と同じか前の日付を指定してください",
        },
        400
      );
    }
    if (
      status !== "draft" &&
      publishDate &&
      deadlineDate &&
      publishDate > deadlineDate
    ) {
      return c.json(
        {
          success: false,
          error:
            "公開予約日は、最終回答期限（最終日）と同じか前の日付を指定してください",
        },
        400
      );
    }
    const location = isSurveyOnly
      ? ""
      : body.location !== undefined
      ? (body.location || "").trim().slice(0, 120)
      : existing.location || "";
    const locationUrl = isSurveyOnly
      ? ""
      : body.locationUrl !== undefined
      ? sanitizeSafeOptionalUrl(body.locationUrl)
      : existing.locationUrl || "";
    const venueSiteUrl = isSurveyOnly
      ? ""
      : body.venueSiteUrl !== undefined
      ? sanitizeSafeOptionalUrl(body.venueSiteUrl)
      : existing.venueSiteUrl || "";
    const description =
      body.description !== undefined
        ? (body.description || "").trim().slice(0, 4000)
        : existing.description || "";
    const importantNotice =
      body.importantNotice !== undefined
        ? (body.importantNotice || "").trim().slice(0, 4000)
        : existing.importantNotice || "";
    const includeStaff =
      isSurveyOnly && responseUnit === "player"
        ? false
        : body.includeStaff !== undefined
        ? Boolean(body.includeStaff)
        : existing.includeStaff !== false;
    const includePlayers =
      isSurveyOnly && responseUnit === "player"
        ? true
        : body.includePlayers !== undefined
        ? Boolean(body.includePlayers)
        : existing.includePlayers !== false;
    const allowCompanions = isSurveyOnly
      ? false
      : body.allowCompanions !== undefined
      ? Boolean(body.allowCompanions)
      : Boolean(existing.allowCompanions);
    const useFeeCalculation = isSurveyOnly
      ? false
      : body.useFeeCalculation !== undefined
      ? Boolean(body.useFeeCalculation)
      : Boolean(existing.useFeeCalculation);
    const feeTiers = isSurveyOnly
      ? []
      : body.feeTiers !== undefined
      ? normalizeSpecialEventFeeTiers(body.feeTiers)
      : normalizeSpecialEventFeeTiers(existing.feeTiersJson);
    const candidateDates = isSurveyOnly
      ? []
      : body.candidateDates !== undefined
      ? normalizeCandidateDates(body.candidateDates)
      : normalizeCandidateDates(existing.candidateDatesJson);
    const questions =
      body.questions !== undefined
        ? normalizeSurveyQuestions(body.questions)
        : normalizeSurveyQuestions(existing.questionsJson);

    const resultsVisibility =
      body.resultsVisibility !== undefined
        ? normalizeSpecialEventResultsVisibility(body.resultsVisibility)
        : existingVisibility;
    const rawViewerIds =
      resultsVisibility === "selected_members"
        ? body.resultViewerMemberIds !== undefined
          ? normalizeResultViewerMemberIds(body.resultViewerMemberIds)
          : existingViewerIds
        : [];
    const validActiveMemberIdSet = new Set(
      existingMemberRows
        .filter((m) => !m.status || m.status === "active")
        .map((m) => m.id)
    );
    const validatedViewerIds = rawViewerIds.filter((id) =>
      validActiveMemberIdSet.has(id)
    );

    if (status !== "draft" && mode === "date_poll" && candidateDates.length === 0) {
      return c.json(
        {
          success: false,
          error: "候補日アンケートでは候補日を1つ以上残してください",
        },
        400
      );
    }
    if (status !== "draft" && isSurveyOnly && questions.length === 0) {
      return c.json(
        {
          success: false,
          error: "単純アンケートでは設問を1つ以上残してください",
        },
        400
      );
    }

    await db
      .update(teamSpecialEvents)
      .set({
        title,
        groupTitle,
        category,
        mode,
        responseUnit,
        status,
        publishDate,
        eventDate,
        startTime,
        endTime,
        location,
        locationUrl,
        venueSiteUrl,
        interimDeadlineDate,
        deadlineDate,
        description,
        importantNotice,
        includeStaff,
        includePlayers,
        allowCompanions,
        useFeeCalculation,
        feeTiersJson: JSON.stringify(feeTiers),
        candidateDatesJson: JSON.stringify(candidateDates),
        questionsJson: JSON.stringify(questions),
        resultsVisibility,
        resultViewerMemberIdsJson: JSON.stringify(validatedViewerIds),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(teamSpecialEvents.id, specialEventId),
          eq(teamSpecialEvents.teamId, existing.teamId)
        )
      );

    return c.json({
      success: true,
      id: specialEventId,
      locationUrl,
      venueSiteUrl,
    });
  } catch (err: unknown) {
    console.error("[PUT /api/liff/special-events/:id Error]:", err);
    return c.json(
      { success: false, error: "行事・アンケートの更新に失敗しました" },
      500
    );
  }
});

/**
 * DELETE /api/liff/special-events/:specialEventId — 削除（指導者・管理者または作成者本人）
 */
liffSpecialEventsRouter.delete("/:specialEventId", async (c) => {
  const specialEventId = (c.req.param("specialEventId") || "").trim();
  const queryTeamId = (c.req.query("teamId") || "").trim();

  try {
    if (specialEventId.startsWith("demo-") || queryTeamId === "demo-team") {
      return c.json({ success: true, isDemo: true });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const db = drizzle(c.env.DB);
    const existing = await db
      .select()
      .from(teamSpecialEvents)
      .where(eq(teamSpecialEvents.id, specialEventId))
      .get();

    if (!existing) {
      return c.json(
        { success: false, error: "対象の行事・アンケートが見つかりません" },
        404
      );
    }

    const access = await resolveCallerTeamAccess(c);
    const delMemberRows = await db
      .select({
        id: teamMembers.id,
        userId: teamMembers.userId,
        status: teamMembers.status,
      })
      .from(teamMembers)
      .where(eq(teamMembers.teamId, existing.teamId))
      .all();
    const delVisibility = normalizeSpecialEventResultsVisibility(
      existing.resultsVisibility
    );
    const delViewerIds =
      delVisibility === "selected_members"
        ? normalizeResultViewerMemberIds(existing.resultViewerMemberIdsJson)
        : [];
    const delAccess = evaluateSpecialEventResultAccess({
      resultsVisibility: delVisibility,
      resultViewerMemberIds: delViewerIds,
      createdByUserId: existing.createdByUserId,
      candidateUserIds: access.candidateUserIds,
      callerMemberIds: resolveCallerMemberIdsFromAccess(
        access,
        existing.teamId,
        delMemberRows
      ),
      isTeamEventManager: isTeamSpecialEventManager(access, existing.teamId),
    });

    if (!delAccess.canManageThisEvent) {
      return c.json(
        {
          success: false,
          error:
            delVisibility === "selected_members"
              ? "指定メンバー限定アンケートのため、作成者または許可された管理者のみ削除できます"
              : "削除できるのは予定・行事編集権限メンバーまたは作成者のみです",
        },
        403
      );
    }

    await db.batch([
      db
        .delete(teamSpecialEventResponses)
        .where(eq(teamSpecialEventResponses.specialEventId, specialEventId)),
      db
        .delete(teamSpecialEvents)
        .where(
          and(
            eq(teamSpecialEvents.id, specialEventId),
            eq(teamSpecialEvents.teamId, existing.teamId)
          )
        ),
    ]);

    return c.json({ success: true });
  } catch (err: unknown) {
    console.error("[DELETE /api/liff/special-events/:id Error]:", err);
    return c.json(
      { success: false, error: "行事・アンケートの削除に失敗しました" },
      500
    );
  }
});

interface RespondSpecialEventBody {
  teamId?: string;
  householdKey?: string;
  householdLabel?: string;
  memberEntries?: unknown;
  companions?: unknown;
  dateVotes?: unknown;
  surveyAnswers?: unknown;
  comment?: string;
  updatedByName?: string;
}

/**
 * POST /api/liff/special-events/:specialEventId/respond — 世帯・個人の出欠＆同伴家族＆アンケート回答保存
 */
liffSpecialEventsRouter.post("/:specialEventId/respond", async (c) => {
  const specialEventId = (c.req.param("specialEventId") || "").trim();

  try {
    const body = (await c.req.json()) as RespondSpecialEventBody;
    const householdKey = (body.householdKey || "").trim().slice(0, 80);
    const householdLabel =
      (body.householdLabel || "").trim().slice(0, 60) || "ご家族";

    if (!householdKey) {
      return c.json(
        { success: false, error: "回答対象の世帯が指定されていません" },
        400
      );
    }

    if (specialEventId.startsWith("demo-") || body.teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        householdKey,
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const db = drizzle(c.env.DB);
    const existingEvent = await db
      .select()
      .from(teamSpecialEvents)
      .where(eq(teamSpecialEvents.id, specialEventId))
      .get();

    if (!existingEvent) {
      return c.json(
        { success: false, error: "対象の行事・アンケートが見つかりません" },
        404
      );
    }

    const access = await resolveCallerTeamAccess(c);
    if (!access.canMutateTeamData(existingEvent.teamId)) {
      return c.json({ success: false, error: "回答権限がありません" }, 403);
    }

    const respVisibility = normalizeSpecialEventResultsVisibility(
      existingEvent.resultsVisibility
    );
    const respViewerIds =
      respVisibility === "selected_members"
        ? normalizeResultViewerMemberIds(existingEvent.resultViewerMemberIdsJson)
        : [];
    const respMemberRowsForAccess =
      respVisibility === "selected_members"
        ? await db
            .select({
              id: teamMembers.id,
              userId: teamMembers.userId,
              status: teamMembers.status,
            })
            .from(teamMembers)
            .where(eq(teamMembers.teamId, existingEvent.teamId))
            .all()
        : undefined;
    const respAccess = evaluateSpecialEventResultAccess({
      resultsVisibility: respVisibility,
      resultViewerMemberIds: respViewerIds,
      createdByUserId: existingEvent.createdByUserId,
      candidateUserIds: access.candidateUserIds,
      callerMemberIds: resolveCallerMemberIdsFromAccess(
        access,
        existingEvent.teamId,
        respMemberRowsForAccess
      ),
      isTeamEventManager: isTeamSpecialEventManager(access, existingEvent.teamId),
    });

    const isEventManager = respAccess.canManageThisEvent;
    const responseTodayKey = getTodayJstDateKey();
    const existingPublishEval = resolveSpecialEventPublishState(
      {
        status: normalizeSpecialEventStatus(existingEvent.status),
        publishDate: existingEvent.publishDate,
      },
      responseTodayKey
    );

    if (!existingPublishEval.isPubliclyVisible) {
      return c.json(
        {
          success: false,
          error:
            existingPublishEval.publishState === "scheduled"
              ? `このイベントは ${
                  formatDateKeyToJaLabel(existingEvent.publishDate) ||
                  existingEvent.publishDate
                } に公開予定です（公開後に回答できます）`
              : "このイベントは下書き状態のため、まだ回答できません",
        },
        400
      );
    }

    if (existingEvent.status !== "open" && !isEventManager) {
      return c.json(
        {
          success: false,
          error: "このイベントは受付を締め切っています（変更は幹事へご連絡ください）",
        },
        400
      );
    }

    const updaterName = resolveCallerDisplayName(access, body.updatedByName);

    if (!isEventManager) {
      const todayKey = getTodayJstDateKey();
      const [playerRows, memberRows, relationRows, condPeriodRows] =
        await db.batch([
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
            .where(eq(players.teamId, existingEvent.teamId)),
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
            .where(eq(teamMembers.teamId, existingEvent.teamId)),
          db
            .select({
              parentId: parentChildRelations.parentId,
              childId: parentChildRelations.childId,
            })
            .from(parentChildRelations)
            .where(eq(parentChildRelations.teamId, existingEvent.teamId)),
          db
            .select({
              id: playerConditionPeriods.id,
              playerId: playerConditionPeriods.playerId,
              status: playerConditionPeriods.status,
              startDate: playerConditionPeriods.startDate,
              endDate: playerConditionPeriods.endDate,
            })
            .from(playerConditionPeriods)
            .where(eq(playerConditionPeriods.teamId, existingEvent.teamId)),
        ]);

      const condMap = buildConditionMapFromRows(condPeriodRows);
      const enrichedPlayers = playerRows.map((p) => ({
        ...p,
        conditionPeriods: condMap.get(p.id) || [],
      }));

      const existingMode = normalizeSpecialEventMode(existingEvent.mode);
      const existingResponseUnit = normalizeSpecialEventResponseUnit(
        existingEvent.responseUnit,
        existingMode
      );
      const roster = buildTeamResponseUnits({
        players: enrichedPlayers,
        teamMembers: memberRows,
        relations: relationRows,
        candidateUserIds: access.candidateUserIds,
        callerUserName: updaterName,
        dateKey: existingEvent.eventDate || todayKey,
        todayKey,
        includeStaff: existingEvent.includeStaff !== false,
        includePlayers: existingEvent.includePlayers !== false,
        responseUnit: existingResponseUnit,
        roleDefinitions: access.getTeamRoleDefinitions?.(existingEvent.teamId),
      });

      if (
        roster.myEditableHouseholdKeys.length === 0 ||
        !roster.myEditableHouseholdKeys.includes(householdKey)
      ) {
        return c.json(
          {
            success: false,
            error: "他のご家庭・メンバーの回答を代理入力する権限がありません",
          },
          403
        );
      }
    }

    const existingModeForGuard = normalizeSpecialEventMode(existingEvent.mode);
    const existingUnitForGuard = normalizeSpecialEventResponseUnit(
      existingEvent.responseUnit,
      existingModeForGuard
    );
    const rawMemberEntries = normalizeMemberAttendanceEntries(body.memberEntries);
    const effectiveIncludePlayers =
      existingModeForGuard === "survey" && existingUnitForGuard === "player"
        ? true
        : existingEvent.includePlayers !== false;
    if (
      existingModeForGuard === "survey" &&
      existingUnitForGuard === "player" &&
      !householdKey.startsWith("ind_p_")
    ) {
      return c.json(
        {
          success: false,
          error: "このアンケートは在籍選手のみが回答対象です",
        },
        400
      );
    }
    if (
      existingEvent.includeStaff === false &&
      (householdKey.startsWith("hh_self_") ||
        (rawMemberEntries.length > 0 &&
          rawMemberEntries.every((e) => e.roleGroup === "staff")))
    ) {
      return c.json(
        {
          success: false,
          error: effectiveIncludePlayers
            ? "この行事・アンケートは選手・保護者ご家庭のみが対象です"
            : "この行事・アンケートは保護者のみが対象です",
        },
        400
      );
    }
    if (
      !effectiveIncludePlayers &&
      (householdKey.startsWith("ind_p_") ||
        (rawMemberEntries.length > 0 &&
          rawMemberEntries.every((e) => e.entityType === "player")))
    ) {
      return c.json(
        {
          success: false,
          error: "この行事・アンケートは選手を対象外としています",
        },
        400
      );
    }
    const memberEntries = effectiveIncludePlayers
      ? rawMemberEntries
      : rawMemberEntries.filter((e) => e.entityType !== "player");
    const companions =
      existingModeForGuard !== "survey" && existingEvent.allowCompanions
        ? normalizeCompanionsList(body.companions)
        : [];
    const dateVotes = normalizeDateVotesList(body.dateVotes);
    const surveyAnswers = normalizeSurveyAnswersMap(body.surveyAnswers);
    const comment = (body.comment || "").trim().slice(0, 500);
    const now = new Date();
    const responseId = `sper_${crypto.randomUUID().replace(/-/g, "")}`;

    await db
      .insert(teamSpecialEventResponses)
      .values({
        id: responseId,
        specialEventId,
        teamId: existingEvent.teamId,
        householdKey,
        householdLabel,
        memberEntriesJson: JSON.stringify(memberEntries),
        companionsJson: JSON.stringify(companions),
        dateVotesJson: JSON.stringify(dateVotes),
        surveyAnswersJson: JSON.stringify(surveyAnswers),
        comment,
        feePaid: false,
        updatedByUserId: access.primaryUserId || null,
        updatedByName: updaterName.slice(0, 60),
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          teamSpecialEventResponses.specialEventId,
          teamSpecialEventResponses.householdKey,
        ],
        set: {
          householdLabel,
          memberEntriesJson: JSON.stringify(memberEntries),
          companionsJson: JSON.stringify(companions),
          dateVotesJson: JSON.stringify(dateVotes),
          surveyAnswersJson: JSON.stringify(surveyAnswers),
          comment,
          updatedByUserId: access.primaryUserId || null,
          updatedByName: updaterName.slice(0, 60),
          updatedAt: now,
        },
      });

    return c.json({
      success: true,
      householdKey,
    });
  } catch (err: unknown) {
    console.error("[POST /api/liff/special-events/:id/respond Error]:", err);
    return c.json({ success: false, error: "回答の保存に失敗しました" }, 500);
  }
});

interface ToggleFeePaidBody {
  teamId?: string;
  householdKey?: string;
  feePaid?: boolean;
}

/**
 * PATCH /api/liff/special-events/:specialEventId/fee-paid — 幹事・会計用の集金済チェック更新
 */
liffSpecialEventsRouter.patch("/:specialEventId/fee-paid", async (c) => {
  const specialEventId = (c.req.param("specialEventId") || "").trim();

  try {
    const body = (await c.req.json()) as ToggleFeePaidBody;
    const householdKey = (body.householdKey || "").trim();
    const feePaid = Boolean(body.feePaid);

    if (!householdKey) {
      return c.json(
        { success: false, error: "対象世帯が指定されていません" },
        400
      );
    }

    if (specialEventId.startsWith("demo-") || body.teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        householdKey,
        feePaid,
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const db = drizzle(c.env.DB);
    const existingEvent = await db
      .select()
      .from(teamSpecialEvents)
      .where(eq(teamSpecialEvents.id, specialEventId))
      .get();

    if (!existingEvent) {
      return c.json(
        { success: false, error: "対象のイベントが見つかりません" },
        404
      );
    }

    const access = await resolveCallerTeamAccess(c);
    const feeVisibility = normalizeSpecialEventResultsVisibility(
      existingEvent.resultsVisibility
    );
    const feeViewerIds =
      feeVisibility === "selected_members"
        ? normalizeResultViewerMemberIds(existingEvent.resultViewerMemberIdsJson)
        : [];
    const feeMemberRows =
      feeVisibility === "selected_members"
        ? await db
            .select({
              id: teamMembers.id,
              userId: teamMembers.userId,
              status: teamMembers.status,
            })
            .from(teamMembers)
            .where(eq(teamMembers.teamId, existingEvent.teamId))
            .all()
        : undefined;
    const feeAccess = evaluateSpecialEventResultAccess({
      resultsVisibility: feeVisibility,
      resultViewerMemberIds: feeViewerIds,
      createdByUserId: existingEvent.createdByUserId,
      candidateUserIds: access.candidateUserIds,
      callerMemberIds: resolveCallerMemberIdsFromAccess(
        access,
        existingEvent.teamId,
        feeMemberRows
      ),
      isTeamEventManager: isTeamSpecialEventManager(access, existingEvent.teamId),
    });
    if (!feeAccess.canManageThisEvent) {
      return c.json(
        { success: false, error: "集金状況の更新権限がありません" },
        403
      );
    }

    await db
      .update(teamSpecialEventResponses)
      .set({
        feePaid,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(teamSpecialEventResponses.specialEventId, specialEventId),
          eq(teamSpecialEventResponses.householdKey, householdKey)
        )
      );

    return c.json({
      success: true,
      householdKey,
      feePaid,
    });
  } catch (err: unknown) {
    console.error("[PATCH /api/liff/special-events/:id/fee-paid Error]:", err);
    return c.json(
      { success: false, error: "集金状況の更新に失敗しました" },
      500
    );
  }
});

export default liffSpecialEventsRouter;
