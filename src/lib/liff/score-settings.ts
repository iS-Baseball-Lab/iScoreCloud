// filepath: src/lib/liff/score-settings.ts
import type { ImportScopeMode } from "@/types/scorebook-v2";
import {
  DEFAULT_PRACTICE_MATCH_LABEL,
  sanitizePracticeMatchLabel,
  type ScoreTeamNameDisplayMode,
} from "@/lib/liff/scorebook-symbol-rules";

export type { ScoreTeamNameDisplayMode };

export type ScoreDefaultMatchType = "official" | "practice" | "exchange";
export type ScoreMercyRule = "standard" | "loose" | "none";
export type ScorePositionNotation = "kanji" | "number" | "english";

export const LIFF_SCORE_SETTINGS_CHANGE_EVENT = "iscore-score-settings-change";
const TEAM_SCORE_NAME_MODE_STORAGE_PREFIX = "iscore_score_team_name_mode_v1:";
const TEAM_PRACTICE_MATCH_LABEL_STORAGE_PREFIX =
  "iscore_team_practice_label_v1:";
const TEAM_SCORE_SETTINGS_STORAGE_PREFIX = "iscore_team_score_settings_v1:";

export interface LiffScoreSettings {
  defaultImportScope: ImportScopeMode;
  defaultEnhancePencil: boolean;
  defaultInnings: number;
  defaultMatchType: ScoreDefaultMatchType;
  mercyRule: ScoreMercyRule;
  positionNotation: ScorePositionNotation;
  dhDefault: boolean;
  /** 1日の投球数上限（学童: 70 / 中学軟式: 100 / 85 / null=未設定・カテゴリ自動） */
  pitchCountLimit: number | null;
}

const KEY_DEFAULT_SCOPE = "iscore_score_setting_default_scope";
const KEY_DEFAULT_ENHANCE = "iscore_score_setting_default_enhance";
const KEY_DEFAULT_INNINGS = "iscore_setting_default_innings";
const KEY_DEFAULT_MATCH_TYPE = "iscore_score_setting_default_match_type";
const KEY_MERCY_RULE = "iscore_setting_mercy_rule";
const KEY_POSITION_NOTATION = "iscore_setting_position_notation";
const KEY_DH_DEFAULT = "iscore_setting_dh_default";
const KEY_PITCH_COUNT_LIMIT = "iscore_setting_pitch_count_limit";

export const DEFAULT_LIFF_SCORE_SETTINGS: LiffScoreSettings = {
  defaultImportScope: "both",
  defaultEnhancePencil: false,
  defaultInnings: 7,
  defaultMatchType: "practice",
  mercyRule: "standard",
  positionNotation: "kanji",
  dhDefault: false,
  pitchCountLimit: null,
};

function sanitizePitchCountLimit(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "" || raw === "none") {
    return null;
  }
  const n = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  if (rounded < 20 || rounded > 250) return null;
  return rounded;
}

export function sanitizeLiffScoreSettingsObject(
  raw: Record<string, unknown> | null | undefined,
  fallback: LiffScoreSettings = DEFAULT_LIFF_SCORE_SETTINGS
): LiffScoreSettings {
  if (!raw) return { ...fallback };

  const defaultImportScope: ImportScopeMode =
    raw.defaultImportScope === "top_only" ||
    raw.defaultImportScope === "bottom_only" ||
    raw.defaultImportScope === "both"
      ? raw.defaultImportScope
      : fallback.defaultImportScope;

  const defaultEnhancePencil =
    typeof raw.defaultEnhancePencil === "boolean"
      ? raw.defaultEnhancePencil
      : raw.defaultEnhancePencil === "true"
      ? true
      : raw.defaultEnhancePencil === "false"
      ? false
      : fallback.defaultEnhancePencil;

  const rawInnings = Number(raw.defaultInnings);
  const defaultInnings =
    rawInnings === 5 || rawInnings === 6 || rawInnings === 7 || rawInnings === 9
      ? rawInnings
      : fallback.defaultInnings;

  const defaultMatchType: ScoreDefaultMatchType =
    raw.defaultMatchType === "official" ||
    raw.defaultMatchType === "practice" ||
    raw.defaultMatchType === "exchange"
      ? raw.defaultMatchType
      : fallback.defaultMatchType;

  const mercyRule: ScoreMercyRule =
    raw.mercyRule === "standard" ||
    raw.mercyRule === "loose" ||
    raw.mercyRule === "none"
      ? raw.mercyRule
      : fallback.mercyRule;

  const positionNotation: ScorePositionNotation =
    raw.positionNotation === "kanji" ||
    raw.positionNotation === "number" ||
    raw.positionNotation === "english"
      ? raw.positionNotation
      : fallback.positionNotation;

  const dhDefault =
    typeof raw.dhDefault === "boolean"
      ? raw.dhDefault
      : raw.dhDefault === "true"
      ? true
      : raw.dhDefault === "false"
      ? false
      : fallback.dhDefault;

  const hasExplicitPitchLimit = Object.prototype.hasOwnProperty.call(
    raw,
    "pitchCountLimit"
  );
  const pitchCountLimit = hasExplicitPitchLimit
    ? sanitizePitchCountLimit(raw.pitchCountLimit)
    : fallback.pitchCountLimit;

  return {
    defaultImportScope,
    defaultEnhancePencil,
    defaultInnings,
    defaultMatchType,
    mercyRule,
    positionNotation,
    dhDefault,
    pitchCountLimit,
  };
}

export function parseLiffScoreSettingsJson(
  raw: unknown,
  fallback: LiffScoreSettings = DEFAULT_LIFF_SCORE_SETTINGS
): LiffScoreSettings {
  if (!raw) return { ...fallback };
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return { ...fallback };
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return sanitizeLiffScoreSettingsObject(
          parsed as Record<string, unknown>,
          fallback
        );
      }
    } catch {
      return { ...fallback };
    }
    return { ...fallback };
  }
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return sanitizeLiffScoreSettingsObject(
      raw as Record<string, unknown>,
      fallback
    );
  }
  return { ...fallback };
}

function resolveEffectiveStorageTeamId(teamId?: string | null): string | null {
  const clean = (teamId || "").trim();
  if (clean) return clean;
  if (typeof window === "undefined") return null;
  try {
    const stored = (localStorage.getItem("iscore_selectedTeamId") || "").trim();
    return stored || null;
  } catch {
    return null;
  }
}

export function loadLiffScoreSettings(teamId?: string | null): LiffScoreSettings {
  if (typeof window === "undefined") {
    return { ...DEFAULT_LIFF_SCORE_SETTINGS };
  }

  try {
    const resolvedTeamId = resolveEffectiveStorageTeamId(teamId);
    if (resolvedTeamId) {
      const teamScopedRaw = localStorage.getItem(
        `${TEAM_SCORE_SETTINGS_STORAGE_PREFIX}${resolvedTeamId}`
      );
      if (teamScopedRaw) {
        return parseLiffScoreSettingsJson(teamScopedRaw);
      }
      return { ...DEFAULT_LIFF_SCORE_SETTINGS };
    }

    const rawScope = localStorage.getItem(KEY_DEFAULT_SCOPE);
    const defaultImportScope: ImportScopeMode =
      rawScope === "top_only" ||
      rawScope === "bottom_only" ||
      rawScope === "both"
        ? rawScope
        : DEFAULT_LIFF_SCORE_SETTINGS.defaultImportScope;

    const rawEnhance = localStorage.getItem(KEY_DEFAULT_ENHANCE);
    const defaultEnhancePencil =
      rawEnhance !== null
        ? rawEnhance === "true"
        : DEFAULT_LIFF_SCORE_SETTINGS.defaultEnhancePencil;

    const rawInnings = Number(localStorage.getItem(KEY_DEFAULT_INNINGS));
    const defaultInnings =
      rawInnings === 5 || rawInnings === 6 || rawInnings === 7 || rawInnings === 9
        ? rawInnings
        : DEFAULT_LIFF_SCORE_SETTINGS.defaultInnings;

    const rawMatchType = localStorage.getItem(KEY_DEFAULT_MATCH_TYPE);
    const defaultMatchType: ScoreDefaultMatchType =
      rawMatchType === "official" ||
      rawMatchType === "practice" ||
      rawMatchType === "exchange"
        ? rawMatchType
        : DEFAULT_LIFF_SCORE_SETTINGS.defaultMatchType;

    const rawMercy = localStorage.getItem(KEY_MERCY_RULE);
    const mercyRule: ScoreMercyRule =
      rawMercy === "standard" || rawMercy === "loose" || rawMercy === "none"
        ? rawMercy
        : DEFAULT_LIFF_SCORE_SETTINGS.mercyRule;

    const rawNotation = localStorage.getItem(KEY_POSITION_NOTATION);
    const positionNotation: ScorePositionNotation =
      rawNotation === "kanji" ||
      rawNotation === "number" ||
      rawNotation === "english"
        ? rawNotation
        : DEFAULT_LIFF_SCORE_SETTINGS.positionNotation;

    const rawDh = localStorage.getItem(KEY_DH_DEFAULT);
    const dhDefault =
      rawDh !== null
        ? rawDh === "true"
        : DEFAULT_LIFF_SCORE_SETTINGS.dhDefault;

    const pitchCountLimit = sanitizePitchCountLimit(
      localStorage.getItem(KEY_PITCH_COUNT_LIMIT)
    );

    return {
      defaultImportScope,
      defaultEnhancePencil,
      defaultInnings,
      defaultMatchType,
      mercyRule,
      positionNotation,
      dhDefault,
      pitchCountLimit,
    };
  } catch {
    return { ...DEFAULT_LIFF_SCORE_SETTINGS };
  }
}

export function hydrateLiffScoreSettingsFromServer(
  teamId: string,
  rawServerSettings: unknown
): LiffScoreSettings {
  const cleanTeamId = teamId.trim();
  const parsed = parseLiffScoreSettingsJson(
    rawServerSettings,
    DEFAULT_LIFF_SCORE_SETTINGS
  );
  if (typeof window !== "undefined" && cleanTeamId) {
    try {
      localStorage.setItem(
        `${TEAM_SCORE_SETTINGS_STORAGE_PREFIX}${cleanTeamId}`,
        JSON.stringify(parsed)
      );
      window.dispatchEvent(new CustomEvent(LIFF_SCORE_SETTINGS_CHANGE_EVENT));
    } catch {
      // ignore storage quota errors
    }
  }
  return parsed;
}

export function saveLiffScoreSettings(
  next: Partial<LiffScoreSettings>,
  teamId?: string | null
): LiffScoreSettings {
  const merged = sanitizeLiffScoreSettingsObject(
    {
      ...loadLiffScoreSettings(teamId),
      ...next,
    },
    DEFAULT_LIFF_SCORE_SETTINGS
  );

  if (typeof window !== "undefined") {
    try {
      const resolvedTeamId = resolveEffectiveStorageTeamId(teamId);
      if (resolvedTeamId) {
        localStorage.setItem(
          `${TEAM_SCORE_SETTINGS_STORAGE_PREFIX}${resolvedTeamId}`,
          JSON.stringify(merged)
        );
      } else {
        localStorage.setItem(KEY_DEFAULT_SCOPE, merged.defaultImportScope);
        localStorage.setItem(
          KEY_DEFAULT_ENHANCE,
          String(merged.defaultEnhancePencil)
        );
        localStorage.setItem(
          KEY_DEFAULT_INNINGS,
          String(merged.defaultInnings)
        );
        localStorage.setItem(KEY_DEFAULT_MATCH_TYPE, merged.defaultMatchType);
        localStorage.setItem(KEY_MERCY_RULE, merged.mercyRule);
        localStorage.setItem(KEY_POSITION_NOTATION, merged.positionNotation);
        localStorage.setItem(KEY_DH_DEFAULT, String(merged.dhDefault));
        if (merged.pitchCountLimit === null) {
          localStorage.removeItem(KEY_PITCH_COUNT_LIMIT);
        } else {
          localStorage.setItem(
            KEY_PITCH_COUNT_LIMIT,
            String(merged.pitchCountLimit)
          );
        }
      }
      window.dispatchEvent(new CustomEvent(LIFF_SCORE_SETTINGS_CHANGE_EVENT));
    } catch {
      // ignore storage quota errors
    }
  }

  return merged;
}

function buildTeamScoreNameModeKey(teamId?: string | null): string | null {
  const clean = (teamId || "").trim();
  if (!clean) return null;
  return `${TEAM_SCORE_NAME_MODE_STORAGE_PREFIX}${clean}`;
}

export function normalizeScoreTeamNameMode(
  raw: unknown,
  fallback: ScoreTeamNameDisplayMode = "organization"
): ScoreTeamNameDisplayMode {
  if (raw === "organization" || raw === "squad") {
    return raw;
  }
  return fallback;
}

/**
 * チーム別の「スコア表示の自チーム名モード」を取得する（デフォルトは必ず `"organization"` = チーム名）
 */
export function loadTeamScoreNameDisplayMode(
  teamId?: string | null,
  cloudFallback?: ScoreTeamNameDisplayMode | null
): ScoreTeamNameDisplayMode {
  const safeFallback = normalizeScoreTeamNameMode(cloudFallback, "organization");
  if (typeof window === "undefined") {
    return safeFallback;
  }
  try {
    const key = buildTeamScoreNameModeKey(teamId);
    if (!key) return safeFallback;
    const stored = localStorage.getItem(key);
    if (stored === "organization" || stored === "squad") {
      return stored;
    }
    return safeFallback;
  } catch {
    return safeFallback;
  }
}

/**
 * チーム別の「スコア表示の自チーム名モード」を保存し、必要に応じて全画面へ即時変更イベントを発火する
 */
export function saveTeamScoreNameDisplayMode(
  teamId: string | null | undefined,
  mode: ScoreTeamNameDisplayMode | null,
  emitEvent = true
): void {
  if (typeof window === "undefined") return;
  try {
    const key = buildTeamScoreNameModeKey(teamId);
    if (!key) return;
    if (!mode) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, normalizeScoreTeamNameMode(mode, "organization"));
    }
    if (emitEvent) {
      window.dispatchEvent(
        new CustomEvent(LIFF_SCORE_SETTINGS_CHANGE_EVENT, {
          detail: { teamId: (teamId || "").trim(), mode },
        })
      );
    }
  } catch {
    // ignore storage quota errors
  }
}

export interface ScoreTeamIdentitySource {
  id?: string | null;
  /** `organizations.name` = チーム名（クラブ・団体全体名） */
  orgName?: string | null;
  /** `teams.name` = 構成名（学年・階層・編成ごとの名称） */
  teamName?: string | null;
  shortName?: string | null;
  name?: string | null;
  scoreTeamNameMode?: ScoreTeamNameDisplayMode | null;
}

/**
 * スコアボード・試合カード・清書スコアブック等に表示する自チーム名を決定する
 * ⚠️ 重要: 内部DBスキーマでは `organizations` (`orgName`) = 「チーム名」、`teams` (`teamName`) = 「構成名」であるため絶対に逆転させないこと。
 * デフォルトは `"organization"`（チーム名）を優先表示する。
 */
export function resolveScoreTeamDisplayName(
  team: ScoreTeamIdentitySource | null | undefined,
  modeOverride?: ScoreTeamNameDisplayMode | null,
  fallback = "自チーム"
): string {
  if (!team) return fallback;

  const effectiveMode: ScoreTeamNameDisplayMode = modeOverride
    ? normalizeScoreTeamNameMode(modeOverride, "organization")
    : loadTeamScoreNameDisplayMode(team.id, team.scoreTeamNameMode);

  // organizations.name = チーム名
  const orgLabel = (team.orgName || "").trim();
  // teams.name = 構成名（初期プレースホルダー文字列 "チームHUB" は除外）
  const rawSquadLabel = (team.teamName || "").trim();
  const squadLabel = rawSquadLabel && rawSquadLabel !== "チームHUB" ? rawSquadLabel : "";
  const rawFullName = (team.name || "").trim();

  if (effectiveMode === "squad") {
    return squadLabel || orgLabel || rawFullName || fallback;
  }
  return orgLabel || squadLabel || rawFullName || fallback;
}

function buildTeamPracticeMatchLabelKey(teamId?: string | null): string | null {
  const clean = (teamId || "").trim();
  if (!clean) return null;
  return `${TEAM_PRACTICE_MATCH_LABEL_STORAGE_PREFIX}${clean}`;
}

/**
 * チーム別の「練習試合の呼称」（例: `練習試合` / `OP戦` / `オープン戦`）を取得する
 */
export function loadTeamPracticeMatchLabel(
  teamId?: string | null,
  cloudFallback?: string | null
): string {
  const safeFallback = sanitizePracticeMatchLabel(
    cloudFallback,
    DEFAULT_PRACTICE_MATCH_LABEL
  );
  if (typeof window === "undefined") {
    return safeFallback;
  }
  try {
    const key = buildTeamPracticeMatchLabelKey(teamId);
    if (!key) return safeFallback;
    const stored = localStorage.getItem(key);
    if (stored && stored.trim()) {
      return sanitizePracticeMatchLabel(stored, safeFallback);
    }
    return safeFallback;
  } catch {
    return safeFallback;
  }
}

/**
 * チーム別の「練習試合の呼称」を保存し、全画面へ即時変更イベントを発火する
 */
export function saveTeamPracticeMatchLabel(
  teamId: string | null | undefined,
  label: string | null,
  emitEvent = true
): void {
  if (typeof window === "undefined") return;
  try {
    const key = buildTeamPracticeMatchLabelKey(teamId);
    if (!key) return;
    if (!label || !label.trim()) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(
        key,
        sanitizePracticeMatchLabel(label, DEFAULT_PRACTICE_MATCH_LABEL)
      );
    }
    if (emitEvent) {
      window.dispatchEvent(
        new CustomEvent(LIFF_SCORE_SETTINGS_CHANGE_EVENT, {
          detail: { teamId: (teamId || "").trim(), practiceMatchLabel: label },
        })
      );
    }
  } catch {
    // ignore storage quota errors
  }
}

export function resolveMatchTypeDisplayLabel(
  matchType: string | null | undefined,
  practiceMatchLabel?: string | null
): string {
  if (matchType === "official" || matchType === "tournament") return "公式戦";
  if (matchType === "exchange") return "交流戦";
  return sanitizePracticeMatchLabel(
    practiceMatchLabel,
    DEFAULT_PRACTICE_MATCH_LABEL
  );
}


