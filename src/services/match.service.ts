// filepath: src/services/match.service.ts
import { eq, desc, asc, sql, and, inArray } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { galleryAlbums } from "@/db/schema/gallery";
import { matches, tournaments, venues, matchLineups } from "@/db/schema/match";
import {
  playLogs,
  atBats,
  baseAdvances,
  pitches,
  matchUndoHistories,
  matchScorebookSnapshots,
  matchLiveReports,
} from "@/db/schema/score";
import { players } from "@/db/schema/team";
import { matchUmpirePlans } from "@/db/schema/umpire";
import { buildGoogleMapsEmbedFromUrl, expandGoogleMapsShortUrl } from "@/lib/google-maps";
import { parseMatchDayOpsJson } from "@/lib/liff/match-day-ops";
import { deleteR2UrlsSafely } from "@/lib/r2-cleanup";
import { buildTeamTenantWhere, resolveTeamTenantIds } from "@/lib/tenant-scope";
import type {
  DrizzleDB,
  CreateMatchBody,
  UpdateMatchBody,
  FinishMatchBody,
  MatchRow,
  InningRow,
  AtBatEvent,
  ValidationMessage,
} from "@/types/api";

// 💡 データベース操作（ビジネスロジック）だけを担当する「サービス層」
export const MatchService = {

  // 1. 試合一覧の取得
  async getMatchesByTeam(db: DrizzleDB, teamId: string): Promise<MatchRow[]> {
    const rows = await db.select({
      id: matches.id,
      teamId: matches.teamId,
      opponent: matches.opponent,
      date: matches.date,
      myScore: matches.myScore,
      opponentScore: matches.opponentScore,
      status: matches.status,
      matchType: matches.matchType,
      battingOrder: matches.battingOrder,
      surfaceDetails: matches.surfaceDetails,
      tournamentName: tournaments.name,
      tournamentId: matches.tournamentId,
      tournamentCategory: tournaments.category,
      tournamentOrganizer: tournaments.organizer,
      tournamentBracketUrl: tournaments.bracketUrl,
      tournamentTimeLimit: tournaments.timeLimit,
      tournamentColdGameRule: tournaments.coldGameRule,
      tournamentTiebreakerRule: tournaments.tiebreakerRule,
      tournamentPitchLimitRule: tournaments.pitchLimitRule,
      venueName: venues.name,
      venueShortName: venues.shortName,
      innings: matches.innings,
      myInningScores: matches.myInningScores,
      opponentInningScores: matches.opponentInningScores,
      currentInning: matches.currentInning,
      isBottom: matches.isBottom,
      isTiebreaker: matches.isTiebreaker,
      isColdGame: matches.isColdGame,
      venueId: matches.venueId,
      weather: matches.weather,
      youtubeUrl: matches.youtubeUrl,
      liveMyScore: matches.liveMyScore,
      liveOpponentScore: matches.liveOpponentScore,
      liveMyInningScores: matches.liveMyInningScores,
      liveOpponentInningScores: matches.liveOpponentInningScores,
      liveStatus: matches.liveStatus,
      lockedByUserName: matches.lockedByUserName,
      matchDayOps: matches.matchDayOps,
      venueAddress: venues.address,
      venueMapUrl: venues.mapUrl,
    })
      .from(matches)
      .leftJoin(tournaments, eq(matches.tournamentId, tournaments.id))
      .leftJoin(venues, eq(matches.venueId, venues.id))
      .where(eq(matches.teamId, teamId))
      .orderBy(desc(matches.date))
      .all();

    const scorebookMatchIds = new Set<string>();
    const matchIds = rows.map((r) => r.id);
    if (matchIds.length > 0) {
      const chunks: string[][] = [];
      for (let i = 0; i < matchIds.length; i += 80) {
        chunks.push(matchIds.slice(i, i + 80));
      }
      const chunkResults = await Promise.all(
        chunks.map((chunk) =>
          db
            .selectDistinct({ matchId: atBats.matchId })
            .from(atBats)
            .where(inArray(atBats.matchId, chunk))
            .all()
        )
      );
      for (const abRows of chunkResults) {
        for (const ab of abRows) {
          if (ab.matchId) scorebookMatchIds.add(ab.matchId);
        }
      }
    }

    // DBのJSON文字列を配列に変換してフロントエンドに返す
    return rows.map((r) => ({
      ...r,
      hasScorebook: scorebookMatchIds.has(r.id),
      tournamentName: r.tournamentName || (r.tournamentId && !r.tournamentId.includes("-") ? r.tournamentId : null),
      // status / matchType / battingOrder はスキーマ上 string だがアプリ内では限定値のみ使用
      status: r.status as "scheduled" | "live" | "finished" | "rainout",
      matchType: r.matchType as "official" | "practice" | "exchange",
      battingOrder: r.battingOrder as "first" | "second",
      myInningScores: JSON.parse(r.myInningScores ?? "[]") as number[],
      opponentInningScores: JSON.parse(r.opponentInningScores ?? "[]") as number[],
      liveMyInningScores: JSON.parse(r.liveMyInningScores ?? "[]") as number[],
      liveOpponentInningScores: JSON.parse(r.liveOpponentInningScores ?? "[]") as number[],
      liveStatus: r.liveStatus as "none" | "draft" | "completed",
      matchDayOps: parseMatchDayOpsJson(r.matchDayOps),
    }));
  },

  // 2. 特定の試合の取得
  async getMatchById(db: DrizzleDB, matchId: string) {
    const [row, abCheck] = await Promise.all([
      db.select({
        id: matches.id,
        teamId: matches.teamId,
        opponent: matches.opponent,
        date: matches.date,
        matchType: matches.matchType,
        battingOrder: matches.battingOrder,
        benchSide: matches.benchSide,
        status: matches.status,
        surfaceDetails: matches.surfaceDetails,
        innings: matches.innings,
        tournamentName: tournaments.name,
        tournamentId: matches.tournamentId,
        tournamentCategory: tournaments.category,
        tournamentOrganizer: tournaments.organizer,
        tournamentBracketUrl: tournaments.bracketUrl,
        tournamentTimeLimit: tournaments.timeLimit,
        tournamentColdGameRule: tournaments.coldGameRule,
        tournamentTiebreakerRule: tournaments.tiebreakerRule,
        tournamentPitchLimitRule: tournaments.pitchLimitRule,
        venueName: venues.name,
        venueShortName: venues.shortName,
        myScore: matches.myScore,
        opponentScore: matches.opponentScore,
        myInningScores: matches.myInningScores,
        opponentInningScores: matches.opponentInningScores,
        currentInning: matches.currentInning,
        isBottom: matches.isBottom,
        balls: matches.balls,
        strikes: matches.strikes,
        outs: matches.outs,
        runners: matches.runners,
        myHits: matches.myHits,
        opponentHits: matches.opponentHits,
        myErrors: matches.myErrors,
        opponentErrors: matches.opponentErrors,
        venueId: matches.venueId,
        youtubeUrl: matches.youtubeUrl,
        liveMyScore: matches.liveMyScore,
        liveOpponentScore: matches.liveOpponentScore,
        liveMyInningScores: matches.liveMyInningScores,
        liveOpponentInningScores: matches.liveOpponentInningScores,
        liveStatus: matches.liveStatus,
        lockedByUserName: matches.lockedByUserName,
        lockedByUserId: matches.lockedByUserId,
        matchDayOps: matches.matchDayOps,
        createdAt: matches.createdAt,
        venueAddress: venues.address,
        venueMapUrl: venues.mapUrl,
        venueCategory: venues.category,
        venueSurfaceType: venues.surfaceType,
        venueParkingInfo: venues.parkingInfo,
        venueSpikeRule: venues.spikeRule,
        venueNotes: venues.notes,
      })
        .from(matches)
        .leftJoin(tournaments, eq(matches.tournamentId, tournaments.id))
        .leftJoin(venues, eq(matches.venueId, venues.id))
        .where(eq(matches.id, matchId))
        .get(),
      db
        .select({ id: atBats.id })
        .from(atBats)
        .where(eq(atBats.matchId, matchId))
        .limit(1)
        .get(),
    ]);

    if (!row) return null;

    let resolvedVenueId = row.venueId;
    let resolvedVenueName = row.venueName;
    let resolvedVenueShortName = row.venueShortName;
    let resolvedVenueAddress = row.venueAddress;
    let resolvedVenueMapUrl = row.venueMapUrl;
    let resolvedVenueCategory = row.venueCategory;
    let resolvedVenueSurfaceType = row.venueSurfaceType;
    let resolvedVenueParkingInfo = row.venueParkingInfo;
    let resolvedVenueSpikeRule = row.venueSpikeRule;
    let resolvedVenueNotes = row.venueNotes;

    // 💡 venueId が未紐付けでも surfaceDetails（手入力の球場・グラウンド名）から球場マスタを自動補完
    if (!resolvedVenueId && row.surfaceDetails && row.surfaceDetails.trim()) {
      try {
        const rawQuery = row.surfaceDetails.trim();
        const normalizeVenueKey = (s: string | null | undefined) =>
          (s || "").replace(/[（(].*?[)）]/g, "").replace(/\s+/g, "").toLowerCase();
        const stripGenericVenueWords = (s: string) =>
          s.replace(/(野球場|市民球場|球場|グラウンド|グランド|緑地広場|広場|公園|未定|未設定)$/g, "").trim();

        const normalizedQuery = normalizeVenueKey(rawQuery);
        const coreQuery = stripGenericVenueWords(normalizedQuery);

        const tenant = await resolveTeamTenantIds(db, row.teamId);
        const allVenues = await db
          .select({
            id: venues.id,
            name: venues.name,
            shortName: venues.shortName,
            address: venues.address,
            mapUrl: venues.mapUrl,
            category: venues.category,
            surfaceType: venues.surfaceType,
            parkingInfo: venues.parkingInfo,
            spikeRule: venues.spikeRule,
            notes: venues.notes,
          })
          .from(venues)
          .where(
            buildTeamTenantWhere(
              { organizationId: venues.organizationId, teamId: venues.teamId },
              tenant
            )
          )
          .all();

        const matchedVenue =
          // 1. 完全一致 または 括弧除去後の完全一致
          allVenues.find((v) => {
            if (v.name.trim() === rawQuery) return true;
            if (v.shortName !== null && v.shortName.trim() === rawQuery) return true;
            if (!normalizedQuery || normalizedQuery.length < 2) return false;
            const nName = normalizeVenueKey(v.name);
            const nShort = normalizeVenueKey(v.shortName);
            return nName === normalizedQuery || (nShort.length >= 2 && nShort === normalizedQuery);
          }) ||
          // 2. 固有地名部分での部分一致（「球場」「グラウンド」単体での誤一致を防止）
          (coreQuery.length >= 2
            ? allVenues.find((v) => {
                const cName = stripGenericVenueWords(normalizeVenueKey(v.name));
                const cShort = stripGenericVenueWords(normalizeVenueKey(v.shortName));
                return (
                  (cName.length >= 2 && (cName.includes(coreQuery) || coreQuery.includes(cName))) ||
                  (cShort.length >= 2 && (cShort.includes(coreQuery) || coreQuery.includes(cShort)))
                );
              })
            : undefined);

        if (matchedVenue) {
          resolvedVenueId = matchedVenue.id;
          resolvedVenueName = matchedVenue.name;
          resolvedVenueShortName = matchedVenue.shortName;
          resolvedVenueAddress = matchedVenue.address;
          resolvedVenueMapUrl = matchedVenue.mapUrl;
          resolvedVenueCategory = matchedVenue.category;
          resolvedVenueSurfaceType = matchedVenue.surfaceType;
          resolvedVenueParkingInfo = matchedVenue.parkingInfo;
          resolvedVenueSpikeRule = matchedVenue.spikeRule;
          resolvedVenueNotes = matchedVenue.notes;
        }
      } catch (err) {
        console.warn("Venue fallback lookup skipped:", err);
      }
    }

    let venueEmbedMapUrl: string | null = null;
    if (resolvedVenueMapUrl && resolvedVenueMapUrl.trim()) {
      const expandedMapUrl = await expandGoogleMapsShortUrl(resolvedVenueMapUrl);
      venueEmbedMapUrl = buildGoogleMapsEmbedFromUrl(expandedMapUrl) || null;
    }

    return {
      ...row,
      createdAt:
        row.createdAt instanceof Date
          ? Math.floor(row.createdAt.getTime() / 1000)
          : typeof row.createdAt === "number"
          ? row.createdAt
          : null,
      hasScorebook: Boolean(abCheck),
      matchDayOps: parseMatchDayOpsJson(row.matchDayOps),
      venueId: resolvedVenueId,
      venueName: resolvedVenueName,
      venueShortName: resolvedVenueShortName,
      venueAddress: resolvedVenueAddress,
      venueMapUrl: resolvedVenueMapUrl,
      venueEmbedMapUrl,
      venueCategory: resolvedVenueCategory,
      venueSurfaceType: resolvedVenueSurfaceType,
      venueParkingInfo: resolvedVenueParkingInfo,
      venueSpikeRule: resolvedVenueSpikeRule,
      venueNotes: resolvedVenueNotes,
      tournamentName: row.tournamentName || (row.tournamentId && !row.tournamentId.includes("-") ? row.tournamentId : null),
    };
  },

  // 3. イニングスコアの取得と整形
  async getMatchInnings(db: DrizzleDB, matchId: string): Promise<InningRow[]> {
    const matchData = await db.select({
      myInningScores: matches.myInningScores,
      opponentInningScores: matches.opponentInningScores,
      battingOrder: matches.battingOrder,
    }).from(matches).where(eq(matches.id, matchId)).get();

    if (!matchData) return [];

    const myScores = JSON.parse(matchData.myInningScores ?? "[]") as number[];
    const oppScores = JSON.parse(matchData.opponentInningScores ?? "[]") as number[];

    const results: InningRow[] = [];
    const myTeamType: "home" | "away" = matchData.battingOrder === "first" ? "away" : "home";
    const oppTeamType: "home" | "away" = matchData.battingOrder === "first" ? "home" : "away";

    myScores.forEach((runs, i) => results.push({ teamType: myTeamType, inningNumber: i + 1, runs }));
    oppScores.forEach((runs, i) => results.push({ teamType: oppTeamType, inningNumber: i + 1, runs }));

    return results;
  },

  // 4. 大会（Tournament）の検索・作成（内部ヘルパー・マルチテナント分離済み）
  async _resolveTournament(
    db: DrizzleDB,
    matchType: string,
    tournamentName?: string,
    teamId?: string,
    explicitTournamentId?: string | null
  ): Promise<string | null> {
    if (matchType !== "official" && matchType !== "exchange") return null;

    const tenant = teamId ? await resolveTeamTenantIds(db, teamId) : null;
    const tenantWhere = tenant
      ? buildTeamTenantWhere(
          { organizationId: tournaments.organizationId, teamId: tournaments.teamId },
          tenant
        )
      : undefined;

    const cleanExplicitId = (explicitTournamentId || "").trim();
    if (cleanExplicitId) {
      const byExplicit = await db
        .select({ id: tournaments.id })
        .from(tournaments)
        .where(
          tenantWhere
            ? and(eq(tournaments.id, cleanExplicitId), tenantWhere)
            : eq(tournaments.id, cleanExplicitId)
        )
        .get();
      if (byExplicit) return byExplicit.id;
    }

    if (!tournamentName) return null;
    const tName = tournamentName.trim();
    if (!tName) return null;

    // 1. IDで既存大会テーブルに存在するかチェック（自クラブ所属のみ）
    const byId = await db
      .select()
      .from(tournaments)
      .where(tenantWhere ? and(eq(tournaments.id, tName), tenantWhere) : eq(tournaments.id, tName))
      .get();
    if (byId) return byId.id;

    // 2. 自クラブ・チーム内で名前検索
    const existingTournament = await db
      .select()
      .from(tournaments)
      .where(tenantWhere ? and(eq(tournaments.name, tName), tenantWhere) : eq(tournaments.name, tName))
      .get();

    if (existingTournament) return existingTournament.id;

    const newId = crypto.randomUUID();
    await db.insert(tournaments).values({
      id: newId,
      organizationId: tenant?.organizationId || null,
      teamId: tenant?.teamId || null,
      name: tName,
      season: new Date().getFullYear().toString(),
      category: "other",
    });
    return newId;
  },

  // 5. 新規試合の作成
  async createMatch(db: DrizzleDB, body: CreateMatchBody): Promise<string> {
    const tournamentId = await this._resolveTournament(
      db,
      body.matchType,
      body.tournamentName,
      body.teamId,
      body.tournamentId
    );
    const matchId = crypto.randomUUID();

    await db.insert(matches).values({
      id: matchId,
      teamId: body.teamId,
      tournamentId,
      opponent: body.opponent,
      date: body.date,
      matchType: body.matchType,
      battingOrder: body.battingOrder,
      benchSide: body.benchSide || "unknown",
      surfaceDetails: body.location,
      venueId: body.venueId || null,
      innings: body.innings,
      status: "scheduled",
      matchDayOps: body.matchDayOps ? JSON.stringify(body.matchDayOps) : "{}",
    });
    return matchId;
  },

  // 6. 試合情報の更新
  async updateMatch(db: DrizzleDB, matchId: string, body: UpdateMatchBody): Promise<void> {
    const shouldResolveTournament =
      body.matchType !== undefined ||
      body.tournamentName !== undefined ||
      body.tournamentId !== undefined;
    let tournamentId: string | null | undefined = undefined;
    if (shouldResolveTournament) {
      const existingMatch = await db
        .select({ teamId: matches.teamId, matchType: matches.matchType })
        .from(matches)
        .where(eq(matches.id, matchId))
        .get();
      tournamentId = await this._resolveTournament(
        db,
        body.matchType || existingMatch?.matchType || "official",
        body.tournamentName,
        existingMatch?.teamId,
        body.tournamentId
      );
    }

    const resolvedSurfaceDetails =
      body.surfaceDetails !== undefined
        ? body.surfaceDetails?.trim() || null
        : body.location !== undefined
          ? body.location?.trim() || null
          : undefined;

    const updateData: Record<string, unknown> = {
      opponent: body.opponent,
      tournamentId,
      date: body.date,
      matchType: body.matchType,
      battingOrder: body.battingOrder,
      benchSide: body.benchSide,
      surfaceDetails: resolvedSurfaceDetails,
      venueId: body.venueId !== undefined ? (body.venueId || null) : undefined,
      innings: body.innings,
      status: body.status,
      myScore: body.myScore,
      opponentScore: body.opponentScore,
      myInningScores: body.myInningScores ? JSON.stringify(body.myInningScores) : undefined,
      opponentInningScores: body.opponentInningScores ? JSON.stringify(body.opponentInningScores) : undefined,
      youtubeUrl: body.youtubeUrl !== undefined ? (body.youtubeUrl?.trim() || null) : undefined,
      matchDayOps:
        body.matchDayOps !== undefined ? JSON.stringify(body.matchDayOps || {}) : undefined,
      liveStatus: body.myInningScores ? "none" : undefined, // 🌟 簡易スコア更新時はライブ下書きを無効化
    };

    // undefined のキーを除外
    Object.keys(updateData).forEach((key) => {
      if (updateData[key] === undefined) {
        delete updateData[key];
      }
    });

    if (Object.keys(updateData).length > 0) {
      await db.update(matches).set(updateData).where(eq(matches.id, matchId));
    }
  },

  // 6.5 スタメン情報の取得と保存
  async getMatchLineups(db: DrizzleDB, matchId: string) {
    const match = await db.select({
      myLineup: matches.myLineup,
      opponentLineup: matches.opponentLineup,
      opponentBench: matches.opponentBench,
      myAttendance: matches.myAttendance,
      matchCreatedAt: matches.createdAt,
    }).from(matches).where(eq(matches.id, matchId)).get();

    const safeParse = <T>(str: string | null | undefined, fallback: T): T => {
      if (!str || typeof str !== 'string') return fallback;
      const trimmed = str.trim();
      if (!trimmed || trimmed === '""' || trimmed === "''") return fallback;
      try {
        return JSON.parse(trimmed) as T;
      } catch (e) {
        console.error(`Failed to parse JSON string: "${str}". Fallback to:`, fallback, e);
        return fallback;
      }
    };
    
    let mySubstitutions: Array<{
      id: string;
      playerId: string;
      name: string;
      uniformNumber: string;
      battingOrder: number;
      position: string;
      inningEntered: number;
    }> = [];
    try {
      const subRows = await db
        .select({
          id: matchLineups.id,
          playerId: matchLineups.playerId,
          battingOrder: matchLineups.battingOrder,
          position: matchLineups.position,
          inningEntered: matchLineups.inningEntered,
          name: players.name,
          uniformNumber: players.uniformNumber,
        })
        .from(matchLineups)
        .innerJoin(players, eq(matchLineups.playerId, players.id))
        .where(
          and(
            eq(matchLineups.matchId, matchId),
            eq(matchLineups.isStarting, false)
          )
        )
        .orderBy(asc(matchLineups.inningEntered), asc(matchLineups.battingOrder))
        .all();

      mySubstitutions = subRows.map((r) => ({
        id: r.id,
        playerId: r.playerId,
        name: r.name || "",
        uniformNumber: r.uniformNumber || "",
        battingOrder: r.battingOrder,
        position: r.position || "",
        inningEntered: r.inningEntered || 1,
      }));
    } catch {
      mySubstitutions = [];
    }

    return {
      myLineup: safeParse<unknown[]>(match?.myLineup, []),
      opponentLineup: safeParse<unknown[]>(match?.opponentLineup, []),
      opponentBench: safeParse<unknown[]>(match?.opponentBench, []),
      myAttendance: safeParse<Record<string, unknown>>(match?.myAttendance, {}),
      mySubstitutions,
      matchCreatedAt:
        match?.matchCreatedAt instanceof Date
          ? Math.floor(match.matchCreatedAt.getTime() / 1000)
          : typeof match?.matchCreatedAt === "number"
          ? match.matchCreatedAt
          : null,
    };
  },

  async saveMatchLineups(
    db: DrizzleDB,
    matchId: string,
    myLineup: unknown[],
    opponentLineup: unknown[],
    myAttendance?: Record<string, unknown>,
    opponentBench?: unknown[]
  ) {
    const updatePatch: Partial<typeof matches.$inferInsert> = {
      myLineup: JSON.stringify(myLineup),
      opponentLineup: JSON.stringify(opponentLineup),
    };
    if (myAttendance !== undefined) {
      updatePatch.myAttendance = JSON.stringify(myAttendance);
    }
    if (opponentBench !== undefined) {
      updatePatch.opponentBench = JSON.stringify(opponentBench);
    }
    await db.update(matches).set(updatePatch).where(eq(matches.id, matchId));
  },

  // 7. スコア結果の保存
  async finishMatch(db: DrizzleDB, matchId: string, body: FinishMatchBody): Promise<void> {
    await db.update(matches).set({
      myScore: body.myScore,
      opponentScore: body.opponentScore,
      myInningScores: JSON.stringify(body.myInningScores ?? []),
      opponentInningScores: JSON.stringify(body.opponentInningScores ?? []),
      status: "finished",
    }).where(eq(matches.id, matchId));
  },

  // 7. 試合削除（関連テーブルすべてを外部キー制約順・任意テーブル耐障害付きで完全削除）
  async deleteMatch(
    db: DrizzleDB,
    matchId: string,
    bucket?: R2Bucket | null
  ) {
    await db.batch([
      db.delete(baseAdvances).where(eq(baseAdvances.matchId, matchId)),
      db.delete(playLogs).where(eq(playLogs.matchId, matchId)),
    ]);
    await db.run(sql`DELETE FROM pitches WHERE at_bat_id IN (SELECT id FROM at_bats WHERE match_id = ${matchId})`);

    try {
      const existingSnap = await db
        .select({
          topImageUrl: matchScorebookSnapshots.topImageUrl,
          bottomImageUrl: matchScorebookSnapshots.bottomImageUrl,
        })
        .from(matchScorebookSnapshots)
        .where(eq(matchScorebookSnapshots.matchId, matchId))
        .get();
      if (existingSnap && bucket) {
        await deleteR2UrlsSafely(bucket, [
          existingSnap.topImageUrl,
          existingSnap.bottomImageUrl,
        ]);
      }
      await db
        .delete(matchScorebookSnapshots)
        .where(eq(matchScorebookSnapshots.matchId, matchId));
    } catch {
      // optional snapshot table
    }

    try {
      await db
        .delete(matchUndoHistories)
        .where(eq(matchUndoHistories.matchId, matchId));
    } catch {
      // optional undo table
    }

    try {
      await db
        .delete(matchLiveReports)
        .where(eq(matchLiveReports.matchId, matchId));
    } catch {
      // optional live reports table
    }

    try {
      await db
        .delete(matchUmpirePlans)
        .where(eq(matchUmpirePlans.matchId, matchId));
    } catch {
      // optional umpire plans table
    }

    try {
      await db
        .update(galleryAlbums)
        .set({ matchId: null })
        .where(eq(galleryAlbums.matchId, matchId));
    } catch {
      // optional gallery albums table
    }

    await db.batch([
      db.delete(atBats).where(eq(atBats.matchId, matchId)),
      db.delete(matchLineups).where(eq(matchLineups.matchId, matchId)),
      db.delete(matches).where(eq(matches.id, matchId)),
    ]);
  },

  // 8. プレイログの取得
  async getPlayLogs(db: DrizzleDB, matchId: string) {
    const logs = await db.select()
      .from(playLogs)
      .where(eq(playLogs.matchId, matchId))
      .orderBy(asc(playLogs.createdAt), sql`rowid ASC`)
      .all();
    
    // PlayLogEntry 型に合わせる
    return logs.map(log => ({
      id: log.id,
      description: log.description,
      resultType: log.resultType,
      inning: parseInt(log.inningText) || 1,
      isTop: log.inningText.includes("表"),
      timestamp: log.createdAt.getTime(),
      validationMessage: log.validationMessage,
    }));
  },

  // 9. スコアブックの画像解析結果を一括流し込み（保存）
  async saveScorebookImport(db: DrizzleDB, matchId: string, events: AtBatEvent[], validationMessages: ValidationMessage[] = []) {
    // A. pitches テーブルのクリア（at_bats に紐づくため事前に削除）
    await db.run(sql`DELETE FROM pitches WHERE at_bat_id IN (SELECT id FROM at_bats WHERE match_id = ${matchId})`);

    // C. 試合のチームIDおよび相手スタメンを取得
    const match = await db.select({ 
      teamId: matches.teamId, 
      opponent: matches.opponent, 
      battingOrder: matches.battingOrder,
      opponentLineup: matches.opponentLineup
    }).from(matches).where(eq(matches.id, matchId)).get();
    if (!match) throw new Error("Match not found");
    const teamId = match.teamId;

    interface OpponentLineupSlot {
      order: number;
      position: string;
      name: string;
      uniformNumber: string;
    }

    let opponentLineup: OpponentLineupSlot[] = [];
    try {
      opponentLineup = JSON.parse(match.opponentLineup || '[]') as OpponentLineupSlot[];
    } catch {
      opponentLineup = [];
    }
    if (!Array.isArray(opponentLineup) || opponentLineup.length === 0) {
      opponentLineup = Array.from({ length: 9 }, (_, i) => ({
        order: i + 1,
        position: "",
        name: "",
        uniformNumber: ""
      }));
    }

    // D. チームの選手一覧を取得し、名前マッピング辞書を作成
    const existingPlayers = await db.select().from(players).where(eq(players.teamId, teamId)).all();
    const playerMap = new Map<string, string>(); // name -> id
    existingPlayers.forEach(p => playerMap.set(p.name, p.id));

    // D-1. 試合のスタメン一覧を取得し、打順マッピング（battingOrder -> playerId）およびスタメン選手IDセットを作成
    const lineupRecords = await db.select({
      battingOrder: matchLineups.battingOrder,
      playerId: matchLineups.playerId,
    })
    .from(matchLineups)
    .where(eq(matchLineups.matchId, matchId))
    .all();

    const lineupOrderMap = new Map<number, string>(); // battingOrder (1-9) -> playerId
    const starterPlayerIds = new Set<string>();
    lineupRecords.forEach(l => {
      lineupOrderMap.set(l.battingOrder, l.playerId);
      starterPlayerIds.add(l.playerId);
    });

    const normalize = (s: string) => s.replace(/[\s　]+/g, '').toLowerCase();

    // 選手解決ヘルパー (打順フォールバック・スタメン優先付き)
    const resolvePlayerId = async (
      name: unknown,
      options?: { battingOrder?: number; isMyTeamBatting?: boolean }
    ): Promise<string | null> => {
      const cleanName = (typeof name === 'string' ? name : (name !== null && name !== undefined ? String(name) : '')).trim();
      
      // 1. 完全一致（辞書）
      if (cleanName && playerMap.has(cleanName)) return playerMap.get(cleanName)!;

      const normClean = normalize(cleanName);

      if (normClean) {
        // 2. スペース抜き・小文字化での完全一致
        const exactMatch = existingPlayers.find(p => normalize(p.name) === normClean);
        if (exactMatch) return exactMatch.id;

        // 3. 部分一致・苗字一致（例: 「山田」で登録名「山田 太郎」にマッチ）
        const partialMatches = existingPlayers.filter(p => {
          const normP = normalize(p.name);
          return normP.startsWith(normClean) || normClean.startsWith(normP);
        });

        if (partialMatches.length === 1) {
          return partialMatches[0].id;
        }

        if (partialMatches.length > 1) {
          // 同一苗字などで複数ヒットした場合、その試合のスタメン選手を優先
          const starterMatch = partialMatches.find(p => starterPlayerIds.has(p.id));
          if (starterMatch) return starterMatch.id;
          return partialMatches[0].id;
        }
      }

      // 4. 自チームの打席で選手名から特定できない場合、打順 (battingOrder) からスタメンを自動補完
      if (options?.isMyTeamBatting && options?.battingOrder && lineupOrderMap.has(options.battingOrder)) {
        return lineupOrderMap.get(options.battingOrder)!;
      }

      return null;
    };

    // D1 トランザクションの代わりに Batch を使用するためのクエリ配列
    const batchQueries: BatchItem<"sqlite">[] = [];

    // B. 既存の試合データを削除し、バリデーションメッセージを更新
    batchQueries.push(db.delete(baseAdvances).where(eq(baseAdvances.matchId, matchId)));
    batchQueries.push(db.delete(atBats).where(eq(atBats.matchId, matchId)));
    batchQueries.push(db.delete(playLogs).where(eq(playLogs.matchId, matchId)));

    // E. 各打席イベントをインサート
    let eventIndex = 0;
    const baseTime = Date.now();
    const isMyTeamTop = match.battingOrder === 'first';

    let lastTopPitcherName = "";
    let lastBottomPitcherName = "";

    const getEffectiveRuns = (e: AtBatEvent): number => {
      const ru = typeof e.runsInThisPlay === 'number' ? e.runsInThisPlay : 0;
      const hpCount = (e.advances || []).filter((a) => {
        const rec = a as unknown as Record<string, unknown>;
        return a.to === 'HP' || rec.t === 'HP';
      }).length;
      const isHR = (e.result || '').includes('HR') || (e.result || '').includes('本塁打');
      return Math.max(ru, hpCount) + (isHR && hpCount === 0 ? 1 : 0);
    };

    for (const e of events) {
      eventIndex++;
      const atBatId = crypto.randomUUID();

      const isMyTeamBatting = (e.isTop && isMyTeamTop) || (!e.isTop && !isMyTeamTop);

      // 投手名の自動継承（AIが空文字で返した場合のキャリーオーバー）
      let rawPitcherName = (typeof e.pitcherName === 'string' ? e.pitcherName : '').trim();
      if (!rawPitcherName) {
        rawPitcherName = e.isTop ? lastTopPitcherName : lastBottomPitcherName;
      } else {
        if (e.isTop) lastTopPitcherName = rawPitcherName;
        else lastBottomPitcherName = rawPitcherName;
      }
      e.pitcherName = rawPitcherName;

      // 🌟 相手チーム選手名の自動逆反映 (Lineup Reflection)
      if (!isMyTeamBatting && e.batterName && e.battingOrder) {
        const targetSlot = opponentLineup.find(p => p.order === e.battingOrder);
        if (targetSlot) {
          targetSlot.name = e.batterName;
        } else {
          opponentLineup.push({
            order: e.battingOrder,
            position: "",
            name: e.batterName,
            uniformNumber: ""
          });
        }
      }
      if (isMyTeamBatting && e.pitcherName) {
        const pitcherSlot = opponentLineup.find(p => p.position === "1");
        if (pitcherSlot) {
          if (!pitcherSlot.name) pitcherSlot.name = e.pitcherName;
        } else {
          opponentLineup.push({
            order: 0,
            position: "1",
            name: e.pitcherName,
            uniformNumber: ""
          });
        }
      }

      const batterId = await resolvePlayerId(e.batterName, { battingOrder: e.battingOrder, isMyTeamBatting });
      const pitcherId = await resolvePlayerId(e.pitcherName, { isMyTeamBatting: !isMyTeamBatting });

      // A. at_bats レコードの挿入
      batchQueries.push(db.insert(atBats).values({
        id: atBatId,
        matchId,
        inning: e.inning,
        isTop: e.isTop,
        batterId: batterId || null,
        pitcherId: pitcherId || null,
        result: e.result,
      }));

      // 🌟 A-1. 一球ごとの投球（pitches）レコードの挿入
      const pitchIdsMap: Record<number, string> = {};
      if (e.pitches && e.pitches.length > 0) {
        let ballsBefore = 0;
        let strikesBefore = 0;

        e.pitches.forEach((pText, i) => {
          const pitchId = crypto.randomUUID();
          const pitchNum = i + 1;
          pitchIdsMap[pitchNum] = pitchId;

          let pitchResult = "strike";
          const lowerP = pText.toLowerCase();

          if (
            lowerP.includes("バントファウル") ||
            lowerP.includes("バントf") ||
            lowerP === "bunt_foul" ||
            lowerP === "bf"
          ) {
            pitchResult = "bunt_foul";
          } else if (
            lowerP.includes("バント空") ||
            lowerP === "bunt_swinging" ||
            lowerP === "bs"
          ) {
            pitchResult = "bunt_swinging";
          } else if (
            lowerP.includes("ボーク") ||
            lowerP === "balk" ||
            lowerP === "bk"
          ) {
            pitchResult = "balk";
          } else if (
            lowerP.includes("1塁牽") ||
            lowerP.includes("１塁牽") ||
            lowerP.includes("一塁牽") ||
            lowerP === "pickoff_1b"
          ) {
            pitchResult = "pickoff_1b";
          } else if (
            lowerP.includes("2塁牽") ||
            lowerP.includes("２塁牽") ||
            lowerP.includes("二塁牽") ||
            lowerP === "pickoff_2b"
          ) {
            pitchResult = "pickoff_2b";
          } else if (
            lowerP.includes("3塁牽") ||
            lowerP.includes("３塁牽") ||
            lowerP.includes("三塁牽") ||
            lowerP === "pickoff_3b"
          ) {
            pitchResult = "pickoff_3b";
          } else if (lowerP.includes("牽制") || lowerP.includes("pickoff")) {
            pitchResult = "pickoff";
          } else if (lowerP.includes("ボール") || lowerP.includes("ball") || lowerP.includes("b")) {
            pitchResult = "ball";
          } else if (lowerP.includes("空振り") || lowerP.includes("swing")) {
            pitchResult = "swinging_strike";
          } else if (lowerP.includes("ストライク") || lowerP.includes("strike") || lowerP.includes("s") || lowerP.includes("見逃し")) {
            pitchResult = "strike";
          } else if (lowerP.includes("ファウル") || lowerP.includes("foul") || lowerP.includes("f")) {
            pitchResult = "foul";
          } else if (lowerP.includes("ヒット") || lowerP.includes("安打") || lowerP.includes("本塁打") || lowerP.includes("安") || lowerP.includes("1b") || lowerP.includes("2b") || lowerP.includes("3b") || lowerP.includes("hr")) {
            pitchResult = "hit";
          }

          batchQueries.push(db.insert(pitches).values({
            id: pitchId,
            atBatId: atBatId,
            pitchNumber: pitchNum,
            result: pitchResult,
            ballsBefore: ballsBefore,
            strikesBefore: strikesBefore,
          }));

          if (pitchResult === "ball") {
            ballsBefore = Math.min(3, ballsBefore + 1);
          } else if (
            pitchResult === "strike" ||
            pitchResult === "swinging_strike" ||
            pitchResult === "bunt_swinging" ||
            pitchResult === "bunt_foul"
          ) {
            strikesBefore = Math.min(2, strikesBefore + 1);
          } else if (pitchResult === "foul") {
            if (strikesBefore < 2) {
              strikesBefore++;
            }
          }
        });
      }

      // B. base_advances レコードの挿入
      for (const adv of e.advances) {
        const runnerId = await resolvePlayerId(adv.runnerName, { isMyTeamBatting });
        if (!runnerId) continue;

        const mapBase = (b?: string): number => {
          if (b === '1B') return 1;
          if (b === '2B') return 2;
          if (b === '3B') return 3;
          if (b === 'HP') return 4;
          return 0;
        };

        const pitchId = adv.pitchNumber ? pitchIdsMap[adv.pitchNumber] || null : null;
        const isOut = adv.isOut ?? ((adv.method || '').includes('アウト') || (adv.method || '').includes('死'));

        batchQueries.push(db.insert(baseAdvances).values({
          id: crypto.randomUUID(),
          matchId,
          atBatId,
          runnerId,
          fromBase: mapBase(adv.from),
          toBase: mapBase(adv.to),
          reason: adv.method || 'hit',
          isOut: isOut,
          pitchId: pitchId,
        }));
      }

      // C. play_logs レコードの挿入
      const inningText = `${e.inning}回${e.isTop ? '表' : '裏'}`;
      
      let pitchesStr = "";
      if (e.pitches && e.pitches.length > 0) {
        let realSeq = 0;
        pitchesStr = `\n===PITCHES===\n${e.pitches
          .map((p) => {
            if (p.includes("牽制") || p.startsWith("pickoff")) {
              return `牽制: ${p}`;
            }
            if (p.includes("ボーク") || p === "balk") {
              return `ボーク: ${p}`;
            }
            realSeq += 1;
            return `${realSeq}球目: ${p}`;
          })
          .join("\n")}`;
      }
      
      const balls = e.balls || 0;
      const strikes = e.strikes || 0;
      const outs = e.outsInThisPlay || 0; // AIが抽出したアウトカウント
      const effectiveRuns = getEffectiveRuns(e);
      
      // BSOサフィックスを含めた完全なテキストを構成する
      const descText = `${e.battingOrder}番 ${e.batterName}: ${e.result}${pitchesStr} [B:${balls}, S:${strikes}, O:${outs}]`;
      
      let resultType = 'out';
      const rText = e.result || '';
      const isHit = rText.includes('H') || 
                    rText.includes('安') || 
                    rText.includes('ヒット') || 
                    rText.includes('単打') || 
                    rText.includes('二塁打') || 
                    rText.includes('三塁打') || 
                    rText.includes('本塁打') || 
                    rText.includes('1B') || 
                    rText.includes('2B') || 
                    rText.includes('3B') || 
                    rText.includes('HR') || 
                    /^[789]$/.test(rText.trim());
      if (isHit) resultType = 'hit';
      else if (effectiveRuns > 0) resultType = 'score';

      // 該当打席のバリデーションメッセージを探す
      const msg = validationMessages.find(v => v.inning === e.inning && v.isTop === e.isTop && v.battingOrder === e.battingOrder);

      batchQueries.push(db.insert(playLogs).values({
        id: crypto.randomUUID(),
        matchId,
        atBatId, // 🌟 成績データ（at_bats）とのリンク用
        inningText,
        resultType,
        description: descText,
        validationMessage: msg ? JSON.stringify(msg) : null,
        createdAt: new Date(baseTime + eventIndex * 1000), // ミリ秒単位で連番を付与して厳密な時系列ソートを実現
      }));
    }

    // F. 試合全体のスコア・イニングスコアを再計算して `matches` に反映
    const myInningScores: (number | null)[] = [];
    const opponentInningScores: (number | null)[] = [];

    let maxInning = 1;
    events.forEach(e => {
      if (e.inning > maxInning) maxInning = e.inning;
    });

    for (let i = 1; i <= maxInning; i++) {
      const isMyTeamTop = match.battingOrder === 'first';
      const topRuns = events.filter(e => e.inning === i && e.isTop).reduce((sum, e) => sum + getEffectiveRuns(e), 0);
      const bottomRuns = events.filter(e => e.inning === i && !e.isTop).reduce((sum, e) => sum + getEffectiveRuns(e), 0);

      if (isMyTeamTop) {
        myInningScores.push(topRuns);
        opponentInningScores.push(bottomRuns);
      } else {
        myInningScores.push(bottomRuns);
        opponentInningScores.push(topRuns);
      }
    }

    const totalMyScore = myInningScores.reduce((sum: number, r) => sum + (r || 0), 0);
    const totalOpponentScore = opponentInningScores.reduce((sum: number, r) => sum + (r || 0), 0);

    batchQueries.push(db.update(matches).set({
      myScore: totalMyScore,
      opponentScore: totalOpponentScore,
      myInningScores: JSON.stringify(myInningScores),
      opponentInningScores: JSON.stringify(opponentInningScores),
      opponentLineup: JSON.stringify(opponentLineup),
      currentInning: maxInning,
      isBottom: false,
      status: "finished",
    }).where(eq(matches.id, matchId)));

    // バッチ実行 (D1は1回に100クエリまでの制限があるためチャンク分割)
    if (batchQueries.length > 0) {
      const chunkSize = 80;
      for (let i = 0; i < batchQueries.length; i += chunkSize) {
        const chunk = batchQueries.slice(i, i + chunkSize);
        await db.batch(
          chunk as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]
        );
      }
    }
  }
};
