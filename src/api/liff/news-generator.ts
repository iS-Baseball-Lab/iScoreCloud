// filepath: src/api/liff/news-generator.ts
import { Hono, type Context } from "hono";
import type { drizzle } from "drizzle-orm/d1";
import { getCachedDrizzle } from "@/lib/worker-perf";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import * as schema from "@/db/schema";
import { computeRecentPitchWorkloadByPlayerId } from "@/api/teams/players";
import {
  ensureAllSchemasOnce,
  ensureMatchLineupColumns,
} from "@/lib/db-helper";
import {
  toMatchCalendarKey,
  toTimestampCalendarKey,
  type LineupTemplateItem,
  type MyLineupSlot,
  type OpponentBenchPlayer,
  type OpponentLineupSlot,
  type PlayerMatchAttendanceMap,
} from "@/lib/liff/demo-lineup";
import {
  getTodayJstDateKey,
  maskConditionPeriodsForViewer,
  resolveEffectivePlayerConditionOnDate,
  type PlayerConditionStatus,
} from "@/lib/liff/player-condition";
import { loadTeamPlayerConditionPeriodsMap } from "@/lib/player-roster-cleanup";
import {
  isAssigneeMatchingIdentity,
  parseMatchDayOpsJson,
  type LiffMyMatchIdentity,
} from "@/lib/liff/match-day-ops";
import {
  DEFAULT_PRACTICE_MATCH_LABEL,
  extractPracticeMatchLabelFromJson,
  extractScoreTeamNameModeFromJson,
} from "@/lib/liff/scorebook-symbol-rules";
import { parseLiffScoreSettingsJson } from "@/lib/liff/score-settings";
import {
  computeScoreboardSummary,
  hasMeaningfulDocLineupData,
  mergeSavedMatchLineupIntoDoc,
  sanitizeLiveReportDocument,
  serializeDocLineupForMatchStorage,
  splitLoadedMyLineupSlots,
  type LegacyPlayLogRow,
} from "@/lib/liff/live-report-v2";
import { resolveCallerTeamAccess } from "@/lib/team-access";
import type { WorkerEnv } from "@/types/api";
import type {
  LiveReportMatchOption,
  LiveReportRosterPlayer,
  LiveReportV2Document,
} from "@/types/live-report-v2";
import type {
  ScorebookSheetStructure,
  ScorebookV2AtBat,
} from "@/types/scorebook-v2";

const liffNewsGeneratorRouter = new Hono<{ Bindings: WorkerEnv }>();

const {
  organizations,
  teams,
  teamMembers,
  user: usersTable,
  players,
  lineupTemplates,
  events,
  attendances,
  matches,
  tournaments,
  venues,
  matchLineups,
  atBats,
  playLogs,
  matchScorebookSnapshots,
  matchLiveReports,
} = schema;

const IGNORED_GENERIC_NAMES = new Set([
  "ゲスト",
  "ゲストユーザー",
  "メンバー",
  "LINEユーザー",
  "undefined",
  "null",
]);

function safeParseIntArray(raw: string | null | undefined): number[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.map((n) => (typeof n === "number" ? n : Number(n) || 0));
  } catch {
    return [];
  }
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return (JSON.parse(raw) as T) ?? fallback;
  } catch {
    return fallback;
  }
}

function resolveOpponentBatterCountFromJson(raw: string | null | undefined): number {
  const arr = safeParseJson<unknown[]>(raw, []);
  if (!Array.isArray(arr) || arr.length === 0) return 9;
  let maxOrd = arr.length;
  for (const item of arr) {
    if (item && typeof item === "object") {
      const rec = item as Record<string, unknown>;
      const ord =
        typeof rec.battingOrder === "number"
          ? rec.battingOrder
          : typeof rec.order === "number"
          ? rec.order
          : 0;
      if (ord > maxOrd) maxOrd = ord;
    }
  }
  return Math.max(9, Math.min(25, Math.round(maxOrd)));
}

function trimPlayedInningScores(scores: ReadonlyArray<number | null>): number[] {
  let lastPlayedIdx = -1;
  for (let i = scores.length - 1; i >= 0; i--) {
    if (scores[i] !== null && scores[i] !== undefined) {
      lastPlayedIdx = i;
      break;
    }
  }
  if (lastPlayedIdx < 0) return [];
  return scores
    .slice(0, lastPlayedIdx + 1)
    .map((v) => (v === null || v === undefined ? 0 : Math.max(0, Math.round(v))));
}

function cleanReporterDisplayName(raw: string): string {
  return raw
    .replace(/\s*(さん|様|パパ|ママ|父|母)\s*$/g, "")
    .trim();
}

function sanitizeOwnerKey(raw: string | null | undefined): string {
  return (raw || "").trim().replace(/[^a-zA-Z0-9_-]/g, "");
}

function normalizeSimpleName(raw: string | null | undefined): string {
  return (raw || "")
    .replace(/[\s　()（）【】［］\[\]]+/g, "")
    .replace(/(?:さん|様|コーチ|監督|代表)$/g, "")
    .trim();
}

function extractMatchLineLiveAssignees(matchDayOpsRaw: string | null | undefined): {
  rawAssignees: string[];
  displayAssignees: string[];
} {
  const ops = parseMatchDayOpsJson(matchDayOpsRaw);
  const lineLiveRole = (ops.staffRoles || []).find(
    (r) => r.roleKey === "line_live" || r.roleLabel.includes("速報")
  );
  const rawAssignees = (lineLiveRole?.assignees || [])
    .map((s) => s.trim())
    .filter(Boolean);
  const displayAssignees = rawAssignees
    .map(cleanReporterDisplayName)
    .filter(Boolean);
  return { rawAssignees, displayAssignees };
}

interface CallerReporterContext {
  identity: LiffMyMatchIdentity & { userId: string | null };
  primaryOwnerKey: string;
  verifiedOwnerKeys: Set<string>;
  canManageOrScore: boolean;
  canMutate: boolean;
}

function resolveEffectiveOwnerKey(
  callerCtx: CallerReporterContext,
  rawClientOwnerKey: string | null | undefined
): string {
  const rawTrimmed = (rawClientOwnerKey || "").trim();
  const uPrefixedCandidate = rawTrimmed.startsWith("u:")
    ? sanitizeOwnerKey(rawTrimmed.slice(2))
    : "";
  const plainCandidate = sanitizeOwnerKey(rawTrimmed);

  if (callerCtx.identity.userId && callerCtx.primaryOwnerKey) {
    if (plainCandidate && callerCtx.verifiedOwnerKeys.has(plainCandidate)) {
      return plainCandidate;
    }
    if (
      uPrefixedCandidate &&
      callerCtx.verifiedOwnerKeys.has(uPrefixedCandidate)
    ) {
      return uPrefixedCandidate;
    }
    return callerCtx.primaryOwnerKey;
  }

  return uPrefixedCandidate || plainCandidate;
}

function doesOwnerKeyMatchCaller(
  callerCtx: CallerReporterContext,
  targetOwnerKey: string | null | undefined,
  effectiveOwnerKey: string
): boolean {
  if (!targetOwnerKey) return false;
  const trimmed = targetOwnerKey.trim();
  const cleanTarget = trimmed.startsWith("u:")
    ? sanitizeOwnerKey(trimmed.slice(2))
    : sanitizeOwnerKey(trimmed);
  if (!cleanTarget) return false;

  if (callerCtx.identity.userId && callerCtx.primaryOwnerKey) {
    return callerCtx.verifiedOwnerKeys.has(cleanTarget);
  }
  return Boolean(effectiveOwnerKey && cleanTarget === effectiveOwnerKey);
}

function parsePersonalFreeDraftId(
  draftId: string,
  expectedTeamId: string
): { ownerKey: string; freeId: string } | null {
  const prefix = `free:${expectedTeamId}:u:`;
  if (!draftId.startsWith(prefix)) return null;
  const rest = draftId.slice(prefix.length);
  const sepIdx = rest.indexOf(":");
  if (sepIdx <= 0) return null;
  const ownerKey = rest.slice(0, sepIdx);
  const freeId = rest.slice(sepIdx + 1);
  if (
    !/^[a-zA-Z0-9_-]+$/.test(ownerKey) ||
    !/^[a-zA-Z0-9_-]+$/.test(freeId)
  ) {
    return null;
  }
  return { ownerKey, freeId };
}

async function resolveCallerReporterContext(
  c: Context<{ Bindings: WorkerEnv }>,
  db: ReturnType<typeof drizzle>,
  teamId: string
): Promise<CallerReporterContext> {
  const access = await resolveCallerTeamAccess(c);
  const canManageOrScore =
    access.canManageTeamId(teamId) || access.canEditScoreForTeam(teamId);
  const canMutate = access.isAuthenticated && access.canMutateTeamData(teamId);

  const verifiedUserId = access.isAuthenticated
    ? access.primaryUserId || access.candidateUserIds[0] || null
    : null;
  const verifiedOwnerKeys = new Set<string>();
  if (access.isAuthenticated) {
    for (const cid of [access.primaryUserId, ...access.candidateUserIds]) {
      const sk = sanitizeOwnerKey(cid);
      if (sk) verifiedOwnerKeys.add(sk);
    }
  }
  const primaryOwnerKey = verifiedUserId ? sanitizeOwnerKey(verifiedUserId) : "";

  const [teamMemberRows, dbUserRows] = await Promise.all([
    db
      .select({
        id: teamMembers.id,
        userId: teamMembers.userId,
        name: teamMembers.name,
        status: teamMembers.status,
        role: teamMembers.role,
      })
      .from(teamMembers)
      .where(eq(teamMembers.teamId, teamId))
      .all()
      .catch(() => []),
    access.candidateUserIds.length > 0
      ? db
          .select({ id: usersTable.id, name: usersTable.name })
          .from(usersTable)
          .where(inArray(usersTable.id, access.candidateUserIds))
          .all()
          .catch(() => [])
      : Promise.resolve([]),
  ]);

  const activeMembers = teamMemberRows.filter(
    (m) =>
      (m.status || "active").toLowerCase() === "active" &&
      (m.role || "").toLowerCase() !== "pending"
  );

  const candidateIdSet = new Set(access.candidateUserIds);
  let matchedMember =
    activeMembers.find((m) => Boolean(m.userId && candidateIdSet.has(m.userId))) ||
    null;

  const grant = access.teamRoles.get(teamId);
  if (!matchedMember && grant?.memberId) {
    matchedMember = activeMembers.find((m) => m.id === grant.memberId) || null;
  }

  const nameCandidates = [
    access.headerUserName,
    access.sessionUser?.name || "",
    ...dbUserRows.map((u) => u.name || ""),
  ]
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !IGNORED_GENERIC_NAMES.has(s));

  if (!matchedMember && nameCandidates.length > 0) {
    for (const cand of nameCandidates) {
      const normCand = normalizeSimpleName(cand);
      if (normCand.length < 2) continue;
      const exact = activeMembers.find(
        (m) => normalizeSimpleName(m.name) === normCand
      );
      if (exact) {
        matchedMember = exact;
        break;
      }
    }
  }

  const displayName =
    nameCandidates[0] || matchedMember?.name?.trim() || null;

  return {
    identity: {
      userId: verifiedUserId,
      memberId: matchedMember?.id || null,
      memberName: matchedMember?.name?.trim() || null,
      displayName,
      childNames: [],
    },
    primaryOwnerKey,
    verifiedOwnerKeys,
    canManageOrScore,
    canMutate,
  };
}

function isCallerAssignedToLineLive(
  rawAssignees: ReadonlyArray<string>,
  identity: LiffMyMatchIdentity
): boolean {
  if (rawAssignees.length === 0) return false;
  return rawAssignees.some((person) =>
    isAssigneeMatchingIdentity(person, identity)
  );
}

interface EnrichedLiveReportRosterPlayer extends LiveReportRosterPlayer {
  todayPitches?: number;
  twoDaysAgoPitches?: number;
}

export interface ServerMatchBundlePayload {
  matchId: string;
  matchDate?: string | null;
  matchStatus?: string | null;
  matchCreatedAt?: number | null;
  opponentBatterCount?: number;
  tournamentRules?: {
    tournamentId: string | null;
    tournamentName: string | null;
    category: string | null;
    timeLimit: string | null;
    coldGameRule: string | null;
    tiebreakerRule: string | null;
    pitchLimitRule: string | null;
    bracketUrl: string | null;
  } | null;
  lineup: Array<{
    order: number;
    position: string;
    playerId: string | null;
    playerName: string;
    uniformNumber?: string;
  }>;
  dhStarterPitcher?: MyLineupSlot | null;
  opponentLineup?: OpponentLineupSlot[];
  opponentBench?: OpponentBenchPlayer[];
  myAttendance?: PlayerMatchAttendanceMap;
  scheduleAbsents?: string[];
  scorebookSnapshot: {
    topStructure: ScorebookSheetStructure | null;
    bottomStructure: ScorebookSheetStructure | null;
    topAtBats: ScorebookV2AtBat[];
    bottomAtBats: ScorebookV2AtBat[];
  } | null;
  playLogs: LegacyPlayLogRow[];
  cloudDraft: {
    draftId: string;
    report: LiveReportV2Document;
    editorOwnerKey: string | null;
    updatedByName: string | null;
    updatedAt: number;
  } | null;
}

async function loadEnrichedRosterPlayersForTeam(params: {
  d1: D1Database;
  db: ReturnType<typeof drizzle>;
  teamId: string;
  referenceDateKey: string;
  excludeMatchId: string;
  canViewConditionNotes: boolean;
}): Promise<EnrichedLiveReportRosterPlayer[]> {
  const {
    d1,
    db,
    teamId,
    referenceDateKey,
    excludeMatchId,
    canViewConditionNotes,
  } = params;
  const todayKey = getTodayJstDateKey();

  const [rawPlayerRows, periodsByPlayerId, workloadMap] = await Promise.all([
    db
      .select({
        id: players.id,
        name: players.name,
        uniformNumber: players.uniformNumber,
        mainPosition: players.primaryPosition,
        isActive: players.isActive,
        conditionStatus: players.conditionStatus,
        conditionNote: players.conditionNote,
        joinedAt: players.joinedAt,
        createdAt: players.createdAt,
      })
      .from(players)
      .where(eq(players.teamId, teamId))
      .all(),
    loadTeamPlayerConditionPeriodsMap(d1, teamId),
    computeRecentPitchWorkloadByPlayerId(
      d1,
      teamId,
      referenceDateKey,
      excludeMatchId
    ),
  ]);

  const toEpochSeconds = (val: Date | number | null | undefined): number | null => {
    if (!val) return null;
    if (val instanceof Date) {
      return Number.isNaN(val.getTime()) ? null : Math.floor(val.getTime() / 1000);
    }
    return typeof val === "number" && Number.isFinite(val) ? val : null;
  };

  return rawPlayerRows
    .map((p) => {
      const rawPeriods = periodsByPlayerId.get(p.id) || [];
      const eff = resolveEffectivePlayerConditionOnDate({
        conditionPeriods: rawPeriods,
        fallbackStatus: p.conditionStatus,
        fallbackNote: p.conditionNote,
        dateKey: referenceDateKey,
        todayKey,
      });
      const resolvedNote =
        eff.status !== "active"
          ? eff.note ?? p.conditionNote ?? null
          : p.conditionNote ?? null;
      const wl = workloadMap.get(p.id);
      return {
        id: p.id,
        name: p.name,
        uniformNumber: p.uniformNumber || "",
        mainPosition: p.mainPosition || null,
        isActive: p.isActive !== false,
        conditionStatus: eff.status as PlayerConditionStatus,
        conditionNote: canViewConditionNotes ? resolvedNote : null,
        conditionPeriods: maskConditionPeriodsForViewer(
          rawPeriods,
          canViewConditionNotes
        ),
        activeConditionPeriod: eff.period
          ? canViewConditionNotes
            ? eff.period
            : { ...eff.period, privateNote: null }
          : null,
        joinedAt: toEpochSeconds(p.joinedAt),
        createdAt: toEpochSeconds(p.createdAt),
        todayPitches: wl?.todayPitches || 0,
        yesterdayPitches: wl?.yesterdayPitches || 0,
        twoDaysAgoPitches: wl?.twoDaysAgoPitches || 0,
        last7DaysPitches: wl?.last7DaysPitches || 0,
        lastPitchedDate: wl?.lastPitchedDate || null,
        lastPitchedPitches: wl?.lastPitchedPitches || 0,
      };
    })
    .filter((p) => p.isActive !== false && p.conditionStatus !== "on_leave")
    .sort((a, b) => {
      const na = parseInt(a.uniformNumber, 10);
      const nb = parseInt(b.uniformNumber, 10);
      if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
      return a.uniformNumber.localeCompare(b.uniformNumber);
    });
}

async function loadMatchBundleFromDb(
  db: ReturnType<typeof drizzle>,
  teamId: string,
  matchId: string
): Promise<ServerMatchBundlePayload | null> {
  const matchRow = await db
    .select({
      id: matches.id,
      teamId: matches.teamId,
      date: matches.date,
      status: matches.status,
      createdAt: matches.createdAt,
      tournamentId: matches.tournamentId,
      myLineup: matches.myLineup,
      opponentLineup: matches.opponentLineup,
      opponentBench: matches.opponentBench,
      myAttendance: matches.myAttendance,
      tournamentName: tournaments.name,
      tournamentCategory: tournaments.category,
      tournamentTimeLimit: tournaments.timeLimit,
      tournamentColdGameRule: tournaments.coldGameRule,
      tournamentTiebreakerRule: tournaments.tiebreakerRule,
      tournamentPitchLimitRule: tournaments.pitchLimitRule,
      tournamentBracketUrl: tournaments.bracketUrl,
    })
    .from(matches)
    .leftJoin(tournaments, eq(matches.tournamentId, tournaments.id))
    .where(and(eq(matches.id, matchId), eq(matches.teamId, teamId)))
    .get();

  if (!matchRow) return null;

  const opponentBatterCount = resolveOpponentBatterCountFromJson(
    matchRow.opponentLineup
  );
  const draftId = `match:${matchId}`;
  const matchDateKey = toMatchCalendarKey(matchRow.date);

  const [lineupRows, snapRow, logRows, draftRow, teamEventRows] =
    await Promise.all([
      db
        .select({
          battingOrder: matchLineups.battingOrder,
          position: matchLineups.position,
          isStarting: matchLineups.isStarting,
          playerId: matchLineups.playerId,
          playerName: players.name,
          uniformNumber: players.uniformNumber,
        })
        .from(matchLineups)
        .leftJoin(players, eq(matchLineups.playerId, players.id))
        .where(eq(matchLineups.matchId, matchId))
        .orderBy(asc(matchLineups.battingOrder))
        .all()
        .catch(() => []),
      db
        .select()
        .from(matchScorebookSnapshots)
        .where(eq(matchScorebookSnapshots.matchId, matchId))
        .get()
        .catch(() => undefined),
      db
        .select({
          id: playLogs.id,
          inningText: playLogs.inningText,
          resultType: playLogs.resultType,
          description: playLogs.description,
        })
        .from(playLogs)
        .where(eq(playLogs.matchId, matchId))
        .orderBy(asc(playLogs.createdAt))
        .all()
        .catch(() => []),
      db
        .select()
        .from(matchLiveReports)
        .where(
          and(
            eq(matchLiveReports.id, draftId),
            eq(matchLiveReports.teamId, teamId)
          )
        )
        .get()
        .catch(() => undefined),
      matchDateKey
        ? db
            .select({ id: events.id, startAt: events.startAt })
            .from(events)
            .where(eq(events.teamId, teamId))
            .all()
            .catch(() => [])
        : Promise.resolve([]),
    ]);

  let scheduleAbsents: string[] = [];
  if (matchDateKey && teamEventRows.length > 0) {
    const sameDayEventIds = teamEventRows
      .filter((ev) => toTimestampCalendarKey(ev.startAt) === matchDateKey)
      .map((ev) => ev.id);
    if (sameDayEventIds.length > 0) {
      const attRows = await db
        .select({
          playerId: attendances.playerId,
          status: attendances.status,
        })
        .from(attendances)
        .where(inArray(attendances.eventId, sameDayEventIds))
        .all()
        .catch(() => []);
      const absSet = new Set<string>();
      for (const a of attRows) {
        if (a.playerId && a.status === "absent") {
          absSet.add(a.playerId);
        }
      }
      scheduleAbsents = Array.from(absSet);
    }
  }

  const parsedMyJson = safeParseJson<Array<Record<string, unknown>>>(
    matchRow.myLineup,
    []
  );
  const splitMy = splitLoadedMyLineupSlots(parsedMyJson);
  const hasJsonStarters =
    splitMy.battingSlots.some((s) => Boolean(s.playerId || s.name.trim())) ||
    Boolean(
      splitMy.dhPitcher &&
        (splitMy.dhPitcher.playerId || splitMy.dhPitcher.name.trim())
    );

  const starters = lineupRows.filter((r) => r.isStarting !== false);
  let resolvedLineup: ServerMatchBundlePayload["lineup"] = [];
  let resolvedDhStarterPitcher: MyLineupSlot | null = splitMy.dhPitcher;

  if (hasJsonStarters) {
    resolvedLineup = splitMy.battingSlots.map((s) => ({
      order: s.order,
      position: s.position || "打",
      playerId: s.playerId || null,
      playerName: s.name || "",
      ...(s.uniformNumber ? { uniformNumber: s.uniformNumber } : {}),
    }));
  } else if (starters.length > 0) {
    resolvedLineup = starters.map((r) => ({
      order: r.battingOrder,
      position: r.position || "打",
      playerId: r.playerId || null,
      playerName: r.playerName || "",
      ...(r.uniformNumber ? { uniformNumber: r.uniformNumber } : {}),
    }));
    resolvedDhStarterPitcher = null;
  }

  const rawOppJson = safeParseJson<Array<Record<string, unknown>>>(
    matchRow.opponentLineup,
    []
  );
  const resolvedOpponentLineup: OpponentLineupSlot[] = Array.isArray(rawOppJson)
    ? rawOppJson.map((item, idx) => ({
        order:
          typeof item.order === "number"
            ? item.order
            : typeof item.battingOrder === "number"
            ? item.battingOrder
            : idx + 1,
        position: typeof item.position === "string" ? item.position : "",
        name:
          typeof item.name === "string"
            ? item.name
            : typeof item.playerName === "string"
            ? item.playerName
            : "",
        uniformNumber:
          typeof item.uniformNumber === "string" ? item.uniformNumber : "",
      }))
    : [];

  const rawOppBenchJson = safeParseJson<Array<Record<string, unknown>>>(
    matchRow.opponentBench,
    []
  );
  const resolvedOpponentBench: OpponentBenchPlayer[] = Array.isArray(
    rawOppBenchJson
  )
    ? rawOppBenchJson.map((item, idx) => ({
        id: typeof item.id === "string" ? item.id : `opp-b-${idx + 1}`,
        name:
          typeof item.name === "string"
            ? item.name
            : typeof item.playerName === "string"
            ? item.playerName
            : "",
        uniformNumber:
          typeof item.uniformNumber === "string" ? item.uniformNumber : "",
        position: typeof item.position === "string" ? item.position : "",
      }))
    : [];

  const rawAttJson = safeParseJson<Record<string, unknown>>(
    matchRow.myAttendance,
    {}
  );
  const resolvedMyAttendance: PlayerMatchAttendanceMap = {};
  if (rawAttJson && typeof rawAttJson === "object" && !Array.isArray(rawAttJson)) {
    for (const [k, v] of Object.entries(rawAttJson)) {
      if (v === "bench" || v === "absent" || v === "excluded") {
        resolvedMyAttendance[k] = v;
      }
    }
  }

  let scorebookSnapshot: ServerMatchBundlePayload["scorebookSnapshot"] = null;
  if (snapRow) {
    const topStructure = safeParseJson<ScorebookSheetStructure | null>(
      snapRow.topStructureJson,
      null
    );
    const bottomStructure = safeParseJson<ScorebookSheetStructure | null>(
      snapRow.bottomStructureJson,
      null
    );
    const topAtBats = safeParseJson<ScorebookV2AtBat[]>(
      snapRow.topAtBatsJson,
      []
    );
    const bottomAtBats = safeParseJson<ScorebookV2AtBat[]>(
      snapRow.bottomAtBatsJson,
      []
    );
    if (topStructure || bottomStructure) {
      scorebookSnapshot = {
        topStructure,
        bottomStructure,
        topAtBats: Array.isArray(topAtBats) ? topAtBats : [],
        bottomAtBats: Array.isArray(bottomAtBats) ? bottomAtBats : [],
      };
    }
  }

  let cloudDraft: ServerMatchBundlePayload["cloudDraft"] = null;
  if (draftRow && draftRow.reportJson) {
    let parsedDoc = sanitizeLiveReportDocument(
      safeParseJson<unknown>(draftRow.reportJson, null)
    );
    if (parsedDoc) {
      if ((parsedDoc.opponentBatterCount || 9) === 9 && opponentBatterCount > 9) {
        parsedDoc.opponentBatterCount = opponentBatterCount;
      }
      parsedDoc = mergeSavedMatchLineupIntoDoc(
        parsedDoc,
        {
          myLineup: resolvedLineup.map((s) => ({
            order: s.order,
            position: s.position,
            playerId: s.playerId || "",
            name: s.playerName,
            uniformNumber: s.uniformNumber || "",
          })),
          dhStarterPitcher: resolvedDhStarterPitcher,
          opponentLineup: resolvedOpponentLineup,
          opponentBench: resolvedOpponentBench,
          myAttendance: resolvedMyAttendance,
        },
        { overwriteFilled: false }
      );
      cloudDraft = {
        draftId: draftRow.id,
        report: parsedDoc,
        editorOwnerKey: draftRow.editorOwnerKey ?? null,
        updatedByName: draftRow.updatedByName ?? null,
        updatedAt: draftRow.updatedAt,
      };
    }
  }

  const tournamentRules =
    matchRow.tournamentId || matchRow.tournamentName
      ? {
          tournamentId: matchRow.tournamentId || null,
          tournamentName: matchRow.tournamentName || null,
          category: matchRow.tournamentCategory || null,
          timeLimit: matchRow.tournamentTimeLimit || null,
          coldGameRule: matchRow.tournamentColdGameRule || null,
          tiebreakerRule: matchRow.tournamentTiebreakerRule || null,
          pitchLimitRule: matchRow.tournamentPitchLimitRule || null,
          bracketUrl: matchRow.tournamentBracketUrl || null,
        }
      : null;

  const matchCreatedAt =
    matchRow.createdAt instanceof Date
      ? Math.floor(matchRow.createdAt.getTime() / 1000)
      : typeof matchRow.createdAt === "number"
      ? matchRow.createdAt
      : null;

  return {
    matchId,
    matchDate: matchRow.date,
    matchStatus: matchRow.status,
    matchCreatedAt,
    opponentBatterCount,
    tournamentRules,
    lineup: resolvedLineup,
    dhStarterPitcher: resolvedDhStarterPitcher,
    opponentLineup: resolvedOpponentLineup,
    opponentBench: resolvedOpponentBench,
    myAttendance: resolvedMyAttendance,
    scheduleAbsents,
    scorebookSnapshot,
    playLogs: logRows,
    cloudDraft,
  };
}

// 1. 初期コンテキスト一括取得（チーム設定・試合リスト・担当者照合・現役選手名簿・選択中試合データ）
liffNewsGeneratorRouter.get("/context", async (c) => {
  try {
    const teamId = (c.req.query("teamId") || "").trim();
    const matchId = (c.req.query("matchId") || "").trim();
    const safeOwnerKey = sanitizeOwnerKey(c.req.query("ownerKey"));

    if (!teamId || teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        team: {
          id: "demo-team",
          orgName: "iScore ドリームス",
          teamName: "体験デモチーム",
          orgCategory: "gakudou",
          teamPitchCountLimit: 70,
          scoreTeamNameMode: "organization",
          practiceMatchLabel: DEFAULT_PRACTICE_MATCH_LABEL,
          scorebookSymbolRules: null,
        },
        callerReporter: {
          memberName: null,
          displayName: null,
          canManageOrScore: true,
          canMutate: true,
        },
        matches: [],
        players: [],
        templates: [],
        matchBundle: null,
        freeCloudDraft: null,
        personalFreeDrafts: [],
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const db = getCachedDrizzle(c.env.DB);

    const [
      callerCtx,
      callerAccess,
      teamRow,
      rawMatchRows,
      teamDraftRows,
      rawTemplateRows,
    ] = await Promise.all([
      resolveCallerReporterContext(c, db, teamId),
      resolveCallerTeamAccess(c),
      db
        .select({
          id: teams.id,
          teamName: teams.name,
          orgName: organizations.name,
          orgCategory: organizations.category,
          scorebookSymbolRules: teams.scorebookSymbolRules,
          scoreSettings: teams.scoreSettings,
        })
        .from(teams)
        .leftJoin(organizations, eq(teams.organizationId, organizations.id))
        .where(eq(teams.id, teamId))
        .get(),
      db
        .select({
          id: matches.id,
          date: matches.date,
          opponent: matches.opponent,
          matchType: matches.matchType,
          status: matches.status,
          battingOrder: matches.battingOrder,
          innings: matches.innings,
          myScore: matches.myScore,
          opponentScore: matches.opponentScore,
          myInningScores: matches.myInningScores,
          opponentInningScores: matches.opponentInningScores,
          myLineup: matches.myLineup,
          opponentLineup: matches.opponentLineup,
          matchDayOps: matches.matchDayOps,
          tournamentId: matches.tournamentId,
          tournamentName: tournaments.name,
          tournamentCategory: tournaments.category,
          tournamentTimeLimit: tournaments.timeLimit,
          tournamentColdGameRule: tournaments.coldGameRule,
          tournamentTiebreakerRule: tournaments.tiebreakerRule,
          tournamentPitchLimitRule: tournaments.pitchLimitRule,
          tournamentBracketUrl: tournaments.bracketUrl,
          venueName: venues.name,
          venueShortName: venues.shortName,
          surfaceDetails: matches.surfaceDetails,
        })
        .from(matches)
        .leftJoin(tournaments, eq(matches.tournamentId, tournaments.id))
        .leftJoin(venues, eq(matches.venueId, venues.id))
        .where(eq(matches.teamId, teamId))
        .orderBy(desc(matches.date))
        .limit(80)
        .all(),
      db
        .select({
          id: matchLiveReports.id,
          matchId: matchLiveReports.matchId,
          reportJson: matchLiveReports.reportJson,
          editorOwnerKey: matchLiveReports.editorOwnerKey,
          updatedByName: matchLiveReports.updatedByName,
          updatedAt: matchLiveReports.updatedAt,
        })
        .from(matchLiveReports)
        .where(eq(matchLiveReports.teamId, teamId))
        .all()
        .catch(() => []),
      db
        .select()
        .from(lineupTemplates)
        .where(eq(lineupTemplates.teamId, teamId))
        .orderBy(desc(lineupTemplates.createdAt))
        .all()
        .catch(() => []),
    ]);

    const matchIds = rawMatchRows.map((m) => m.id);
    const snapMatchIdSet = new Set<string>();
    const lineupMatchIdSet = new Set<string>();

    if (matchIds.length > 0) {
      const [snapRows, lineupDistinctRows, atBatDistinctRows] =
        await Promise.all([
          db
            .select({ matchId: matchScorebookSnapshots.matchId })
            .from(matchScorebookSnapshots)
            .where(inArray(matchScorebookSnapshots.matchId, matchIds))
            .all()
            .catch(() => []),
          db
            .selectDistinct({ matchId: matchLineups.matchId })
            .from(matchLineups)
            .where(inArray(matchLineups.matchId, matchIds))
            .all()
            .catch(() => []),
          db
            .selectDistinct({ matchId: atBats.matchId })
            .from(atBats)
            .where(inArray(atBats.matchId, matchIds))
            .all()
            .catch(() => []),
        ]);

      for (const s of snapRows) snapMatchIdSet.add(s.matchId);
      for (const a of atBatDistinctRows) snapMatchIdSet.add(a.matchId);
      for (const l of lineupDistinctRows) lineupMatchIdSet.add(l.matchId);
    }

    const matchDraftMetaByMatchId = new Map<
      string,
      {
        editorOwnerKey: string | null;
        updatedByName: string | null;
        updatedAt: number;
      }
    >();
    const effectiveContextOwnerKey = resolveEffectiveOwnerKey(
      callerCtx,
      c.req.query("ownerKey")
    );
    const personalFreeDrafts: Array<{
      draftId: string;
      freeId: string;
      report: LiveReportV2Document;
      updatedByName: string | null;
      updatedAt: number;
    }> = [];

    for (const dr of teamDraftRows) {
      if (dr.matchId && dr.id === `match:${dr.matchId}`) {
        matchDraftMetaByMatchId.set(dr.matchId, {
          editorOwnerKey: dr.editorOwnerKey ?? null,
          updatedByName: dr.updatedByName ?? null,
          updatedAt: dr.updatedAt,
        });
      }
      if (dr.id.startsWith(`free:${teamId}:u:`) && dr.reportJson) {
        const parsedFree = parsePersonalFreeDraftId(dr.id, teamId);
        if (
          parsedFree &&
          doesOwnerKeyMatchCaller(
            callerCtx,
            parsedFree.ownerKey,
            effectiveContextOwnerKey
          )
        ) {
          const parsed = sanitizeLiveReportDocument(
            safeParseJson<unknown>(dr.reportJson, null)
          );
          if (parsed) {
            personalFreeDrafts.push({
              draftId: dr.id,
              freeId: parsedFree.freeId,
              report: parsed,
              updatedByName: dr.updatedByName ?? null,
              updatedAt: dr.updatedAt,
            });
          }
        }
      }
    }
    personalFreeDrafts.sort((a, b) => b.updatedAt - a.updatedAt);

    const formattedMatches: Array<
      LiveReportMatchOption & { hasCloudDraft: boolean }
    > = rawMatchRows.map((m) => {
      const { rawAssignees, displayAssignees } = extractMatchLineLiveAssignees(
        m.matchDayOps
      );
      const isMyLineLiveAssigned = isCallerAssignedToLineLive(
        rawAssignees,
        callerCtx.identity
      );
      const draftMeta = matchDraftMetaByMatchId.get(m.id) || null;

      const hasJsonLineup =
        Boolean(m.myLineup) &&
        m.myLineup !== "[]" &&
        safeParseJson<Array<{ playerId?: string; name?: string }>>(
          m.myLineup,
          []
        ).some((s) =>
          Boolean(s?.playerId || (typeof s?.name === "string" && s.name.trim()))
        );

      const baseVenue = m.venueShortName || m.venueName || null;
      const fullVenue =
        baseVenue && m.surfaceDetails
          ? `${baseVenue} (${m.surfaceDetails})`
          : baseVenue || m.surfaceDetails || null;

      return {
        id: m.id,
        date: m.date,
        opponent: m.opponent,
        matchType: m.matchType,
        status: m.status,
        battingOrder: m.battingOrder === "second" ? "second" : "first",
        innings: m.innings || 7,
        opponentBatterCount: resolveOpponentBatterCountFromJson(m.opponentLineup),
        myScore: m.myScore || 0,
        opponentScore: m.opponentScore || 0,
        myInningScores: safeParseIntArray(m.myInningScores),
        opponentInningScores: safeParseIntArray(m.opponentInningScores),
        tournamentId: m.tournamentId || null,
        tournamentName: m.tournamentName || null,
        tournamentCategory: m.tournamentCategory || null,
        tournamentTimeLimit: m.tournamentTimeLimit || null,
        tournamentColdGameRule: m.tournamentColdGameRule || null,
        tournamentTiebreakerRule: m.tournamentTiebreakerRule || null,
        tournamentPitchLimitRule: m.tournamentPitchLimitRule || null,
        tournamentBracketUrl: m.tournamentBracketUrl || null,
        venueName: fullVenue,
        venueShortName: m.venueShortName || m.venueName || null,
        hasScorebook: snapMatchIdSet.has(m.id),
        hasLineup: lineupMatchIdSet.has(m.id) || hasJsonLineup,
        lineLiveAssignees: displayAssignees,
        isMyLineLiveAssigned,
        editorOwnerKey: draftMeta?.editorOwnerKey ?? null,
        editorName: draftMeta?.updatedByName ?? null,
        editorUpdatedAt: draftMeta?.updatedAt ?? null,
        hasCloudDraft: Boolean(draftMeta),
      };
    });

    // 進行中(live) ➔ 予定(scheduled: 直近順) ➔ 終了(finished: 新しい順) で現場で選びやすい順に整列
    formattedMatches.sort((a, b) => {
      const rank = (st: string) =>
        st === "live" ? 0 : st === "scheduled" ? 1 : st === "finished" ? 2 : 3;
      const ra = rank(a.status);
      const rb = rank(b.status);
      if (ra !== rb) return ra - rb;
      if (a.status === "scheduled" && b.status === "scheduled") {
        return a.date.localeCompare(b.date);
      }
      return b.date.localeCompare(a.date);
    });

    const todayKey = getTodayJstDateKey();
    const targetMatchOption = matchId
      ? formattedMatches.find((m) => m.id === matchId)
      : formattedMatches[0];
    const targetMatchDateKey =
      toMatchCalendarKey(targetMatchOption?.date) || todayKey;
    const canViewNotes = callerAccess.canManagePlayersForTeam(teamId);

    const [activePlayers, matchBundle] = await Promise.all([
      loadEnrichedRosterPlayersForTeam({
        d1: c.env.DB,
        db,
        teamId,
        referenceDateKey: targetMatchDateKey,
        excludeMatchId: targetMatchOption?.id || "",
        canViewConditionNotes: canViewNotes,
      }),
      matchId ? loadMatchBundleFromDb(db, teamId, matchId) : Promise.resolve(null),
    ]);

    const templates: LineupTemplateItem[] = rawTemplateRows.map((tpl) => ({
      id: tpl.id,
      name: tpl.name,
      lineupData: (typeof tpl.lineupData === "string"
        ? safeParseJson<MyLineupSlot[]>(tpl.lineupData, [])
        : Array.isArray(tpl.lineupData)
        ? tpl.lineupData
        : []) as MyLineupSlot[],
    }));

    const scoreTeamNameMode = extractScoreTeamNameModeFromJson(
      teamRow?.scorebookSymbolRules
    );
    const practiceMatchLabel = extractPracticeMatchLabelFromJson(
      teamRow?.scorebookSymbolRules
    );
    const parsedScoreSettings = parseLiffScoreSettingsJson(
      teamRow?.scoreSettings
    );

    return c.json({
      success: true,
      isDemo: false,
      team: {
        id: teamId,
        orgName: teamRow?.orgName || "",
        teamName: teamRow?.teamName || "",
        orgCategory: teamRow?.orgCategory || "other",
        teamPitchCountLimit: parsedScoreSettings.pitchCountLimit,
        scoreTeamNameMode,
        practiceMatchLabel,
        scorebookSymbolRules: teamRow?.scorebookSymbolRules ?? null,
      },
      callerReporter: {
        memberName: callerCtx.identity.memberName,
        displayName: callerCtx.identity.displayName,
        canManageOrScore: callerCtx.canManageOrScore,
        canMutate: callerCtx.canMutate,
      },
      matches: formattedMatches,
      players: activePlayers,
      templates,
      matchBundle,
      freeCloudDraft: null,
      personalFreeDrafts,
    });
  } catch (error) {
    console.error("[GET /api/liff/news-generator/context] Error:", error);
    return c.json(
      { success: false, error: "速報データの初期取得に失敗しました" },
      500
    );
  }
});

// 2. 試合切り替え時の個別バンドル取得
liffNewsGeneratorRouter.get("/match-bundle", async (c) => {
  try {
    const teamId = (c.req.query("teamId") || "").trim();
    const matchId = (c.req.query("matchId") || "").trim();
    if (!teamId || !matchId || teamId === "demo-team") {
      return c.json({ success: true, matchBundle: null });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const db = getCachedDrizzle(c.env.DB);
    const [callerAccess, matchBundle] = await Promise.all([
      resolveCallerTeamAccess(c),
      loadMatchBundleFromDb(db, teamId, matchId),
    ]);

    const refDateKey =
      toMatchCalendarKey(matchBundle?.matchDate) || getTodayJstDateKey();
    const refreshedPlayers = matchBundle
      ? await loadEnrichedRosterPlayersForTeam({
          d1: c.env.DB,
          db,
          teamId,
          referenceDateKey: refDateKey,
          excludeMatchId: matchId,
          canViewConditionNotes: callerAccess.canManagePlayersForTeam(teamId),
        })
      : undefined;

    return c.json({
      success: true,
      matchBundle,
      ...(refreshedPlayers ? { players: refreshedPlayers } : {}),
    });
  } catch (error) {
    console.error("[GET /api/liff/news-generator/match-bundle] Error:", error);
    return c.json(
      { success: false, error: "試合詳細データの取得に失敗しました" },
      500
    );
  }
});

// 3. クラウド下書き単体取得（閲覧モードのリアルタイム参照・担当者引き継ぎ検知ポーリング用）
liffNewsGeneratorRouter.get("/draft", async (c) => {
  try {
    const teamId = (c.req.query("teamId") || "").trim();
    const draftId = (c.req.query("draftId") || "").trim();
    const sinceUpdatedAtRaw = Number(c.req.query("sinceUpdatedAt") || "0");
    const sinceUpdatedAt =
      Number.isFinite(sinceUpdatedAtRaw) && sinceUpdatedAtRaw > 0
        ? sinceUpdatedAtRaw
        : 0;

    if (!teamId || !draftId || teamId === "demo-team") {
      return c.json({ success: true, cloudDraft: null });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const db = getCachedDrizzle(c.env.DB);

    if (draftId.startsWith("free:")) {
      const parsedFree = parsePersonalFreeDraftId(draftId, teamId);
      if (!parsedFree) {
        return c.json(
          { success: false, error: "他のメンバーの個人用フリー速報にはアクセスできません" },
          403
        );
      }
      const callerCtx = await resolveCallerReporterContext(c, db, teamId);
      const effectiveOwnerKey = resolveEffectiveOwnerKey(
        callerCtx,
        c.req.query("ownerKey")
      );
      if (
        !doesOwnerKeyMatchCaller(
          callerCtx,
          parsedFree.ownerKey,
          effectiveOwnerKey
        )
      ) {
        return c.json(
          { success: false, error: "他のメンバーの個人用フリー速報にはアクセスできません" },
          403
        );
      }
    } else if (!draftId.startsWith("match:")) {
      return c.json({ success: false, error: "不正な下書きID形式です" }, 400);
    }

    // 軽量バージョンチェック（未変更時は reportJson を読み込まず即座に返却）
    if (sinceUpdatedAt > 0) {
      const metaRow = await db
        .select({
          id: matchLiveReports.id,
          editorOwnerKey: matchLiveReports.editorOwnerKey,
          updatedByName: matchLiveReports.updatedByName,
          updatedAt: matchLiveReports.updatedAt,
        })
        .from(matchLiveReports)
        .where(
          and(
            eq(matchLiveReports.id, draftId),
            eq(matchLiveReports.teamId, teamId)
          )
        )
        .get();

      if (!metaRow) {
        return c.json({ success: true, cloudDraft: null });
      }

      if (metaRow.updatedAt <= sinceUpdatedAt) {
        return c.json({
          success: true,
          unchanged: true,
          editorOwnerKey: metaRow.editorOwnerKey ?? null,
          updatedAt: metaRow.updatedAt,
          updatedByName: metaRow.updatedByName ?? null,
        });
      }
    }

    const row = await db
      .select()
      .from(matchLiveReports)
      .where(
        and(
          eq(matchLiveReports.id, draftId),
          eq(matchLiveReports.teamId, teamId)
        )
      )
      .get();

    if (!row || !row.reportJson) {
      return c.json({ success: true, cloudDraft: null });
    }

    const parsed = sanitizeLiveReportDocument(
      safeParseJson<unknown>(row.reportJson, null)
    );
    if (!parsed) {
      return c.json({ success: true, cloudDraft: null });
    }

    return c.json({
      success: true,
      unchanged: false,
      cloudDraft: {
        draftId: row.id,
        report: parsed,
        editorOwnerKey: row.editorOwnerKey ?? null,
        updatedByName: row.updatedByName ?? null,
        updatedAt: row.updatedAt,
      },
    });
  } catch (error) {
    console.error("[GET /api/liff/news-generator/draft] Error:", error);
    return c.json(
      { success: false, error: "クラウド下書きの取得に失敗しました" },
      500
    );
  }
});

// 3B. 入力担当ロックの明示的な取得・引き継ぎ・解放（共同編集廃止・1名排他制御）
interface EditorLockRequestBody {
  teamId?: string;
  matchId?: string;
  ownerKey?: string;
  editorName?: string | null;
  action?: "claim" | "release";
  takeover?: boolean;
}

liffNewsGeneratorRouter.post("/editor-lock", async (c) => {
  try {
    const body = (await c.req.json()) as EditorLockRequestBody;
    const teamId = (body.teamId || "").trim();
    const matchId = (body.matchId || "").trim();
    const clientOwnerKey = sanitizeOwnerKey(body.ownerKey);
    const action = body.action === "release" ? "release" : "claim";
    const takeover = body.takeover === true;

    if (!teamId || !matchId) {
      return c.json(
        { success: false, error: "teamId と matchId が必要です" },
        400
      );
    }

    if (teamId === "demo-team") {
      if (!clientOwnerKey) {
        return c.json(
          { success: false, error: "teamId, matchId, ownerKey が必要です" },
          400
        );
      }
      return c.json({
        success: true,
        editorOwnerKey: action === "release" ? null : clientOwnerKey,
        updatedByName: body.editorName || null,
        updatedAt: Date.now(),
        cloudDraft: null,
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const db = getCachedDrizzle(c.env.DB);
    const draftId = `match:${matchId}`;

    const [callerCtx, matchRow, existingRow] = await Promise.all([
      resolveCallerReporterContext(c, db, teamId),
      db
        .select({ id: matches.id, matchDayOps: matches.matchDayOps })
        .from(matches)
        .where(and(eq(matches.id, matchId), eq(matches.teamId, teamId)))
        .get(),
      db
        .select()
        .from(matchLiveReports)
        .where(
          and(
            eq(matchLiveReports.id, draftId),
            eq(matchLiveReports.teamId, teamId)
          )
        )
        .get(),
    ]);

    const effectiveOwnerKey = resolveEffectiveOwnerKey(callerCtx, body.ownerKey);
    if (!effectiveOwnerKey) {
      return c.json(
        { success: false, error: "teamId, matchId, ownerKey が必要です" },
        400
      );
    }

    if (!matchRow) {
      return c.json({ success: false, error: "対象の試合が見つかりません" }, 404);
    }

    if (action === "release") {
      if (
        existingRow &&
        (!existingRow.editorOwnerKey ||
          doesOwnerKeyMatchCaller(
            callerCtx,
            existingRow.editorOwnerKey,
            effectiveOwnerKey
          ) ||
          callerCtx.canManageOrScore)
      ) {
        const nextTs = Math.max(Date.now(), existingRow.updatedAt + 1);
        await db
          .update(matchLiveReports)
          .set({
            editorOwnerKey: null,
            updatedAt: nextTs,
          })
          .where(
            and(
              eq(matchLiveReports.id, draftId),
              eq(matchLiveReports.teamId, teamId)
            )
          );
        return c.json({
          success: true,
          editorOwnerKey: null,
          updatedAt: nextTs,
        });
      }
      return c.json({ success: true, editorOwnerKey: existingRow?.editorOwnerKey ?? null });
    }

    // action === "claim"
    if (!callerCtx.canMutate && !callerCtx.canManageOrScore) {
      return c.json(
        {
          success: false,
          forbiddenViewerOnly: true,
          error: "閲覧専用メンバーは閲覧モードとなります",
        },
        403
      );
    }

    const { rawAssignees } = extractMatchLineLiveAssignees(matchRow.matchDayOps);
    const isAssigned = isCallerAssignedToLineLive(
      rawAssignees,
      callerCtx.identity
    );

    if (
      existingRow?.editorOwnerKey &&
      !doesOwnerKeyMatchCaller(
        callerCtx,
        existingRow.editorOwnerKey,
        effectiveOwnerKey
      ) &&
      !takeover
    ) {
      return c.json(
        {
          success: false,
          conflict: true,
          editorOwnerKey: existingRow.editorOwnerKey,
          updatedByName: existingRow.updatedByName ?? null,
          updatedAt: existingRow.updatedAt,
          error: `${existingRow.updatedByName || "他の担当者"}さんが現在入力中です`,
        },
        409
      );
    }

    if (
      rawAssignees.length > 0 &&
      !isAssigned &&
      !callerCtx.canManageOrScore &&
      !takeover
    ) {
      return c.json(
        {
          success: false,
          forbiddenViewerOnly: true,
          error:
            "この試合はLINE速報担当が設定されているため、担当以外は閲覧モードとなります",
        },
        403
      );
    }

    if (
      rawAssignees.length === 0 &&
      !callerCtx.canManageOrScore &&
      !takeover
    ) {
      return c.json(
        {
          success: false,
          forbiddenViewerOnly: true,
          error:
            "LINE速報担当が未設定のため閲覧モードとなります（入力する場合は担当引き継ぎを選択してください）",
        },
        403
      );
    }

    const cleanEditorName =
      (body.editorName || "").trim() ||
      callerCtx.identity.memberName ||
      callerCtx.identity.displayName ||
      existingRow?.updatedByName ||
      null;

    if (existingRow && existingRow.reportJson) {
      const nextTs = Math.max(Date.now(), existingRow.updatedAt + 1);
      await db
        .update(matchLiveReports)
        .set({
          editorOwnerKey: effectiveOwnerKey,
          updatedByName: cleanEditorName,
          updatedAt: nextTs,
        })
        .where(
          and(
            eq(matchLiveReports.id, draftId),
            eq(matchLiveReports.teamId, teamId)
          )
        );

      const parsedDoc = sanitizeLiveReportDocument(
        safeParseJson<unknown>(existingRow.reportJson, null)
      );

      return c.json({
        success: true,
        editorOwnerKey: effectiveOwnerKey,
        updatedByName: cleanEditorName,
        updatedAt: nextTs,
        cloudDraft: parsedDoc
          ? {
              draftId: existingRow.id,
              report: parsedDoc,
              editorOwnerKey: effectiveOwnerKey,
              updatedByName: cleanEditorName,
              updatedAt: nextTs,
            }
          : null,
      });
    }

    return c.json({
      success: true,
      editorOwnerKey: effectiveOwnerKey,
      updatedByName: cleanEditorName,
      updatedAt: Date.now(),
      cloudDraft: null,
    });
  } catch (error) {
    console.error("[POST /api/liff/news-generator/editor-lock] Error:", error);
    return c.json(
      { success: false, error: "入力担当状態の更新に失敗しました" },
      500
    );
  }
});

// 4. クラウド下書き保存（共同編集マージを完全廃止し、単一担当者排他保存へ移行）
interface SaveDraftRequestBody {
  teamId?: string;
  draftId?: string;
  matchId?: string | null;
  ownerKey?: string;
  takeoverEditor?: boolean;
  report?: unknown;
  updatedByName?: string | null;
}

liffNewsGeneratorRouter.put("/draft", async (c) => {
  try {
    const body = (await c.req.json()) as SaveDraftRequestBody;
    const teamId = (body.teamId || "").trim();
    const draftId = (body.draftId || "").trim();
    const clientOwnerKey = sanitizeOwnerKey(body.ownerKey);
    const takeoverEditor = body.takeoverEditor === true;

    if (!teamId || !draftId) {
      return c.json({ success: false, error: "teamId と draftId が必要です" }, 400);
    }
    if (teamId === "demo-team") {
      return c.json({
        success: true,
        merged: false,
        editorOwnerKey: clientOwnerKey || null,
        updatedAt: Date.now(),
        updatedByName: body.updatedByName || null,
      });
    }

    const sanitized = sanitizeLiveReportDocument(body.report);
    if (!sanitized) {
      return c.json({ success: false, error: "不正な速報データ形式です" }, 400);
    }

    await ensureAllSchemasOnce(c.env.DB);
    const db = getCachedDrizzle(c.env.DB);

    const [callerCtx, existingGlobalRow] = await Promise.all([
      resolveCallerReporterContext(c, db, teamId),
      db
        .select()
        .from(matchLiveReports)
        .where(eq(matchLiveReports.id, draftId))
        .get(),
    ]);

    if (existingGlobalRow && existingGlobalRow.teamId !== teamId) {
      return c.json(
        { success: false, error: "他チームの速報データは更新できません" },
        403
      );
    }

    if (!callerCtx.canMutate && !callerCtx.canManageOrScore) {
      return c.json(
        {
          success: false,
          forbiddenViewerOnly: true,
          error: "閲覧専用メンバーは保存できません",
        },
        403
      );
    }

    const effectiveOwnerKey = resolveEffectiveOwnerKey(callerCtx, body.ownerKey);
    const existingRow = existingGlobalRow;
    const isPersonalFreeDraft = draftId.startsWith("free:");

    let verifiedMatchId: string | null = null;
    let verifiedMatchRow: {
      id: string;
      status: string;
      myLineup: string | null;
      matchDayOps: string | null;
    } | null = null;
    let isAssigned = false;
    let takeoverAllowed = false;
    let callerAlreadyHoldsLock = false;

    if (isPersonalFreeDraft) {
      if (body.matchId && body.matchId.trim().length > 0) {
        return c.json(
          { success: false, error: "フリー作成モードに matchId は指定できません" },
          400
        );
      }
      if (!draftId.startsWith(`free:${teamId}:u:`)) {
        return c.json(
          { success: false, error: "他チームまたは不正なフリー速報IDです" },
          403
        );
      }
      const parsedFree = parsePersonalFreeDraftId(draftId, teamId);
      if (!parsedFree) {
        return c.json(
          { success: false, error: "不正な個人用フリー速報ID形式です" },
          400
        );
      }
      if (
        !doesOwnerKeyMatchCaller(
          callerCtx,
          parsedFree.ownerKey,
          effectiveOwnerKey
        )
      ) {
        return c.json(
          { success: false, error: "他のメンバーの個人用フリー速報は保存できません" },
          403
        );
      }
    } else if (draftId.startsWith("match:")) {
      const draftMatchId = draftId.slice("match:".length).trim();
      const bodyMatchId =
        body.matchId && body.matchId.trim().length > 0
          ? body.matchId.trim()
          : draftMatchId;
      if (!draftMatchId || bodyMatchId !== draftMatchId) {
        return c.json(
          { success: false, error: "draftId と matchId が一致しません" },
          400
        );
      }

      if (!effectiveOwnerKey) {
        return c.json(
          { success: false, error: "入力担当キー(ownerKey)が必要です" },
          400
        );
      }

      await ensureMatchLineupColumns(c.env.DB);
      const foundMatch = await db
        .select({
          id: matches.id,
          status: matches.status,
          myLineup: matches.myLineup,
          matchDayOps: matches.matchDayOps,
        })
        .from(matches)
        .where(and(eq(matches.id, draftMatchId), eq(matches.teamId, teamId)))
        .get();

      if (!foundMatch || draftId !== `match:${foundMatch.id}`) {
        return c.json(
          { success: false, error: "対象の試合が見つからないか権限がありません" },
          403
        );
      }
      verifiedMatchId = foundMatch.id;
      verifiedMatchRow = foundMatch;

      callerAlreadyHoldsLock = Boolean(
        existingRow?.editorOwnerKey &&
          doesOwnerKeyMatchCaller(
            callerCtx,
            existingRow.editorOwnerKey,
            effectiveOwnerKey
          )
      );

      // 他の担当者がロック保持中の場合は上書き・マージせず 409 で厳格遮断
      if (
        existingRow?.editorOwnerKey &&
        !callerAlreadyHoldsLock &&
        !takeoverEditor
      ) {
        const remoteDoc = sanitizeLiveReportDocument(
          safeParseJson<unknown>(existingRow.reportJson, null)
        );
        return c.json(
          {
            success: false,
            conflict: true,
            editorOwnerKey: existingRow.editorOwnerKey,
            updatedByName: existingRow.updatedByName ?? null,
            updatedAt: existingRow.updatedAt,
            report: remoteDoc,
            error: `${
              existingRow.updatedByName || "他の担当者"
            }さんが入力担当のため、上書きを防止しました`,
          },
          409
        );
      }

      const { rawAssignees } = extractMatchLineLiveAssignees(
        foundMatch.matchDayOps
      );
      isAssigned = isCallerAssignedToLineLive(rawAssignees, callerCtx.identity);
      takeoverAllowed = Boolean(
        takeoverEditor && (callerCtx.canMutate || callerCtx.canManageOrScore)
      );

      if (!callerAlreadyHoldsLock) {
        if (
          rawAssignees.length > 0 &&
          !isAssigned &&
          !callerCtx.canManageOrScore &&
          !takeoverAllowed
        ) {
          return c.json(
            {
              success: false,
              forbiddenViewerOnly: true,
              error: "担当以外のメンバーは閲覧モード（参照専用）となります",
            },
            403
          );
        }
        if (
          rawAssignees.length === 0 &&
          !callerCtx.canManageOrScore &&
          !takeoverAllowed
        ) {
          return c.json(
            {
              success: false,
              forbiddenViewerOnly: true,
              error: "担当以外のメンバーは閲覧モード（参照専用）となります",
            },
            403
          );
        }
      }
    } else {
      return c.json({ success: false, error: "不正な draftId 形式です" }, 400);
    }

    const now = existingRow
      ? Math.max(Date.now(), existingRow.updatedAt + 1)
      : Date.now();
    const updatedBy =
      body.updatedByName && body.updatedByName.trim().length > 0
        ? body.updatedByName.trim()
        : existingRow?.updatedByName ?? null;
    const nextEditorOwnerKey = isPersonalFreeDraft
      ? effectiveOwnerKey || null
      : effectiveOwnerKey;
    const reportJsonStr = JSON.stringify(sanitized);

    await db
      .insert(matchLiveReports)
      .values({
        id: draftId,
        teamId,
        matchId: isPersonalFreeDraft ? null : verifiedMatchId,
        reportJson: reportJsonStr,
        editorOwnerKey: nextEditorOwnerKey,
        updatedByName: updatedBy,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: matchLiveReports.id,
        set: {
          teamId,
          matchId: isPersonalFreeDraft ? null : verifiedMatchId,
          reportJson: reportJsonStr,
          editorOwnerKey: nextEditorOwnerKey,
          updatedByName: updatedBy,
          updatedAt: now,
        },
        where: eq(matchLiveReports.teamId, teamId),
      });

    // 試合連動モード時：正当な入力担当ロック保持者（指導者/記録担当・LINE速報担当・明示引継担当）の場合のみ matches へ書き戻し
    // （フリー作成モード isPersonalFreeDraft === true の場合は一切試合テーブルへ紐付け・書き込みしない）
    let syncedMatchScore = false;
    let syncedMatchLineup = false;
    const holdsAuthorizedMatchEditorLock =
      !isPersonalFreeDraft &&
      Boolean(verifiedMatchId && verifiedMatchRow) &&
      (callerCtx.canManageOrScore ||
        isAssigned ||
        takeoverAllowed ||
        callerAlreadyHoldsLock);

    if (holdsAuthorizedMatchEditorLock && verifiedMatchId && verifiedMatchRow) {
      const [snapRow, anyAbRow] = await Promise.all([
        db
          .select({ matchId: matchScorebookSnapshots.matchId })
          .from(matchScorebookSnapshots)
          .where(eq(matchScorebookSnapshots.matchId, verifiedMatchId))
          .get()
          .catch(() => undefined),
        db
          .select({ id: atBats.id })
          .from(atBats)
          .where(eq(atBats.matchId, verifiedMatchId))
          .limit(1)
          .get()
          .catch(() => undefined),
      ]);

      const hasScorebook = Boolean(snapRow || anyAbRow);
      const existingMyLineupHasData =
        Boolean(verifiedMatchRow.myLineup) &&
        verifiedMatchRow.myLineup !== "[]" &&
        safeParseJson<unknown[]>(verifiedMatchRow.myLineup, []).length > 0;

      if (
        !snapRow &&
        (hasMeaningfulDocLineupData(sanitized) || existingMyLineupHasData)
      ) {
        const lineupPayload = serializeDocLineupForMatchStorage(sanitized);
        await db
          .update(matches)
          .set({
            myLineup: JSON.stringify(lineupPayload.myLineup),
            opponentLineup: JSON.stringify(lineupPayload.opponentLineup),
            opponentBench: JSON.stringify(lineupPayload.opponentBench || []),
            myAttendance: JSON.stringify(lineupPayload.myAttendance),
          })
          .where(and(eq(matches.id, verifiedMatchId), eq(matches.teamId, teamId)));
        syncedMatchLineup = true;
      }

      const hasRecordedScoringOrPlay = sanitized.halfInnings.some(
        (h) => h.entries.length > 0 || h.manualRunsOverride !== null
      );

      if (
        verifiedMatchRow.status !== "rainout" &&
        !hasScorebook &&
        (hasRecordedScoringOrPlay ||
          sanitized.isGameFinished ||
          verifiedMatchRow.status === "live")
      ) {
        const summary = computeScoreboardSummary(sanitized);
        const isMyFirst = sanitized.battingOrder === "first";
        const myScoresArr = trimPlayedInningScores(
          isMyFirst ? summary.firstInningScores : summary.secondInningScores
        );
        const oppScoresArr = trimPlayedInningScores(
          isMyFirst ? summary.secondInningScores : summary.firstInningScores
        );
        const myScoreVal = isMyFirst ? summary.firstTotal : summary.secondTotal;
        const oppScoreVal = isMyFirst
          ? summary.secondTotal
          : summary.firstTotal;
        const myScoresJson = JSON.stringify(myScoresArr);
        const oppScoresJson = JSON.stringify(oppScoresArr);

        await db
          .update(matches)
          .set({
            myScore: myScoreVal,
            opponentScore: oppScoreVal,
            myInningScores: myScoresJson,
            opponentInningScores: oppScoresJson,
            liveMyScore: myScoreVal,
            liveOpponentScore: oppScoreVal,
            liveMyInningScores: myScoresJson,
            liveOpponentInningScores: oppScoresJson,
            liveStatus: sanitized.isGameFinished ? "completed" : "draft",
            status: sanitized.isGameFinished ? "finished" : "live",
            battingOrder: sanitized.battingOrder,
            currentInning: Math.max(1, sanitized.activeInning || 1),
            isBottom: Boolean(sanitized.activeIsBottom),
          })
          .where(and(eq(matches.id, verifiedMatchId), eq(matches.teamId, teamId)));

        syncedMatchScore = true;
      }
    }

    return c.json({
      success: true,
      merged: false,
      syncedMatchScore,
      syncedMatchLineup,
      report: sanitized,
      editorOwnerKey: nextEditorOwnerKey,
      updatedAt: now,
      updatedByName: updatedBy,
    });
  } catch (error) {
    console.error("[PUT /api/liff/news-generator/draft] Error:", error);
    return c.json(
      { success: false, error: "クラウド下書きの保存に失敗しました" },
      500
    );
  }
});

// 5. クラウド下書き削除（リセット用 — 試合連動時はLINE速報担当または指導者/記録担当のみ、フリー作成時は本人専用）
liffNewsGeneratorRouter.delete("/draft", async (c) => {
  try {
    const teamId = (c.req.query("teamId") || "").trim();
    const draftId = (c.req.query("draftId") || "").trim();
    if (!teamId || !draftId || teamId === "demo-team") {
      return c.json({ success: true });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const db = getCachedDrizzle(c.env.DB);
    const callerCtx = await resolveCallerReporterContext(c, db, teamId);
    const effectiveOwnerKey = resolveEffectiveOwnerKey(
      callerCtx,
      c.req.query("ownerKey")
    );

    if (draftId.startsWith("free:")) {
      const parsedFree = parsePersonalFreeDraftId(draftId, teamId);
      if (
        !parsedFree ||
        !doesOwnerKeyMatchCaller(
          callerCtx,
          parsedFree.ownerKey,
          effectiveOwnerKey
        )
      ) {
        return c.json(
          { success: false, error: "他のメンバーの個人用フリー速報は削除できません" },
          403
        );
      }
    } else if (draftId.startsWith("match:")) {
      const matchIdVal = draftId.slice("match:".length).trim();
      if (!matchIdVal) {
        return c.json({ success: false, error: "不正な試合IDです" }, 400);
      }

      const [matchRow, existingRow] = await Promise.all([
        db
          .select({ id: matches.id, matchDayOps: matches.matchDayOps })
          .from(matches)
          .where(and(eq(matches.id, matchIdVal), eq(matches.teamId, teamId)))
          .get(),
        db
          .select({
            id: matchLiveReports.id,
            editorOwnerKey: matchLiveReports.editorOwnerKey,
            updatedByName: matchLiveReports.updatedByName,
          })
          .from(matchLiveReports)
          .where(
            and(
              eq(matchLiveReports.id, draftId),
              eq(matchLiveReports.teamId, teamId)
            )
          )
          .get(),
      ]);

      if (!matchRow) {
        return c.json({ success: false, error: "対象の試合が見つかりません" }, 404);
      }

      const { rawAssignees } = extractMatchLineLiveAssignees(
        matchRow.matchDayOps
      );
      const isAssigned = isCallerAssignedToLineLive(
        rawAssignees,
        callerCtx.identity
      );

      if (!callerCtx.canManageOrScore && !isAssigned) {
        return c.json(
          { success: false, error: "速報データを初期化する権限がありません" },
          403
        );
      }

      if (
        existingRow?.editorOwnerKey &&
        !doesOwnerKeyMatchCaller(
          callerCtx,
          existingRow.editorOwnerKey,
          effectiveOwnerKey
        ) &&
        !callerCtx.canManageOrScore
      ) {
        return c.json(
          {
            success: false,
            conflict: true,
            error: `${
              existingRow.updatedByName || "他の担当者"
            }さんが入力中のため初期化できません`,
          },
          409
        );
      }
    } else {
      return c.json({ success: false, error: "不正な下書きID形式です" }, 400);
    }

    await db
      .delete(matchLiveReports)
      .where(
        and(
          eq(matchLiveReports.id, draftId),
          eq(matchLiveReports.teamId, teamId)
        )
      );

    return c.json({ success: true });
  } catch (error) {
    console.error("[DELETE /api/liff/news-generator/draft] Error:", error);
    return c.json(
      { success: false, error: "クラウド下書きの削除に失敗しました" },
      500
    );
  }
});

export default liffNewsGeneratorRouter;
