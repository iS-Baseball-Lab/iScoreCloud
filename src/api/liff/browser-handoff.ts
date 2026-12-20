// filepath: src/api/liff/browser-handoff.ts
import { Hono } from "hono";
import { and, eq, gt, isNull, lt, or } from "drizzle-orm";
import { getCachedDrizzle } from "@/lib/worker-perf";
import { browserHandoffTokens } from "@/db/schema/auth";
import { ensureAllSchemasOnce } from "@/lib/db-helper";
import {
  BROWSER_HANDOFF_PAIR_CODE_TTL_MS,
  BROWSER_HANDOFF_URL_TTL_MS,
  generateSixDigitCode,
  generateUrlHandoffToken,
  hashHandoffSecret,
  normalizeSixDigitPairingCode,
  sanitizeBrowserHandoffTargetPath,
  sanitizeHandoffPictureUrl,
} from "@/lib/liff/browser-handoff";
import {
  buildClearLiffSessionCookieHeader,
  buildLiffSessionSetCookieHeader,
  resolveCallerTeamAccess,
  resolveSessionSigningSecret,
  signLiffSessionProof,
} from "@/lib/team-access";
import type { WorkerEnv } from "@/types/api";

const app = new Hono<{ Bindings: WorkerEnv }>();

const ISSUE_WINDOW_MS = 5 * 60_000;
const ISSUE_MAX_PER_USER = 15;
const REDEEM_FAIL_WINDOW_MS = 5 * 60_000;
const REDEEM_FAIL_MAX_PER_IP = 10;
const CLEANUP_GRACE_MS = 10 * 60_000;

interface RateBucket {
  count: number;
  resetAt: number;
}

const issueRateMap = new Map<string, RateBucket>();
const redeemFailRateMap = new Map<string, RateBucket>();

function consumeRateBucket(
  map: Map<string, RateBucket>,
  key: string,
  windowMs: number,
  max: number
): boolean {
  const now = Date.now();
  const existing = map.get(key);
  if (!existing || existing.resetAt <= now) {
    if (map.size > 2000) {
      for (const [k, v] of map.entries()) {
        if (v.resetAt <= now) map.delete(k);
      }
    }
    map.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (existing.count >= max) return false;
  existing.count += 1;
  return true;
}

function isRateLimited(
  map: Map<string, RateBucket>,
  key: string,
  max: number
): boolean {
  const now = Date.now();
  const existing = map.get(key);
  if (!existing || existing.resetAt <= now) {
    if (existing) map.delete(key);
    return false;
  }
  return existing.count >= max;
}

function resolveClientIp(headers: Headers): string {
  const cfIp = (headers.get("cf-connecting-ip") || "").trim();
  if (cfIp) return cfIp;
  const xff = (headers.get("x-forwarded-for") || "").split(",")[0]?.trim() || "";
  return xff || "unknown";
}

function isUniqueConstraintError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /UNIQUE constraint|SQLITE_CONSTRAINT/i.test(msg);
}

app.post("/issue", async (c) => {
  await ensureAllSchemasOnce(c.env.DB);
  const access = await resolveCallerTeamAccess(c);
  if (!access.isAuthenticated || !access.primaryUserId) {
    return c.json(
      {
        success: false,
        error: "先にLINEでログインしてから発行してください",
        errorCode: "UNAUTHORIZED",
      },
      401
    );
  }

  const userId = access.primaryUserId;
  if (!consumeRateBucket(issueRateMap, userId, ISSUE_WINDOW_MS, ISSUE_MAX_PER_USER)) {
    return c.json(
      {
        success: false,
        error: "発行回数が多すぎます。数分おいてから再度お試しください",
        errorCode: "RATE_LIMITED",
      },
      429
    );
  }

  let body: {
    kind?: unknown;
    teamId?: unknown;
    targetPath?: unknown;
    pictureUrl?: unknown;
  } = {};
  try {
    const parsed: unknown = await c.req.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      body = parsed as typeof body;
    }
  } catch {
    return c.json({ success: false, error: "リクエスト形式が不正です" }, 400);
  }

  const kind = body.kind === "pair_code" ? "pair_code" : body.kind === "url_token" ? "url_token" : null;
  if (!kind) {
    return c.json({ success: false, error: "発行種別が不正です" }, 400);
  }

  const rawTeamId = typeof body.teamId === "string" ? body.teamId.trim() : "";
  const safeTeamId =
    rawTeamId && rawTeamId !== "demo-team" && access.canAccessTeam(rawTeamId)
      ? rawTeamId
      : null;

  const userName = (access.primaryUserName || access.sessionUser?.name || "メンバー").trim() || "メンバー";
  const rawPic =
    typeof body.pictureUrl === "string" && body.pictureUrl.trim()
      ? body.pictureUrl
      : access.primaryUserPicture || access.sessionUser?.image || null;
  const safePictureUrl = sanitizeHandoffPictureUrl(rawPic);

  const db = getCachedDrizzle(c.env.DB);
  const now = Date.now();
  const cleanupCutoff = now - CLEANUP_GRACE_MS;

  // 期限切れ・消費済みレコードを非同期的に掃除
  await db
    .delete(browserHandoffTokens)
    .where(
      or(
        lt(browserHandoffTokens.expiresAt, cleanupCutoff),
        lt(browserHandoffTokens.consumedAt, cleanupCutoff)
      )
    )
    .run()
    .catch(() => {});

  if (kind === "pair_code") {
    await db
      .delete(browserHandoffTokens)
      .where(
        and(
          eq(browserHandoffTokens.userId, userId),
          eq(browserHandoffTokens.kind, "pair_code"),
          isNull(browserHandoffTokens.consumedAt)
        )
      )
      .run()
      .catch(() => {});

    const expiresAt = now + BROWSER_HANDOFF_PAIR_CODE_TTL_MS;
    for (let attempt = 0; attempt < 3; attempt++) {
      const code = generateSixDigitCode();
      const secretHash = await hashHandoffSecret("pair_code", code);
      try {
        await db
          .insert(browserHandoffTokens)
          .values({
            id: crypto.randomUUID(),
            kind: "pair_code",
            secretHash,
            userId,
            userName,
            pictureUrl: safePictureUrl,
            teamId: safeTeamId,
            targetPath: "/liff",
            expiresAt,
            consumedAt: null,
            createdAt: now,
          })
          .run();

        return c.json({
          success: true,
          kind: "pair_code",
          code,
          expiresAt,
          ttlSeconds: Math.floor(BROWSER_HANDOFF_PAIR_CODE_TTL_MS / 1000),
        });
      } catch (err) {
        if (!isUniqueConstraintError(err) || attempt === 2) {
          console.error("[browser-handoff/issue pair_code] failed:", err);
          return c.json(
            {
              success: false,
              error: "引き継ぎコードの発行に失敗しました。もう一度お試しください",
            },
            500
          );
        }
      }
    }
  }

  // kind === "url_token"
  const rawTargetPath = typeof body.targetPath === "string" ? body.targetPath : "/liff";
  const safeTargetPath = sanitizeBrowserHandoffTargetPath(rawTargetPath);
  const token = generateUrlHandoffToken();
  const secretHash = await hashHandoffSecret("url_token", token);
  const expiresAt = now + BROWSER_HANDOFF_URL_TTL_MS;

  try {
    await db
      .insert(browserHandoffTokens)
      .values({
        id: crypto.randomUUID(),
        kind: "url_token",
        secretHash,
        userId,
        userName,
        pictureUrl: safePictureUrl,
        teamId: safeTeamId,
        targetPath: safeTargetPath,
        expiresAt,
        consumedAt: null,
        createdAt: now,
      })
      .run();
  } catch (err) {
    console.error("[browser-handoff/issue url_token] failed:", err);
    return c.json(
      {
        success: false,
        error: "ブラウザ引き継ぎURLの発行に失敗しました",
      },
      500
    );
  }

  const reqUrl = new URL(c.req.url);
  const sep = safeTargetPath.includes("?") ? "&" : "?";
  const handoffUrl = `${reqUrl.origin}${safeTargetPath}${sep}handoff=${encodeURIComponent(token)}`;

  return c.json({
    success: true,
    kind: "url_token",
    handoffUrl,
    expiresAt,
    ttlSeconds: Math.floor(BROWSER_HANDOFF_URL_TTL_MS / 1000),
  });
});

app.post("/redeem", async (c) => {
  await ensureAllSchemasOnce(c.env.DB);
  const reqUrl = new URL(c.req.url);
  const isHttps = reqUrl.protocol === "https:";
  const signingSecret = resolveSessionSigningSecret(c.env, reqUrl);
  if (!signingSecret) {
    return c.json(
      {
        success: false,
        error: "サーバー署名設定が見つからないため引き継ぎできません",
      },
      500
    );
  }

  let body: { token?: unknown; code?: unknown } = {};
  try {
    const parsed: unknown = await c.req.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      body = parsed as typeof body;
    }
  } catch {
    return c.json({ success: false, error: "リクエスト形式が不正です" }, 400);
  }

  const rawToken = typeof body.token === "string" ? body.token.trim() : "";
  const rawCode = typeof body.code === "string" ? body.code : "";

  let kind: "url_token" | "pair_code";
  let secret = "";
  const clientIp = resolveClientIp(c.req.raw.headers);

  if (rawToken) {
    if (rawToken.length < 16 || rawToken.length > 256 || !/^[A-Za-z0-9_-]+$/.test(rawToken)) {
      return c.json(
        {
          success: false,
          error: "引き継ぎリンクが無効です。もう一度LINEミニアプリから開いてください",
          errorCode: "INVALID_TOKEN",
        },
        400
      );
    }
    kind = "url_token";
    secret = rawToken;
  } else if (rawCode) {
    if (isRateLimited(redeemFailRateMap, clientIp, REDEEM_FAIL_MAX_PER_IP)) {
      return c.json(
        {
          success: false,
          error: "入力失敗が続いたため一時的にロックしています。数分後にお試しください",
          errorCode: "RATE_LIMITED",
        },
        429
      );
    }
    const normalized = normalizeSixDigitPairingCode(rawCode);
    if (!normalized) {
      return c.json(
        {
          success: false,
          error: "6桁の数字を入力してください",
          errorCode: "INVALID_CODE_FORMAT",
        },
        400
      );
    }
    kind = "pair_code";
    secret = normalized;
  } else {
    return c.json(
      { success: false, error: "トークンまたは6桁コードを指定してください" },
      400
    );
  }

  const secretHash = await hashHandoffSecret(kind, secret);
  const now = Date.now();
  const db = getCachedDrizzle(c.env.DB);

  const row = await db
    .select()
    .from(browserHandoffTokens)
    .where(
      and(
        eq(browserHandoffTokens.secretHash, secretHash),
        eq(browserHandoffTokens.kind, kind),
        isNull(browserHandoffTokens.consumedAt),
        gt(browserHandoffTokens.expiresAt, now)
      )
    )
    .get();

  if (!row) {
    if (kind === "pair_code") {
      consumeRateBucket(
        redeemFailRateMap,
        clientIp,
        REDEEM_FAIL_WINDOW_MS,
        REDEEM_FAIL_MAX_PER_IP
      );
    }
    return c.json(
      {
        success: false,
        error:
          kind === "pair_code"
            ? "6桁コードが見つからないか、有効期限（5分）が切れています。LINEミニアプリで再発行してください"
            : "引き継ぎリンクの有効期限が切れているか、すでに使用済みです",
        errorCode: "EXPIRED_OR_INVALID",
      },
      401
    );
  }

  // アトミック消費（並行リクエストでの二重引き継ぎを防止）
  const consumeRes = await c.env.DB.prepare(
    "UPDATE browser_handoff_tokens SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL AND expires_at > ?"
  )
    .bind(now, row.id, now)
    .run();

  if (!consumeRes.meta || consumeRes.meta.changes !== 1) {
    return c.json(
      {
        success: false,
        error: "このコード／リンクはすでに使用済みです。再発行してお試しください",
        errorCode: "ALREADY_CONSUMED",
      },
      409
    );
  }

  if (kind === "pair_code") {
    redeemFailRateMap.delete(clientIp);
  }

  const safePicture = sanitizeHandoffPictureUrl(row.pictureUrl);
  const sessionToken = await signLiffSessionProof(signingSecret, {
    uid: row.userId,
    name: row.userName,
    pic: safePicture || undefined,
  });

  if (!sessionToken) {
    return c.json(
      {
        success: false,
        error: "セッショントークンの生成に失敗しました",
      },
      500
    );
  }

  c.header("X-Liff-Session-Token", sessionToken);
  c.header("Set-Cookie", buildLiffSessionSetCookieHeader(sessionToken, isHttps));

  return c.json({
    success: true,
    sessionToken,
    user: {
      userId: row.userId,
      displayName: row.userName,
      pictureUrl: safePicture || undefined,
    },
    teamId: row.teamId || null,
    targetPath: row.targetPath || null,
  });
});

app.post("/logout", (c) => {
  const reqUrl = new URL(c.req.url);
  const isHttps = reqUrl.protocol === "https:";
  c.header("Set-Cookie", buildClearLiffSessionCookieHeader(isHttps));
  return c.json({ success: true });
});

export default app;
