// filepath: src/components/liff/WeatherBadge.tsx
"use client";

import React from "react";
import Link from "next/link";
import {
  Cloud,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Sun,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type {
  JmaDailyWeatherItem,
  JmaWeatherApiResponse,
  JmaWeatherCategory,
} from "@/lib/liff/jma-weather";

export interface WeatherConditionIconProps {
  category: JmaWeatherCategory;
  onPrimary?: boolean;
  className?: string;
}

export function WeatherConditionIcon({
  category,
  onPrimary = false,
  className,
}: WeatherConditionIconProps) {
  const colorClass = onPrimary
    ? category === "sunny" || category === "partly_cloudy"
      ? "text-amber-200"
      : category === "rain" || category === "thunder" || category === "snow"
      ? "text-sky-100"
      : "text-primary-foreground"
    : category === "sunny"
    ? "text-amber-500"
    : category === "partly_cloudy"
    ? "text-amber-600 dark:text-amber-400"
    : category === "cloudy"
    ? "text-slate-500 dark:text-slate-400"
    : category === "rain"
    ? "text-blue-600 dark:text-blue-400"
    : category === "thunder"
    ? "text-indigo-600 dark:text-indigo-400"
    : "text-cyan-600 dark:text-cyan-300";

  const iconProps = {
    className: cn("shrink-0", colorClass, className),
    "aria-hidden": true as const,
  };

  switch (category) {
    case "sunny":
      return <Sun {...iconProps} />;
    case "partly_cloudy":
      return <CloudSun {...iconProps} />;
    case "rain":
      return <CloudRain {...iconProps} />;
    case "thunder":
      return <CloudLightning {...iconProps} />;
    case "snow":
      return <CloudSnow {...iconProps} />;
    default:
      return <Cloud {...iconProps} />;
  }
}

export function formatWeatherTooltip(
  forecast: JmaDailyWeatherItem,
  areaLabel?: string | null
): string {
  const parts: string[] = [forecast.label];
  if (forecast.tempMax !== null && forecast.tempMin !== null) {
    parts.push(`最高${forecast.tempMax}℃/最低${forecast.tempMin}℃`);
  } else if (forecast.tempMax !== null) {
    parts.push(`最高${forecast.tempMax}℃`);
  } else if (forecast.tempMin !== null) {
    parts.push(`最低${forecast.tempMin}℃`);
  }
  if (forecast.pop !== null) {
    parts.push(`降水確率${forecast.pop}%`);
  }
  if (areaLabel) {
    return `${parts.join(" ")}（${areaLabel}・出典: 気象庁）`;
  }
  return parts.join(" ");
}

export interface CalendarDayWeatherBadgeProps {
  forecast: JmaDailyWeatherItem;
  isSelected?: boolean;
  isCurrentMonth?: boolean;
}

export function CalendarDayWeatherBadge({
  forecast,
  isSelected = false,
  isCurrentMonth = true,
}: CalendarDayWeatherBadgeProps) {
  const showPop = forecast.isRainWarning && forecast.pop !== null;
  const numericText = showPop
    ? `${forecast.pop}%`
    : forecast.tempMax !== null
    ? `${forecast.tempMax}°`
    : null;

  return (
    <span
      className={cn(
        "inline-flex items-center justify-center gap-0.5 leading-none pointer-events-none",
        !isCurrentMonth && !isSelected && "opacity-55"
      )}
    >
      <WeatherConditionIcon
        category={forecast.category}
        onPrimary={isSelected}
        className="w-3 h-3"
      />
      {numericText && (
        <span
          className={cn(
            "text-[8.5px] font-black leading-none tabular-nums",
            isSelected
              ? showPop
                ? "text-sky-100"
                : "text-primary-foreground/90"
              : showPop
              ? "text-blue-600 dark:text-blue-300"
              : "text-muted-foreground"
          )}
        >
          {numericText}
        </span>
      )}
    </span>
  );
}

export interface CalendarWeatherFooterBarProps {
  weather: JmaWeatherApiResponse | null;
  canManageWeather?: boolean;
  settingsHref?: string;
}

export function CalendarWeatherFooterBar({
  weather,
  canManageWeather = false,
  settingsHref = "/liff/settings/team#weather-settings",
}: CalendarWeatherFooterBarProps) {
  if (!weather || !weather.enabled || weather.days.length === 0) {
    return null;
  }

  return (
    <div className="px-3 py-1.5 bg-muted/45 border-t border-border flex items-center justify-between gap-2 text-[10px] font-bold text-muted-foreground">
      <div className="flex items-center gap-1.5 min-w-0">
        <CloudSun className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
        <span className="truncate">
          天気:{" "}
          <strong className="font-black text-foreground">
            {weather.areaLabel}
          </strong>
          <span className="ml-1 text-[9.5px] text-muted-foreground">
            （出典: 気象庁・7日間）
          </span>
        </span>
      </div>

      {canManageWeather && (
        <Link
          href={settingsHref}
          className="text-[10px] font-black text-primary hover:underline shrink-0 whitespace-nowrap"
        >
          地域設定 ›
        </Link>
      )}
    </div>
  );
}

export interface ActivityCardWeatherStripProps {
  forecast: JmaDailyWeatherItem;
  areaLabel?: string | null;
  variant: "pill" | "card-bar";
  className?: string;
}

export function ActivityCardWeatherStrip({
  forecast,
  areaLabel,
  variant,
  className,
}: ActivityCardWeatherStripProps) {
  const hasBothTemps = forecast.tempMax !== null && forecast.tempMin !== null;
  const hasAmPmPop = forecast.popAm !== null && forecast.popPm !== null;
  const hasEitherAmPmPop =
    forecast.popAm !== null || forecast.popPm !== null;
  const isHighPop = forecast.pop !== null && forecast.pop >= 50;

  if (variant === "pill") {
    return (
      <div
        className={cn(
          "inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 px-2 py-1 rounded-lg border text-[10.5px] font-black leading-tight",
          forecast.isRainWarning
            ? "bg-sky-500/10 border-sky-500/35 text-sky-900 dark:text-sky-200"
            : "bg-muted/45 border-border text-foreground",
          className
        )}
      >
        <span className="inline-flex items-center gap-1">
          <WeatherConditionIcon
            category={forecast.category}
            className="w-3.5 h-3.5"
          />
          <span>{forecast.label}</span>
        </span>

        {hasBothTemps ? (
          <span className="tabular-nums">
            <span className="text-rose-600 dark:text-rose-400">
              {forecast.tempMax}°
            </span>
            <span className="text-muted-foreground mx-0.5">/</span>
            <span className="text-sky-700 dark:text-sky-300">
              {forecast.tempMin}°
            </span>
          </span>
        ) : forecast.tempMax !== null ? (
          <span className="tabular-nums text-rose-600 dark:text-rose-400">
            最高{forecast.tempMax}°
          </span>
        ) : forecast.tempMin !== null ? (
          <span className="tabular-nums text-sky-700 dark:text-sky-300">
            最低{forecast.tempMin}°
          </span>
        ) : null}

        {hasAmPmPop ? (
          <span
            className={cn(
              "tabular-nums",
              isHighPop
                ? "text-blue-700 dark:text-blue-300"
                : "text-muted-foreground"
            )}
          >
            ☔午前{forecast.popAm}%/午後{forecast.popPm}%
          </span>
        ) : forecast.pop !== null ? (
          <span
            className={cn(
              "tabular-nums",
              isHighPop
                ? "text-blue-700 dark:text-blue-300"
                : "text-muted-foreground"
            )}
          >
            ☔{forecast.pop}%
          </span>
        ) : null}
      </div>
    );
  }

  // variant === "card-bar"
  return (
    <div
      className={cn(
        "px-3 py-2 rounded-xl border flex items-center justify-between gap-2.5",
        forecast.isRainWarning
          ? "bg-sky-500/10 border-sky-500/35"
          : "bg-muted/40 border-border",
        className
      )}
    >
      <div className="flex items-center gap-2 min-w-0">
        <span className="w-7 h-7 rounded-lg bg-card border border-border flex items-center justify-center shrink-0">
          <WeatherConditionIcon
            category={forecast.category}
            className="w-4 h-4"
          />
        </span>
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-xs font-black text-foreground truncate">
              {forecast.label}
            </span>
            {forecast.isRainWarning && (
              <span className="px-1.5 py-[1px] rounded bg-blue-600 text-white text-[9.5px] font-black leading-tight shrink-0">
                雨天注意
              </span>
            )}
          </div>
          <p className="text-[9.5px] font-bold text-muted-foreground truncate">
            {areaLabel ? `${areaLabel} ・ 出典: 気象庁` : "出典: 気象庁"}
          </p>
        </div>
      </div>

      <div className="shrink-0 text-right space-y-0.5 tabular-nums">
        <div className="text-[11px] font-black leading-none">
          {hasBothTemps ? (
            <>
              <span className="text-rose-600 dark:text-rose-400">
                {forecast.tempMax}℃
              </span>
              <span className="text-muted-foreground mx-1">/</span>
              <span className="text-sky-700 dark:text-sky-300">
                {forecast.tempMin}℃
              </span>
            </>
          ) : forecast.tempMax !== null ? (
            <span className="text-rose-600 dark:text-rose-400">
              最高 {forecast.tempMax}℃
            </span>
          ) : forecast.tempMin !== null ? (
            <span className="text-sky-700 dark:text-sky-300">
              最低 {forecast.tempMin}℃
            </span>
          ) : (
            <span className="text-muted-foreground">気温 —</span>
          )}
        </div>

        <div
          className={cn(
            "text-[10px] font-bold leading-none",
            isHighPop
              ? "text-blue-700 dark:text-blue-300 font-black"
              : "text-muted-foreground"
          )}
        >
          {hasEitherAmPmPop ? (
            <span>
              ☔ 午前 {forecast.popAm ?? "—"}% ・ 午後 {forecast.popPm ?? "—"}%
            </span>
          ) : forecast.pop !== null ? (
            <span>☔ 降水確率 {forecast.pop}%</span>
          ) : (
            <span>降水確率 —</span>
          )}
        </div>
      </div>
    </div>
  );
}
