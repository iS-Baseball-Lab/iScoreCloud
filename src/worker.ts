// filepath: src/worker.ts
/* 💡 iScoreCloud 規約: 
   1. Hono を使用した中央集権的ルーティング。
   2. API ユニットの責務分離規約に基づき、参照系と更新系を適切にマウントする。 */

import { Hono } from 'hono'
import { cors } from 'hono/cors'
import attendanceRoute from './api/attendance'
import attendanceUpdate from './api/attendance/update-attendance'
import eventsRoute from './api/events'
import authRoute from './api/auth'
import orgsRoute from './api/orgs'
import teamsRoute from './api/teams'
import teamsUpdateSettings from './api/teams/update-settings' // 🌟 追加：更新用ユニット
import matchesRoute from './api/matches'
import createMatchRoute from '@/api/matches/create-match';
import updateMatchRoute from './api/matches/update-match';
import matchesApi from './api/matches/update-score';
import lockRoute from './api/matches/lock';
import webhookRoute from './api/matches/webhook'
import adminRoute from './api/admin'
import imagesRouter from './api/images'
import seed from './api/seed'
import tournaments from './api/tournaments'
import testPush from './api/teams/test-push'
import carpoolsRoute from './api/carpools'
import equipmentsRoute from './api/equipments'
import venuesRoute from './api/venues'
import liffRoute from './api/liff'
import liffScorebookRoute from './api/liff/scorebook'
import liffPlayerGrowthRoute from './api/liff/player-growth'
import liffNewsGeneratorRoute from './api/liff/news-generator'
import liffCarpoolConvoyRoute from './api/liff/carpool-convoy'
import liffCarpoolSimpleRoute from './api/liff/carpool-simple'
import liffGroundsAiRoute from './api/liff/grounds-ai'
import liffGalleryRoute from './api/liff/gallery'
import liffAdminMgmtRoute from './api/liff/admin-management'
import liffPhase3TeamToolsRoute from './api/liff/phase3-team-tools'
import liffTeamInfoRoute from './api/liff/team-info'
import liffRelatedTeamsRoute from './api/liff/related-teams'
import liffBaseballBoardRoute from './api/liff/baseball-board'
import liffSpecialEventsRoute from './api/liff/special-events'
import liffUmpireRoute from './api/liff/umpire'
import liffNoticesRoute from './api/liff/notices'
import liffFeesRoute from './api/liff/fees'
import liffWeatherRoute from './api/liff/weather'
import liffBrowserHandoffRoute from './api/liff/browser-handoff'
import documentsRoute from './api/documents'
import { ensureAllSchemasOnce } from './lib/db-helper'
import {
  buildClearLiffSessionCookieHeader,
  buildLiffSessionSetCookieHeader,
  createLiffTeamIsolationMiddleware,
  createSharedApiTeamIsolationMiddleware,
  sanitizeIncomingApiRequest,
} from './lib/team-access'
import type { WorkerEnv } from './types/api'

const STATIC_TRUSTED_ORIGINS = new Set([
  'https://iscorecloud.com',
  'https://www.iscorecloud.com',
  'https://liff.line.me',
  'https://miniapp.line.me',
])

const LOCAL_DEV_ORIGINS = new Set([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:8787',
  'http://127.0.0.1:8787',
])

function resolveAllowedCorsOrigin(
  origin: string,
  reqUrl: URL,
  env: WorkerEnv
): string | null {
  if (!origin) return null
  const cleanOrigin = origin.trim().replace(/\/+$/, '')
  if (cleanOrigin === reqUrl.origin) return origin
  if (STATIC_TRUSTED_ORIGINS.has(cleanOrigin)) return origin

  const configuredAuthOrigin = (env.BETTER_AUTH_URL || '').trim().replace(/\/+$/, '')
  if (configuredAuthOrigin && cleanOrigin === configuredAuthOrigin) {
    return origin
  }

  const isLocalReq =
    reqUrl.hostname === 'localhost' || reqUrl.hostname === '127.0.0.1'
  if (isLocalReq && LOCAL_DEV_ORIGINS.has(cleanOrigin)) {
    return origin
  }

  return null
}

function applySecurityHeaders(headers: Headers, isHttps: boolean): void {
  if (!headers.has('X-Content-Type-Options')) {
    headers.set('X-Content-Type-Options', 'nosniff')
  }
  if (!headers.has('Referrer-Policy')) {
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  }
  if (!headers.has('Permissions-Policy')) {
    headers.set(
      'Permissions-Policy',
      'geolocation=(self), camera=(self), microphone=()'
    )
  }
  if (isHttps && !headers.has('Strict-Transport-Security')) {
    headers.set(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains'
    )
  }
}

const app = new Hono<{ Bindings: WorkerEnv }>()

// 🛡️ ミドルウェア・ルート未捕捉例外でも必ずJSONを返し、クライアント側の res.json() 失敗（通信エラー誤認）を防止
app.onError((err, c) => {
  console.error(
    JSON.stringify({
      event: 'hono_unhandled_error',
      method: c.req.method,
      path: c.req.path,
      errorCode: 'WORKER_INTERNAL_ERROR',
      error: err instanceof Error ? err.message : String(err),
    })
  )
  return c.json(
    {
      success: false,
      error:
        'サーバー処理中に一時的なエラーが発生しました。少し待ってからもう一度お試しください',
      errorCode: 'WORKER_INTERNAL_ERROR',
    },
    500
  )
})

// 🌟 CORSを全APIルートに適用（信頼済みオリジンのみに厳格制限・ミドルウェアはトップレベルで1回のみ生成）
const apiCorsMiddleware = cors({
  origin: (origin, c) =>
    resolveAllowedCorsOrigin(origin, new URL(c.req.url), c.env as WorkerEnv),
  credentials: true,
  allowHeaders: [
    'Content-Type',
    'Authorization',
    'X-Liff-Access-Token',
    'X-Liff-Session-Token',
    'X-Liff-User-Id',
    'X-Liff-User-Name',
    'X-iScore-Bypass-Cache',
  ],
  allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  exposeHeaders: [
    'Content-Length',
    'X-Liff-Session-Token',
    'X-Liff-Auth-Invalid',
  ],
  maxAge: 86400,
})
app.use('*', apiCorsMiddleware)

// 🛡️ チーム所属・招待承認ステータスによる厳格なアクセス隔離ガード
app.use(
  '/api/liff/*',
  createLiffTeamIsolationMiddleware({
    publicSubpaths: [
      '/api/liff/config',
      '/api/liff/my-status',
      '/api/liff/join',
      '/api/liff/hub',
      '/api/liff/active-team',
      '/api/liff/official-account-friendship',
      '/api/liff/admin/mgmt/create-club',
      '/api/liff/browser-handoff/issue',
      '/api/liff/browser-handoff/redeem',
      '/api/liff/browser-handoff/logout',
    ],
  })
)

const sharedTeamGuard = createSharedApiTeamIsolationMiddleware()
app.use('/api/*', async (c, next) => {
  const pathname = new URL(c.req.url).pathname
  const isReadOnlyMediaOrConfig =
    pathname === '/api/liff/config' ||
    (c.req.method === 'GET' &&
      (pathname.startsWith('/api/images/') ||
        pathname.startsWith('/api/liff/gallery/media/') ||
        pathname.startsWith('/api/documents/files/')))
  if (!isReadOnlyMediaOrConfig) {
    await ensureAllSchemasOnce(c.env.DB)
  }
  if (
    pathname.startsWith('/api/auth') ||
    pathname.startsWith('/api/liff') ||
    pathname.startsWith('/api/organizations') ||
    pathname.startsWith('/api/admin') ||
    pathname.startsWith('/api/seed')
  ) {
    return next()
  }
  return sharedTeamGuard(c, next)
})

// 💡 整理整頓された美しいルーティング
app.route('/api/auth', authRoute)
app.route('/api/liff/scorebook', liffScorebookRoute)
app.route('/api/liff/players/growth', liffPlayerGrowthRoute)
app.route('/api/liff/news-generator', liffNewsGeneratorRoute)
app.route('/api/liff/carpool-convoy', liffCarpoolConvoyRoute)
app.route('/api/liff/carpool-simple', liffCarpoolSimpleRoute)
app.route('/api/liff/grounds/ai-lookup', liffGroundsAiRoute)
app.route('/api/liff/gallery', liffGalleryRoute)
app.route('/api/liff/admin/mgmt', liffAdminMgmtRoute)
app.route('/api/liff/team-info', liffTeamInfoRoute)
app.route('/api/liff/related-teams', liffRelatedTeamsRoute)
app.route('/api/liff/baseball-board', liffBaseballBoardRoute)
app.route('/api/liff/special-events', liffSpecialEventsRoute)
app.route('/api/liff/umpire', liffUmpireRoute)
app.route('/api/liff/notices', liffNoticesRoute)
app.route('/api/liff/fees', liffFeesRoute)
app.route('/api/liff/weather', liffWeatherRoute)
app.route('/api/liff/browser-handoff', liffBrowserHandoffRoute)
app.route('/api/liff', liffPhase3TeamToolsRoute)
app.route('/api/liff', liffRoute)
app.route('/api/documents', documentsRoute)
app.route('/api/attendance', attendanceRoute)      // GET /api/attendance/:eventId
app.route('/api/attendance', attendanceUpdate)     // POST /api/attendance/update
app.route('/api/events', eventsRoute)
app.route('/api/organizations', orgsRoute)
app.route('/api/teams', teamsRoute)               // 参照系（GET /api/teams/settings など）
app.route('/api/teams', teamsUpdateSettings)     // 🌟 更新系（POST /api/teams/update-line）
app.route('/api/matches', matchesRoute)
app.route('/api/matches', createMatchRoute)
app.route('/api/matches', updateMatchRoute)
app.route('/api/matches', matchesApi)
app.route('/api/matches', lockRoute)
app.route('/api/matches/webhook', webhookRoute)
app.route('/api/admin', adminRoute)
app.route('/api/images', imagesRouter)
app.route('/api/seed', seed)
app.route('/api/tournaments', tournaments)
app.route('/api/teams', testPush)
app.route('/api/carpools', carpoolsRoute)
app.route('/api/equipments', equipmentsRoute)
app.route('/api/venues', venuesRoute)

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext) {
    const url = new URL(request.url)
    const isHttps = url.protocol === 'https:'

    // 💡 規約: API パスは Hono に、静的アセットは ASSETS (Cloudflare Workers) に振り分け
    if (url.pathname.startsWith('/api/')) {
      const apiStartedAt = Date.now()
      try {
        // ⚡ 公開環境設定エンドポイント（D1・個人セッション不使用）の 0ms 即時応答パス
        if (request.method === 'GET' && url.pathname === '/api/liff/config') {
          const cfgRes = await app.fetch(request, env, ctx)
          const cfgHeaders = new Headers(cfgRes.headers)
          applySecurityHeaders(cfgHeaders, isHttps)
          cfgHeaders.set('Cache-Control', 'no-store, no-cache, must-revalidate')
          return new Response(cfgRes.body, {
            status: cfgRes.status,
            headers: cfgHeaders,
          })
        }

        // ⚡ 読取専用 R2 メディア・資料ファイル配信（ランダムトークン/エッジキャッシュ配信、個人セッション照合不要）の高速パス
        if (
          (request.method === 'GET' || request.method === 'HEAD') &&
          (url.pathname.startsWith('/api/images/') ||
            url.pathname.startsWith('/api/liff/gallery/media/') ||
            url.pathname.startsWith('/api/documents/files/'))
        ) {
          const mediaRes = await app.fetch(request, env, ctx)
          const mediaHeaders = new Headers(mediaRes.headers)
          applySecurityHeaders(mediaHeaders, isHttps)
          return new Response(mediaRes.body, {
            status: mediaRes.status,
            statusText: mediaRes.statusText,
            headers: mediaHeaders,
          })
        }

        const {
          sanitizedRequest,
          issuedSessionToken,
          clearInvalidSessionProof,
        } = await sanitizeIncomingApiRequest(request, env)
        const apiRes = await app.fetch(sanitizedRequest, env, ctx)

        const durationMs = Date.now() - apiStartedAt
        const isLongIoRoute =
          url.pathname.startsWith('/api/liff/scorebook/') ||
          url.pathname.startsWith('/api/liff/grounds/ai-lookup') ||
          url.pathname.startsWith('/api/liff/related-teams') ||
          url.pathname.startsWith('/api/matches/')
        const slowThresholdMs = isLongIoRoute ? 15_000 : 3_000
        if (durationMs >= slowThresholdMs) {
          console.warn(
            JSON.stringify({
              event: 'slow_api_request',
              method: request.method,
              path: url.pathname,
              status: apiRes.status,
              durationMs,
            })
          )
        }

        // Better-Auth コールバック（複数 Set-Cookie・302リダイレクト）のヘッダー構造を維持しつつセキュリティヘッダーを付与
        if (url.pathname.startsWith('/api/auth/')) {
          const authHeaders = new Headers(apiRes.headers)
          applySecurityHeaders(authHeaders, isHttps)
          if (!authHeaders.has('Cache-Control')) {
            authHeaders.set('Cache-Control', 'no-store, no-cache, must-revalidate')
          }
          return new Response(apiRes.body, {
            status: apiRes.status,
            statusText: apiRes.statusText,
            headers: authHeaders,
          })
        }

        const headers = new Headers(apiRes.headers)
        applySecurityHeaders(headers, isHttps)

        if (issuedSessionToken) {
          headers.set('X-Liff-Session-Token', issuedSessionToken)
          headers.append(
            'Set-Cookie',
            buildLiffSessionSetCookieHeader(issuedSessionToken, isHttps)
          )
        } else if (clearInvalidSessionProof && !headers.has('X-Liff-Session-Token')) {
          headers.set('X-Liff-Auth-Invalid', '1')
          headers.append(
            'Set-Cookie',
            buildClearLiffSessionCookieHeader(isHttps)
          )
        }

        if (
          !url.pathname.startsWith('/api/images/') &&
          !url.pathname.startsWith('/api/liff/gallery/media/') &&
          !url.pathname.startsWith('/api/documents/files/') &&
          apiRes.status < 300 &&
          !headers.has('Cache-Control')
        ) {
          headers.set('Cache-Control', 'no-store, no-cache, must-revalidate')
        }

        return new Response(apiRes.body, {
          status: apiRes.status,
          statusText: apiRes.statusText,
          headers,
        })
      } catch (err) {
        console.error(
          JSON.stringify({
            event: 'worker_api_fatal_error',
            method: request.method,
            path: url.pathname,
            errorCode: 'WORKER_UNHANDLED_EXCEPTION',
            durationMs: Date.now() - apiStartedAt,
            error: err instanceof Error ? err.message : String(err),
          })
        )
        const errHeaders = new Headers({
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        })
        applySecurityHeaders(errHeaders, isHttps)
        const origin = request.headers.get('origin') || ''
        const allowedOrigin = resolveAllowedCorsOrigin(origin, url, env)
        if (allowedOrigin) {
          errHeaders.set('Access-Control-Allow-Origin', allowedOrigin)
          errHeaders.set('Access-Control-Allow-Credentials', 'true')
        }
        return new Response(
          JSON.stringify({
            success: false,
            error:
              'サーバー処理中に予期しないエラーが発生しました。少し待ってからもう一度お試しください',
            errorCode: 'WORKER_UNHANDLED_EXCEPTION',
          }),
          { status: 500, headers: errHeaders }
        )
      }
    }

    let assetRes = await env.ASSETS.fetch(request)

    // 🛡️ セーフティネット: Windows ビルドの Next.js RSC セグメント（/__next.a.b.__PAGE__.txt）が万一 404 の場合、スラッシュ階層側へフォールバック
    if (
      assetRes.status === 404 &&
      request.method === 'GET' &&
      url.pathname.includes('/__next.') &&
      url.pathname.endsWith('.txt')
    ) {
      const lastSlash = url.pathname.lastIndexOf('/__next.')
      if (lastSlash >= 0) {
        const prefix = url.pathname.slice(0, lastSlash)
        const segFile = url.pathname.slice(lastSlash + 1) // __next.liff.schedule.__PAGE__.txt
        const withoutExt = segFile.slice(0, -4) // __next.liff.schedule.__PAGE__
        const firstDotAfterNext = withoutExt.indexOf('.', '__next.'.length)
        if (firstDotAfterNext > 0) {
          const head = withoutExt.slice(0, firstDotAfterNext) // __next.liff
          const rest = withoutExt.slice(firstDotAfterNext + 1).replace(/\./g, '/') // schedule/__PAGE__
          const fallbackUrl = new URL(request.url)
          fallbackUrl.pathname = `${prefix}/${head}/${rest}.txt`
          const retryRes = await env.ASSETS.fetch(new Request(fallbackUrl.toString(), request))
          if (retryRes.ok) {
            assetRes = retryRes
          }
        }
      }
    }

    if (url.pathname.startsWith('/_next/static/')) {
      const headers = new Headers(assetRes.headers)
      applySecurityHeaders(headers, isHttps)
      headers.set('Cache-Control', 'public, max-age=31536000, immutable')
      return new Response(assetRes.body, {
        status: assetRes.status,
        statusText: assetRes.statusText,
        headers,
      })
    }

    const contentType = assetRes.headers.get('content-type') || ''
    if (contentType.includes('text/html') || url.pathname.endsWith('.txt')) {
      const headers = new Headers(assetRes.headers)
      applySecurityHeaders(headers, isHttps)
      const isPublicStaticHtml =
        contentType.includes('text/html') &&
        (url.pathname === '/' ||
          url.pathname === '/terms' ||
          url.pathname === '/privacy')
      const isRobotsTxt = url.pathname === '/robots.txt'
      if (isRobotsTxt) {
        headers.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400')
      } else if (isPublicStaticHtml) {
        headers.set('Cache-Control', 'public, max-age=0, must-revalidate')
      } else {
        headers.set('Cache-Control', 'no-cache, no-store, must-revalidate')
      }
      return new Response(assetRes.body, {
        status: assetRes.status,
        statusText: assetRes.statusText,
        headers,
      })
    }

    return assetRes
  },

  async scheduled(
    controller: ScheduledController,
    env: WorkerEnv,
    ctx: ExecutionContext
  ) {
    const { runScheduledWeekendReminders } = await import(
      './lib/line/weekend-reminder'
    )
    const scheduledDate = controller.scheduledTime
      ? new Date(controller.scheduledTime)
      : new Date()
    ctx.waitUntil(
      runScheduledWeekendReminders(env, scheduledDate).catch((err) => {
        console.error(
          JSON.stringify({
            event: 'scheduled_weekend_reminder_error',
            cron: controller.cron || null,
            error: err instanceof Error ? err.message : String(err),
          })
        )
      })
    )
  },
}
