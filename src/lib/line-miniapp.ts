// filepath: src/lib/line-miniapp.ts
export interface LineMiniAppConfigResponse {
  success?: boolean;
  liffId?: string;
  miniAppUrl?: string;
}

export interface LineMiniAppConfig {
  liffId: string;
  miniAppUrl: string;
}

export interface WebToLiffHandoffPayload {
  teamId?: string | null;
  teamName?: string | null;
  userId?: string | null;
  userName?: string | null;
  avatarUrl?: string | null;
}

export interface LineMiniAppTargets {
  /** Next.js App Router 内のミニアプリ画面ルート（例: `/liff?teamId=...`） */
  internalHref: string;
  /** スマホOSのUniversal Link / App LinkでLINEアプリを直接起動するURL（LIFF ID設定時のみ） */
  externalLineUrl: string | null;
  /** 共有・ブラウザアクセス用の完全URL（例: `https://iscorecloud.com/liff?teamId=...`） */
  shareableWebUrl: string;
  /** スマホカメラ / LINE QRリーダー読み取り用の最適ターゲットURL */
  qrTargetUrl: string;
  /** LINEトークのQRコードリーダーまたはLINEアプリを起動する補助URL */
  lineQrScannerUrl: string;
}

export interface LineMiniAppInviteTargets {
  /** LINEトークで共有する最適招待URL（LIFF ID設定時は `https://liff.line.me/{liffId}?join=...`） */
  primaryInviteUrl: string;
  /** LIFF / LINEミニアプリ直起動URL（設定時のみ） */
  externalLineUrl: string | null;
  /** WebフォールバックURL（例: `https://iscorecloud.com/liff?join=...`） */
  webFallbackUrl: string;
  /** LINEミニアプリ直起動リンクになっているかどうか */
  isDirectMiniAppUrl: boolean;
}

let cachedConfig: LineMiniAppConfig | null = null;
let inflightConfigPromise: Promise<LineMiniAppConfig> | null = null;

function resolveAppOrigin(): string {
  const configured =
    process.env.NEXT_PUBLIC_BETTER_AUTH_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    "https://iscorecloud.com";
  return configured.replace(/\/+$/, "");
}

export function getCachedLineMiniAppConfig(): LineMiniAppConfig {
  if (cachedConfig) return cachedConfig;

  if (typeof window !== "undefined") {
    const storedLiffId =
      localStorage.getItem("iscore_liff_id") ||
      process.env.NEXT_PUBLIC_LIFF_ID ||
      "";
    const storedMiniAppUrl =
      localStorage.getItem("iscore_line_miniapp_url") ||
      process.env.NEXT_PUBLIC_LINE_MINIAPP_URL ||
      "";
    if (storedLiffId || storedMiniAppUrl) {
      return {
        liffId: storedLiffId.trim(),
        miniAppUrl: storedMiniAppUrl.trim(),
      };
    }
  }

  return {
    liffId: (process.env.NEXT_PUBLIC_LIFF_ID || "").trim(),
    miniAppUrl: (process.env.NEXT_PUBLIC_LINE_MINIAPP_URL || "").trim(),
  };
}

export async function resolveLineMiniAppConfig(): Promise<LineMiniAppConfig> {
  if (cachedConfig) return cachedConfig;

  const initial = getCachedLineMiniAppConfig();
  if (initial.liffId || initial.miniAppUrl) {
    cachedConfig = initial;
    return initial;
  }

  if (typeof window === "undefined") {
    return initial;
  }

  if (sessionStorage.getItem("iscore_line_miniapp_config_checked") === "1") {
    cachedConfig = initial;
    return initial;
  }

  if (!inflightConfigPromise) {
    inflightConfigPromise = fetch("/api/liff/config")
      .then(async (res): Promise<LineMiniAppConfig> => {
        if (!res.ok) return initial;
        const json = (await res.json()) as LineMiniAppConfigResponse;
        const resolved: LineMiniAppConfig = {
          liffId: (json.liffId || "").trim(),
          miniAppUrl: (json.miniAppUrl || "").trim(),
        };
        if (resolved.liffId) {
          localStorage.setItem("iscore_liff_id", resolved.liffId);
        }
        if (resolved.miniAppUrl) {
          localStorage.setItem("iscore_line_miniapp_url", resolved.miniAppUrl);
        }
        sessionStorage.setItem("iscore_line_miniapp_config_checked", "1");
        cachedConfig = resolved;
        return resolved;
      })
      .catch(() => initial)
      .finally(() => {
        inflightConfigPromise = null;
      });
  }

  return inflightConfigPromise;
}

/**
 * iPad 端末（旧iPadOSの `iPad` UA および iPadOS 13+ Safari デスクトップモード `MacIntel` + タッチ液晶）かどうかを判定する
 * ※ LINEミニアプリ（`miniapp.line.me` / `liff.line.me`）はLINE社仕様によりスマートフォン版LINE専用で iPad 非対応のため分離判定する
 */
export function detectIsIPadDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/iPad/i.test(ua)) return true;
  return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
}

/**
 * スマートフォン版LINEミニアプリを起動可能なモバイル端末（iPhone / iPod / Androidスマホ）かどうかを判定する
 */
export function detectIsMobileBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  if (detectIsIPadDevice()) return false;
  return /iPhone|iPod|Android/i.test(navigator.userAgent);
}

/**
 * ホーム画面に追加されたスタンドアロンPWA（iOS Safari / Android Chrome の独立アプリウィンドウ）かどうかを判定する
 */
export function detectIsStandalonePwa(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (window.matchMedia?.("(display-mode: standalone)")?.matches) {
      return true;
    }
  } catch {
    // ignore matchMedia errors
  }
  const nav = navigator as Navigator & { standalone?: boolean };
  return Boolean(nav.standalone);
}

/**
 * Web版でログイン中・選択中のチームとユーザー情報を localStorage へ同期し、
 * `/liff` 起動時に 0ms で同一チーム・同一アカウントを引き継げるようにする
 */
export function persistWebToLiffHandoff(payload: WebToLiffHandoffPayload): void {
  if (typeof window === "undefined") return;

  const cleanTeamId = payload.teamId?.trim();
  const cleanTeamName = payload.teamName?.trim();
  if (cleanTeamId) {
    localStorage.setItem("iscore_selectedTeamId", cleanTeamId);
    if (cleanTeamId !== "demo-team") {
      localStorage.setItem("iscore_isDemo", "false");
    }
  }
  if (cleanTeamName) {
    localStorage.setItem("iscore_selectedTeamName", cleanTeamName);
  }

  const cleanUserId = payload.userId?.trim();
  const cleanUserName = payload.userName?.trim();
  if (cleanUserId) {
    localStorage.setItem("iscore_user_id", cleanUserId);
  }
  if (cleanUserName) {
    localStorage.setItem("iscore_user_name", cleanUserName);
  }
  if (payload.avatarUrl && payload.avatarUrl.trim()) {
    localStorage.setItem("iscore_user_avatar", payload.avatarUrl.trim());
  }
}

export function syncLineMiniAppConfigCache(
  partial: Partial<LineMiniAppConfig>
): LineMiniAppConfig {
  const current = getCachedLineMiniAppConfig();
  const nextLiffId = (partial.liffId ?? current.liffId ?? "").trim();
  const nextMiniAppUrl = (
    partial.miniAppUrl ??
    current.miniAppUrl ??
    ""
  ).trim();

  if (typeof window !== "undefined") {
    if (nextLiffId) {
      localStorage.setItem("iscore_liff_id", nextLiffId);
    }
    if (nextMiniAppUrl) {
      localStorage.setItem("iscore_line_miniapp_url", nextMiniAppUrl);
    }
  }

  const next: LineMiniAppConfig = {
    liffId: nextLiffId,
    miniAppUrl: nextMiniAppUrl,
  };
  if (next.liffId || next.miniAppUrl) {
    cachedConfig = next;
  }
  return next;
}

export function buildLineMiniAppTargets(params: {
  config: LineMiniAppConfig;
  teamId?: string | null;
  subPath?: string;
}): LineMiniAppTargets {
  const { config, teamId, subPath } = params;
  const normalizedSubPath =
    subPath && subPath.startsWith("/") ? subPath : subPath ? `/${subPath}` : "";

  const search = new URLSearchParams();
  const cleanTeamId = teamId?.trim();
  if (cleanTeamId) {
    search.set("teamId", cleanTeamId);
  }
  const querySuffix = search.toString() ? `?${search.toString()}` : "";

  const internalHref = `/liff${normalizedSubPath}${querySuffix}`;
  const origin = resolveAppOrigin();
  const shareableWebUrl = `${origin}${internalHref}`;

  let externalLineUrl: string | null = null;
  if (config.miniAppUrl) {
    const baseMini = config.miniAppUrl.replace(/\/+$/, "");
    externalLineUrl = `${baseMini}${normalizedSubPath}${querySuffix}`;
  } else if (config.liffId) {
    externalLineUrl = `https://liff.line.me/${config.liffId}${normalizedSubPath}${querySuffix}`;
  }

  return {
    internalHref,
    externalLineUrl,
    shareableWebUrl,
    qrTargetUrl: externalLineUrl || shareableWebUrl,
    lineQrScannerUrl: "https://line.me/R/nv/QRCodeReader",
  };
}

/**
 * チーム招待コード付きの LINEミニアプリ直接参加URL を生成する
 * - LIFF ID / ミニアプリURL 設定時: `https://liff.line.me/{liffId}?join={inviteCode}`（LINE内でタップするとLINEミニアプリが直接起動＆自動LINE認証）
 * - 未設定時フォールバック: `{origin}/liff?join={inviteCode}`
 */
export function buildLineMiniAppInviteTargets(params: {
  config: LineMiniAppConfig;
  inviteCode: string;
  origin?: string | null;
}): LineMiniAppInviteTargets {
  const cleanCode = params.inviteCode.trim();
  const querySuffix = cleanCode ? `?join=${encodeURIComponent(cleanCode)}` : "";
  const resolvedOrigin = (params.origin?.trim() || resolveAppOrigin()).replace(
    /\/+$/,
    ""
  );
  const webFallbackUrl = `${resolvedOrigin}/liff${querySuffix}`;

  let externalLineUrl: string | null = null;
  if (params.config.miniAppUrl) {
    const baseMini = params.config.miniAppUrl.replace(/\/+$/, "");
    externalLineUrl = `${baseMini}${querySuffix}`;
  } else if (params.config.liffId) {
    externalLineUrl = `https://liff.line.me/${params.config.liffId}${querySuffix}`;
  }

  return {
    primaryInviteUrl: externalLineUrl || webFallbackUrl,
    externalLineUrl,
    webFallbackUrl,
    isDirectMiniAppUrl: Boolean(externalLineUrl),
  };
}

