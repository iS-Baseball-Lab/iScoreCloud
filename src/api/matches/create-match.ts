// filepath: src/api/matches/create-match.ts
import { Hono } from 'hono';
import { drizzle } from 'drizzle-orm/d1';
import { and, eq } from 'drizzle-orm';
import { matches, tournaments, venues } from '@/db/schema/match';
import { teams } from '@/db/schema/team'; // 🌟 チーム実在チェック用
import { ensureMatchLineupColumns } from '@/lib/db-helper';
import { resolveCallerTeamAccess } from '@/lib/team-access';
import {
  buildTeamTenantWhere,
  canCallerAccessTenantEntity,
} from '@/lib/tenant-scope';
import type { WorkerEnv } from '@/types/api';

const app = new Hono<{ Bindings: WorkerEnv }>();

// 💡 厳格な型定義 (anyの排除): フロントから送られてくるペイロードを定義
interface CreateMatchRequest {
  teamId: string;
  opponent: string;
  date: string;
  matchType: 'official' | 'practice' | 'exchange';
  tournamentId?: string;
  tournamentName?: string;
  venueId?: string;
  battingOrder: 'first' | 'second';
  benchSide?: '1B' | '3B' | 'unknown'; // 🌟 追加：ベンチ位置
  innings: 5 | 6 | 7 | 9;              // 🌟 追加：イニング数（5/6/7/9回制対応）
  inningCount?: 5 | 6 | 7 | 9;
  surfaceDetails?: string;
  status: 'scheduled' | 'started' | 'finished' | 'rainout'; // 🌟 追加：3つの導線対応
  myScore?: number;                    // 🌟 追加：QUICK SCORE用
  opponentScore?: number;              // 🌟 追加：QUICK SCORE用
  myInningScores?: number[];           // 🌟 追加：QUICK SCORE用
  opponentInningScores?: number[];     // 🌟 追加：QUICK SCORE用
}

app.post('/create', async (c) => {
  await ensureMatchLineupColumns(c.env.DB);
  const db = drizzle(c.env.DB);

  try {
    // 💡 型キャストで安全にデータを受け取る
    const body = (await c.req.json()) as CreateMatchRequest;
    const matchId = crypto.randomUUID();

    // 💡 徹底的に null 変換するヘルパー (anyを排除しstring等の型を指定)
    const n = (val: string | undefined | null) => (val === "" || val === undefined || val === null ? null : val);

    // 🌟 1. teamId の実在チェック＆ハンドラ層の多層認可（ミドルウェアのみに依存しない）
    const requestTeamId = (body.teamId || '').trim();
    if (!requestTeamId || requestTeamId === 'demo-team') {
      return c.json({ success: true, isDemo: true, matchId });
    }

    const access = await resolveCallerTeamAccess(c);
    if (
      !access.isAuthenticated ||
      (!access.canManagePlayersForTeam(requestTeamId) &&
        !access.canEditScoreForTeam(requestTeamId) &&
        !access.canManageTeamId(requestTeamId))
    ) {
      return c.json({ success: false, error: '試合作成・編集権限がありません' }, 403);
    }

    const existingTeam = await db
      .select({ id: teams.id, organizationId: teams.organizationId })
      .from(teams)
      .where(eq(teams.id, requestTeamId))
      .get();

    if (!existingTeam) {
      return c.json({ success: false, error: '対象のチームが見つかりません' }, 404);
    }

    const finalTeamId = existingTeam.id;

    // 🌟 1.5. venueId が指定されている場合、呼び出し元および対象チームのテナント所属を厳密に検証
    let resolvedVenueId: string | null = null;
    const rawVenueId = n(body.venueId)?.trim() || null;
    if (rawVenueId) {
      const venueRow = await db
        .select({
          id: venues.id,
          organizationId: venues.organizationId,
          teamId: venues.teamId,
        })
        .from(venues)
        .where(eq(venues.id, rawVenueId))
        .get();
      if (!venueRow || !canCallerAccessTenantEntity(venueRow, access)) {
        return c.json({ success: false, error: '指定された球場へのアクセス権限がありません' }, 403);
      }
      if (
        !access.isSystemAdmin &&
        venueRow.teamId !== finalTeamId &&
        (!existingTeam.organizationId || venueRow.organizationId !== existingTeam.organizationId)
      ) {
        return c.json({ success: false, error: '指定された球場はこのチームに属していません' }, 403);
      }
      resolvedVenueId = venueRow.id;
    }

    // 🌟 2. 大会IDまたは大会名が送られてきた場合、自クラブ・チームのスコープで解決・新規生成する
    let tournamentId: string | null = null;
    const rawTournamentId = (body.tournamentId || '').trim();
    const rawTournamentName = (body.tournamentName || '').trim();
    if (body.matchType === 'official' || body.matchType === 'exchange') {
      const tenantWhere = buildTeamTenantWhere(
        { organizationId: tournaments.organizationId, teamId: tournaments.teamId },
        { teamId: finalTeamId, organizationId: existingTeam.organizationId || null }
      );
      if (rawTournamentId) {
        const byId = await db
          .select({ id: tournaments.id })
          .from(tournaments)
          .where(and(eq(tournaments.id, rawTournamentId), tenantWhere))
          .get();
        if (byId) {
          tournamentId = byId.id;
        }
      }
      if (!tournamentId && rawTournamentName) {
        const existingTournament = await db
          .select({ id: tournaments.id })
          .from(tournaments)
          .where(and(eq(tournaments.name, rawTournamentName), tenantWhere))
          .get();

        if (existingTournament) {
          tournamentId = existingTournament.id;
        } else {
          tournamentId = crypto.randomUUID();
          await db.insert(tournaments).values({
            id: tournamentId,
            organizationId: existingTeam.organizationId || null,
            teamId: finalTeamId,
            name: rawTournamentName,
            season: new Date().getFullYear().toString(),
            category: 'other',
          });
        }
      }
    }

    // 💡 INSERT実行
    await db.insert(matches).values({
      id: matchId,
      // 🌟 実在が保証された finalTeamId を指定することで、外部キー制約違反を完璧に防止！
      teamId: finalTeamId,
      opponent: body.opponent,

      // 🌟 ID系は絶対に "" ではなく null を渡す
      tournamentId: tournamentId,
      venueId: resolvedVenueId,

      date: body.date || new Date().toISOString().split('T')[0],
      matchType: body.matchType || 'practice',
      
      // 🌟 'unknown' などの不正値がDBに漏れるのを完全にガードし 'first' に安全フォールバック
      battingOrder: ((body.battingOrder as string) === 'unknown' || !body.battingOrder) ? 'first' : body.battingOrder,

      // 🌟 現場仕様：当日決まるかもしれないベンチ位置を保存
      benchSide: body.benchSide || 'unknown',

      // 🌟 フロントから inningCount と innings の両方のキー名に100%安全対応（5/6/7/9回制）
      innings:
        body.innings === 5 || body.innings === 6 || body.innings === 9
          ? body.innings
          : body.inningCount === 5 || body.inningCount === 6 || body.inningCount === 9
          ? body.inningCount
          : 7,
      currentInning: 1,
      isBottom: false, // SQLiteでは自動で 0 になります

      isTiebreaker: false,
      isColdGame: false,

      // 🌟 導線(mode)に応じたステータスを保存
      status: body.status || 'scheduled',

      // 🌟 QUICK SCORE（終わった試合の記録）に対応
      myScore: body.myScore || 0,
      opponentScore: body.opponentScore || 0,
      myInningScores: JSON.stringify(body.myInningScores || []),
      opponentInningScores: JSON.stringify(body.opponentInningScores || []),

      surfaceDetails: n(body.surfaceDetails),
      weather: null,

      // 🌟 重要: created_at はここから削除します
      // スキーマの default(sql`...`) に完全に任せるのが SQLite (D1) の安全策です
    });

    return c.json({ success: true, matchId });
  } catch (error) {
    // 💡 catch(err: any) を排除し、instanceof Error で安全に処理
    const errorMessage = error instanceof Error ? error.message : "試合の作成に失敗しました";
    console.error("Match Create Error Detail:", errorMessage);

    // 💡 もし "FOREIGN KEY constraint failed" と出たら、teamId の存在を確認！
    return c.json({ success: false, error: errorMessage }, 500);
  }
});

export default app;