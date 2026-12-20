// filepath: src/lib/liff/browser-handoff.ts

export type BrowserHandoffKind = "url_token" | "pair_code";

export const BROWSER_HANDOFF_URL_TTL_MS = 90_000; // 90秒
export const BROWSER_HANDOFF_PAIR_CODE_TTL_MS = 300_000; // 5分

const TRANSIENT_HANDOFF_QUERY_KEYS = new Set([
  "handoff",
  "code",
  "state",
  "liffClientId",
  "liffRedirectUri",
  "liff.state",
  "error",
  "error_description",
  "openExternalBrowser",
]);

export interface RedeemedBrowserHandoffPayload {
  success: boolean;
  sessionToken?: string;
  user?: {
    userId: string;
    displayName: string;
    pictureUrl?: string;
  };
  teamId?: string | null;
  targetPath?: string | null;
  error?: string;
  errorCode?: string;
}

const inFlightOrCompletedUrlRedemptions = new Map<
  string,
  Promise<RedeemedBrowserHandoffPayload>
>();

/**
 * 全角数字やスペース・ハイフンを含む入力を正規化し、厳密な6桁半角数字文字列を返す（不正時は空文字）
 */
export function normalizeSixDigitPairingCode(raw: string): string {
  if (!raw || typeof raw !== "string") return "";
  const halfWidth = raw.replace(/[０-９]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0)
  );
  const cleaned = halfWidth.replace(/[\s\-‐‑–—ー−]/g, "");
  return /^\d{6}$/.test(cleaned) ? cleaned : "";
}

/**
 * 6桁コードを視認しやすい `123 456` 形式に整形する
 */
export function formatSixDigitPairingCode(code: string): string {
  const normalized = normalizeSixDigitPairingCode(code);
  if (!normalized) return code.trim();
  return `${normalized.slice(0, 3)} ${normalized.slice(3, 6)}`;
}

/**
 * 引き継ぎ先の相対パスを `/liff` 配下のみに厳格制限し、危険なスキーム・外部URL・一時認証クエリを除去する
 */
export function sanitizeBrowserHandoffTargetPath(
  raw: string | null | undefined
): string {
  if (!raw || typeof raw !== "string") return "/liff";
  const trimmed = raw.trim();
  if (!trimmed) return "/liff";
  if (/[\r\n\\]/.test(trimmed)) return "/liff";
  if (trimmed.startsWith("//")) return "/liff";

  try {
    const parsed = new URL(trimmed, "https://iscorecloud.local");
    if (parsed.origin !== "https://iscorecloud.local") return "/liff";
    const pathname = parsed.pathname || "/liff";
    if (pathname !== "/liff" && !pathname.startsWith("/liff/")) {
      return "/liff";
    }
    const cleanParams = new URLSearchParams();
    parsed.searchParams.forEach((val, key) => {
      if (TRANSIENT_HANDOFF_QUERY_KEYS.has(key)) return;
      const cleanVal = val.trim();
      if (!cleanVal) return;
      cleanParams.set(key, cleanVal);
    });
    const qs = cleanParams.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  } catch {
    return "/liff";
  }
}

/**
 * アバター画像URLを `https://` または `/api/` のみに制限する
 */
export function sanitizeHandoffPictureUrl(
  raw: string | null | undefined
): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  if (trimmed.startsWith("https://") || trimmed.startsWith("/api/")) {
    return trimmed;
  }
  return null;
}

/**
 * URLクエリ文字列から `handoff` ワンタイムトークンを安全に抽出する
 */
export function extractHandoffTokenFromSearch(search: string): string | null {
  if (!search) return null;
  try {
    const params = new URLSearchParams(search);
    const raw = (params.get("handoff") || "").trim();
    if (!raw || raw.length < 16 || raw.length > 256) return null;
    if (!/^[A-Za-z0-9_-]+$/.test(raw)) return null;
    return raw;
  } catch {
    return null;
  }
}

/**
 * フルURLまたは相対URLから `handoff` クエリパラメータのみを除去する
 */
export function stripHandoffParamFromUrl(href: string): string {
  if (!href) return "/liff";
  const isAbsolute = /^https?:\/\//i.test(href);
  try {
    const parsed = new URL(href, "https://iscorecloud.local");
    parsed.searchParams.delete("handoff");
    if (isAbsolute) {
      return parsed.toString();
    }
    const qs = parsed.searchParams.toString();
    return `${parsed.pathname}${qs ? `?${qs}` : ""}${parsed.hash || ""}`;
  } catch {
    return isAbsolute ? href : "/liff";
  }
}

/**
 * 暗号学的に安全かつモジュロバイアスを排除した6桁数字コードを生成する
 */
export function generateSixDigitCode(): string {
  const limit = 4_294_000_000;
  const buf = new Uint32Array(1);
  for (let i = 0; i < 32; i++) {
    crypto.getRandomValues(buf);
    const val = buf[0];
    if (val < limit) {
      return String(val % 1_000_000).padStart(6, "0");
    }
  }
  crypto.getRandomValues(buf);
  return String(buf[0] % 1_000_000).padStart(6, "0");
}

/**
 * 32バイトの暗号学的ランダムトークン（Base64URL）を生成する
 */
export function generateUrlHandoffToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/**
 * 種別ドメイン分離付きの SHA-256 ハッシュ（HEX）を生成する
 */
export async function hashHandoffSecret(
  kind: BrowserHandoffKind,
  secret: string
): Promise<string> {
  const input = `${kind}:${secret}`;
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

/**
 * ホーム画面追加ガイドの初期タブ選択用にプラットフォームを判定する
 */
export function detectClientPwaPlatform(): "ios" | "android" | "desktop" {
  if (typeof navigator === "undefined") return "desktop";
  const ua = navigator.userAgent || "";
  if (/iPhone|iPod|iPad/i.test(ua)) return "ios";
  if (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) {
    return "ios";
  }
  if (/Android/i.test(ua)) return "android";
  return "desktop";
}

/**
 * React StrictMode の二重マウント等で同一ワンタイムURLトークンが二重消費されるのを防ぐ
 */
export function redeemUrlHandoffTokenOnce(
  token: string
): Promise<RedeemedBrowserHandoffPayload> {
  const clean = token.trim();
  const existing = inFlightOrCompletedUrlRedemptions.get(clean);
  if (existing) return existing;

  const promise = fetch("/api/liff/browser-handoff/redeem", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: clean }),
    cache: "no-store",
  })
    .then(async (res): Promise<RedeemedBrowserHandoffPayload> => {
      try {
        const json = (await res.json()) as RedeemedBrowserHandoffPayload;
        return json;
      } catch {
        return {
          success: false,
          error: "引き継ぎ応答の読み取りに失敗しました",
        };
      }
    })
    .catch(() => ({
      success: false,
      error: "通信エラーにより引き継ぎできませんでした",
    }));

  inFlightOrCompletedUrlRedemptions.set(clean, promise);
  return promise;
}
