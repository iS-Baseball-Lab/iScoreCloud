// filepath: src/api/liff/umpire.ts
import { Hono } from "hono";
import { and, desc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import {
  matches,
  matchUmpirePlans,
  parentChildRelations,
  players,
  teamMembers,
  teams,
  teamUmpireProfiles,
  tournaments,
  umpireDispatchRecords,
  venues,
} from "@/db/schema";
import {
  buildDemoUmpireHubBundle,
  computeMemberUmpireTrackRecords,
  normalizeArrangementMode,
  normalizeCrewSize,
  normalizeDispatchAssignments,
  normalizeDispatchStatus,
  normalizeDispatchType,
  normalizeMatchUmpireSlots,
  normalizeOwnedGearList,
  normalizeUmpireCertification,
  normalizeUmpirePlateScope,
  resolveEffectiveMatchUmpirePlan,
  syncMatchDayOpsWithUmpirePlan,
  type MatchUmpirePlanItem,
  type TeamUmpireSkillProfile,
  type UmpireAdultMemberSummary,
  type UmpireDispatchRecordItem,
} from "@/lib/liff/umpire-schema";
import { ensureAllSchemasOnce } from "@/lib/db-helper";
import {
  isDemoEntityId,
  isDemoTeamId,
  resolveCallerTeamAccess,
  type CallerTeamAccess,
} from "@/lib/team-access";
import type { WorkerEnv } from "@/types/api";

const liffUmpireRouter = new Hono<{ Bindings: WorkerEnv }>();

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

function normalizeNameToken(raw: string | null | undefined): string {
  return (raw || "")
    .replace(/[\s　()（）【】［］\[\]]+/g, "")
    .replace(/(?:さん|様)$/g, "")
    .trim();
}

function hasFatherTag(raw: string): boolean {
  return /(?:父|パパ|お父さん|夫)/.test(raw);
}

function hasMotherTag(raw: string): boolean {
  return /(?:母|ママ|お母さん|妻)/.test(raw);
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

function canManageAllUmpireProfiles(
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

function resolveCallerMemberInTeam(
  teamMembersRows: ReadonlyArray<typeof teamMembers.$inferSelect>,
  access: CallerTeamAccess,
  queryUserName: string
): (typeof teamMembers.$inferSelect) | null {
  const activeMembers = teamMembersRows.filter(
    (m) => m.status === "active" || !m.status
  );
  const candidateIds = new Set(access.candidateUserIds.filter(Boolean));
  if (access.primaryUserId) candidateIds.add(access.primaryUserId);

  const byUid = activeMembers.find(
    (m) => Boolean(m.userId && candidateIds.has(m.userId))
  );
  if (byUid) return byUid;

  const grant =
    activeMembers.length > 0 ? access.teamRoles.get(activeMembers[0].teamId) : undefined;
  if (grant?.memberId) {
    const byGrant = activeMembers.find((m) => m.id === grant.memberId);
    if (byGrant) return byGrant;
  }

  const nameCandidates = [
    access.primaryUserName,
    access.headerUserName,
    queryUserName,
  ]
    .map((n) => normalizeNameToken(n))
    .filter((n) => n.length >= 2);

  for (const cand of nameCandidates) {
    const matched = activeMembers.find(
      (m) => normalizeNameToken(m.name) === cand
    );
    if (matched) return matched;
  }

  return null;
}

// =========================================================
// GET /api/liff/umpire?teamId=...
// 単一 db.batch() による高速一括取得（N+1ゼロ・JOIN衝突ゼロ）
// =========================================================
liffUmpireRouter.get("/", async (c) => {
  const teamId = (c.req.query("teamId") || "").trim();
  const queryUserName = (c.req.query("userName") || "").trim();
  const todayDateKey = getTodayJstDateKey();

  if (!teamId || isDemoTeamId(teamId)) {
    return c.json({
      success: true,
      isDemo: true,
      ...buildDemoUmpireHubBundle(todayDateKey),
    });
  }

  try {
    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.canAccessTeam(teamId)) {
      return c.json(
        {
          success: false,
          error: "このチームの審判データへのアクセス権限がありません",
          isForbidden: true,
        },
        403
      );
    }

    const db = drizzle(c.env.DB);
    const [
      teamRows,
      memberRows,
      playerRows,
      relationRows,
      matchRows,
      skillRows,
      planRows,
      dispatchRows,
    ] = await db.batch([
      db.select().from(teams).where(eq(teams.id, teamId)),
      db.select().from(teamMembers).where(eq(teamMembers.teamId, teamId)),
      db.select().from(players).where(eq(players.teamId, teamId)),
      db
        .select()
        .from(parentChildRelations)
        .where(eq(parentChildRelations.teamId, teamId)),
      db
        .select()
        .from(matches)
        .where(eq(matches.teamId, teamId))
        .orderBy(desc(matches.date)),
      db
        .select()
        .from(teamUmpireProfiles)
        .where(eq(teamUmpireProfiles.teamId, teamId)),
      db
        .select()
        .from(matchUmpirePlans)
        .where(eq(matchUmpirePlans.teamId, teamId)),
      db
        .select()
        .from(umpireDispatchRecords)
        .where(eq(umpireDispatchRecords.teamId, teamId))
        .orderBy(desc(umpireDispatchRecords.dispatchDate)),
    ]);

    const tournamentIds = Array.from(
      new Set(
        matchRows
          .map((m) => m.tournamentId)
          .filter((v): v is string => Boolean(v && v.trim()))
      )
    );
    const venueIds = Array.from(
      new Set(
        matchRows
          .map((m) => m.venueId)
          .filter((v): v is string => Boolean(v && v.trim()))
      )
    );

    const [tournamentRows, venueRows] = await Promise.all([
      tournamentIds.length > 0
        ? db
            .select({ id: tournaments.id, name: tournaments.name })
            .from(tournaments)
            .where(inArray(tournaments.id, tournamentIds))
            .all()
        : Promise.resolve([] as Array<{ id: string; name: string }>),
      venueIds.length > 0
        ? db
            .select({ id: venues.id, name: venues.name, shortName: venues.shortName })
            .from(venues)
            .where(inArray(venues.id, venueIds))
            .all()
        : Promise.resolve(
            [] as Array<{ id: string; name: string; shortName: string | null }>
          ),
    ]);

    const tournamentNameMap = new Map<string, string>(
      tournamentRows.map((t) => [t.id, t.name])
    );
    const venueNameMap = new Map<string, string>(
      venueRows.map((v) => [v.id, v.shortName?.trim() || v.name])
    );

    // 当番班サブラベル
    let subLabelsMap: Record<string, string> = {};
    const rawSubLabels = teamRows[0]?.memberSubLabels;
    if (rawSubLabels && rawSubLabels.trim().startsWith("{")) {
      try {
        const parsed = JSON.parse(rawSubLabels) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          subLabelsMap = parsed as Record<string, string>;
        }
      } catch {
        subLabelsMap = {};
      }
    }

    // 親子紐付けマップ
    const playerById = new Map(playerRows.map((p) => [p.id, p]));
    const childNamesByParentId = new Map<string, string[]>();
    for (const rel of relationRows) {
      const child = playerById.get(rel.childId);
      if (!child?.name) continue;
      const list = childNamesByParentId.get(rel.parentId) || [];
      if (!list.includes(child.name)) {
        list.push(child.name);
      }
      childNamesByParentId.set(rel.parentId, list);
    }

    const callerMember = resolveCallerMemberInTeam(
      memberRows,
      access,
      queryUserName
    );
    const myMemberId = callerMember?.id || null;

    // 大人・スタッフ（および草野球等の成人選手メンバー）を整理
    const activeAdultRows = memberRows.filter(
      (m) =>
        (m.status === "active" || !m.status) &&
        Boolean(m.name && m.name.trim()) &&
        m.role !== "viewer" &&
        m.role !== "pending"
    );

    const dedupMap = new Map<string, (typeof activeAdultRows)[number]>();
    for (const m of activeAdultRows) {
      const key = m.id === myMemberId ? `self:${m.id}` : normalizeNameToken(m.name) || m.id;
      const prev = dedupMap.get(key);
      if (!prev) {
        dedupMap.set(key, m);
      } else if (m.id === myMemberId || (m.userId && !prev.userId)) {
        dedupMap.set(key, m);
      }
    }

    const adultMembers: UmpireAdultMemberSummary[] = Array.from(dedupMap.values())
      .filter((m) => m.memberType !== "player" || m.role !== "player" || m.id === myMemberId)
      .map((m) => {
        const cleanName = (m.name || "").trim();
        const roleLower = (m.role || "").toLowerCase();
        const isMother = hasMotherTag(cleanName);
        const isFatherOrStaff =
          !isMother &&
          (m.memberType === "staff" ||
            roleLower === "manager" ||
            roleLower === "admin" ||
            roleLower === "coach" ||
            roleLower === "scorer" ||
            hasFatherTag(cleanName) ||
            subLabelsMap[m.id] === "審判");
        const children = childNamesByParentId.get(m.id) || [];
        return {
          id: m.id,
          name: cleanName,
          nameKana: (m.nameKana || "").trim(),
          memberType: m.memberType || "parent",
          role: m.role || "parent",
          subLabel: subLabelsMap[m.id] || null,
          childSummary: children.length > 0 ? children.join("・") : null,
          isFatherOrStaff,
          isMe: m.id === myMemberId,
        };
      })
      .sort((a, b) => {
        if (a.isMe !== b.isMe) return a.isMe ? -1 : 1;
        if (a.isFatherOrStaff !== b.isFatherOrStaff) {
          return a.isFatherOrStaff ? -1 : 1;
        }
        return (a.nameKana || a.name).localeCompare(b.nameKana || b.name, "ja");
      });

    const skillProfiles: TeamUmpireSkillProfile[] = skillRows.map((row) => {
      const cert = normalizeUmpireCertification(row.certification);
      const plateScope = normalizeUmpirePlateScope(
        row.plateScope,
        Boolean(row.canPlate)
      );
      return {
        id: row.id,
        memberId: row.memberId,
        memberName: row.memberName,
        certification: cert,
        canPlate: plateScope !== "none" || Boolean(row.canPlate),
        plateScope,
        canFirstThird: Boolean(row.canFirstThird),
        canSecond: Boolean(row.canSecond),
        canLeagueDispatch: Boolean(row.canLeagueDispatch),
        experienceYears:
          typeof row.experienceYears === "number" ? row.experienceYears : null,
        ownedGear: normalizeOwnedGearList(row.ownedGearJson),
        availabilityNote: row.availabilityNote?.trim() || "",
        updatedAtIso:
          row.updatedAt instanceof Date
            ? row.updatedAt.toISOString()
            : typeof row.updatedAt === "number"
            ? new Date(row.updatedAt * 1000).toISOString()
            : null,
      };
    });

    const planByMatchId = new Map(planRows.map((p) => [p.matchId, p]));

    const matchPlans: MatchUmpirePlanItem[] = matchRows.map((m) =>
      resolveEffectiveMatchUmpirePlan({
        match: {
          id: m.id,
          date: m.date,
          opponent: m.opponent,
          matchType: m.matchType,
          status: m.status,
          battingOrder: m.battingOrder,
          tournamentName: m.tournamentId
            ? tournamentNameMap.get(m.tournamentId) || null
            : null,
          venueName: m.venueId ? venueNameMap.get(m.venueId) || null : null,
          matchDayOps: m.matchDayOps,
        },
        savedPlan: planByMatchId.get(m.id) || null,
        adultMembers,
      })
    );

    const dispatches: UmpireDispatchRecordItem[] = dispatchRows.map((row) => ({
      id: row.id,
      dispatchDate: row.dispatchDate,
      startTime: row.startTime || null,
      endTime: row.endTime || null,
      dispatchType: normalizeDispatchType(row.dispatchType),
      status: normalizeDispatchStatus(row.status),
      title: row.title,
      leagueOrTournament: row.leagueOrTournament?.trim() || "",
      venueName: row.venueName?.trim() || "",
      matchCardText: row.matchCardText?.trim() || "",
      crewSize: normalizeCrewSize(row.crewSize, 4),
      assignments: normalizeDispatchAssignments(row.assignmentsJson),
      belongingsOrUniform: row.belongingsOrUniform?.trim() || "",
      importantNotice: row.importantNotice?.trim() || "",
      notes: row.notes?.trim() || "",
      createdByName: row.createdByName || null,
      updatedAtIso:
        row.updatedAt instanceof Date
          ? row.updatedAt.toISOString()
          : typeof row.updatedAt === "number"
          ? new Date(row.updatedAt * 1000).toISOString()
          : null,
    }));

    const trackRecords = computeMemberUmpireTrackRecords({
      adultMembers,
      skillProfiles,
      matchPlans,
      dispatches,
      yearFilter: "all",
      todayDateKey,
    });

    return c.json({
      success: true,
      isDemo: false,
      canManageAllSkills: canManageAllUmpireProfiles(access, teamId),
      myMemberId,
      adultMembers,
      skillProfiles,
      matchPlans,
      dispatches,
      trackRecords,
    });
  } catch (error) {
    console.error("[GET /api/liff/umpire Error]:", error);
    return c.json(
      {
        success: false,
        error: "審判サポート情報の読み込みに失敗しました",
      },
      500
    );
  }
});

// =========================================================
// PUT /api/liff/umpire/skills
// 審判スキル・資格・所有用具の登録／更新（本人セルフ入力 ＋ 管理者代理入力）
// =========================================================
liffUmpireRouter.put("/skills", async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const teamId = typeof body.teamId === "string" ? body.teamId.trim() : "";
    const memberId = typeof body.memberId === "string" ? body.memberId.trim() : "";
    const rawMemberName =
      typeof body.memberName === "string" ? body.memberName.trim().slice(0, 40) : "";

    if (!teamId || !memberId) {
      return c.json(
        { success: false, error: "対象メンバーが指定されていません" },
        400
      );
    }

    if (isDemoTeamId(teamId)) {
      return c.json({ success: true, isDemo: true });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.canAccessTeam(teamId) || !access.canMutateTeamData(teamId)) {
      return c.json(
        { success: false, error: "変更権限がありません", isForbidden: true },
        403
      );
    }

    const db = drizzle(c.env.DB);
    const memberRows = await db
      .select()
      .from(teamMembers)
      .where(eq(teamMembers.teamId, teamId))
      .all();

    const targetMember = memberRows.find((m) => m.id === memberId);
    if (!targetMember) {
      return c.json(
        { success: false, error: "指定されたメンバーがチーム名簿に見つかりません" },
        404
      );
    }

    const callerMember = resolveCallerMemberInTeam(memberRows, access, "");
    const isSelf = Boolean(callerMember && callerMember.id === targetMember.id);
    if (!isSelf && !canManageAllUmpireProfiles(access, teamId)) {
      return c.json(
        {
          success: false,
          error: "他メンバーの審判スキルを編集する権限がありません",
          isForbidden: true,
        },
        403
      );
    }

    const certification = normalizeUmpireCertification(body.certification);
    const plateScope = normalizeUmpirePlateScope(
      body.plateScope,
      body.canPlate === true
    );
    const canPlate = plateScope !== "none";
    const canFirstThird = Boolean(body.canFirstThird);
    const canSecond = Boolean(body.canSecond);
    const canLeagueDispatch = Boolean(body.canLeagueDispatch);
    const rawExp = body.experienceYears;
    const experienceYears =
      rawExp !== null && rawExp !== undefined && rawExp !== "" && Number.isFinite(Number(rawExp))
        ? Math.max(0, Math.min(60, Math.round(Number(rawExp))))
        : null;
    const ownedGear = normalizeOwnedGearList(body.ownedGear);
    const availabilityNote =
      typeof body.availabilityNote === "string"
        ? body.availabilityNote.trim().slice(0, 300)
        : "";
    const finalName = (targetMember.name || rawMemberName || "メンバー").trim();
    const nowDate = new Date();

    const existing = await db
      .select({ id: teamUmpireProfiles.id })
      .from(teamUmpireProfiles)
      .where(
        and(
          eq(teamUmpireProfiles.teamId, teamId),
          eq(teamUmpireProfiles.memberId, memberId)
        )
      )
      .get();

    const profileId = existing?.id || `uprof_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

    if (existing) {
      await db
        .update(teamUmpireProfiles)
        .set({
          memberName: finalName,
          certification,
          canPlate,
          plateScope,
          canFirstThird,
          canSecond,
          canLeagueDispatch,
          experienceYears,
          ownedGearJson: JSON.stringify(ownedGear),
          availabilityNote: availabilityNote || null,
          updatedByUserId: access.primaryUserId || null,
          updatedAt: nowDate,
        })
        .where(eq(teamUmpireProfiles.id, existing.id))
        .run();
    } else {
      await db
        .insert(teamUmpireProfiles)
        .values({
          id: profileId,
          teamId,
          memberId,
          memberName: finalName,
          certification,
          canPlate,
          plateScope,
          canFirstThird,
          canSecond,
          canLeagueDispatch,
          experienceYears,
          ownedGearJson: JSON.stringify(ownedGear),
          availabilityNote: availabilityNote || null,
          updatedByUserId: access.primaryUserId || null,
          updatedAt: nowDate,
        })
        .run();
    }

    const savedProfile: TeamUmpireSkillProfile = {
      id: profileId,
      memberId,
      memberName: finalName,
      certification,
      canPlate,
      plateScope,
      canFirstThird,
      canSecond,
      canLeagueDispatch,
      experienceYears,
      ownedGear,
      availabilityNote,
      updatedAtIso: nowDate.toISOString(),
    };

    return c.json({
      success: true,
      profile: savedProfile,
    });
  } catch (error) {
    console.error("[PUT /api/liff/umpire/skills Error]:", error);
    return c.json(
      { success: false, error: "審判スキルの保存に失敗しました" },
      500
    );
  }
});

// =========================================================
// PUT /api/liff/umpire/match-plan/:matchId
// 自チーム試合の2/3/4人制 審判割当保存 ＆ matches.match_day_ops 自動同期
// =========================================================
liffUmpireRouter.put("/match-plan/:matchId", async (c) => {
  try {
    const matchId = (c.req.param("matchId") || "").trim();
    const body = (await c.req.json()) as Record<string, unknown>;
    const teamId = typeof body.teamId === "string" ? body.teamId.trim() : "";

    if (!matchId || !teamId) {
      return c.json(
        { success: false, error: "対象の試合またはチームが指定されていません" },
        400
      );
    }

    if (isDemoTeamId(teamId) || isDemoEntityId(matchId)) {
      return c.json({ success: true, isDemo: true });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.canAccessTeam(teamId) || !access.canMutateTeamData(teamId)) {
      return c.json(
        { success: false, error: "審判割当を更新する権限がありません", isForbidden: true },
        403
      );
    }

    const db = drizzle(c.env.DB);
    const matchRow = await db
      .select()
      .from(matches)
      .where(and(eq(matches.id, matchId), eq(matches.teamId, teamId)))
      .get();

    if (!matchRow) {
      return c.json(
        { success: false, error: "指定された試合が見つかりません" },
        404
      );
    }

    const crewSize = normalizeCrewSize(body.crewSize, 4);
    const arrangementMode = normalizeArrangementMode(body.arrangementMode);
    const slots = normalizeMatchUmpireSlots(body.slots, crewSize);
    const groundRuleMemo =
      typeof body.groundRuleMemo === "string"
        ? body.groundRuleMemo.trim().slice(0, 300)
        : "";
    const updatedByName =
      access.primaryUserName || access.headerUserName || null;
    const nowDate = new Date();

    const nextOps = syncMatchDayOpsWithUmpirePlan(matchRow.matchDayOps, {
      crewSize,
      arrangementMode,
      slots,
      groundRuleMemo,
    });

    const existingPlan = await db
      .select({ matchId: matchUmpirePlans.matchId })
      .from(matchUmpirePlans)
      .where(eq(matchUmpirePlans.matchId, matchId))
      .get();

    if (existingPlan) {
      await db.batch([
        db
          .update(matchUmpirePlans)
          .set({
            crewSize,
            arrangementMode,
            slotsJson: JSON.stringify(slots),
            groundRuleMemo: groundRuleMemo || null,
            updatedByName,
            updatedAt: nowDate,
          })
          .where(eq(matchUmpirePlans.matchId, matchId)),
        db
          .update(matches)
          .set({
            matchDayOps: JSON.stringify(nextOps),
          })
          .where(eq(matches.id, matchId)),
      ]);
    } else {
      await db.batch([
        db.insert(matchUmpirePlans).values({
          matchId,
          teamId,
          crewSize,
          arrangementMode,
          slotsJson: JSON.stringify(slots),
          groundRuleMemo: groundRuleMemo || null,
          updatedByName,
          updatedAt: nowDate,
        }),
        db
          .update(matches)
          .set({
            matchDayOps: JSON.stringify(nextOps),
          })
          .where(eq(matches.id, matchId)),
      ]);
    }

    return c.json({
      success: true,
      matchDayOps: nextOps,
    });
  } catch (error) {
    console.error("[PUT /api/liff/umpire/match-plan Error]:", error);
    return c.json(
      { success: false, error: "試合の審判割当保存に失敗しました" },
      500
    );
  }
});

// =========================================================
// POST /api/liff/umpire/dispatches
// 連盟派遣審判・大会本部割当・講習会の新規登録
// =========================================================
liffUmpireRouter.post("/dispatches", async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const teamId = typeof body.teamId === "string" ? body.teamId.trim() : "";
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 120) : "";
    const dispatchDate = sanitizeOptionalDateStr(body.dispatchDate);

    if (!teamId || !title || !dispatchDate) {
      return c.json(
        { success: false, error: "派遣日と件名は必須です" },
        400
      );
    }

    if (isDemoTeamId(teamId)) {
      return c.json({
        success: true,
        isDemo: true,
        id: `demo-disp-${Date.now()}`,
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.canAccessTeam(teamId) || !access.canMutateTeamData(teamId)) {
      return c.json(
        { success: false, error: "派遣登録の権限がありません", isForbidden: true },
        403
      );
    }

    const db = drizzle(c.env.DB);
    const newId = `udisp_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const nowDate = new Date();
    const assignments = normalizeDispatchAssignments(body.assignments);

    await db
      .insert(umpireDispatchRecords)
      .values({
        id: newId,
        teamId,
        dispatchDate,
        startTime: sanitizeOptionalTimeStr(body.startTime),
        endTime: sanitizeOptionalTimeStr(body.endTime),
        dispatchType: normalizeDispatchType(body.dispatchType),
        status: normalizeDispatchStatus(body.status),
        title,
        leagueOrTournament:
          typeof body.leagueOrTournament === "string"
            ? body.leagueOrTournament.trim().slice(0, 100) || null
            : null,
        venueName:
          typeof body.venueName === "string"
            ? body.venueName.trim().slice(0, 100) || null
            : null,
        matchCardText:
          typeof body.matchCardText === "string"
            ? body.matchCardText.trim().slice(0, 120) || null
            : null,
        crewSize: normalizeCrewSize(body.crewSize, 4),
        assignmentsJson: JSON.stringify(assignments),
        belongingsOrUniform:
          typeof body.belongingsOrUniform === "string"
            ? body.belongingsOrUniform.trim().slice(0, 300) || null
            : null,
        importantNotice:
          typeof body.importantNotice === "string"
            ? body.importantNotice.trim().slice(0, 2000) || null
            : null,
        notes:
          typeof body.notes === "string"
            ? body.notes.trim().slice(0, 1000) || null
            : null,
        createdByUserId: access.primaryUserId || null,
        createdByName: access.primaryUserName || access.headerUserName || null,
        createdAt: nowDate,
        updatedAt: nowDate,
      })
      .run();

    return c.json({
      success: true,
      id: newId,
    });
  } catch (error) {
    console.error("[POST /api/liff/umpire/dispatches Error]:", error);
    return c.json(
      { success: false, error: "審判派遣データの登録に失敗しました" },
      500
    );
  }
});

// =========================================================
// PUT /api/liff/umpire/dispatches/:id
// 連盟派遣審判・講習会の更新（1タップ完了ステータス切替にも対応）
// =========================================================
liffUmpireRouter.put("/dispatches/:id", async (c) => {
  try {
    const id = (c.req.param("id") || "").trim();
    const body = (await c.req.json()) as Record<string, unknown>;
    const teamId = typeof body.teamId === "string" ? body.teamId.trim() : "";

    if (!id || !teamId) {
      return c.json({ success: false, error: "IDが指定されていません" }, 400);
    }

    if (isDemoTeamId(teamId) || isDemoEntityId(id)) {
      return c.json({ success: true, isDemo: true });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.canAccessTeam(teamId) || !access.canMutateTeamData(teamId)) {
      return c.json(
        { success: false, error: "更新権限がありません", isForbidden: true },
        403
      );
    }

    const db = drizzle(c.env.DB);
    const existing = await db
      .select()
      .from(umpireDispatchRecords)
      .where(
        and(
          eq(umpireDispatchRecords.id, id),
          eq(umpireDispatchRecords.teamId, teamId)
        )
      )
      .get();

    if (!existing) {
      return c.json(
        { success: false, error: "指定された審判派遣データが見つかりません" },
        404
      );
    }

    const nextStatus =
      body.status !== undefined
        ? normalizeDispatchStatus(body.status)
        : normalizeDispatchStatus(existing.status);
    const nextDate =
      body.dispatchDate !== undefined
        ? sanitizeOptionalDateStr(body.dispatchDate) || existing.dispatchDate
        : existing.dispatchDate;
    const nextTitle =
      typeof body.title === "string" && body.title.trim()
        ? body.title.trim().slice(0, 120)
        : existing.title;

    await db
      .update(umpireDispatchRecords)
      .set({
        dispatchDate: nextDate,
        startTime:
          body.startTime !== undefined
            ? sanitizeOptionalTimeStr(body.startTime)
            : existing.startTime,
        endTime:
          body.endTime !== undefined
            ? sanitizeOptionalTimeStr(body.endTime)
            : existing.endTime,
        dispatchType:
          body.dispatchType !== undefined
            ? normalizeDispatchType(body.dispatchType)
            : existing.dispatchType,
        status: nextStatus,
        title: nextTitle,
        leagueOrTournament:
          body.leagueOrTournament !== undefined
            ? typeof body.leagueOrTournament === "string"
              ? body.leagueOrTournament.trim().slice(0, 100) || null
              : null
            : existing.leagueOrTournament,
        venueName:
          body.venueName !== undefined
            ? typeof body.venueName === "string"
              ? body.venueName.trim().slice(0, 100) || null
              : null
            : existing.venueName,
        matchCardText:
          body.matchCardText !== undefined
            ? typeof body.matchCardText === "string"
              ? body.matchCardText.trim().slice(0, 120) || null
              : null
            : existing.matchCardText,
        crewSize:
          body.crewSize !== undefined
            ? normalizeCrewSize(body.crewSize, 4)
            : existing.crewSize,
        assignmentsJson:
          body.assignments !== undefined
            ? JSON.stringify(normalizeDispatchAssignments(body.assignments))
            : existing.assignmentsJson,
        belongingsOrUniform:
          body.belongingsOrUniform !== undefined
            ? typeof body.belongingsOrUniform === "string"
              ? body.belongingsOrUniform.trim().slice(0, 300) || null
              : null
            : existing.belongingsOrUniform,
        importantNotice:
          body.importantNotice !== undefined
            ? typeof body.importantNotice === "string"
              ? body.importantNotice.trim().slice(0, 2000) || null
              : null
            : existing.importantNotice,
        notes:
          body.notes !== undefined
            ? typeof body.notes === "string"
              ? body.notes.trim().slice(0, 1000) || null
              : null
            : existing.notes,
        updatedAt: new Date(),
      })
      .where(eq(umpireDispatchRecords.id, id))
      .run();

    return c.json({ success: true });
  } catch (error) {
    console.error("[PUT /api/liff/umpire/dispatches/:id Error]:", error);
    return c.json(
      { success: false, error: "審判派遣データの更新に失敗しました" },
      500
    );
  }
});

// =========================================================
// DELETE /api/liff/umpire/dispatches/:id?teamId=...
// =========================================================
liffUmpireRouter.delete("/dispatches/:id", async (c) => {
  try {
    const id = (c.req.param("id") || "").trim();
    const teamId = (c.req.query("teamId") || "").trim();

    if (!id || !teamId) {
      return c.json({ success: false, error: "IDが指定されていません" }, 400);
    }

    if (isDemoTeamId(teamId) || isDemoEntityId(id)) {
      return c.json({ success: true, isDemo: true });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (!access.canAccessTeam(teamId) || !access.canMutateTeamData(teamId)) {
      return c.json(
        { success: false, error: "削除権限がありません", isForbidden: true },
        403
      );
    }

    const db = drizzle(c.env.DB);
    const existing = await db
      .select()
      .from(umpireDispatchRecords)
      .where(
        and(
          eq(umpireDispatchRecords.id, id),
          eq(umpireDispatchRecords.teamId, teamId)
        )
      )
      .get();

    if (!existing) {
      return c.json(
        { success: false, error: "指定された審判派遣データが見つかりません" },
        404
      );
    }

    const isCreator = Boolean(
      existing.createdByUserId &&
        access.candidateUserIds.includes(existing.createdByUserId)
    );
    if (!isCreator && !canManageAllUmpireProfiles(access, teamId)) {
      return c.json(
        {
          success: false,
          error: "審判派遣データの削除は管理者・運用担当または作成者のみ実行できます",
          isForbidden: true,
        },
        403
      );
    }

    await db
      .delete(umpireDispatchRecords)
      .where(eq(umpireDispatchRecords.id, id))
      .run();

    return c.json({ success: true });
  } catch (error) {
    console.error("[DELETE /api/liff/umpire/dispatches/:id Error]:", error);
    return c.json(
      { success: false, error: "審判派遣データの削除に失敗しました" },
      500
    );
  }
});

export default liffUmpireRouter;
