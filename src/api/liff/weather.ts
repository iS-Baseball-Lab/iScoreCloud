// filepath: src/api/liff/weather.ts
import { Hono } from "hono";
import { getCachedDrizzle } from "@/lib/worker-perf";
import { eq, or } from "drizzle-orm";
import * as schema from "@/db/schema";
import { ensureAllSchemasOnce } from "@/lib/db-helper";
import {
  DEFAULT_TEAM_WEATHER_AREA,
  DEMO_DEFAULT_WEATHER_AREA,
  findJmaOfficeByCode,
  getJmaForecastPathCode,
  inferJmaAreaFromTexts,
  normalizeTeamWeatherAreaSetting,
  parseJmaForecastJson,
  resolveJmaAreaSelection,
  type JmaWeatherApiResponse,
} from "@/lib/liff/jma-weather";
import { parseOrganizationProfileDetails } from "@/lib/liff/team-profile-schema";
import { parseTeamScheduleSettingsJson } from "@/api/liff/phase3-team-tools";
import { resolveCallerTeamAccess } from "@/lib/team-access";
import type { WorkerEnv } from "@/types/api";

const liffWeatherRouter = new Hono<{ Bindings: WorkerEnv }>();

const { organizations, teams, venues } = schema;

const JMA_FORECAST_BASE_URL =
  "https://www.jma.go.jp/bosai/forecast/data/forecast";
const JMA_INTERNAL_CACHE_ORIGIN = "https://jma-weather-cache.iscorecloud.internal";
const JMA_CACHE_FRESH_MS = 30 * 60 * 1000; // 30分
const JMA_CACHE_STALE_MAX_MS = 12 * 60 * 60 * 1000; // 12時間（障害時救済用）
const JMA_FETCH_TIMEOUT_MS = 5_000;

interface JmaMemoryCacheEntry {
  rawJson: unknown;
  fetchedAtMs: number;
}

interface CloudflareCacheStorage extends CacheStorage {
  readonly default?: Cache;
}

const jmaMemoryCache = new Map<string, JmaMemoryCacheEntry>();
const jmaInflightFetches = new Map<string, Promise<unknown>>();

function getEdgeDefaultCache(): Cache | null {
  if (typeof caches === "undefined") return null;
  const storage = caches as CloudflareCacheStorage;
  return storage.default ?? null;
}

function buildEdgeCacheKeyRequest(pathCode: string): Request {
  return new Request(
    `${JMA_INTERNAL_CACHE_ORIGIN}/v1/forecast/${encodeURIComponent(pathCode)}.json`,
    { method: "GET" }
  );
}

async function fetchJmaForecastRawUpstream(pathCode: string): Promise<unknown> {
  const existing = jmaInflightFetches.get(pathCode);
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), JMA_FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(
        `${JMA_FORECAST_BASE_URL}/${encodeURIComponent(pathCode)}.json`,
        {
          method: "GET",
          signal: controller.signal,
          headers: {
            Accept: "application/json",
            "User-Agent": "iScoreCloud/1.0 (+https://iscorecloud.com)",
          },
        }
      );
      if (!res.ok) {
        throw new Error(`JMA API HTTP ${res.status}`);
      }
      const data: unknown = await res.json();
      if (!Array.isArray(data) || data.length === 0) {
        throw new Error("JMA API invalid JSON structure");
      }
      return data;
    } finally {
      clearTimeout(timeoutId);
      jmaInflightFetches.delete(pathCode);
    }
  })();

  jmaInflightFetches.set(pathCode, promise);
  return promise;
}

async function loadJmaForecastRawCached(
  pathCode: string,
  executionCtx: Pick<ExecutionContext, "waitUntil"> | null
): Promise<{
  rawJson: unknown | null;
  fetchedAt: string;
  stale: boolean;
  unavailable: boolean;
}> {
  const now = Date.now();
  const memHit = jmaMemoryCache.get(pathCode);
  if (memHit && now - memHit.fetchedAtMs < JMA_CACHE_FRESH_MS) {
    return {
      rawJson: memHit.rawJson,
      fetchedAt: new Date(memHit.fetchedAtMs).toISOString(),
      stale: false,
      unavailable: false,
    };
  }

  const edgeCache = getEdgeDefaultCache();
  const edgeKeyReq = edgeCache ? buildEdgeCacheKeyRequest(pathCode) : null;
  if (edgeCache && edgeKeyReq) {
    try {
      const cachedRes = await edgeCache.match(edgeKeyReq);
      if (cachedRes) {
        const payload = (await cachedRes.json()) as {
          rawJson?: unknown;
          fetchedAtMs?: number;
        };
        if (Array.isArray(payload?.rawJson) && payload.rawJson.length > 0) {
          const fetchedAtMs =
            typeof payload.fetchedAtMs === "number" ? payload.fetchedAtMs : now;
          jmaMemoryCache.set(pathCode, {
            rawJson: payload.rawJson,
            fetchedAtMs,
          });
          return {
            rawJson: payload.rawJson,
            fetchedAt: new Date(fetchedAtMs).toISOString(),
            stale: false,
            unavailable: false,
          };
        }
      }
    } catch {
      // Edge cache 読取失敗時は上流取得へフォールバック
    }
  }

  try {
    const rawJson = await fetchJmaForecastRawUpstream(pathCode);
    const fetchedAtMs = Date.now();
    jmaMemoryCache.set(pathCode, { rawJson, fetchedAtMs });

    if (edgeCache && edgeKeyReq) {
      const cacheRes = new Response(
        JSON.stringify({ rawJson, fetchedAtMs }),
        {
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "public, max-age=1800",
          },
        }
      );
      if (executionCtx && typeof executionCtx.waitUntil === "function") {
        executionCtx.waitUntil(edgeCache.put(edgeKeyReq, cacheRes).catch(() => {}));
      } else {
        await edgeCache.put(edgeKeyReq, cacheRes).catch(() => {});
      }
    }

    return {
      rawJson,
      fetchedAt: new Date(fetchedAtMs).toISOString(),
      stale: false,
      unavailable: false,
    };
  } catch (err) {
    console.warn("[GET /api/liff/weather] JMA fetch failed:", pathCode, err);
    if (memHit && now - memHit.fetchedAtMs < JMA_CACHE_STALE_MAX_MS) {
      return {
        rawJson: memHit.rawJson,
        fetchedAt: new Date(memHit.fetchedAtMs).toISOString(),
        stale: true,
        unavailable: false,
      };
    }
    return {
      rawJson: null,
      fetchedAt: new Date(now).toISOString(),
      stale: false,
      unavailable: true,
    };
  }
}

// =========================================================
// GET /api/liff/weather?teamId=...&officeCode=...&areaCode=...
// =========================================================
liffWeatherRouter.get("/", async (c) => {
  const teamId = (c.req.query("teamId") || "").trim();
  const queryOfficeCode = (c.req.query("officeCode") || "").trim();
  const queryAreaCode = (c.req.query("areaCode") || "").trim();

  let execCtx: Pick<ExecutionContext, "waitUntil"> | null = null;
  try {
    execCtx = c.executionCtx;
  } catch {
    execCtx = null;
  }

  try {
    const isDemo = !teamId || teamId === "demo-team";
    const validQueryOffice = findJmaOfficeByCode(queryOfficeCode);

    let targetOfficeCode: string;
    let targetAreaCode: string | null | undefined;
    let source: JmaWeatherApiResponse["source"] = "default";
    let enabled = true;

    if (isDemo) {
      if (validQueryOffice) {
        targetOfficeCode = validQueryOffice.code;
        targetAreaCode = queryAreaCode || null;
        source = "preview";
      } else {
        targetOfficeCode = DEMO_DEFAULT_WEATHER_AREA.officeCode;
        targetAreaCode = DEMO_DEFAULT_WEATHER_AREA.areaCode;
        source = "default";
      }
    } else {
      await ensureAllSchemasOnce(c.env.DB);
      const access = await resolveCallerTeamAccess(c);
      if (!access.canAccessTeam(teamId)) {
        return c.json(
          { success: false, error: "アクセス権限がありません" },
          403
        );
      }

      if (validQueryOffice) {
        targetOfficeCode = validQueryOffice.code;
        targetAreaCode = queryAreaCode || null;
        source = "preview";
      } else {
        const db = getCachedDrizzle(c.env.DB);
        const teamRow = await db
          .select({
            id: teams.id,
            name: teams.name,
            homeGround: teams.homeGround,
            organizationId: teams.organizationId,
            scheduleSettings: teams.scheduleSettings,
          })
          .from(teams)
          .where(eq(teams.id, teamId))
          .get();

        if (!teamRow) {
          return c.json(
            { success: false, error: "チームが見つかりません" },
            404
          );
        }

        const parsedSettings = parseTeamScheduleSettingsJson(
          teamRow.scheduleSettings
        );
        if (parsedSettings.weatherArea) {
          enabled = parsedSettings.weatherArea.enabled;
          targetOfficeCode = parsedSettings.weatherArea.officeCode;
          targetAreaCode = parsedSettings.weatherArea.areaCode;
          source = "saved";
        } else {
          const orgId = teamRow.organizationId;
          const [orgRow, venueRows] = await Promise.all([
            orgId
              ? db
                  .select({
                    name: organizations.name,
                    profileJson: organizations.profileJson,
                  })
                  .from(organizations)
                  .where(eq(organizations.id, orgId))
                  .get()
              : Promise.resolve(undefined),
            db
              .select({
                name: venues.name,
                address: venues.address,
                category: venues.category,
              })
              .from(venues)
              .where(
                orgId
                  ? or(
                      eq(venues.teamId, teamId),
                      eq(venues.organizationId, orgId)
                    )
                  : eq(venues.teamId, teamId)
              )
              .limit(8)
              .all(),
          ]);

          const orgDetails = parseOrganizationProfileDetails(
            orgRow?.profileJson
          );
          const homeVenues = venueRows.filter((v) => v.category === "home");
          const otherVenues = venueRows.filter((v) => v.category !== "home");

          const inferred = inferJmaAreaFromTexts([
            orgDetails.activityArea,
            teamRow.homeGround,
            ...homeVenues.map((v) => v.address),
            ...homeVenues.map((v) => v.name),
            ...otherVenues.slice(0, 3).map((v) => v.address),
            orgRow?.name,
            teamRow.name,
          ]);

          if (inferred) {
            targetOfficeCode = inferred.officeCode;
            targetAreaCode = inferred.areaCode;
            source = "inferred";
          } else {
            targetOfficeCode = DEFAULT_TEAM_WEATHER_AREA.officeCode;
            targetAreaCode = DEFAULT_TEAM_WEATHER_AREA.areaCode;
            source = "default";
          }
        }
      }
    }

    const resolvedSelection = resolveJmaAreaSelection(
      targetOfficeCode,
      targetAreaCode
    );

    if (!enabled) {
      const disabledPayload: JmaWeatherApiResponse = {
        success: true,
        enabled: false,
        isDemo,
        source,
        officeCode: resolvedSelection.office.code,
        areaCode: resolvedSelection.subArea.code,
        areaLabel: resolvedSelection.areaLabel,
        publishingOffice: null,
        reportDatetime: null,
        fetchedAt: new Date().toISOString(),
        days: [],
        daysByDate: {},
      };
      return c.json(disabledPayload, 200, {
        "Cache-Control": "private, max-age=300",
      });
    }

    const pathCode = getJmaForecastPathCode(resolvedSelection.office.code);
    const cached = await loadJmaForecastRawCached(pathCode, execCtx);
    const parsed = parseJmaForecastJson(
      cached.rawJson,
      resolvedSelection.office.code,
      resolvedSelection.subArea.code
    );

    const responsePayload: JmaWeatherApiResponse = {
      success: true,
      enabled: true,
      isDemo,
      source,
      officeCode: parsed.officeCode,
      areaCode: parsed.areaCode,
      areaLabel: parsed.areaLabel,
      publishingOffice: parsed.publishingOffice,
      reportDatetime: parsed.reportDatetime,
      fetchedAt: cached.fetchedAt,
      days: parsed.days,
      daysByDate: parsed.daysByDate,
      ...(cached.stale ? { stale: true } : {}),
      ...(cached.unavailable ? { unavailable: true } : {}),
    };

    return c.json(responsePayload, 200, {
      "Cache-Control": "private, max-age=300",
    });
  } catch (err) {
    console.error("[GET /api/liff/weather] Error:", err);
    return c.json(
      { success: false, error: "天気予報の取得に失敗しました" },
      500
    );
  }
});

// =========================================================
// POST /api/liff/weather/settings
// =========================================================
liffWeatherRouter.post("/settings", async (c) => {
  try {
    const body = (await c.req.json()) as {
      teamId?: string;
      enabled?: unknown;
      officeCode?: unknown;
      areaCode?: unknown;
    };
    const teamId = (body.teamId || "").trim();
    if (!teamId) {
      return c.json({ success: false, error: "teamId が必要です" }, 400);
    }

    const normalizedWeatherArea = normalizeTeamWeatherAreaSetting({
      enabled: typeof body.enabled === "boolean" ? body.enabled : true,
      officeCode: body.officeCode,
      areaCode: body.areaCode,
    });
    if (!normalizedWeatherArea) {
      return c.json(
        { success: false, error: "有効な気象庁予報エリアを選択してください" },
        400
      );
    }

    if (teamId === "demo-team") {
      return c.json({
        success: true,
        isDemo: true,
        weatherArea: normalizedWeatherArea,
      });
    }

    await ensureAllSchemasOnce(c.env.DB);
    const access = await resolveCallerTeamAccess(c);
    if (
      !access.isAuthenticated ||
      (!access.canManageOpsForTeam(teamId) && !access.canManageTeamId(teamId))
    ) {
      return c.json(
        { success: false, error: "天気予報エリア設定を変更する権限がありません" },
        403
      );
    }

    const db = getCachedDrizzle(c.env.DB);
    const existingRow = await db
      .select({ scheduleSettings: teams.scheduleSettings })
      .from(teams)
      .where(eq(teams.id, teamId))
      .get();

    if (!existingRow) {
      return c.json({ success: false, error: "チームが見つかりません" }, 404);
    }

    const parsedSettings = parseTeamScheduleSettingsJson(
      existingRow.scheduleSettings
    );
    parsedSettings.weatherArea = normalizedWeatherArea;

    await db
      .update(teams)
      .set({ scheduleSettings: JSON.stringify(parsedSettings) })
      .where(eq(teams.id, teamId));

    return c.json({
      success: true,
      isDemo: false,
      weatherArea: normalizedWeatherArea,
    });
  } catch (err) {
    console.error("[POST /api/liff/weather/settings] Error:", err);
    return c.json(
      { success: false, error: "天気予報エリア設定の保存に失敗しました" },
      500
    );
  }
});

export default liffWeatherRouter;
