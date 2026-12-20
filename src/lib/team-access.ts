// filepath: src/lib/team-access.ts
import type { Context, MiddlewareHandler } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { eq, inArray, or } from "drizzle-orm";
import {
  account,
  baseballBoardRooms,
  events,
  eventCarpools,
  galleryAlbums,
  galleryPhotos,
  lineupTemplates,
  matches,
  memberCars,
  organizationMembers,
  parentChildRelations,
  playLogs,
  players,
  relatedTeams,
  teamDocuments,
  teamEquipments,
  teamFaqs,
  teamFeeEvents,
  teamLinks,
  teamMembers,
  teamNotices,
  teamRules,
  teamSpecialEvents,
  teams,
  umpireDispatchRecords,
  user,
} from "@/db/schema";
import { ensureAuthSchema, getAuth } from "@/lib/auth";
import { ensureAllSchemasOnce } from "@/lib/db-helper";
import {
  ROLES,
  evaluateEffectiveRolePermissions,
  parseTeamRoleDefinitions,
  type RolePermissions,
  type TeamRoleDefinition,
} from "@/lib/roles";
import {
  base64ToUint8ArrayFast,
  getCachedDrizzle,
  uint8ArrayToBase64Fast,
} from "@/lib/worker-perf";
import type { WorkerEnv } from "@/types/api";

export const IGNORED_MOCK_USER_IDS = new Set([
  "cached-user",
  "mock-user-12345",
  "undefined",
  "null",
]);

const LIFF_SESSION_COOKIE_NAME = "iscore_liff_session";
const LIFF_SESSION_TTL_SECONDS = 60 * 60 * 24 * 180; // 180日間（Better-Auth セッションと同等）
const LINE_ACCESS_TOKEN_CACHE_MAX = 500;
const LINE_VERIFY_TIMEOUT_MS = 5_000;

export interface ResolvedSessionUser {
  id: string;
  name: string;
  email: string;
  image?: string;
  role: string;
}

export interface TeamRoleGrant {
  memberId: string;
  role: string;
  subRoles: string[];
}

export interface CallerTeamAccess {
  sessionUser: ResolvedSessionUser | null;
  primaryUserId: string;
  primaryUserName: string;
  primaryUserPicture?: string;
  headerUserId: string;
  headerUserName: string;
  candidateUserIds: string[];
  isAuthenticated: boolean;
  isSystemAdmin: boolean;
  activeTeamIds: Set<string>;
  pendingTeamIds: Set<string>;
  activeOrgIds: Set<string>;
  managedTeamIds: Set<string>;
  opsManageableTeamIds: Set<string>;
  scoreEditableTeamIds: Set<string>;
  playerManageableTeamIds: Set<string>;
  scheduleEditableTeamIds: Set<string>;
  carpoolEditableTeamIds: Set<string>;
  mutableTeamIds: Set<string>;
  teamRoles: Map<string, TeamRoleGrant>;
  teamsByOrgId?: ReadonlyMap<string, readonly string[]>;
  getTeamRoleDefinitions?: (teamId: string) => TeamRoleDefinition[] | undefined;
  canAccessTeam: (teamId: string | null | undefined) => boolean;
  canManageTeamId: (teamId: string | null | undefined) => boolean;
  canManageOpsForTeam: (teamId: string | null | undefined) => boolean;
  canEditScoreForTeam: (teamId: string | null | undefined) => boolean;
  canManagePlayersForTeam: (teamId: string | null | undefined) => boolean;
  canEditScheduleForTeam: (teamId: string | null | undefined) => boolean;
  canEditCarpoolForTeam: (teamId: string | null | undefined) => boolean;
  canMutateTeamData: (teamId: string | null | undefined) => boolean;
  canAccessOrganization: (orgId: string | null | undefined) => boolean;
}

interface VerifiedRequestIdentity {
  sessionUser: ResolvedSessionUser | null;
  userId: string;
  userName: string;
  userPicture?: string;
  issuedSessionToken: string | null;
  clearInvalidSessionProof: boolean;
}

interface LiffSessionProofPayload {
  uid: string;
  name?: string;
  pic?: string;
  iat: number;
  exp: number;
}

interface CachedLineTokenEntry {
  uid: string;
  name: string;
  picture?: string;
  expiresAtMs: number;
}

const requestAccessCache = new WeakMap<Request, Promise<CallerTeamAccess>>();
const verifiedIdentityCache = new WeakMap<
  Request,
  Promise<VerifiedRequestIdentity>
>();
const parsedJsonBodyCache = new WeakMap<
  Request,
  Record<string, unknown> | null
>();
const hmacKeyCache = new Map<string, Promise<CryptoKey>>();
const lineAccessTokenCache = new Map<string, CachedLineTokenEntry>();

export function isDemoTeamId(teamId: string | null | undefined): boolean {
  return teamId === "demo-team";
}

export function isDemoEntityId(id: string | null | undefined): boolean {
  if (!id) return false;
  return (
    id === "demo-team" ||
    id === "convoy-test" ||
    id.startsWith("demo-") ||
    id.startsWith("venue-") ||
    id.startsWith("test-cp-")
  );
}

export function sanitizeCallerUserId(raw: string | null | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed || IGNORED_MOCK_USER_IDS.has(trimmed)) return "";
  return trimmed;
}

export function extractHeaderUserId(c: Context): string {
  return sanitizeCallerUserId(c.req.header("x-liff-user-id"));
}

export function extractHeaderUserName(c: Context): string {
  const raw = c.req.header("x-liff-user-name");
  if (!raw) return "";
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

export function parseSubRolesList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((item): item is string => typeof item === "string")
        .map((s) => s.trim())
        .filter(Boolean);
    }
  } catch {
    // カンマ区切り等の旧形式フォールバック
  }
  return trimmed
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function isLocalDevHost(url: URL): boolean {
  const h = url.hostname.toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1";
}

export function resolveSessionSigningSecret(env: WorkerEnv, reqUrl: URL): string {
  const procSecret =
    typeof process !== "undefined" && process.env
      ? process.env.BETTER_AUTH_SECRET || ""
      : "";
  const explicit = (
    env.BETTER_AUTH_SECRET ||
    procSecret ||
    env.LINE_CLIENT_SECRET ||
    env.LINE_CHANNEL_SECRET ||
    env.GOOGLE_CLIENT_SECRET ||
    ""
  ).trim();
  if (explicit) return explicit;
  if (isLocalDevHost(reqUrl)) {
    return "iscorecloud-local-dev-only-hmac-secret";
  }
  return "";
}

function hasProductionAuthSecrets(env: WorkerEnv): boolean {
  const procSecret =
    typeof process !== "undefined" && process.env
      ? process.env.BETTER_AUTH_SECRET || ""
      : "";
  return Boolean(
    (
      env.BETTER_AUTH_SECRET ||
      procSecret ||
      env.LINE_CLIENT_SECRET ||
      env.LINE_CHANNEL_SECRET ||
      ""
    ).trim()
  );
}

function toBase64Url(bytes: Uint8Array): string {
  return uint8ArrayToBase64Fast(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromBase64Url(input: string): Uint8Array | null {
  try {
    const b64 = input.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "===".slice((b64.length + 3) % 4);
    return base64ToUint8ArrayFast(padded);
  } catch {
    return null;
  }
}

function getHmacSigningKey(secret: string): Promise<CryptoKey> {
  const cached = hmacKeyCache.get(secret);
  if (cached) return cached;
  const keyPromise = crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
  hmacKeyCache.set(secret, keyPromise);
  return keyPromise;
}

/**
 * 絵文字等のサロゲートペア境界で切断されて孤立サロゲート（lone surrogate）が発生し、
 * `encodeURIComponent` が `URIError` を投げる事故を防ぐ安全な UTF-16 文字列サニタイザ。
 */
export function sanitizeSafeUtf16String(
  raw: string | null | undefined,
  maxCodeUnits = 80
): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  const clipped =
    trimmed.length > maxCodeUnits ? trimmed.slice(0, maxCodeUnits) : trimmed;
  let out = "";
  for (let i = 0; i < clipped.length; i++) {
    const code = clipped.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < clipped.length ? clipped.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += clipped[i] + clipped[i + 1];
        i++;
      }
      // 孤立した高サロゲートは除去
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      // 孤立した低サロゲートは除去
    } else {
      out += clipped[i];
    }
  }
  return out;
}

function safeEncodeHeaderUserName(raw: string | null | undefined): string {
  const safe = sanitizeSafeUtf16String(raw, 120);
  if (!safe) return "";
  try {
    return encodeURIComponent(safe);
  } catch {
    return "";
  }
}

function sanitizeSessionProofPictureUrl(raw: string | null | undefined): string | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return undefined;
  if (trimmed.startsWith("https://") || trimmed.startsWith("/api/")) {
    return trimmed;
  }
  return undefined;
}

export async function signLiffSessionProof(
  secret: string,
  params: { uid: string; name?: string; pic?: string; ttlSeconds?: number }
): Promise<string | null> {
  if (!secret || !params.uid) return null;
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const safePic = sanitizeSessionProofPictureUrl(params.pic);
    const payload: LiffSessionProofPayload = {
      uid: params.uid,
      name: sanitizeSafeUtf16String(params.name, 80) || undefined,
      ...(safePic ? { pic: safePic } : {}),
      iat: nowSec,
      exp: nowSec + (params.ttlSeconds ?? LIFF_SESSION_TTL_SECONDS),
    };
    const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
    const payloadPart = toBase64Url(payloadBytes);
    const signingInput = `v1.${payloadPart}`;
    const key = await getHmacSigningKey(secret);
    const sigBuf = await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(signingInput)
    );
    const sigPart = toBase64Url(new Uint8Array(sigBuf));
    return `${signingInput}.${sigPart}`;
  } catch (err) {
    console.warn("[signLiffSessionProof] failed:", err);
    return null;
  }
}

async function verifyLiffSessionProof(
  secret: string,
  token: string
): Promise<{ uid: string; name: string; pic?: string } | null> {
  if (!secret || !token) return null;
  const parts = token.trim().split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;

  const signingInput = `v1.${parts[1]}`;
  const sigBytes = fromBase64Url(parts[2]);
  const payloadBytes = fromBase64Url(parts[1]);
  if (!sigBytes || !payloadBytes) return null;

  try {
    const key = await getHmacSigningKey(secret);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes.buffer.slice(
        sigBytes.byteOffset,
        sigBytes.byteOffset + sigBytes.byteLength
      ) as ArrayBuffer,
      new TextEncoder().encode(signingInput)
    );
    if (!valid) return null;

    const decoded = JSON.parse(
      new TextDecoder().decode(payloadBytes)
    ) as Partial<LiffSessionProofPayload>;
    const uid = sanitizeCallerUserId(
      typeof decoded.uid === "string" ? decoded.uid : ""
    );
    const exp = typeof decoded.exp === "number" ? decoded.exp : 0;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!uid || exp <= nowSec) return null;

    return {
      uid,
      name: typeof decoded.name === "string" ? decoded.name.trim() : "",
      pic: sanitizeSessionProofPictureUrl(
        typeof decoded.pic === "string" ? decoded.pic : undefined
      ),
    };
  } catch {
    return null;
  }
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input)
  );
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

function extractCookieValue(cookieHeader: string, cookieName: string): string {
  if (!cookieHeader) return "";
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const eqIdx = pair.indexOf("=");
    if (eqIdx < 0) continue;
    const k = pair.slice(0, eqIdx).trim();
    if (k === cookieName) {
      const rawVal = pair.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return rawVal;
      }
    }
  }
  return "";
}

function resolveExpectedLineClientIds(env: WorkerEnv): Set<string> {
  const ids = new Set<string>();
  const addCandidate = (raw?: string) => {
    if (!raw) return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    const channelPart = trimmed.split("-")[0]?.trim() || "";
    if (/^\d+$/.test(channelPart)) {
      ids.add(channelPart);
    }
  };
  addCandidate(env.LINE_CLIENT_ID);
  addCandidate(env.LIFF_ID);
  addCandidate(env.NEXT_PUBLIC_LIFF_ID);
  if (typeof process !== "undefined" && process.env) {
    addCandidate(process.env.NEXT_PUBLIC_LIFF_ID);
    addCandidate(process.env.LINE_CLIENT_ID);
  }
  return ids;
}

export async function verifyLineAccessTokenWithLineApi(
  accessToken: string,
  env: WorkerEnv
): Promise<{ uid: string; name: string; picture?: string } | null> {
  const cleanToken = accessToken.trim();
  if (!cleanToken || cleanToken.length < 16 || cleanToken.length > 4096) {
    return null;
  }

  const cacheKey = await sha256Hex(cleanToken);
  const nowMs = Date.now();
  const cached = lineAccessTokenCache.get(cacheKey);
  if (cached) {
    if (cached.expiresAtMs > nowMs) {
      return { uid: cached.uid, name: cached.name, picture: cached.picture };
    }
    lineAccessTokenCache.delete(cacheKey);
  }

  const controller = new AbortController();
  const timerId = setTimeout(() => {
    try {
      controller.abort();
    } catch {}
  }, LINE_VERIFY_TIMEOUT_MS);

  try {
    const verifyRes = await fetch(
      `https://api.line.me/oauth2/v2.1/verify?access_token=${encodeURIComponent(
        cleanToken
      )}`,
      { method: "GET", signal: controller.signal }
    );
    if (!verifyRes.ok) return null;

    const verifyJson = (await verifyRes.json()) as {
      client_id?: string | number;
      expires_in?: number;
    };
    const expiresIn =
      typeof verifyJson.expires_in === "number" ? verifyJson.expires_in : 0;
    if (expiresIn <= 0) return null;

    const expectedClientIds = resolveExpectedLineClientIds(env);
    const tokenClientId = String(verifyJson.client_id ?? "").trim();
    if (expectedClientIds.size > 0 && !expectedClientIds.has(tokenClientId)) {
      console.warn(
        `[LIFF Auth] Rejected LINE access token with mismatched client_id: ${tokenClientId}`
      );
      return null;
    }

    const profileRes = await fetch("https://api.line.me/v2/profile", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${cleanToken}`,
      },
      signal: controller.signal,
    });
    if (!profileRes.ok) return null;

    const profileJson = (await profileRes.json()) as {
      userId?: string;
      displayName?: string;
      pictureUrl?: string;
    };
    const uid = sanitizeCallerUserId(profileJson.userId);
    if (!uid) return null;
    const name = (profileJson.displayName || "").trim();
    const picture = (profileJson.pictureUrl || "").trim() || undefined;

    const ttlMs = Math.min(Math.max(expiresIn * 1000, 30_000), 15 * 60_000);
    lineAccessTokenCache.set(cacheKey, {
      uid,
      name,
      picture,
      expiresAtMs: nowMs + ttlMs,
    });
    if (lineAccessTokenCache.size > LINE_ACCESS_TOKEN_CACHE_MAX) {
      const oldestKey = lineAccessTokenCache.keys().next().value;
      if (oldestKey) lineAccessTokenCache.delete(oldestKey);
    }

    return { uid, name, picture };
  } catch (err) {
    console.warn("[verifyLineAccessTokenWithLineApi] failed:", err);
    return null;
  } finally {
    clearTimeout(timerId);
  }
}

async function computeVerifiedRequestIdentity(
  request: Request,
  env: WorkerEnv
): Promise<VerifiedRequestIdentity> {
  const reqUrl = new URL(request.url);
  const cookieHeader = request.headers.get("cookie") || "";
  const signingSecret = resolveSessionSigningSecret(env, reqUrl);

  let sessionUser: ResolvedSessionUser | null = null;
  if (cookieHeader.includes("better-auth")) {
    try {
      await ensureAuthSchema(env.DB);
      const auth = getAuth(env.DB, env);
      const session = await auth.api
        .getSession({ headers: request.headers })
        .catch(() => null);
      if (session?.user?.id) {
        const rawRole = (session.user as { role?: string }).role || "USER";
        sessionUser = {
          id: session.user.id,
          name: session.user.name || "メンバー",
          email: session.user.email || "",
          image: session.user.image || undefined,
          role: rawRole,
        };
      }
    } catch {
      sessionUser = null;
    }
  }

  const headerSessionToken = (
    request.headers.get("x-liff-session-token") || ""
  ).trim();
  const cookieSessionToken = extractCookieValue(
    cookieHeader,
    LIFF_SESSION_COOKIE_NAME
  );
  const headerAccessToken = (
    request.headers.get("x-liff-access-token") || ""
  ).trim();

  // 1. Better-Auth 正規セッションが確立している場合
  if (sessionUser?.id) {
    let issuedSessionToken: string | null = null;
    if (!headerSessionToken && !cookieSessionToken && signingSecret) {
      issuedSessionToken = await signLiffSessionProof(signingSecret, {
        uid: sessionUser.id,
        name: sessionUser.name,
        pic: sessionUser.image,
      });
    }
    return {
      sessionUser,
      userId: sessionUser.id,
      userName: sessionUser.name,
      userPicture: sessionUser.image,
      issuedSessionToken,
      clearInvalidSessionProof: false,
    };
  }

  let hadInvalidHeaderProof = false;

  // 2. クライアント保持の HMAC 署名付きセッショントークン検証（< 0.05ms、外部通信ゼロ）
  if (headerSessionToken && signingSecret) {
    const verifiedProof = await verifyLiffSessionProof(
      signingSecret,
      headerSessionToken
    );
    if (verifiedProof) {
      return {
        sessionUser: null,
        userId: verifiedProof.uid,
        userName: verifiedProof.name,
        userPicture: verifiedProof.pic,
        issuedSessionToken: null,
        clearInvalidSessionProof: false,
      };
    }
    hadInvalidHeaderProof = true;
  }

  // 3. LINE アクセストークン検証（初回起動・トークン更新時のみ LINE 公式 API 照合 → 180日 HMAC トークン発行）
  if (headerAccessToken) {
    const verifiedLine = await verifyLineAccessTokenWithLineApi(
      headerAccessToken,
      env
    );
    if (verifiedLine) {
      const issuedSessionToken = signingSecret
        ? await signLiffSessionProof(signingSecret, {
            uid: verifiedLine.uid,
            name: verifiedLine.name,
            pic: verifiedLine.picture,
          })
        : null;
      return {
        sessionUser: null,
        userId: verifiedLine.uid,
        userName: verifiedLine.name,
        userPicture: verifiedLine.picture,
        issuedSessionToken,
        clearInvalidSessionProof: false,
      };
    }
  }

  // 4. HttpOnly Cookie 内の署名付きセッショントークン検証（<img> / <iframe> / 直接DL 等で自動送信）
  if (cookieSessionToken && signingSecret) {
    const verifiedCookie = await verifyLiffSessionProof(
      signingSecret,
      cookieSessionToken
    );
    if (verifiedCookie) {
      return {
        sessionUser: null,
        userId: verifiedCookie.uid,
        userName: verifiedCookie.name,
        userPicture: verifiedCookie.pic,
        issuedSessionToken: null,
        clearInvalidSessionProof: false,
      };
    }
  }

  // 5. 純粋なローカル開発（localhost かつ本番シークレット未設定時）のみモックヘッダーを許可
  if (isLocalDevHost(reqUrl) && !hasProductionAuthSecrets(env)) {
    const devUid = sanitizeCallerUserId(request.headers.get("x-liff-user-id"));
    let devName = "";
    const rawDevName = request.headers.get("x-liff-user-name") || "";
    if (rawDevName) {
      try {
        devName = decodeURIComponent(rawDevName).trim();
      } catch {
        devName = rawDevName.trim();
      }
    }
    if (devUid) {
      return {
        sessionUser: null,
        userId: devUid,
        userName: devName,
        issuedSessionToken: null,
        clearInvalidSessionProof: false,
      };
    }
  }

  return {
    sessionUser: null,
    userId: "",
    userName: "",
    issuedSessionToken: null,
    clearInvalidSessionProof: hadInvalidHeaderProof,
  };
}

function resolveVerifiedRequestIdentity(
  request: Request,
  env: WorkerEnv
): Promise<VerifiedRequestIdentity> {
  const cached = verifiedIdentityCache.get(request);
  if (cached) return cached;
  const promise = computeVerifiedRequestIdentity(request, env);
  verifiedIdentityCache.set(request, promise);
  return promise;
}

export function buildLiffSessionSetCookieHeader(
  token: string,
  isSecure: boolean
): string {
  const parts = [
    `${LIFF_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${LIFF_SESSION_TTL_SECONDS}`,
  ];
  if (isSecure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function buildClearLiffSessionCookieHeader(isSecure: boolean): string {
  const parts = [
    `${LIFF_SESSION_COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (isSecure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

/**
 * 🛡️ Worker エントリポイント用リクエスト認証サニタイザ
 * - すべての `/api/*`（`/api/auth/*`, `/api/admin/*`, `/api/matches/webhook` を除く）において、
 *   クライアント申告の未検証 `X-Liff-User-Id` / `X-Liff-User-Name` / `?userId=` / `?userName=` および
 *   `/api/liff/*` の JSON `body.userId` を、暗号学的に検証済みの本人IDで上書き（未認証時は完全除去）する。
 */
const NON_MEMBERSHIP_WRITE_PREFIXES = [
  "/api/liff/news-generator/",
  "/api/liff/carpool-convoy/",
  "/api/liff/carpool-simple/",
  "/api/liff/baseball-board/",
  "/api/liff/attendance",
  "/api/liff/scorebook/",
  "/api/liff/special-events",
  "/api/liff/notices",
  "/api/liff/fees",
  "/api/liff/gallery/",
  "/api/liff/umpire",
  "/api/liff/grounds",
  "/api/liff/rules",
  "/api/liff/links",
  "/api/liff/faqs",
  "/api/liff/documents",
  "/api/liff/related-teams",
  "/api/liff/cheer-songs",
  "/api/liff/hub-ticker",
  "/api/attendance",
  "/api/events",
  "/api/matches",
  "/api/carpools",
  "/api/equipments",
  "/api/venues",
  "/api/tournaments",
];

function shouldInvalidateGlobalAccessBurstCacheOnWrite(
  pathname: string
): boolean {
  for (const prefix of NON_MEMBERSHIP_WRITE_PREFIXES) {
    if (pathname.startsWith(prefix)) return false;
  }
  return true;
}

export async function sanitizeIncomingApiRequest(
  request: Request,
  env: WorkerEnv
): Promise<{
  sanitizedRequest: Request;
  issuedSessionToken: string | null;
  clearInvalidSessionProof: boolean;
}> {
  const url = new URL(request.url);
  const reqMethod = request.method.toUpperCase();
  if (
    reqMethod !== "GET" &&
    reqMethod !== "HEAD" &&
    reqMethod !== "OPTIONS" &&
    shouldInvalidateGlobalAccessBurstCacheOnWrite(url.pathname)
  ) {
    userGetAccessBurstCache.clear();
  }

  if (
    !url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/api/auth/") ||
    url.pathname.startsWith("/api/admin/") ||
    url.pathname.startsWith("/api/matches/webhook")
  ) {
    return {
      sanitizedRequest: request,
      issuedSessionToken: null,
      clearInvalidSessionProof: false,
    };
  }

  const identity = await resolveVerifiedRequestIdentity(request, env);
  const headers = new Headers(request.headers);
  let mutated = false;

  if (identity.userId) {
    if (headers.get("x-liff-user-id") !== identity.userId) {
      headers.set("X-Liff-User-Id", identity.userId);
      mutated = true;
    }
    if (identity.userName) {
      const encodedName = safeEncodeHeaderUserName(identity.userName);
      if (encodedName && headers.get("x-liff-user-name") !== encodedName) {
        headers.set("X-Liff-User-Name", encodedName);
        mutated = true;
      }
    }
  } else {
    if (headers.has("x-liff-user-id")) {
      headers.delete("x-liff-user-id");
      mutated = true;
    }
    if (headers.has("x-liff-user-name")) {
      headers.delete("x-liff-user-name");
      mutated = true;
    }
  }

  if (url.searchParams.has("userId")) {
    if (identity.userId) {
      if (url.searchParams.get("userId") !== identity.userId) {
        url.searchParams.set("userId", identity.userId);
        mutated = true;
      }
    } else {
      url.searchParams.delete("userId");
      mutated = true;
    }
  }

  if (url.searchParams.has("userName")) {
    if (identity.userId && identity.userName) {
      const safeName = sanitizeSafeUtf16String(identity.userName, 120);
      if (safeName && url.searchParams.get("userName") !== safeName) {
        url.searchParams.set("userName", safeName);
        mutated = true;
      }
    } else if (!identity.userId) {
      url.searchParams.delete("userName");
      mutated = true;
    }
  }

  const method = request.method.toUpperCase();
  const ct = (headers.get("content-type") || "").toLowerCase();
  const contentLength = Number(headers.get("content-length") || "0");
  const isStreamingOrBinaryPath =
    ct.includes("multipart/form-data") ||
    ct.includes("application/octet-stream") ||
    ct.startsWith("image/") ||
    ct.startsWith("video/") ||
    ct.includes("application/pdf") ||
    ct.includes("application/zip") ||
    url.pathname.endsWith("/original") ||
    url.pathname.includes("/upload") ||
    url.pathname.endsWith("/photo") ||
    url.pathname.endsWith("/photos") ||
    url.pathname.endsWith("/logo") ||
    url.pathname.endsWith("/cover") ||
    contentLength > 262_144;

  let cachedBodyText: string | null = null;
  let rewrittenJsonBody: string | null = null;
  let hasParsedJsonCache = false;
  let parsedJsonObject: Record<string, unknown> | null = null;
  if (
    url.pathname.startsWith("/api/liff/") &&
    method !== "GET" &&
    method !== "HEAD" &&
    method !== "OPTIONS" &&
    !isStreamingOrBinaryPath
  ) {
    try {
      const rawText = await request.clone().text();
      if (rawText.length <= 262_144) {
        cachedBodyText = rawText;
      }
      const trimmed = rawText.trim();
      if (trimmed.length <= 262_144 && trimmed.startsWith("{")) {
        const parsed: unknown = JSON.parse(trimmed);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const obj = parsed as Record<string, unknown>;
          parsedJsonObject = obj;
          hasParsedJsonCache = true;
          if (Object.prototype.hasOwnProperty.call(obj, "userId")) {
            const desiredUid = identity.userId || "";
            if (obj.userId !== desiredUid) {
              obj.userId = desiredUid;
              rewrittenJsonBody = JSON.stringify(obj);
              headers.delete("content-length");
              mutated = true;
            }
          }
        } else {
          hasParsedJsonCache = true;
        }
      } else if (trimmed.length <= 262_144) {
        hasParsedJsonCache = true;
      }
    } catch {
      // malformed JSON will be handled by downstream route handler
    }
  }

  if (!mutated) {
    if (hasParsedJsonCache) {
      parsedJsonBodyCache.set(request, parsedJsonObject);
    }
    return {
      sanitizedRequest: request,
      issuedSessionToken: identity.issuedSessionToken,
      clearInvalidSessionProof: identity.clearInvalidSessionProof,
    };
  }

  const effectiveBodyText =
    rewrittenJsonBody !== null ? rewrittenJsonBody : cachedBodyText;
  if (effectiveBodyText !== null) {
    headers.delete("content-length");
  }

  const baseRewritten =
    effectiveBodyText !== null
      ? new Request(url.toString(), {
          method: request.method,
          headers,
          body: effectiveBodyText,
          redirect: request.redirect,
        })
      : new Request(new Request(url.toString(), request), { headers });

  verifiedIdentityCache.set(baseRewritten, Promise.resolve(identity));
  if (hasParsedJsonCache) {
    parsedJsonBodyCache.set(baseRewritten, parsedJsonObject);
  }
  return {
    sanitizedRequest: baseRewritten,
    issuedSessionToken: identity.issuedSessionToken,
    clearInvalidSessionProof: identity.clearInvalidSessionProof,
  };
}

/**
 * 🔑 `account` テーブルのみを介して確定済みの連携アカウントIDを双方向展開する
 * ⚠️ 未承認・未招待ユーザーの他人名義混入を防ぐため、表示名や苗字による横断推測は絶対に行わない。
 */
export async function expandLinkedUserIds(
  db: ReturnType<typeof drizzle>,
  rawIds: Array<string | null | undefined>
): Promise<string[]> {
  const idSet = new Set<string>();
  for (const raw of rawIds) {
    const clean = sanitizeCallerUserId(raw);
    if (clean) idSet.add(clean);
  }
  if (idSet.size === 0) return [];

  try {
    const initialIds = Array.from(idSet);
    const linkedRows = await db
      .select({ userId: account.userId, accountId: account.accountId })
      .from(account)
      .where(
        or(
          inArray(account.accountId, initialIds),
          inArray(account.userId, initialIds)
        )
      )
      .all();

    const newlyDiscoveredUserIds: string[] = [];
    for (const row of linkedRows) {
      const uid = sanitizeCallerUserId(row.userId);
      const aid = sanitizeCallerUserId(row.accountId);
      if (uid && !idSet.has(uid)) {
        idSet.add(uid);
        newlyDiscoveredUserIds.push(uid);
      }
      if (aid) {
        idSet.add(aid);
      }
    }

    if (newlyDiscoveredUserIds.length > 0) {
      const extraRows = await db
        .select({ accountId: account.accountId })
        .from(account)
        .where(inArray(account.userId, newlyDiscoveredUserIds))
        .all();
      for (const row of extraRows) {
        const aid = sanitizeCallerUserId(row.accountId);
        if (aid) idSet.add(aid);
      }
    }
  } catch (err) {
    console.warn("expandLinkedUserIds warning:", err);
  }

  return Array.from(idSet);
}

/**
 * 🔗 LINE アクセストークンで検証済みの「現在 LIFF ログイン中の LINE ユーザーID」を、
 * 同一リクエストで検証済みのアプリ本人ID（Better-Auth セッション / HMAC セッション証明）へ
 * `account` テーブル（provider_id = "liff"）で恒久的に紐付ける。
 *
 * - 公式LINE（Messaging API）の Webhook は LINE ユーザーIDしか知らないため、
 *   メール/Google ログインや旧 LINE ID でチーム参加したメンバーはこの紐付けが無いと
 *   「チーム連携がまだ完了していません」と判定されてしまう。
 * - ⚠️ 両方の ID が暗号学的に検証済みの場合のみ呼び出すこと（未検証ヘッダー由来の ID は厳禁）。
 * - 既に他ユーザーへ紐付いている LINE ID は乗っ取り防止のため上書きしない。
 *
 * @returns 新規に紐付けた場合 `true`
 */
export async function linkVerifiedLiffLineUserToCaller(
  db: ReturnType<typeof drizzle>,
  params: {
    verifiedLineUserId: string;
    primaryUserId: string | null | undefined;
    primaryUserName?: string | null;
    candidateUserIds: string[];
  }
): Promise<boolean> {
  const lineUid = sanitizeCallerUserId(params.verifiedLineUserId);
  const primaryUid = sanitizeCallerUserId(params.primaryUserId);
  if (!lineUid || !primaryUid || !/^U[0-9a-f]{32}$/i.test(lineUid)) {
    return false;
  }
  if (lineUid === primaryUid || params.candidateUserIds.includes(lineUid)) {
    return false;
  }

  try {
    const existingLink = await db
      .select({ userId: account.userId })
      .from(account)
      .where(eq(account.accountId, lineUid))
      .get();
    if (existingLink) {
      return false;
    }

    // `account.user_id` の外部キー制約を満たす `user` 行を特定（無ければ本人IDで GUEST 行を補完）
    const ordered = Array.from(
      new Set([primaryUid, ...params.candidateUserIds.map(sanitizeCallerUserId)])
    ).filter(Boolean);
    const userRows = await db
      .select({ id: user.id })
      .from(user)
      .where(inArray(user.id, ordered))
      .all();
    const existingUserIds = new Set(userRows.map((r) => r.id));
    let targetUserId = ordered.find((id) => existingUserIds.has(id)) || "";

    if (!targetUserId) {
      const now = new Date();
      await db.insert(user).values({
        id: primaryUid,
        name: (params.primaryUserName || "").trim() || "LINEユーザー",
        email: `${primaryUid}@line.user`,
        emailVerified: false,
        role: "GUEST",
        createdAt: now,
        updatedAt: now,
      });
      targetUserId = primaryUid;
    }

    const now = new Date();
    await db.insert(account).values({
      id: crypto.randomUUID(),
      accountId: lineUid,
      providerId: "liff",
      userId: targetUserId,
      createdAt: now,
      updatedAt: now,
    });
    userGetAccessBurstCache.clear();
    return true;
  } catch (err) {
    console.warn("[linkVerifiedLiffLineUserToCaller] failed:", err);
    return false;
  }
}

async function computeCallerTeamAccess(
  c: Context<{ Bindings: WorkerEnv }>
): Promise<CallerTeamAccess> {
  const db = getCachedDrizzle(c.env.DB);
  const identity = await resolveVerifiedRequestIdentity(c.req.raw, c.env);
  const sessionUser = identity.sessionUser;
  const primaryUserId = identity.userId;
  const primaryUserName = identity.userName;

  // ⚠️ セキュリティ重要原則: 未検証のヘッダー・クエリ・ボディ userId は一切合算しない
  const candidateUserIds = primaryUserId
    ? await expandLinkedUserIds(db, [primaryUserId])
    : [];

  const activeTeamIds = new Set<string>();
  const pendingTeamIds = new Set<string>();
  const activeOrgIds = new Set<string>();
  const managedTeamIds = new Set<string>();
  const opsManageableTeamIds = new Set<string>();
  const scoreEditableTeamIds = new Set<string>();
  const playerManageableTeamIds = new Set<string>();
  const scheduleEditableTeamIds = new Set<string>();
  const carpoolEditableTeamIds = new Set<string>();
  const mutableTeamIds = new Set<string>();
  const teamRoles = new Map<string, TeamRoleGrant>();
  const teamsByOrgId = new Map<string, string[]>();
  const roleDefsByTeamId = new Map<string, TeamRoleDefinition[]>();
  let isSystemAdmin = sessionUser?.role === "SYSTEM_ADMIN";

  const grantAllTeamPermissions = (tid: string) => {
    managedTeamIds.add(tid);
    opsManageableTeamIds.add(tid);
    scoreEditableTeamIds.add(tid);
    playerManageableTeamIds.add(tid);
    scheduleEditableTeamIds.add(tid);
    carpoolEditableTeamIds.add(tid);
    mutableTeamIds.add(tid);
  };

  const applyRolePermissionsForTeam = (tid: string, perms: RolePermissions) => {
    if (perms.canManageTeam) managedTeamIds.add(tid);
    if (perms.canManageOps) opsManageableTeamIds.add(tid);
    if (perms.canEditScore) scoreEditableTeamIds.add(tid);
    if (perms.canManagePlayers) playerManageableTeamIds.add(tid);
    if (perms.canEditSchedule) scheduleEditableTeamIds.add(tid);
    if (perms.canEditCarpool) carpoolEditableTeamIds.add(tid);
    if (perms.canMutate) mutableTeamIds.add(tid);
  };

  if (candidateUserIds.length > 0) {
    await ensureAllSchemasOnce(c.env.DB);
    const candidateSet = new Set(candidateUserIds);

    const [dbUsers, memberRows, createdTeamsRows, orgMemberRows, playerRows] =
      await db.batch([
        db
          .select({ id: user.id, role: user.role })
          .from(user)
          .where(inArray(user.id, candidateUserIds)),
        db
          .select({
            id: teamMembers.id,
            teamId: teamMembers.teamId,
            role: teamMembers.role,
            subRoles: teamMembers.subRoles,
            status: teamMembers.status,
          })
          .from(teamMembers)
          .where(inArray(teamMembers.userId, candidateUserIds)),
        db
          .select({
            id: teams.id,
            organizationId: teams.organizationId,
            createdBy: teams.createdBy,
            rolePermissionsJson: teams.rolePermissionsJson,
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

    if (dbUsers.some((u) => u.role === "SYSTEM_ADMIN")) {
      isSystemAdmin = true;
    }

    const directTeamIds = new Set<string>();
    const directOrgIds = new Set<string>();
    for (const m of memberRows) {
      if (m.teamId) directTeamIds.add(m.teamId);
    }
    for (const p of playerRows) {
      if (p.teamId) directTeamIds.add(p.teamId);
    }
    for (const ct of createdTeamsRows) {
      if (ct.id) directTeamIds.add(ct.id);
      if (ct.organizationId) directOrgIds.add(ct.organizationId);
    }
    for (const om of orgMemberRows) {
      if (om.organizationId) directOrgIds.add(om.organizationId);
    }

    const scopedTeamConditions = [];
    if (directTeamIds.size > 0) {
      scopedTeamConditions.push(inArray(teams.id, Array.from(directTeamIds)));
    }
    if (directOrgIds.size > 0) {
      scopedTeamConditions.push(
        inArray(teams.organizationId, Array.from(directOrgIds))
      );
    }

    const relevantTeamsRows =
      scopedTeamConditions.length > 0
        ? await db
            .select({
              id: teams.id,
              organizationId: teams.organizationId,
              createdBy: teams.createdBy,
              rolePermissionsJson: teams.rolePermissionsJson,
            })
            .from(teams)
            .where(
              scopedTeamConditions.length === 1
                ? scopedTeamConditions[0]
                : or(...scopedTeamConditions)
            )
            .all()
        : createdTeamsRows;

    const mergedTeamsMap = new Map<
      string,
      {
        id: string;
        organizationId: string | null;
        createdBy: string;
        rolePermissionsJson: string | null;
      }
    >();
    for (const t of createdTeamsRows) mergedTeamsMap.set(t.id, t);
    for (const t of relevantTeamsRows) mergedTeamsMap.set(t.id, t);

    const teamOrgById = new Map<string, string | null>();
    for (const t of mergedTeamsMap.values()) {
      teamOrgById.set(t.id, t.organizationId);
      roleDefsByTeamId.set(
        t.id,
        parseTeamRoleDefinitions(t.rolePermissionsJson, null)
      );
      if (t.organizationId) {
        const list = teamsByOrgId.get(t.organizationId) || [];
        list.push(t.id);
        teamsByOrgId.set(t.organizationId, list);
      }
      if (t.createdBy && candidateSet.has(t.createdBy)) {
        activeTeamIds.add(t.id);
        grantAllTeamPermissions(t.id);
        if (t.organizationId) activeOrgIds.add(t.organizationId);
      }
    }

    const pendingOrBlockedTeams = new Set<string>();
    const rawPendingTeamIds = new Set<string>();
    const memberHandledTeamIds = new Set<string>();
    for (const m of memberRows) {
      if (!m.teamId) continue;
      const normalizedStatus = (m.status || "active").toLowerCase();
      const normalizedRole = (m.role || "parent").toLowerCase();
      if (normalizedStatus === "pending") {
        rawPendingTeamIds.add(m.teamId);
      }
      if (normalizedStatus !== "active" || normalizedRole === "pending") {
        pendingOrBlockedTeams.add(m.teamId);
        continue;
      }

      activeTeamIds.add(m.teamId);
      memberHandledTeamIds.add(m.teamId);
      const orgId = teamOrgById.get(m.teamId);
      if (orgId) activeOrgIds.add(orgId);

      const subRoles = parseSubRolesList(m.subRoles);
      const defs = roleDefsByTeamId.get(m.teamId);
      const perms = evaluateEffectiveRolePermissions(m.role, subRoles, defs);

      const existingGrant = teamRoles.get(m.teamId);
      if (!existingGrant || perms.canManageTeam) {
        teamRoles.set(m.teamId, {
          memberId: m.id,
          role: m.role,
          subRoles,
        });
      }

      applyRolePermissionsForTeam(m.teamId, perms);
    }

    for (const om of orgMemberRows) {
      const st = (om.status || "active").toLowerCase();
      if (st !== "active") continue;
      activeOrgIds.add(om.organizationId);

      const r = (om.role || "").toUpperCase();
      if (
        r === "OWNER" ||
        r === "ADMIN" ||
        r === "MANAGER" ||
        r === "IT_ADMIN"
      ) {
        const orgTeams = teamsByOrgId.get(om.organizationId) || [];
        for (const tid of orgTeams) {
          activeTeamIds.add(tid);
          grantAllTeamPermissions(tid);
        }
      }
    }

    for (const p of playerRows) {
      if (p.teamId && !pendingOrBlockedTeams.has(p.teamId)) {
        activeTeamIds.add(p.teamId);
        if (!memberHandledTeamIds.has(p.teamId)) {
          const defs = roleDefsByTeamId.get(p.teamId);
          const playerPerms = evaluateEffectiveRolePermissions(
            ROLES.PLAYER,
            [],
            defs
          );
          applyRolePermissionsForTeam(p.teamId, playerPerms);
        }
        const orgId = teamOrgById.get(p.teamId);
        if (orgId) activeOrgIds.add(orgId);
      }
    }

    for (const tid of rawPendingTeamIds) {
      if (!activeTeamIds.has(tid)) {
        pendingTeamIds.add(tid);
      }
    }
  }

  const canAccessTeam = (teamId: string | null | undefined): boolean => {
    if (!teamId || teamId === "demo-team") return false;
    return isSystemAdmin || activeTeamIds.has(teamId);
  };

  const canManageTeamId = (teamId: string | null | undefined): boolean => {
    if (!teamId || teamId === "demo-team") return false;
    return isSystemAdmin || managedTeamIds.has(teamId);
  };

  const canManageOpsForTeam = (teamId: string | null | undefined): boolean => {
    if (!teamId || teamId === "demo-team") return false;
    return (
      isSystemAdmin ||
      managedTeamIds.has(teamId) ||
      opsManageableTeamIds.has(teamId)
    );
  };

  const canEditScoreForTeam = (teamId: string | null | undefined): boolean => {
    if (!teamId || teamId === "demo-team") return false;
    return isSystemAdmin || scoreEditableTeamIds.has(teamId);
  };

  const canManagePlayersForTeam = (
    teamId: string | null | undefined
  ): boolean => {
    if (!teamId || teamId === "demo-team") return false;
    return isSystemAdmin || playerManageableTeamIds.has(teamId);
  };

  const canEditScheduleForTeam = (
    teamId: string | null | undefined
  ): boolean => {
    if (!teamId || teamId === "demo-team") return false;
    return isSystemAdmin || scheduleEditableTeamIds.has(teamId);
  };

  const canEditCarpoolForTeam = (
    teamId: string | null | undefined
  ): boolean => {
    if (!teamId || teamId === "demo-team") return false;
    return isSystemAdmin || carpoolEditableTeamIds.has(teamId);
  };

  const canMutateTeamData = (teamId: string | null | undefined): boolean => {
    if (!teamId || teamId === "demo-team") return false;
    return isSystemAdmin || mutableTeamIds.has(teamId);
  };

  const canAccessOrganization = (orgId: string | null | undefined): boolean => {
    if (!orgId) return false;
    return isSystemAdmin || activeOrgIds.has(orgId);
  };

  return {
    sessionUser,
    primaryUserId,
    primaryUserName,
    primaryUserPicture: sessionUser?.image || identity.userPicture || undefined,
    headerUserId: primaryUserId,
    headerUserName: primaryUserName,
    candidateUserIds,
    isAuthenticated: candidateUserIds.length > 0,
    isSystemAdmin,
    activeTeamIds,
    pendingTeamIds,
    activeOrgIds,
    managedTeamIds,
    opsManageableTeamIds,
    scoreEditableTeamIds,
    playerManageableTeamIds,
    scheduleEditableTeamIds,
    carpoolEditableTeamIds,
    mutableTeamIds,
    teamRoles,
    teamsByOrgId,
    getTeamRoleDefinitions: (tid: string) => roleDefsByTeamId.get(tid),
    canAccessTeam,
    canManageTeamId,
    canManageOpsForTeam,
    canEditScoreForTeam,
    canManagePlayersForTeam,
    canEditScheduleForTeam,
    canEditCarpoolForTeam,
    canMutateTeamData,
    canAccessOrganization,
  };
}

const USER_GET_ACCESS_BURST_TTL_MS = 5_000;
const USER_GET_ACCESS_BURST_MAX = 256;
const userGetAccessBurstCache = new Map<
  string,
  { expiresAtMs: number; promise: Promise<CallerTeamAccess> }
>();

export function invalidateCallerTeamAccessBurstCache(): void {
  userGetAccessBurstCache.clear();
}

export async function resolveCallerTeamAccess(
  c: Context<{ Bindings: WorkerEnv }>,
  _ignoredExtraUserIds?: Array<string | null | undefined>
): Promise<CallerTeamAccess> {
  const existing = requestAccessCache.get(c.req.raw);
  if (existing) return existing;

  const method = c.req.method.toUpperCase();
  const isReadOnlyGet = method === "GET" || method === "HEAD";
  const bypassBurstCache = c.req.header("X-iScore-Bypass-Cache") === "1";

  if (!isReadOnlyGet || bypassBurstCache) {
    if (
      bypassBurstCache ||
      shouldInvalidateGlobalAccessBurstCacheOnWrite(new URL(c.req.url).pathname)
    ) {
      userGetAccessBurstCache.clear();
    }
    const freshPromise = computeCallerTeamAccess(c);
    requestAccessCache.set(c.req.raw, freshPromise);
    return freshPromise;
  }

  const promise = (async () => {
    const identity = await resolveVerifiedRequestIdentity(c.req.raw, c.env);
    const uid = identity.userId;
    if (!uid) {
      return computeCallerTeamAccess(c);
    }

    const now = Date.now();
    const hit = userGetAccessBurstCache.get(uid);
    if (hit && hit.expiresAtMs > now) {
      return hit.promise;
    }

    if (userGetAccessBurstCache.size >= USER_GET_ACCESS_BURST_MAX) {
      for (const [k, v] of userGetAccessBurstCache) {
        if (v.expiresAtMs <= now) userGetAccessBurstCache.delete(k);
      }
      if (userGetAccessBurstCache.size >= USER_GET_ACCESS_BURST_MAX) {
        userGetAccessBurstCache.clear();
      }
    }

    const computePromise = computeCallerTeamAccess(c).catch((err) => {
      userGetAccessBurstCache.delete(uid);
      throw err;
    });
    userGetAccessBurstCache.set(uid, {
      expiresAtMs: now + USER_GET_ACCESS_BURST_TTL_MS,
      promise: computePromise,
    });
    return computePromise;
  })();

  requestAccessCache.set(c.req.raw, promise);
  return promise;
}

export async function findTeamIdForMatch(
  db: ReturnType<typeof drizzle>,
  matchId: string | null | undefined
): Promise<string | null> {
  if (!matchId || isDemoEntityId(matchId)) return null;
  const row = await db
    .select({ teamId: matches.teamId })
    .from(matches)
    .where(eq(matches.id, matchId))
    .get();
  return row?.teamId ?? null;
}

export async function findTeamIdForPlayLog(
  db: ReturnType<typeof drizzle>,
  logId: string | null | undefined
): Promise<string | null> {
  if (!logId || isDemoEntityId(logId)) return null;
  const logRow = await db
    .select({ matchId: playLogs.matchId })
    .from(playLogs)
    .where(eq(playLogs.id, logId))
    .get();
  if (!logRow?.matchId) return null;
  return findTeamIdForMatch(db, logRow.matchId);
}

export async function findTeamIdForEvent(
  db: ReturnType<typeof drizzle>,
  eventId: string | null | undefined
): Promise<string | null> {
  if (!eventId || isDemoEntityId(eventId)) return null;
  const row = await db
    .select({ teamId: events.teamId })
    .from(events)
    .where(eq(events.id, eventId))
    .get();
  return row?.teamId ?? null;
}

export async function findTeamIdForPlayer(
  db: ReturnType<typeof drizzle>,
  playerId: string | null | undefined
): Promise<string | null> {
  if (!playerId || isDemoEntityId(playerId)) return null;
  const row = await db
    .select({ teamId: players.teamId })
    .from(players)
    .where(eq(players.id, playerId))
    .get();
  return row?.teamId ?? null;
}

export async function findTeamIdForCarpool(
  db: ReturnType<typeof drizzle>,
  carpoolId: string | null | undefined
): Promise<string | null> {
  if (!carpoolId || isDemoEntityId(carpoolId)) return null;
  const row = await db
    .select({ eventId: eventCarpools.eventId })
    .from(eventCarpools)
    .where(eq(eventCarpools.id, carpoolId))
    .get();
  if (!row?.eventId) return null;
  return findTeamIdForEvent(db, row.eventId);
}

async function findTeamIdForGalleryAlbum(
  db: ReturnType<typeof drizzle>,
  albumId: string | null | undefined
): Promise<string | null> {
  if (!albumId || isDemoEntityId(albumId)) return null;
  try {
    const row = await db
      .select({ teamId: galleryAlbums.teamId })
      .from(galleryAlbums)
      .where(eq(galleryAlbums.id, albumId))
      .get();
    return row?.teamId ?? null;
  } catch {
    return null;
  }
}

async function findTeamIdForGalleryPhoto(
  db: ReturnType<typeof drizzle>,
  photoId: string | null | undefined
): Promise<string | null> {
  if (!photoId || isDemoEntityId(photoId)) return null;
  try {
    const row = await db
      .select({ teamId: galleryPhotos.teamId })
      .from(galleryPhotos)
      .where(eq(galleryPhotos.id, photoId))
      .get();
    return row?.teamId ?? null;
  } catch {
    return null;
  }
}

export async function verifyScopedRecordOwnership(
  db: ReturnType<typeof drizzle>,
  access: CallerTeamAccess,
  kind:
    | "document"
    | "faq"
    | "rule"
    | "link"
    | "related_team"
    | "relation"
    | "car"
    | "equipment",
  id: string,
  expectedTeamId?: string
): Promise<boolean> {
  if (isDemoEntityId(id)) {
    return !expectedTeamId || expectedTeamId === "demo-team";
  }

  if (kind === "relation") {
    const row = await db
      .select({ teamId: parentChildRelations.teamId })
      .from(parentChildRelations)
      .where(eq(parentChildRelations.id, id))
      .get();
    if (!row?.teamId) return false;
    if (expectedTeamId && expectedTeamId !== row.teamId) return false;
    return access.isSystemAdmin || access.canMutateTeamData(row.teamId);
  }

  if (kind === "car") {
    const row = await db
      .select({ teamId: memberCars.teamId })
      .from(memberCars)
      .where(eq(memberCars.id, id))
      .get();
    if (!row?.teamId) return false;
    if (expectedTeamId && expectedTeamId !== row.teamId) return false;
    return access.isSystemAdmin || access.canMutateTeamData(row.teamId);
  }

  if (kind === "equipment") {
    const row = await db
      .select({ teamId: teamEquipments.teamId })
      .from(teamEquipments)
      .where(eq(teamEquipments.id, id))
      .get();
    if (!row?.teamId) return false;
    if (expectedTeamId && expectedTeamId !== row.teamId) return false;
    return access.isSystemAdmin || access.canManageTeamId(row.teamId);
  }

  const table =
    kind === "document"
      ? teamDocuments
      : kind === "faq"
      ? teamFaqs
      : kind === "rule"
      ? teamRules
      : kind === "related_team"
      ? relatedTeams
      : teamLinks;

  const row = await db
    .select({
      teamId: table.teamId,
      organizationId: table.organizationId,
    })
    .from(table)
    .where(eq(table.id, id))
    .get();

  if (!row) return false;
  if (expectedTeamId === "demo-team") return false;
  if (expectedTeamId && row.teamId && expectedTeamId !== row.teamId) {
    return false;
  }
  if (access.isSystemAdmin) return true;

  const hasKindPermForTeam = (tid: string): boolean => {
    if (kind === "related_team") {
      return access.canManagePlayersForTeam(tid) || access.canManageTeamId(tid);
    }
    return access.canEditScheduleForTeam(tid) || access.canManageTeamId(tid);
  };

  if (row.teamId) {
    return access.canAccessTeam(row.teamId) && hasKindPermForTeam(row.teamId);
  }
  if (row.organizationId && access.canAccessOrganization(row.organizationId)) {
    const orgTeams = access.teamsByOrgId?.get(row.organizationId) || [];
    return orgTeams.some((tid) => hasKindPermForTeam(tid));
  }
  return false;
}

const BINARY_OR_MULTIPART_UPLOAD_PATH_RE =
  /(?:\/upload|\/photo|\/photos|\/original|\/logo|\/cover|\/scorebook\/import)$/;

/**
 * Content-Type ヘッダー偽装（`text/plain`・`application/octet-stream` 等）による検査バイパスを防ぐため、
 * マルチパートおよび実バイナリアップロード専用パス以外では `{` から始まる JSON オブジェクトを常時検査する
 */
export async function peekJsonBodyFields(
  c: Context
): Promise<Record<string, unknown> | null> {
  const method = c.req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return null;
  }
  if (parsedJsonBodyCache.has(c.req.raw)) {
    return parsedJsonBodyCache.get(c.req.raw) ?? null;
  }
  const ct = (c.req.header("content-type") || "").toLowerCase();
  const pathname = new URL(c.req.url).pathname;
  if (
    ct.includes("multipart/form-data") ||
    (BINARY_OR_MULTIPART_UPLOAD_PATH_RE.test(pathname) &&
      (ct.includes("application/octet-stream") ||
        ct.startsWith("image/") ||
        ct.startsWith("video/") ||
        ct.includes("application/pdf") ||
        ct.includes("application/zip")))
  ) {
    parsedJsonBodyCache.set(c.req.raw, null);
    return null;
  }
  const contentLength = Number(c.req.header("content-length") || "0");
  if (contentLength > 1_048_576) {
    parsedJsonBodyCache.set(c.req.raw, null);
    return null;
  }
  try {
    const rawText = await c.req.raw.clone().text();
    if (rawText.length > 1_048_576) {
      parsedJsonBodyCache.set(c.req.raw, null);
      return null;
    }
    const trimmed = rawText.trim();
    if (!trimmed.startsWith("{")) {
      parsedJsonBodyCache.set(c.req.raw, null);
      return null;
    }
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      parsedJsonBodyCache.set(c.req.raw, obj);
      return obj;
    }
  } catch {
    // ignore malformed json here; route handler will return 400
  }
  parsedJsonBodyCache.set(c.req.raw, null);
  return null;
}

function pickStringField(
  obj: Record<string, unknown> | null,
  key: string
): string {
  if (!obj) return "";
  const val = obj[key];
  return typeof val === "string" ? val.trim() : "";
}

function isTeamAlignedWithExplicit(
  ownerTeamId: string,
  explicitTeamId: string
): boolean {
  if (!explicitTeamId) return true;
  return explicitTeamId === ownerTeamId;
}

/**
 * 🛡️ LIFF API 共通チーム隔離ガードミドルウェア
 * - 個別リソースID（`matchId` / `eventId` / `playerId` / `albumId` / `photoId` / `documentId` 等）が存在する場合は、
 *   `?teamId=demo-team` や別チームIDによるすり抜けを防ぐため **必ず先にDB上の所有チームを逆引き検証** する。
 */
export function createLiffTeamIsolationMiddleware(options?: {
  publicSubpaths?: string[];
}): MiddlewareHandler<{ Bindings: WorkerEnv }> {
  const publicSet = new Set(options?.publicSubpaths || []);

  return async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method === "OPTIONS") {
      return next();
    }

    const fullPath = new URL(c.req.url).pathname;
    if (publicSet.has(fullPath)) {
      return next();
    }

    // URLパスセグメント抽出 (['api', 'liff', ...])
    const segs = fullPath.split("/").filter(Boolean);

    // ギャラリー画像メディア配信（24文字暗号学的ランダムシークレット検証付き）は <img> 直読込のため通過
    if (method === "GET" && segs[2] === "gallery" && segs[3] === "media") {
      return next();
    }

    const bodyFields = await peekJsonBodyFields(c);
    const access = await resolveCallerTeamAccess(c);
    const db = getCachedDrizzle(c.env.DB);

    // /api/liff/teams/:teamId/logo or /cover
    const pathTeamId = segs[2] === "teams" && segs[3] ? segs[3] : "";
    const queryTeamId = (c.req.query("teamId") || "").trim();
    const bodyTeamId = pickStringField(bodyFields, "teamId");
    if (
      (pathTeamId && queryTeamId && pathTeamId !== queryTeamId) ||
      (pathTeamId && bodyTeamId && pathTeamId !== bodyTeamId) ||
      (queryTeamId && bodyTeamId && queryTeamId !== bodyTeamId)
    ) {
      return c.json(
        {
          success: false,
          error: "チーム指定が一致しません",
          isForbidden: true,
        },
        403
      );
    }
    const explicitTeamId = pathTeamId || bodyTeamId || queryTeamId;

    // 1. 管理者コンソール（/api/liff/admin/*）の厳格チェック（teamId 省略バイパスも遮断）
    if (segs[2] === "admin") {
      if (method !== "GET") {
        if (!explicitTeamId) {
          return c.json(
            {
              success: false,
              error: "対象チームが指定されていません",
              isForbidden: true,
            },
            403
          );
        }
        if (
          explicitTeamId !== "demo-team" &&
          !access.canManageTeamId(explicitTeamId)
        ) {
          return c.json(
            {
              success: false,
              error: "管理者権限がありません",
              isForbidden: true,
            },
            403
          );
        }
      }
    }

    // 2. 個別リソースIDの所有チーム逆引き検証（demo-team 早期リターンより必ず先に実行！）
    const matchId =
      (c.req.query("matchId") || "").trim() ||
      pickStringField(bodyFields, "matchId");
    if (matchId && !isDemoEntityId(matchId)) {
      const ownerTeamId = await findTeamIdForMatch(db, matchId);
      if (
        !ownerTeamId ||
        !isTeamAlignedWithExplicit(ownerTeamId, explicitTeamId) ||
        !access.canAccessTeam(ownerTeamId) ||
        (method !== "GET" && !access.canMutateTeamData(ownerTeamId))
      ) {
        return c.json(
          {
            success: false,
            error: "この試合データへのアクセス権限がありません",
            isForbidden: true,
          },
          403
        );
      }
    }

    const eventId =
      (c.req.query("eventId") || "").trim() ||
      pickStringField(bodyFields, "eventId");
    if (eventId && eventId !== "__new__" && !isDemoEntityId(eventId)) {
      const ownerTeamId = await findTeamIdForEvent(db, eventId);
      if (
        !ownerTeamId ||
        !isTeamAlignedWithExplicit(ownerTeamId, explicitTeamId) ||
        !access.canAccessTeam(ownerTeamId) ||
        (method !== "GET" && !access.canMutateTeamData(ownerTeamId))
      ) {
        return c.json(
          {
            success: false,
            error: "この予定データへのアクセス権限がありません",
            isForbidden: true,
          },
          403
        );
      }
    }

    const carpoolId =
      (c.req.query("carpoolId") || "").trim() ||
      pickStringField(bodyFields, "carpoolId");
    if (carpoolId && !isDemoEntityId(carpoolId)) {
      const ownerTeamId = await findTeamIdForCarpool(db, carpoolId);
      if (
        !ownerTeamId ||
        !isTeamAlignedWithExplicit(ownerTeamId, explicitTeamId) ||
        !access.canAccessTeam(ownerTeamId) ||
        (method !== "GET" && !access.canMutateTeamData(ownerTeamId))
      ) {
        return c.json(
          {
            success: false,
            error: "この配車データへのアクセス権限がありません",
            isForbidden: true,
          },
          403
        );
      }
    }

    const pathPlayerId =
      segs[2] === "players" &&
      segs[3] &&
      segs[3] !== "growth" &&
      segs[3] !== "create"
        ? segs[3]
        : "";
    const playerId =
      pathPlayerId ||
      (c.req.query("playerId") || "").trim() ||
      pickStringField(bodyFields, "playerId");
    if (playerId && !isDemoEntityId(playerId)) {
      const ownerTeamId = await findTeamIdForPlayer(db, playerId);
      if (
        !ownerTeamId ||
        !isTeamAlignedWithExplicit(ownerTeamId, explicitTeamId) ||
        !access.canAccessTeam(ownerTeamId) ||
        (method !== "GET" && !access.canMutateTeamData(ownerTeamId))
      ) {
        return c.json(
          {
            success: false,
            error: "この選手データへのアクセス権限がありません",
            isForbidden: true,
          },
          403
        );
      }
    }

    // フォトギャラリーのアルバムID・写真ID逆引き検証
    if (segs[2] === "gallery") {
      if (segs[3] === "albums" && segs[4] && !isDemoEntityId(segs[4])) {
        const ownerTeamId = await findTeamIdForGalleryAlbum(db, segs[4]);
        if (
          !ownerTeamId ||
          !isTeamAlignedWithExplicit(ownerTeamId, explicitTeamId) ||
          !access.canAccessTeam(ownerTeamId) ||
          (method !== "GET" && !access.canMutateTeamData(ownerTeamId))
        ) {
          return c.json(
            {
              success: false,
              error: "このアルバムへのアクセス権限がありません",
              isForbidden: true,
            },
            403
          );
        }
      }
      if (
        segs[3] === "photos" &&
        segs[4] &&
        segs[4] !== "delete" &&
        !isDemoEntityId(segs[4])
      ) {
        const ownerTeamId = await findTeamIdForGalleryPhoto(db, segs[4]);
        if (
          !ownerTeamId ||
          !isTeamAlignedWithExplicit(ownerTeamId, explicitTeamId) ||
          !access.canAccessTeam(ownerTeamId) ||
          (method !== "GET" && !access.canMutateTeamData(ownerTeamId))
        ) {
          return c.json(
            {
              success: false,
              error: "この写真へのアクセス権限がありません",
              isForbidden: true,
            },
            403
          );
        }
      }
    }

    if (segs[2] === "baseball-board") {
      if (explicitTeamId === "demo-team") {
        return c.json(
          {
            success: false,
            error:
              "チーム内オンライン対戦は承認済みの所属チームに参加しているメンバー同士でご利用いただけます",
            isForbidden: true,
          },
          403
        );
      }
      if (!access.isSystemAdmin && access.activeTeamIds.size === 0) {
        return c.json(
          {
            success: false,
            error: "承認済みの所属チームがないためオンライン対戦は利用できません",
            isForbidden: true,
          },
          403
        );
      }
      if (segs[3] === "rooms" && segs[4] && segs[4] !== "join") {
        const roomRow = await db
          .select({ teamId: baseballBoardRooms.teamId })
          .from(baseballBoardRooms)
          .where(eq(baseballBoardRooms.id, segs[4]))
          .get();
        if (
          roomRow &&
          (!isTeamAlignedWithExplicit(roomRow.teamId, explicitTeamId) ||
            !access.canAccessTeam(roomRow.teamId))
        ) {
          return c.json(
            {
              success: false,
              error: "別チームの対戦ルームには参加できません",
              isForbidden: true,
            },
            403
          );
        }
      }
    }

    if (segs[2] === "special-events") {
      const specialEventNonIdSubroutes = new Set([
        "resolve-map",
        "group-rename",
      ]);
      const pathSpecialEventId =
        segs[3] && !specialEventNonIdSubroutes.has(segs[3].trim())
          ? segs[3].trim()
          : "";
      const specialEventId =
        pathSpecialEventId ||
        (c.req.query("specialEventId") || "").trim() ||
        pickStringField(bodyFields, "specialEventId");
      if (specialEventId && !isDemoEntityId(specialEventId)) {
        const specRow = await db
          .select({ teamId: teamSpecialEvents.teamId })
          .from(teamSpecialEvents)
          .where(eq(teamSpecialEvents.id, specialEventId))
          .get();
        if (
          !specRow ||
          !isTeamAlignedWithExplicit(specRow.teamId, explicitTeamId) ||
          !access.canAccessTeam(specRow.teamId) ||
          (method !== "GET" && !access.canMutateTeamData(specRow.teamId))
        ) {
          return c.json(
            {
              success: false,
              error: "この行事・アンケートへのアクセス権限がありません",
              isForbidden: true,
            },
            403
          );
        }
      }
    }

    if (segs[2] === "umpire") {
      if (segs[3] === "match-plan" && segs[4] && !isDemoEntityId(segs[4])) {
        const matchRow = await db
          .select({ teamId: matches.teamId })
          .from(matches)
          .where(eq(matches.id, segs[4]))
          .get();
        if (
          !matchRow ||
          !isTeamAlignedWithExplicit(matchRow.teamId, explicitTeamId) ||
          !access.canAccessTeam(matchRow.teamId) ||
          (method !== "GET" && !access.canMutateTeamData(matchRow.teamId))
        ) {
          return c.json(
            {
              success: false,
              error: "この試合の審判割当へのアクセス権限がありません",
              isForbidden: true,
            },
            403
          );
        }
      }
      if (segs[3] === "dispatches" && segs[4] && !isDemoEntityId(segs[4])) {
        const dispRow = await db
          .select({ teamId: umpireDispatchRecords.teamId })
          .from(umpireDispatchRecords)
          .where(eq(umpireDispatchRecords.id, segs[4]))
          .get();
        if (
          !dispRow ||
          !isTeamAlignedWithExplicit(dispRow.teamId, explicitTeamId) ||
          !access.canAccessTeam(dispRow.teamId) ||
          (method !== "GET" && !access.canMutateTeamData(dispRow.teamId))
        ) {
          return c.json(
            {
              success: false,
              error: "この審判派遣データへのアクセス権限がありません",
              isForbidden: true,
            },
            403
          );
        }
      }
    }

    if (segs[2] === "notices") {
      const noticeId =
        segs[3] && segs[3] !== "upload" ? segs[3].trim() : "";
      if (noticeId && !isDemoEntityId(noticeId)) {
        const noticeRow = await db
          .select({ teamId: teamNotices.teamId })
          .from(teamNotices)
          .where(eq(teamNotices.id, noticeId))
          .get();
        if (
          !noticeRow ||
          !isTeamAlignedWithExplicit(noticeRow.teamId, explicitTeamId) ||
          !access.canAccessTeam(noticeRow.teamId) ||
          (method !== "GET" && !access.canMutateTeamData(noticeRow.teamId))
        ) {
          return c.json(
            {
              success: false,
              error: "このお知らせへのアクセス権限がありません",
              isForbidden: true,
            },
            403
          );
        }
      }
    }

    if (segs[2] === "fees") {
      const feeEventId = segs[3] ? segs[3].trim() : "";
      if (feeEventId && !isDemoEntityId(feeEventId)) {
        const feeRow = await db
          .select({ teamId: teamFeeEvents.teamId })
          .from(teamFeeEvents)
          .where(eq(teamFeeEvents.id, feeEventId))
          .get();
        if (
          !feeRow ||
          !isTeamAlignedWithExplicit(feeRow.teamId, explicitTeamId) ||
          !access.canAccessTeam(feeRow.teamId) ||
          (method !== "GET" && !access.canMutateTeamData(feeRow.teamId))
        ) {
          return c.json(
            {
              success: false,
              error: "この集金イベントへのアクセス権限がありません",
              isForbidden: true,
            },
            403
          );
        }
      }
    }

    // 個別ID更新・削除ルート (/documents/:id, /faqs/:id, /rules/:id, /links/:id, /profile/family/:relationId, /profile/cars/:carId, /admin/mgmt/*/:id)
    if (method !== "GET") {
      if (segs[2] === "profile" && segs[3] === "family" && segs[4]) {
        const ok = await verifyScopedRecordOwnership(
          db,
          access,
          "relation",
          segs[4],
          explicitTeamId || undefined
        );
        if (!ok) {
          return c.json(
            { success: false, error: "このデータへの変更権限がありません" },
            403
          );
        }
      }

      if (segs[2] === "profile" && segs[3] === "cars" && segs[4]) {
        const ok = await verifyScopedRecordOwnership(
          db,
          access,
          "car",
          segs[4],
          explicitTeamId || undefined
        );
        if (!ok) {
          return c.json(
            { success: false, error: "この車両データへの変更権限がありません" },
            403
          );
        }
      }

      const kindMap: Record<
        string,
        "document" | "faq" | "rule" | "link" | "related_team"
      > = {
        documents: "document",
        faqs: "faq",
        rules: "rule",
        links: "link",
        "related-teams": "related_team",
      };
      const nonIdSubroutes = new Set([
        "upload",
        "bulk",
        "bulk-delete",
        "ai-discover",
        "ai-lookup",
      ]);
      const scopedKind = kindMap[segs[2] || ""];
      if (scopedKind && segs[3] && !nonIdSubroutes.has(segs[3])) {
        const ok = await verifyScopedRecordOwnership(
          db,
          access,
          scopedKind,
          segs[3],
          explicitTeamId || undefined
        );
        if (!ok) {
          return c.json({ success: false, error: "権限がありません" }, 403);
        }
      }

      if (
        segs[2] === "documents" ||
        segs[2] === "faqs" ||
        segs[2] === "rules" ||
        segs[2] === "links"
      ) {
        const hasSchedulePerm =
          explicitTeamId && explicitTeamId !== "demo-team"
            ? access.canEditScheduleForTeam(explicitTeamId) ||
              access.canManageTeamId(explicitTeamId)
            : access.isSystemAdmin ||
              access.scheduleEditableTeamIds.size > 0 ||
              access.managedTeamIds.size > 0;
        if (explicitTeamId !== "demo-team" && !hasSchedulePerm) {
          return c.json(
            {
              success: false,
              error: "予定・資料の編集権限がありません",
              isForbidden: true,
            },
            403
          );
        }
      }

      if (segs[2] === "related-teams") {
        const hasPlayerPerm =
          explicitTeamId && explicitTeamId !== "demo-team"
            ? access.canManagePlayersForTeam(explicitTeamId) ||
              access.canManageTeamId(explicitTeamId)
            : access.isSystemAdmin ||
              access.playerManageableTeamIds.size > 0 ||
              access.managedTeamIds.size > 0;
        if (explicitTeamId !== "demo-team" && !hasPlayerPerm) {
          return c.json(
            {
              success: false,
              error: "関連チームの編集権限がありません",
              isForbidden: true,
            },
            403
          );
        }
      }
    }

    // 3. 明示的に demo-team が指定されたリクエスト（かつ実リソースID混入なし確認済み）
    if (explicitTeamId === "demo-team") {
      return next();
    }

    // 4. 実チームIDが指定されている場合は所属および更新ロールを検証
    if (explicitTeamId) {
      if (!access.canAccessTeam(explicitTeamId)) {
        return c.json(
          {
            success: false,
            error: "このチームへのアクセス権限がありません",
            isForbidden: true,
          },
          403
        );
      }

      if (
        method !== "GET" &&
        !access.canMutateTeamData(explicitTeamId)
      ) {
        return c.json(
          {
            success: false,
            error: "閲覧専用メンバーのため変更操作はできません",
            isForbidden: true,
          },
          403
        );
      }

      return next();
    }

    // 5. teamId なしの書き込み操作は承認済みの変更可能メンバー所属を必須化
    if (method !== "GET") {
      if (segs[2] === "grounds" && segs[3] && isDemoEntityId(segs[3])) {
        return next();
      }
      const lacksTeamPermission = access.mutableTeamIds.size === 0;
      if (!access.isSystemAdmin && lacksTeamPermission) {
        return c.json(
          {
            success: false,
            error: "承認済みの所属チームがないため、この操作は実行できません",
            isForbidden: true,
          },
          403
        );
      }
    }

    return next();
  };
}

/**
 * 🛡️ 共通 API (`/api/matches`, `/api/events`, `/api/attendance`, `/api/carpools`, `/api/equipments`, `/api/venues`, `/api/tournaments`, `/api/teams` 等) 向けのチーム隔離ガード
 */
export function createSharedApiTeamIsolationMiddleware(): MiddlewareHandler<{
  Bindings: WorkerEnv;
}> {
  return async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method === "OPTIONS") {
      return next();
    }

    const fullPath = new URL(c.req.url).pathname;
    const segs = fullPath.split("/").filter(Boolean); // ['api', '<module>', ...]
    const mod = segs[1] || "";

    // LINE Bot Webhook や静的ファイル配信は各ハンドラ側で署名/キー検証
    if (
      fullPath.startsWith("/api/matches/webhook") ||
      (mod === "documents" && segs[2] === "files") ||
      (mod === "images" && method === "GET")
    ) {
      return next();
    }

    const bodyFields = await peekJsonBodyFields(c);
    const access = await resolveCallerTeamAccess(c);
    const db = getCachedDrizzle(c.env.DB);
    const queryTeamId = (c.req.query("teamId") || "").trim();
    const bodyTeamId = pickStringField(bodyFields, "teamId");
    if (queryTeamId && bodyTeamId && queryTeamId !== bodyTeamId) {
      return c.json({ success: false, error: "権限がありません" }, 403);
    }
    const contentLength = Number(c.req.header("content-length") || "0");
    if (
      method !== "GET" &&
      method !== "HEAD" &&
      queryTeamId === "demo-team" &&
      !BINARY_OR_MULTIPART_UPLOAD_PATH_RE.test(fullPath) &&
      contentLength > 1_048_576
    ) {
      return c.json({ success: false, error: "Payload Too Large" }, 413);
    }
    const explicitTeamId = bodyTeamId || queryTeamId;

    // 1. /api/events/:teamId/...
    if (mod === "events") {
      const pathTeamId = segs[2] || "";
      const pathEventId = segs[3] && segs[3] !== "bulk" ? segs[3] : "";
      const targetTeamId = pathTeamId || explicitTeamId;

      if (pathEventId && !isDemoEntityId(pathEventId)) {
        const ownerTeamId = await findTeamIdForEvent(db, pathEventId);
        if (
          !ownerTeamId ||
          (targetTeamId && targetTeamId !== ownerTeamId) ||
          !access.canAccessTeam(ownerTeamId)
        ) {
          return c.json({ success: false, error: "権限がありません" }, 403);
        }
      }

      if (targetTeamId === "demo-team") return next();
      if (!targetTeamId || !access.canAccessTeam(targetTeamId)) {
        return c.json({ success: false, error: "権限がありません" }, 403);
      }
      if (
        method !== "GET" &&
        !access.canEditScheduleForTeam(targetTeamId) &&
        !access.canManageTeamId(targetTeamId)
      ) {
        return c.json(
          { success: false, error: "活動予定の編集権限がありません" },
          403
        );
      }
      return next();
    }

    // 2. /api/matches/...
    if (mod === "matches") {
      // 2a. /api/matches/logs/:logId...
      if (segs[2] === "logs" && segs[3]) {
        if (isDemoEntityId(segs[3])) {
          if (explicitTeamId && explicitTeamId !== "demo-team") {
            return c.json({ success: false, error: "権限がありません" }, 403);
          }
          return next();
        }
        const ownerTeamId = await findTeamIdForPlayLog(db, segs[3]);
        if (
          !ownerTeamId ||
          !isTeamAlignedWithExplicit(ownerTeamId, explicitTeamId) ||
          !access.canAccessTeam(ownerTeamId) ||
          (method !== "GET" &&
            !access.canEditScoreForTeam(ownerTeamId) &&
            !access.canManageTeamId(ownerTeamId))
        ) {
          return c.json({ success: false, error: "権限がありません" }, 403);
        }
        return next();
      }

      // 2b. 個別 matchId 逆引き検証 (/api/matches/:id/... または body.matchId)
      const pathMatchId =
        segs[2] && segs[2] !== "create" && segs[2] !== "update-score"
          ? segs[2]
          : "";
      const targetMatchId = pathMatchId || pickStringField(bodyFields, "matchId");
      if (targetMatchId) {
        if (isDemoEntityId(targetMatchId)) {
          if (explicitTeamId && explicitTeamId !== "demo-team") {
            return c.json({ success: false, error: "権限がありません" }, 403);
          }
          return next();
        }
        const ownerTeamId = await findTeamIdForMatch(db, targetMatchId);
        if (
          !ownerTeamId ||
          !isTeamAlignedWithExplicit(ownerTeamId, explicitTeamId) ||
          !access.canAccessTeam(ownerTeamId)
        ) {
          return c.json({ success: false, error: "権限がありません" }, 403);
        }
        if (method !== "GET") {
          const isMatchRootDelete = method === "DELETE" && !segs[3];
          if (
            isMatchRootDelete &&
            !access.canManagePlayersForTeam(ownerTeamId) &&
            !access.canManageTeamId(ownerTeamId)
          ) {
            return c.json(
              { success: false, error: "試合データの削除権限がありません" },
              403
            );
          }
          if (segs[3] === "lineups") {
            if (
              !access.canEditScoreForTeam(ownerTeamId) &&
              !access.canManagePlayersForTeam(ownerTeamId) &&
              !access.canManageTeamId(ownerTeamId)
            ) {
              return c.json(
                { success: false, error: "スタメン編成の編集権限がありません" },
                403
              );
            }
          } else if (
            !access.canManagePlayersForTeam(ownerTeamId) &&
            !access.canEditScoreForTeam(ownerTeamId) &&
            !access.canEditScheduleForTeam(ownerTeamId) &&
            !access.canManageTeamId(ownerTeamId)
          ) {
            return c.json(
              { success: false, error: "試合情報の編集権限がありません" },
              403
            );
          }
        }
        return next();
      }

      // 2c. 一覧取得 / 新規作成 (?teamId= または body.teamId)
      if (explicitTeamId === "demo-team") return next();
      if (explicitTeamId) {
        if (!access.canAccessTeam(explicitTeamId)) {
          return c.json({ success: false, error: "権限がありません" }, 403);
        }
        if (
          method !== "GET" &&
          !access.canManagePlayersForTeam(explicitTeamId) &&
          !access.canEditScoreForTeam(explicitTeamId) &&
          !access.canManageTeamId(explicitTeamId)
        ) {
          return c.json(
            { success: false, error: "試合作成・編集権限がありません" },
            403
          );
        }
        return next();
      }

      return c.json({ success: false, error: "権限がありません" }, 403);
    }

    // 3. /api/attendance/...
    if (mod === "attendance") {
      const evId =
        (segs[2] && segs[2] !== "update" ? segs[2] : "") ||
        (c.req.query("eventId") || "").trim() ||
        pickStringField(bodyFields, "eventId");
      if (evId && !isDemoEntityId(evId)) {
        const ownerTeamId = await findTeamIdForEvent(db, evId);
        if (
          !ownerTeamId ||
          !isTeamAlignedWithExplicit(ownerTeamId, explicitTeamId) ||
          !access.canAccessTeam(ownerTeamId) ||
          (method !== "GET" && !access.canMutateTeamData(ownerTeamId))
        ) {
          return c.json({ success: false, error: "権限がありません" }, 403);
        }
        return next();
      }
      if (
        evId &&
        isDemoEntityId(evId) &&
        (!explicitTeamId || explicitTeamId === "demo-team")
      ) {
        return next();
      }
      if (explicitTeamId === "demo-team") return next();
      if (explicitTeamId && access.canAccessTeam(explicitTeamId)) {
        if (method !== "GET" && !access.canMutateTeamData(explicitTeamId)) {
          return c.json({ success: false, error: "権限がありません" }, 403);
        }
        return next();
      }
      return c.json({ success: false, error: "権限がありません" }, 403);
    }

    // 4. /api/carpools/...
    if (mod === "carpools") {
      if (segs[2] === "events" && segs[3]) {
        if (isDemoEntityId(segs[3])) {
          if (explicitTeamId && explicitTeamId !== "demo-team") {
            return c.json({ success: false, error: "権限がありません" }, 403);
          }
          return next();
        }
        const ownerTeamId = await findTeamIdForEvent(db, segs[3]);
        if (
          !ownerTeamId ||
          !isTeamAlignedWithExplicit(ownerTeamId, explicitTeamId) ||
          !access.canAccessTeam(ownerTeamId) ||
          (method !== "GET" &&
            !access.canEditCarpoolForTeam(ownerTeamId) &&
            !access.canManageTeamId(ownerTeamId))
        ) {
          return c.json(
            { success: false, error: "配車編成の編集権限がありません" },
            403
          );
        }
        return next();
      }
      if (segs[2] === "cars" && segs[3] && method === "DELETE") {
        const ok = await verifyScopedRecordOwnership(
          db,
          access,
          "car",
          segs[3],
          explicitTeamId || undefined
        );
        if (!ok) return c.json({ success: false, error: "権限がありません" }, 403);
        return next();
      }
      if (segs[2] === "family" && segs[3] && method === "DELETE") {
        const ok = await verifyScopedRecordOwnership(
          db,
          access,
          "relation",
          segs[3],
          explicitTeamId || undefined
        );
        if (!ok) return c.json({ success: false, error: "権限がありません" }, 403);
        return next();
      }
      if (explicitTeamId === "demo-team") return next();
      if (explicitTeamId && access.canAccessTeam(explicitTeamId)) {
        if (method !== "GET" && !access.canMutateTeamData(explicitTeamId)) {
          return c.json({ success: false, error: "権限がありません" }, 403);
        }
        return next();
      }
      return c.json({ success: false, error: "権限がありません" }, 403);
    }

    // 5. /api/equipments/...
    if (mod === "equipments") {
      if (segs[2] === "events" && segs[3]) {
        if (isDemoEntityId(segs[3])) {
          if (explicitTeamId && explicitTeamId !== "demo-team") {
            return c.json({ success: false, error: "権限がありません" }, 403);
          }
          return next();
        }
        const ownerTeamId = await findTeamIdForEvent(db, segs[3]);
        if (
          !ownerTeamId ||
          !isTeamAlignedWithExplicit(ownerTeamId, explicitTeamId) ||
          !access.canAccessTeam(ownerTeamId) ||
          (method !== "GET" && !access.canMutateTeamData(ownerTeamId))
        ) {
          return c.json({ success: false, error: "権限がありません" }, 403);
        }
        return next();
      }
      if (segs[2] && segs[2] !== "events" && method === "DELETE") {
        const ok = await verifyScopedRecordOwnership(
          db,
          access,
          "equipment",
          segs[2],
          explicitTeamId || undefined
        );
        if (!ok) return c.json({ success: false, error: "権限がありません" }, 403);
        return next();
      }
      if (explicitTeamId === "demo-team") return next();
      if (explicitTeamId && access.canAccessTeam(explicitTeamId)) {
        if (method !== "GET" && !access.canManageTeamId(explicitTeamId)) {
          return c.json({ success: false, error: "備品マスタの編集権限がありません" }, 403);
        }
        return next();
      }
      return c.json({ success: false, error: "権限がありません" }, 403);
    }

    // 6. /api/teams/...
    if (mod === "teams") {
      const second = segs[2] || "";
      if (!second || second === "join" || second === "search") {
        return next();
      }
      if (
        second === "update-line" ||
        second === "settings" ||
        second === "test-push"
      ) {
        const settingsPathTid = second === "settings" && segs[3] ? segs[3] : "";
        const targetTid = settingsPathTid || explicitTeamId;
        if (targetTid === "demo-team") return next();
        if (!targetTid || !access.canManageTeamId(targetTid)) {
          return c.json(
            { success: false, error: "管理者権限がありません" },
            403
          );
        }
        return next();
      }

      // /api/teams/:teamId/...
      if (second === "demo-team") return next();
      if (!access.canAccessTeam(second)) {
        return c.json({ success: false, error: "権限がありません" }, 403);
      }

      // /api/teams/:teamId/line-settings は LINE チャネルトークン設定を含むため管理者限定
      if (segs[3] === "line-settings" && !access.canManageTeamId(second)) {
        return c.json({ success: false, error: "管理者権限がありません" }, 403);
      }

      // /api/teams/:teamId/players の公式名簿追加・編集・削除は選手管理権限を必須化
      if (segs[3] === "players" && method !== "GET") {
        if (!access.canManagePlayersForTeam(second)) {
          return c.json(
            { success: false, error: "選手名簿の管理権限がありません" },
            403
          );
        }
        if (segs[4] && !isDemoEntityId(segs[4])) {
          const ownerTid = await findTeamIdForPlayer(db, segs[4]);
          if (ownerTid !== second) {
            return c.json({ success: false, error: "権限がありません" }, 403);
          }
        }
        return next();
      }

      // /api/teams/:teamId/lineup-templates/:id の所有チーム検証
      if (segs[3] === "lineup-templates" && method !== "GET") {
        if (
          !access.canEditScoreForTeam(second) &&
          !access.canManagePlayersForTeam(second) &&
          !access.canManageTeamId(second)
        ) {
          return c.json(
            { success: false, error: "スタメンテンプレートの編集権限がありません" },
            403
          );
        }
        if (segs[4] && !isDemoEntityId(segs[4])) {
          const tpl = await db
            .select({ teamId: lineupTemplates.teamId })
            .from(lineupTemplates)
            .where(eq(lineupTemplates.id, segs[4]))
            .get();
          if (!tpl || tpl.teamId !== second) {
            return c.json({ success: false, error: "権限がありません" }, 403);
          }
        }
        return next();
      }

      if (method !== "GET" && !access.canMutateTeamData(second)) {
        return c.json({ success: false, error: "権限がありません" }, 403);
      }

      return next();
    }

    // 7. /api/venues, /api/tournaments, /api/documents/upload, /api/images/upload
    if (
      mod === "venues" ||
      mod === "tournaments" ||
      mod === "documents" ||
      mod === "images"
    ) {
      if (!access.isSystemAdmin && access.activeTeamIds.size === 0) {
        return c.json(
          {
            success: false,
            error: "承認済みの所属チームが必要です",
          },
          403
        );
      }
      if (
        mod === "venues" &&
        method !== "GET" &&
        !access.isSystemAdmin &&
        access.playerManageableTeamIds.size === 0 &&
        access.scheduleEditableTeamIds.size === 0 &&
        access.managedTeamIds.size === 0
      ) {
        return c.json(
          {
            success: false,
            error: "球場・施設マスタの変更権限がありません",
          },
          403
        );
      }
      if (
        mod === "tournaments" &&
        method !== "GET" &&
        !access.isSystemAdmin &&
        access.playerManageableTeamIds.size === 0 &&
        access.managedTeamIds.size === 0
      ) {
        return c.json(
          {
            success: false,
            error: "大会マスタの変更には管理者・選手管理権限が必要です",
          },
          403
        );
      }
      if (
        mod === "documents" &&
        method !== "GET" &&
        !access.isSystemAdmin &&
        access.scheduleEditableTeamIds.size === 0 &&
        access.managedTeamIds.size === 0
      ) {
        return c.json(
          { success: false, error: "配布資料のアップロード権限がありません" },
          403
        );
      }
      if (
        mod === "images" &&
        method !== "GET" &&
        !access.isSystemAdmin &&
        access.mutableTeamIds.size === 0
      ) {
        return c.json({ success: false, error: "権限がありません" }, 403);
      }
      return next();
    }

    return next();
  };
}
