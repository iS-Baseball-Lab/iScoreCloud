// filepath: src/components/liff/WeatherSettingsSection.tsx
"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { CloudSun, Loader2, MapPin, Save } from "lucide-react";
import { toast } from "sonner";
import { LiffSelect, type LiffSelectOption } from "@/components/liff/LiffSelect";
import { WeatherConditionIcon } from "@/components/liff/WeatherBadge";
import {
  invalidateLiffApiCache,
  peekLiffApiCache,
} from "@/lib/liff/api-cache";
import {
  DEMO_DEFAULT_WEATHER_AREA,
  JMA_WEATHER_OFFICES,
  findJmaOfficeByCode,
  resolveJmaAreaSelection,
  type JmaDailyWeatherItem,
  type JmaWeatherApiResponse,
} from "@/lib/liff/jma-weather";
import {
  TEAM_WEATHER_SETTINGS_CHANGED_EVENT,
  buildTeamWeatherUrl,
  loadDemoWeatherAreaSetting,
  saveDemoWeatherAreaSetting,
} from "@/lib/liff/use-team-weather";
import { cn } from "@/lib/utils";

const WEEKDAYS_JA = ["日", "月", "火", "水", "木", "金", "土"] as const;

function formatMiniPreviewDate(dateStr: string): {
  label: string;
  weekday: string;
  isSun: boolean;
  isSat: boolean;
} {
  const [yStr, mStr, dStr] = dateStr.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const dt = new Date(y, m - 1, d);
  const dow = Number.isNaN(dt.getTime()) ? -1 : dt.getDay();
  return {
    label: `${m}/${d}`,
    weekday: dow >= 0 ? WEEKDAYS_JA[dow] : "",
    isSun: dow === 0,
    isSat: dow === 6,
  };
}

export interface WeatherSettingsSectionProps {
  teamId: string;
  isDemoTeam: boolean;
  canManageWeather: boolean;
}

export function WeatherSettingsSection({
  teamId,
  isDemoTeam,
  canManageWeather,
}: WeatherSettingsSectionProps) {
  const safeTeamId = teamId || "demo-team";
  const baseUrl = useMemo(() => buildTeamWeatherUrl(safeTeamId), [safeTeamId]);
  const initialCached = useMemo(() => {
    if (typeof window === "undefined") return null;
    return peekLiffApiCache<JmaWeatherApiResponse>(baseUrl);
  }, [baseUrl]);

  const [enabled, setEnabled] = useState<boolean>(() => {
    if (isDemoTeam && typeof window !== "undefined") {
      return loadDemoWeatherAreaSetting().enabled;
    }
    return initialCached?.enabled ?? true;
  });

  const [officeCode, setOfficeCode] = useState<string>(() => {
    if (isDemoTeam && typeof window !== "undefined") {
      return loadDemoWeatherAreaSetting().officeCode;
    }
    return (
      initialCached?.officeCode ||
      (isDemoTeam ? DEMO_DEFAULT_WEATHER_AREA.officeCode : "130000")
    );
  });

  const [areaCode, setAreaCode] = useState<string>(() => {
    if (isDemoTeam && typeof window !== "undefined") {
      return (
        loadDemoWeatherAreaSetting().areaCode ||
        DEMO_DEFAULT_WEATHER_AREA.areaCode ||
        "140010"
      );
    }
    return (
      initialCached?.areaCode ||
      (isDemoTeam ? DEMO_DEFAULT_WEATHER_AREA.areaCode || "140010" : "130010")
    );
  });

  const [sourceState, setSourceState] = useState<
    JmaWeatherApiResponse["source"]
  >(initialCached?.source || "default");
  const [previewDays, setPreviewDays] = useState<JmaDailyWeatherItem[]>(
    initialCached?.days || []
  );
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const selectedSelection = useMemo(
    () => resolveJmaAreaSelection(officeCode, areaCode),
    [officeCode, areaCode]
  );

  const officeOptions = useMemo<LiffSelectOption[]>(
    () =>
      JMA_WEATHER_OFFICES.map((office) => ({
        value: office.code,
        label: office.name,
        group: office.region,
        keywords: `${office.region} ${office.name} ${office.keywords || ""} ${office.class10s
          .map((s) => s.name)
          .join(" ")}`,
      })),
    []
  );

  const subAreaOptions = useMemo<LiffSelectOption[]>(
    () =>
      selectedSelection.office.class10s.map((sub) => ({
        value: sub.code,
        label: sub.name,
      })),
    [selectedSelection.office.class10s]
  );

  const fetchPreview = useCallback(
    async (nextOfficeCode: string, nextAreaCode: string) => {
      setIsLoadingPreview(true);
      try {
        const previewUrl = buildTeamWeatherUrl(safeTeamId, {
          officeCode: nextOfficeCode,
          areaCode: nextAreaCode,
        });
        const res = await fetch(previewUrl);
        if (!res.ok) return;
        const json = (await res.json()) as JmaWeatherApiResponse;
        if (json.success && Array.isArray(json.days)) {
          setPreviewDays(json.days);
        }
      } catch {
        // プレビュー取得失敗時は既存表示を維持
      } finally {
        setIsLoadingPreview(false);
      }
    },
    [safeTeamId]
  );

  useEffect(() => {
    let cancelled = false;
    const loadInitial = async () => {
      if (isDemoTeam) {
        const demoPref = loadDemoWeatherAreaSetting();
        setEnabled(demoPref.enabled);
        setOfficeCode(demoPref.officeCode);
        setAreaCode(
          demoPref.areaCode ||
            resolveJmaAreaSelection(demoPref.officeCode).subArea.code
        );
        setSourceState("saved");
        setIsLoadingPreview(true);
        try {
          const url = buildTeamWeatherUrl("demo-team", {
            officeCode: demoPref.officeCode,
            areaCode: demoPref.areaCode,
          });
          const res = await fetch(url);
          if (!res.ok) return;
          const json = (await res.json()) as JmaWeatherApiResponse;
          if (!cancelled && json.success) {
            setPreviewDays(json.days || []);
          }
        } catch {
          // ignore
        } finally {
          if (!cancelled) setIsLoadingPreview(false);
        }
        return;
      }

      setIsLoadingPreview(true);
      try {
        const res = await fetch(buildTeamWeatherUrl(safeTeamId));
        if (!res.ok) return;
        const json = (await res.json()) as JmaWeatherApiResponse;
        if (!cancelled && json.success) {
          setEnabled(json.enabled);
          setOfficeCode(json.officeCode);
          setAreaCode(json.areaCode);
          setSourceState(json.source);
          if (json.enabled) {
            setPreviewDays(json.days || []);
          } else {
            // OFF保存済みの場合は選択中地域のプレビューも確認できるよう取得
            const prevUrl = buildTeamWeatherUrl(safeTeamId, {
              officeCode: json.officeCode,
              areaCode: json.areaCode,
            });
            const prevRes = await fetch(prevUrl);
            if (prevRes.ok) {
              const prevJson = (await prevRes.json()) as JmaWeatherApiResponse;
              if (!cancelled && prevJson.success) {
                setPreviewDays(prevJson.days || []);
              }
            }
          }
        }
      } catch {
        // ignore
      } finally {
        if (!cancelled) setIsLoadingPreview(false);
      }
    };

    void loadInitial();
    return () => {
      cancelled = true;
    };
  }, [isDemoTeam, safeTeamId]);

  const handleOfficeChange = (nextOfficeCode: string) => {
    const office = findJmaOfficeByCode(nextOfficeCode);
    if (!office) return;
    const nextSubAreaCode = office.class10s[0]?.code || office.code;
    setOfficeCode(office.code);
    setAreaCode(nextSubAreaCode);
    void fetchPreview(office.code, nextSubAreaCode);
  };

  const handleSubAreaChange = (nextAreaCode: string) => {
    setAreaCode(nextAreaCode);
    void fetchPreview(selectedSelection.office.code, nextAreaCode);
  };

  const handleSave = async () => {
    if (!canManageWeather) return;
    setIsSaving(true);
    try {
      const payload = {
        teamId: safeTeamId,
        enabled,
        officeCode: selectedSelection.office.code,
        areaCode: selectedSelection.subArea.code,
      };

      const res = await fetch("/api/liff/weather/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        success: boolean;
        error?: string;
      };
      if (!res.ok || !json.success) {
        throw new Error(json.error || "天気予報エリア設定の保存に失敗しました");
      }

      if (isDemoTeam) {
        saveDemoWeatherAreaSetting({
          enabled: payload.enabled,
          officeCode: payload.officeCode,
          areaCode: payload.areaCode,
        });
      }

      setSourceState("saved");
      invalidateLiffApiCache("/api/liff/weather", { clearLastKnownGood: true });
      invalidateLiffApiCache("/api/liff/team-schedule-settings");
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent(TEAM_WEATHER_SETTINGS_CHANGED_EVENT)
        );
      }
      toast.success("天気予報エリア設定を保存しました");
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "天気予報エリア設定の保存に失敗しました"
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section
      id="weather-settings"
      className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden"
    >
      {/* A-3 上帯ダークキャップ */}
      <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-teal-500 px-4 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-7 h-7 rounded-xl bg-teal-500/20 text-teal-300 border border-teal-400/30 flex items-center justify-center shrink-0">
            <CloudSun className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-black text-white truncate">
              天気予報エリア設定
            </h2>
            <p className="text-[10px] font-bold text-slate-300 truncate">
              カレンダー・活動予定に表示する気象庁予報エリア
            </p>
          </div>
        </div>
        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-slate-800 text-teal-300 border border-slate-700 shrink-0">
          {canManageWeather ? "チーム共通" : "閲覧専用"}
        </span>
      </div>

      <div className="p-4 space-y-4">
        {/* 1. ON/OFF トグル */}
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="text-xs font-black text-foreground flex items-center gap-1.5">
              <CloudSun className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
              <span>天気予報を表示する</span>
            </div>
            <p className="text-[10.5px] font-bold text-muted-foreground leading-snug">
              ホーム・予定カレンダーの日付マスと活動予定カードに天気を表示します
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            disabled={!canManageWeather || isSaving}
            onClick={() => setEnabled((prev) => !prev)}
            className={cn(
              "inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-transparent p-0.5 transition-colors disabled:opacity-60 disabled:cursor-not-allowed",
              canManageWeather && "cursor-pointer",
              enabled ? "bg-teal-600" : "bg-muted border-border"
            )}
          >
            <div
              className={cn(
                "h-5 w-5 rounded-full bg-white transition-transform",
                enabled ? "translate-x-5 shadow-xs" : "translate-x-0"
              )}
            />
          </button>
        </div>

        {/* 2. 都道府県・予報区 ＆ 細分区域セレクト */}
        <div className="p-3 rounded-2xl bg-muted/35 border border-border space-y-3">
          <div className="space-y-1.5">
            <label className="text-[11px] font-black text-foreground flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
              <span>都道府県・予報区</span>
            </label>
            <LiffSelect
              value={selectedSelection.office.code}
              onChange={handleOfficeChange}
              options={officeOptions}
              title="都道府県・予報区を選択"
              subtitle="地域名や主要都市名で検索できます"
              accent="teal"
              size="sm"
              searchable={true}
              searchPlaceholder="都道府県・都市名で検索（例: 川崎、札幌）"
              disabled={!canManageWeather || isSaving}
              className="w-full"
            />
          </div>

          {selectedSelection.office.class10s.length > 1 && (
            <div className="space-y-1.5">
              <label className="text-[11px] font-black text-foreground block">
                細分区域（エリア）
              </label>
              <LiffSelect
                value={selectedSelection.subArea.code}
                onChange={handleSubAreaChange}
                options={subAreaOptions}
                title="細分区域を選択"
                accent="teal"
                size="sm"
                searchable={false}
                disabled={!canManageWeather || isSaving}
                className="w-full"
              />
            </div>
          )}

          {/* 3. 選択エリアの週間天気プレビュー（今日〜最大7日） */}
          <div className="pt-1 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-black text-foreground">
                週間天気プレビュー（{selectedSelection.areaLabel}）
              </span>
              {isLoadingPreview && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-muted-foreground">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>読込中</span>
                </span>
              )}
            </div>

            {previewDays.length > 0 ? (
              <div className="flex items-stretch gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                {previewDays.slice(0, 7).map((day) => {
                  const dt = formatMiniPreviewDate(day.dateStr);
                  return (
                    <div
                      key={day.dateStr}
                      className={cn(
                        "min-w-[68px] shrink-0 rounded-xl border p-2 text-center space-y-1 bg-card",
                        day.isRainWarning
                          ? "border-sky-500/40 bg-sky-500/8"
                          : "border-border"
                      )}
                    >
                      <div className="text-[10px] font-black leading-none tabular-nums">
                        <span
                          className={cn(
                            dt.isSun
                              ? "text-rose-600 dark:text-rose-400"
                              : dt.isSat
                              ? "text-blue-600 dark:text-blue-400"
                              : "text-foreground"
                          )}
                        >
                          {dt.label}({dt.weekday})
                        </span>
                      </div>
                      <div className="flex justify-center py-0.5">
                        <WeatherConditionIcon
                          category={day.category}
                          className="w-4 h-4"
                        />
                      </div>
                      <div className="text-[9.5px] font-black text-foreground truncate">
                        {day.shortLabel}
                      </div>
                      <div className="text-[9.5px] font-bold tabular-nums leading-none">
                        {day.tempMax !== null || day.tempMin !== null ? (
                          <>
                            <span className="text-rose-600 dark:text-rose-400">
                              {day.tempMax !== null ? `${day.tempMax}°` : "—"}
                            </span>
                            <span className="text-muted-foreground mx-0.5">/</span>
                            <span className="text-sky-700 dark:text-sky-300">
                              {day.tempMin !== null ? `${day.tempMin}°` : "—"}
                            </span>
                          </>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </div>
                      <div
                        className={cn(
                          "text-[9px] font-bold tabular-nums leading-none",
                          day.pop !== null && day.pop >= 50
                            ? "text-blue-700 dark:text-blue-300 font-black"
                            : "text-muted-foreground"
                        )}
                      >
                        {day.pop !== null ? `☔${day.pop}%` : "☔—"}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="px-3 py-2 rounded-xl border border-dashed border-border bg-card text-[10.5px] font-bold text-muted-foreground">
                {isLoadingPreview
                  ? "気象庁の天気予報を取得しています..."
                  : "現在この地域の予報プレビューを取得できませんでした"}
              </div>
            )}
          </div>
        </div>

        {(sourceState === "inferred" || sourceState === "default") && (
          <p className="text-[10.5px] font-bold text-amber-700 dark:text-amber-300 leading-relaxed">
            ※ 現在は
            {sourceState === "inferred"
              ? "チーム情報（活動エリア・グラウンド等）から自動判定された地域"
              : "初期エリア（東京地方）"}
            を表示中です。保存すると全メンバー共通で固定されます。
          </p>
        )}

        {canManageWeather ? (
          <div className="flex justify-end">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black shadow-2xs active:scale-95 transition-all cursor-pointer disabled:opacity-50"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>保存中...</span>
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5 shrink-0" />
                  <span>天気エリアを保存</span>
                </>
              )}
            </button>
          </div>
        ) : (
          <p className="text-[10.5px] font-bold text-muted-foreground">
            ※ 閲覧専用メンバーのため、天気予報エリア設定の変更は行えません
          </p>
        )}

        <p className="text-[10px] font-bold text-muted-foreground leading-relaxed">
          ※ 気象庁の公開天気予報データ（政府標準利用規約準拠）を利用しています（無償・今日〜最大7日先まで表示）
        </p>
      </div>
    </section>
  );
}
