// filepath: src/lib/liff/use-team-weather.ts
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  LIFF_CACHE_INVALIDATED_EVENT,
  fetchLiffJsonSWR,
  peekLiffApiCache,
} from "@/lib/liff/api-cache";
import {
  DEMO_DEFAULT_WEATHER_AREA,
  normalizeTeamWeatherAreaSetting,
  resolveJmaAreaSelection,
  type JmaWeatherApiResponse,
  type TeamWeatherAreaSetting,
} from "@/lib/liff/jma-weather";

const DEMO_WEATHER_STORAGE_KEY = "iscore:demo:weather-area";
export const TEAM_WEATHER_SETTINGS_CHANGED_EVENT =
  "iscore:team-weather-settings-changed";
const WEATHER_CLIENT_FRESH_MS = 10 * 60_000;

export function loadDemoWeatherAreaSetting(): TeamWeatherAreaSetting {
  if (typeof window === "undefined") {
    return { ...DEMO_DEFAULT_WEATHER_AREA };
  }
  try {
    const raw = localStorage.getItem(DEMO_WEATHER_STORAGE_KEY);
    if (!raw) return { ...DEMO_DEFAULT_WEATHER_AREA };
    const parsed: unknown = JSON.parse(raw);
    const normalized = normalizeTeamWeatherAreaSetting(parsed);
    return normalized || { ...DEMO_DEFAULT_WEATHER_AREA };
  } catch {
    return { ...DEMO_DEFAULT_WEATHER_AREA };
  }
}

export function saveDemoWeatherAreaSetting(
  setting: TeamWeatherAreaSetting
): void {
  if (typeof window === "undefined") return;
  try {
    const normalized =
      normalizeTeamWeatherAreaSetting(setting) || DEMO_DEFAULT_WEATHER_AREA;
    localStorage.setItem(DEMO_WEATHER_STORAGE_KEY, JSON.stringify(normalized));
    window.dispatchEvent(new CustomEvent(TEAM_WEATHER_SETTINGS_CHANGED_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

export function buildTeamWeatherUrl(
  teamId: string,
  override?: { officeCode?: string; areaCode?: string | null } | null
): string {
  const safeTeamId = (teamId || "").trim() || "demo-team";
  const params = new URLSearchParams({ teamId: safeTeamId });

  if (override?.officeCode) {
    params.set("officeCode", override.officeCode.trim());
    if (override.areaCode) {
      params.set("areaCode", override.areaCode.trim());
    }
  } else if (safeTeamId === "demo-team") {
    const demoPref = loadDemoWeatherAreaSetting();
    if (
      demoPref.officeCode !== DEMO_DEFAULT_WEATHER_AREA.officeCode ||
      (demoPref.areaCode || "") !== (DEMO_DEFAULT_WEATHER_AREA.areaCode || "")
    ) {
      params.set("officeCode", demoPref.officeCode);
      if (demoPref.areaCode) {
        params.set("areaCode", demoPref.areaCode);
      }
    }
  }

  return `/api/liff/weather?${params.toString()}`;
}

function buildDisabledDemoWeatherResponse(
  setting: TeamWeatherAreaSetting
): JmaWeatherApiResponse {
  const resolved = resolveJmaAreaSelection(setting.officeCode, setting.areaCode);
  return {
    success: true,
    enabled: false,
    isDemo: true,
    source: "saved",
    officeCode: resolved.office.code,
    areaCode: resolved.subArea.code,
    areaLabel: resolved.areaLabel,
    publishingOffice: null,
    reportDatetime: null,
    fetchedAt: new Date().toISOString(),
    days: [],
    daysByDate: {},
  };
}

export function useTeamWeather(
  teamId?: string | null,
  options?: { isDemo?: boolean; isLoadingTeam?: boolean }
): {
  weather: JmaWeatherApiResponse | null;
  isLoading: boolean;
  refresh: () => void;
} {
  const isWaitingForTeam = Boolean(options?.isLoadingTeam && !teamId);

  const effectiveTeamId = useMemo(() => {
    if (isWaitingForTeam) return "";
    const trimmed = (teamId || "").trim();
    if (trimmed) return trimmed;
    if (options?.isDemo) return "demo-team";
    if (typeof window !== "undefined") {
      return (localStorage.getItem("iscore_selectedTeamId") || "").trim() || "demo-team";
    }
    return "demo-team";
  }, [isWaitingForTeam, options?.isDemo, teamId]);

  const [revision, setRevision] = useState(0);
  const [forceToken, setForceToken] = useState(0);

  const demoSetting = useMemo(() => {
    void revision;
    return effectiveTeamId === "demo-team" ? loadDemoWeatherAreaSetting() : null;
  }, [effectiveTeamId, revision]);

  const requestUrl = useMemo(() => {
    if (!effectiveTeamId) return "";
    if (demoSetting && !demoSetting.enabled) return "";
    return buildTeamWeatherUrl(effectiveTeamId);
  }, [demoSetting, effectiveTeamId]);

  const [weather, setWeather] = useState<JmaWeatherApiResponse | null>(() => {
    if (!effectiveTeamId) return null;
    if (demoSetting && !demoSetting.enabled) {
      return buildDisabledDemoWeatherResponse(demoSetting);
    }
    if (!requestUrl || typeof window === "undefined") return null;
    const hit = peekLiffApiCache<JmaWeatherApiResponse>(requestUrl);
    return hit && hit.success ? hit : null;
  });

  const [isLoading, setIsLoading] = useState(false);

  const refresh = useCallback(() => {
    setForceToken((prev) => prev + 1);
    setRevision((prev) => prev + 1);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleInvalidated = () => {
      setRevision((prev) => prev + 1);
    };
    const handleWeatherChanged = () => {
      setForceToken((prev) => prev + 1);
      setRevision((prev) => prev + 1);
    };
    window.addEventListener(LIFF_CACHE_INVALIDATED_EVENT, handleInvalidated);
    window.addEventListener(
      TEAM_WEATHER_SETTINGS_CHANGED_EVENT,
      handleWeatherChanged
    );
    return () => {
      window.removeEventListener(
        LIFF_CACHE_INVALIDATED_EVENT,
        handleInvalidated
      );
      window.removeEventListener(
        TEAM_WEATHER_SETTINGS_CHANGED_EVENT,
        handleWeatherChanged
      );
    };
  }, []);

  useEffect(() => {
    if (!effectiveTeamId) return;

    if (demoSetting && !demoSetting.enabled) {
      setWeather(buildDisabledDemoWeatherResponse(demoSetting));
      setIsLoading(false);
      return;
    }

    if (!requestUrl) return;

    let cancelled = false;
    const shouldForce = forceToken > 0;
    const cached = !shouldForce
      ? peekLiffApiCache<JmaWeatherApiResponse>(requestUrl)
      : null;
    if (cached && cached.success) {
      setWeather(cached);
    } else if (!weather) {
      setIsLoading(true);
    }

    void fetchLiffJsonSWR<JmaWeatherApiResponse>(requestUrl, {
      freshMs: WEATHER_CLIENT_FRESH_MS,
      forceRefresh: shouldForce,
      onRevalidate: (fresh) => {
        if (!cancelled && fresh && fresh.success) {
          setWeather(fresh);
          setIsLoading(false);
        }
      },
    })
      .then((data) => {
        if (!cancelled && data && data.success) {
          setWeather(data);
        }
      })
      .catch(() => {
        // 気象情報取得失敗時はUIを壊さず静かにフォールバック
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoSetting, effectiveTeamId, forceToken, requestUrl, revision]);

  return { weather, isLoading, refresh };
}
