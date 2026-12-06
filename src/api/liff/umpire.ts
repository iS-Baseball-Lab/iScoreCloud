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
  classifyUmpireMemberCategories,
  computeMemberUmpireTrackRecords,
  normalizeArrangementMode,
  normalizeCrewSize,
  normalizeDispatchAssignments,
  normalizeDispatchStatus,
  normalizeDispatchType,
  normalizeMatchUmpireSlots,
  normalizeOwnedGearList,
  normalizeUmpireCertification,
  normalizeUmpireMemberCategoryOverride,
  normalizeUmpirePlateScope,
  parseTeamUmpireSettings,
  resolveEffectiveMatchUmpirePlan,
  serializeTeamUmpireSettings,
  syncMatchDayOpsWithUmpirePlan,
  type MatchUmpirePlanItem,
  type TeamUmpireSkillProfile,
  type UmpireAdultMemberSummary,
  type UmpireDispatchRecordItem,
  type UmpireMemberCategoryKey,
} from "@/lib/liff/umpire-schema";
import { ensureAllSchemasOnce } from "@/lib/db-helper";
import { parseTeamRoleDefinitions } from "@/lib/roles";
import {
  isDemoEntityId,
  isDemoTeamId,
  parseSubRolesList,
  resolveCallerTeamAccess,
  type CallerTeamAccess,
} from "@/lib/team-access";
import type { WorkerEnv } from "@/types/api";

const liffUmpireRouter = new Hono<{ Bindings: WorkerEnv }>();

const CATEGORY_SORT_ORDER: Record<UmpireMemberCategoryKey, number> = {
  staff: 1,
  father: 2,
  other: 3,
  mother: 4,
  player: 5,
};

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

function canManageUmpireAssignments(
  access: CallerTeamAccess,
  teamId: string
): boolean {
  return (
    access.canManageTeamId(teamId) ||
    access.canManageOpsForTeam(teamId) ||
    access.canManagePlayersForTeam(teamId) ||
    access.canEditScheduleForTeam(teamId) ||
    access.canEditScoreForTeam(teamId)
  );
}

function chunkIds(ids: readonly string[], size = 80): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += size) {
    chunks.push(ids.slice(i, i + size));
  }
  return chunks;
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
      canManageAllSkills: true,
      canManageAssignments: true,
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

    const [tournamentRowsNested, venueRowsNested] = await Promise.all([
      tournamentIds.length > 0
        ? Promise.all(
            chunkIds(tournamentIds, 80).map((chunk) =>
              db
                .select({ id: tournaments.id, name: tournaments.name })
                .from(tournaments)
                .where(inArray(tournaments.id, chunk))
                .all()
            )
          )
        : Promise.resolve([] as Array<Array<{ id: string; name: string }>>),
      venueIds.length > 0
        ? Promise.all(
            chunkIds(venueIds, 80).map((chunk) =>
              db
                .select({
                  id: venues.id,
                  name: venues.name,
                  shortName: venues.shortName,
                })
                .from(venues)
                .where(inArray(venues.id, chunk))
                .all()
            )
          )
        : Promise.resolve(
            [] as Array<
              Array<{ id: string; name: string; shortName: string | null }>
            >
          ),
    ]);

    const tournamentRows = tournamentRowsNested.flat();
    const venueRows = venueRowsNested.flat();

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

    const umpireSettings = parseTeamUmpireSettings(
      teamRows[0]?.umpireSettingsJson
    );
    const teamRoleDefinitions = parseTeamRoleDefinitions(
      teamRows[0]?.rolePermissionsJson,
      null
    );
    const skillRowByMemberId = new Map(
      skillRows.map((row) => [row.memberId, row])
    );

    const callerMember = resolveCallerMemberInTeam(
      memberRows,
      access,
      queryUserName
    );
    const candidateUserIdSet = new Set(
      [access.primaryUserId, ...access.candidateUserIds].filter(Boolean)
    );
    const callerPlayer = !callerMember
      ? playerRows.find(
          (p) =>
            p.isActive !== false &&
            Boolean(p.userId && candidateUserIdSet.has(p.userId))
        ) || null
      : null;
    const myMemberId = callerMember
      ? callerMember.id
      : callerPlayer
      ? `player:${callerPlayer.id}`
      : null;

    // チーム所属メンバー（スタッフ / 父 / 母 / 選手 / その他）をカテゴリー判定付きで整理
    const activeMemberRows = memberRows.filter(
      (m) =>
        (m.status === "active" || !m.status) &&
        Boolean(m.name && m.name.trim()) &&
        m.role !== "viewer" &&
        m.role !== "pending"
    );

    const dedupMap = new Map<string, (typeof activeMemberRows)[number]>();
    for (const m of activeMemberRows) {
      const key = `${m.memberType || ""}:${normalizeNameToken(m.name) || m.id}`;
      const prev = dedupMap.get(key);
      if (!prev) {
        dedupMap.set(key, m);
      } else if (m.id === myMemberId || (m.userId && !prev.userId)) {
        dedupMap.set(key, m);
      }
    }

    const representedPlayerUserIds = new Set<string>();
    const representedPlayerNames = new Set<string>();

    const adultMembersList: UmpireAdultMemberSummary[] = Array.from(
      dedupMap.values()
    ).map((m) => {
      const cleanName = (m.name || "").trim();
      const subRoles = parseSubRolesList(m.subRoles);
      const children = childNamesByParentId.get(m.id) || [];
      const savedSkillRow = skillRowByMemberId.get(m.id);
      const cls = classifyUmpireMemberCategories({
        memberType: m.memberType,
        role: m.role,
        subRoles,
        name: cleanName,
        subLabel: subLabelsMap[m.id] || null,
        hasKids: children.length > 0,
        categoryOverride: savedSkillRow?.memberCategory || null,
        roleDefinitions: teamRoleDefinitions,
      });

      if (m.userId) representedPlayerUserIds.add(m.userId);
      if (
        cls.effectiveCategories.includes("player") &&
        normalizeNameToken(cleanName)
      ) {
        representedPlayerNames.add(normalizeNameToken(cleanName));
      }

      return {
        id: m.id,
        name: cleanName,
        nameKana: (m.nameKana || "").trim(),
        memberType: m.memberType || "parent",
        role: m.role || "parent",
        subRoles,
        subLabel: subLabelsMap[m.id] || null,
        childSummary: children.length > 0 ? children.join("・") : null,
        effectiveCategories: cls.effectiveCategories,
        primaryCategory: cls.primaryCategory,
        hasUmpireRole: cls.hasUmpireRole,
        isFatherOrStaff:
          cls.effectiveCategories.includes("staff") ||
          cls.effectiveCategories.includes("father"),
        isMe: m.id === myMemberId,
      };
    });

    // 選手名簿（players）にのみ登録されている在籍選手も「選手」カテゴリー選択時に表示・設定できるよう統合
    for (const p of playerRows) {
      if (p.isActive === false) continue;
      const cleanPlayerName = (p.name || "").trim();
      if (!cleanPlayerName) continue;
      const normPName = normalizeNameToken(cleanPlayerName);
      if (p.userId && representedPlayerUserIds.has(p.userId)) continue;
      if (normPName && representedPlayerNames.has(normPName)) continue;

      const syntheticId = `player:${p.id}`;
      const savedSkillRow = skillRowByMemberId.get(syntheticId);
      const subLabel = p.uniformNumber ? `#${p.uniformNumber}` : null;
      const cls = classifyUmpireMemberCategories({
        memberType: "player",
        role: "player",
        subRoles: [],
        name: cleanPlayerName,
        subLabel,
        hasKids: false,
        categoryOverride: savedSkillRow?.memberCategory || null,
      });

      adultMembersList.push({
        id: syntheticId,
        name: cleanPlayerName,
        nameKana: (p.nameKana || "").trim(),
        memberType: "player",
        role: "player",
        subRoles: [],
        subLabel,
        childSummary: null,
        effectiveCategories: cls.effectiveCategories,
        primaryCategory: cls.primaryCategory,
        hasUmpireRole: cls.hasUmpireRole,
        isFatherOrStaff:
          cls.effectiveCategories.includes("staff") ||
          cls.effectiveCategories.includes("father"),
        isMe: syntheticId === myMemberId,
      });
    }

    const adultMembers: UmpireAdultMemberSummary[] = adultMembersList.sort(
      (a, b) => {
        if (a.isMe !== b.isMe) return a.isMe ? -1 : 1;
        if (Boolean(a.hasUmpireRole) !== Boolean(b.hasUmpireRole)) {
          return a.hasUmpireRole ? -1 : 1;
        }
        const orderA = CATEGORY_SORT_ORDER[a.primaryCategory || "other"] ?? 9;
        const orderB = CATEGORY_SORT_ORDER[b.primaryCategory || "other"] ?? 9;
        if (orderA !== orderB) return orderA - orderB;
        return (a.nameKana || a.name).localeCompare(
          b.nameKana || b.name,
          "ja"
        );
      }
    );

    const skillProfiles: TeamUmpireSkillProfile[] = skillRows.map((row) => {
      const cert = normalizeUmpireCertification(row.certification);
      const plateScope = normalizeUmpirePlateScope(
        row.plateScope,
        Boolean(row.canPlate)
      );
      const memberCategory = normalizeUmpireMemberCategoryOverride(
        row.memberCategory
      );
      return {
        id: row.id,
        memberId: row.memberId,
        memberName: row.memberName,
        memberCategory,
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

    const canManageAssignments = canManageUmpireAssignments(access, teamId);

    const dispatches: UmpireDispatchRecordItem[] = dispatchRows.map((row) => {
      const isCreator = Boolean(
        row.createdByUserId && candidateUserIdSet.has(row.createdByUserId)
      );
      return {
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
        canDelete: canManageAssignments || isCreator,
      };
    });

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
      canManageAssignments,
      myMemberId,
      umpireSettings,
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
// PUT /api/liff/umpire/settings
// スキル設定一覧に表示するメンバーカテゴリー設定の保存
// =========================================================
liffUmpireRouter.put("/settings", async (c) => {
  try {
    const body = (await c.req.json()) as Record<string, unknown>;
    const teamId = typeof body.teamId === "string" ? body.teamId.trim() : "";

    if (!teamId) {
      return c.json(
        { success: false, error: "対象チームが指定されていません" },
        400
      );
    }

    const nextSettings = parseTeamUmpireSettings(body);

    if (isDemoTeamId(teamId)) {
      return c.json({
        success: true,
        isDemo: true,
        umpireSettings: nextSettings,
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (
      !access.canAccessTeam(teamId) ||
      !canManageAllUmpireProfiles(access, teamId)
    ) {
      return c.json(
        {
          success: false,
          error: "表示カテゴリー設定を変更する権限がありません",
          isForbidden: true,
        },
        403
      );
    }

    const db = drizzle(c.env.DB);
    await db
      .update(teams)
      .set({
        umpireSettingsJson: serializeTeamUmpireSettings(nextSettings),
      })
      .where(eq(teams.id, teamId))
      .run();

    return c.json({
      success: true,
      umpireSettings: nextSettings,
    });
  } catch (error) {
    console.error("[PUT /api/liff/umpire/settings Error]:", error);
    return c.json(
      { success: false, error: "表示カテゴリー設定の保存に失敗しました" },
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

    let resolvedMemberName = "";
    let isSelf = false;
    const candidateUserIdSet = new Set(
      [access.primaryUserId, ...access.candidateUserIds].filter(Boolean)
    );

    if (memberId.startsWith("player:")) {
      const playerId = memberId.slice("player:".length).trim();
      const targetPlayer = playerId
        ? await db
            .select()
            .from(players)
            .where(and(eq(players.teamId, teamId), eq(players.id, playerId)))
            .get()
        : undefined;
      if (!targetPlayer) {
        return c.json(
          { success: false, error: "指定された選手が名簿に見つかりません" },
          404
        );
      }
      resolvedMemberName = (targetPlayer.name || "").trim();
      isSelf = Boolean(
        targetPlayer.userId && candidateUserIdSet.has(targetPlayer.userId)
      );
    } else {
      const targetMember = memberRows.find((m) => m.id === memberId);
      if (!targetMember) {
        return c.json(
          { success: false, error: "指定されたメンバーがチーム名簿に見つかりません" },
          404
        );
      }
      resolvedMemberName = (targetMember.name || "").trim();
      const callerMember = resolveCallerMemberInTeam(memberRows, access, "");
      isSelf = Boolean(callerMember && callerMember.id === targetMember.id);
    }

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

    const memberCategory = normalizeUmpireMemberCategoryOverride(
      body.memberCategory
    );
    const dbMemberCategory = memberCategory === "auto" ? null : memberCategory;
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
    const finalName = (resolvedMemberName || rawMemberName || "メンバー").trim();
    const nowDate = new Date();

    const existing = await db
      .select({
        id: teamUmpireProfiles.id,
        memberCategory: teamUmpireProfiles.memberCategory,
      })
      .from(teamUmpireProfiles)
      .where(
        and(
          eq(teamUmpireProfiles.teamId, teamId),
          eq(teamUmpireProfiles.memberId, memberId)
        )
      )
      .get();

    const profileId =
      existing?.id ||
      `uprof_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const nextDbMemberCategory =
      body.memberCategory !== undefined
        ? dbMemberCategory
        : existing?.memberCategory ?? null;

    if (existing) {
      await db
        .update(teamUmpireProfiles)
        .set({
          memberName: finalName,
          memberCategory: nextDbMemberCategory,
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
          memberCategory: nextDbMemberCategory,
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
      memberCategory: normalizeUmpireMemberCategoryOverride(nextDbMemberCategory),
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
    if (
      !access.canAccessTeam(teamId) ||
      !access.canMutateTeamData(teamId) ||
      !canManageUmpireAssignments(access, teamId)
    ) {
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
    if (
      !access.canAccessTeam(teamId) ||
      !access.canMutateTeamData(teamId) ||
      !canManageUmpireAssignments(access, teamId)
    ) {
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

    const candidateUserIdSet = new Set(
      [access.primaryUserId, ...access.candidateUserIds].filter(Boolean)
    );
    const isCreator = Boolean(
      existing.createdByUserId && candidateUserIdSet.has(existing.createdByUserId)
    );

    if (!canManageUmpireAssignments(access, teamId) && !isCreator) {
      const [memberRows, playerRows] = await db.batch([
        db.select().from(teamMembers).where(eq(teamMembers.teamId, teamId)),
        db.select().from(players).where(eq(players.teamId, teamId)),
      ]);
      const queryUserName =
        typeof body.userName === "string" ? body.userName.trim() : "";
      const callerMember = resolveCallerMemberInTeam(
        memberRows,
        access,
        queryUserName
      );
      const callerPlayer = playerRows.find(
        (p) =>
          p.isActive !== false &&
          Boolean(p.userId && candidateUserIdSet.has(p.userId))
      );

      const callerMemberIds = new Set<string>();
      const callerNormNames = new Set<string>();
      if (callerMember) {
        callerMemberIds.add(callerMember.id);
        const norm = normalizeNameToken(callerMember.name);
        if (norm.length >= 2) {
          callerNormNames.add(norm);
          for (const m of memberRows) {
            if (
              (m.status === "active" || !m.status) &&
              normalizeNameToken(m.name) === norm
            ) {
              callerMemberIds.add(m.id);
            }
          }
        }
      }
      if (callerPlayer) {
        callerMemberIds.add(`player:${callerPlayer.id}`);
        const norm = normalizeNameToken(callerPlayer.name);
        if (norm.length >= 2) callerNormNames.add(norm);
      }
      for (const rawName of [access.primaryUserName, access.headerUserName]) {
        const norm = normalizeNameToken(rawName);
        if (norm.length >= 2) callerNormNames.add(norm);
      }

      const existingAssignments = normalizeDispatchAssignments(
        existing.assignmentsJson
      );
      const isAssignedCaller = existingAssignments.some((asg) => {
        if (asg.memberId && callerMemberIds.has(asg.memberId)) return true;
        const asgNorm = normalizeNameToken(asg.memberName);
        return Boolean(asgNorm && callerNormNames.has(asgNorm));
      });

      if (!isAssignedCaller) {
        return c.json(
          {
            success: false,
            error: "この審判派遣データを更新する権限がありません",
            isForbidden: true,
          },
          403
        );
      }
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

    const candidateUserIdSet = new Set(
      [access.primaryUserId, ...access.candidateUserIds].filter(Boolean)
    );
    const isCreator = Boolean(
      existing.createdByUserId && candidateUserIdSet.has(existing.createdByUserId)
    );
    if (!isCreator && !canManageUmpireAssignments(access, teamId)) {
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
