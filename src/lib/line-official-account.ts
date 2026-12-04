// filepath: src/lib/line-official-account.ts
import type { Liff } from "@line/liff";

/** iScoreCloud LINE公式アカウントのデフォルト・ベーシックID */
export const DEFAULT_LINE_OFFICIAL_ACCOUNT_ID = "@261gfepc";

/**
 * ユーザーが明示的に「追加済み / ×」で閉じた場合の記憶キー（v2）
 * ※ 旧 v1 キーは「友だち追加」リンクのクリック時点で誤保存されていたため新キーへ切り離す
 */
const DISMISSED_STORAGE_KEY = "iscore_oa_friend_banner_dismissed_v2";
const LEGACY_DISMISSED_STORAGE_KEY = "iscore_oa_friend_banner_dismissed_v1";

/**
 * 友だち追加済みと確認できたユーザーのキャッシュキー
 */
const CONFIRMED_FRIEND_STORAGE_KEY = "iscore_oa_friend_confirmed_v1";

export interface OfficialAccountHomeBannerVisibilityInput {
  mounted: boolean;
  dismissed: boolean;
  cachedConfirmedFriend: boolean;
  friendFlag: boolean | null;
  isAwaitingFriendshipCheck: boolean;
}

/**
 * 入力されたベーシックID（`@261gfepc` / `261gfepc`）を `@xxx` 形式へ正規化する
 */
export function normalizeLineOfficialAccountId(raw?: string | null): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return DEFAULT_LINE_OFFICIAL_ACCOUNT_ID;
  return trimmed.startsWith("@") ? trimmed : `@${trimmed}`;
}

/**
 * 設定済みの iScoreCloud LINE公式アカウントID を返す
 */
export function getLineOfficialAccountId(): string {
  const configured =
    typeof process !== "undefined"
      ? process.env.NEXT_PUBLIC_LINE_OFFICIAL_ACCOUNT_ID
      : undefined;
  return normalizeLineOfficialAccountId(configured);
}

/**
 * iScoreCloud LINE公式アカウントの友だち追加URLを返す
 * - 環境変数 `NEXT_PUBLIC_LINE_OFFICIAL_ACCOUNT_URL`（例: `https://lin.ee/...`）があれば優先
 * - 未設定時はベーシックIDから `https://line.me/R/ti/p/@261gfepc` を生成
 */
export function buildLineOfficialAccountAddUrl(options?: {
  overrideUrl?: string | null;
  accountId?: string | null;
}): string {
  const envUrl =
    options?.overrideUrl ??
    (typeof process !== "undefined"
      ? process.env.NEXT_PUBLIC_LINE_OFFICIAL_ACCOUNT_URL
      : undefined);

  const cleanUrl = (envUrl || "").trim();
  if (cleanUrl && /^https?:\/\//i.test(cleanUrl)) {
    return cleanUrl;
  }

  const normalizedId = normalizeLineOfficialAccountId(
    options?.accountId ??
      (typeof process !== "undefined"
        ? process.env.NEXT_PUBLIC_LINE_OFFICIAL_ACCOUNT_ID
        : undefined)
  );
  const handle = normalizedId.slice(1);
  return `https://line.me/R/ti/p/@${encodeURIComponent(handle)}`;
}

/**
 * ホーム画面の公式LINE友だち追加バナーが手動非表示（追加済み／×）になっているか判定する
 */
export function isOfficialAccountBannerDismissed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    localStorage.removeItem(LEGACY_DISMISSED_STORAGE_KEY);
    return localStorage.getItem(DISMISSED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * ホーム画面の公式LINE友だち追加バナーを手動非表示として記録する
 */
export function dismissOfficialAccountBanner(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(LEGACY_DISMISSED_STORAGE_KEY);
    localStorage.setItem(DISMISSED_STORAGE_KEY, "1");
  } catch {
    // ignore storage errors
  }
}

/**
 * 過去に友だち追加済みと確認されたユーザーか取得する
 */
export function readCachedOfficialAccountConfirmedFriend(
  userId?: string | null
): boolean {
  if (typeof window === "undefined") return false;
  try {
    const saved = localStorage.getItem(CONFIRMED_FRIEND_STORAGE_KEY);
    if (!saved) return false;
    const cleanUid = (userId || "").trim();
    if (cleanUid && cleanUid !== "cached-user") {
      return saved === cleanUid || saved === "1";
    }
    return saved === "1" || saved.length > 0;
  } catch {
    return false;
  }
}

/**
 * 友だち状態の確定結果をキャッシュへ同期する（`false` の場合は即時解除）
 */
export function syncCachedOfficialAccountConfirmedFriend(
  isFriend: boolean,
  userId?: string | null
): void {
  if (typeof window === "undefined") return;
  try {
    if (isFriend) {
      const cleanUid = (userId || "").trim();
      localStorage.setItem(
        CONFIRMED_FRIEND_STORAGE_KEY,
        cleanUid && cleanUid !== "cached-user" ? cleanUid : "1"
      );
    } else {
      localStorage.removeItem(CONFIRMED_FRIEND_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * ホーム画面の公式LINE友だち追加バナーを表示すべきかを判定する（SSR/ハイドレーション・非同期判定のちらつき防止）
 */
export function shouldRenderOfficialAccountHomeBanner(
  input: OfficialAccountHomeBannerVisibilityInput
): boolean {
  if (!input.mounted) return false;
  if (input.dismissed) return false;
  if (input.friendFlag === true) return false;
  if (input.friendFlag === false) return true;
  if (input.cachedConfirmedFriend) return false;
  if (input.isAwaitingFriendshipCheck) return false;
  return true;
}

/**
 * LIFF SDK の `getFriendship()` で公式アカウントとの友だち状態を安全に確認する
 * - `true`: 友だち追加済み
 * - `false`: 未追加
 * - `null`: 判定不可（LIFF未ログイン・公式アカウント未リンク・ブラウザ環境など）
 */
export async function resolveOfficialAccountFriendship(
  liff: Liff | null | undefined
): Promise<boolean | null> {
  if (!liff || typeof liff.getFriendship !== "function") {
    return null;
  }
  try {
    if (typeof liff.isLoggedIn === "function" && !liff.isLoggedIn()) {
      return null;
    }
    const result = await liff.getFriendship();
    if (result && typeof result.friendFlag === "boolean") {
      return result.friendFlag;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * LIFF SDK から現在ログイン中ユーザーのアクセストークンを安全に取得する（取得不可時は空文字）
 */
function resolveLiffAccessToken(liff: Liff | null | undefined): string {
  if (!liff || typeof liff.getAccessToken !== "function") return "";
  try {
    if (typeof liff.isLoggedIn === "function" && !liff.isLoggedIn()) return "";
    const token = liff.getAccessToken();
    return typeof token === "string" ? token.trim() : "";
  } catch {
    return "";
  }
}

/**
 * サーバー側 Messaging API (`/api/liff/official-account-friendship`) 経由で
 * 公式アカウントとの友だち状態を確認する
 */
export async function fetchServerOfficialAccountFriendship(
  fetchImpl: typeof fetch = fetch,
  liffAccessToken?: string | null
): Promise<boolean | null> {
  try {
    const headers: Record<string, string> = {};
    const cleanToken = (liffAccessToken || "").trim();
    if (cleanToken && /^[\x20-\x7E]+$/.test(cleanToken)) {
      // 保存済みセッション証明より優先して「現在 LIFF ログイン中の LINE ユーザー」で照合させる
      headers["X-Liff-Access-Token"] = cleanToken;
    }
    const res = await fetchImpl("/api/liff/official-account-friendship", {
      method: "GET",
      cache: "no-store",
      headers,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      success?: boolean;
      isFriend?: boolean | null;
    };
    if (typeof json?.isFriend === "boolean") {
      return json.isFriend;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * LIFF SDK (`getFriendship`) と サーバー Messaging API (`GET /v2/bot/profile/{uid}`) の
 * 2系統で公式アカウントとの友だち状態を統合判定する
 * - どちらかで `true` が確認できれば即座に `true`（チャネル未リンクや古いLIFFトークンでも確実に検知）
 * - 両系統で未追加が返れば `false`
 * - 両系統とも判定不可の場合は `null`
 */
export async function resolveCombinedOfficialAccountFriendship(params: {
  liff?: Liff | null;
  isLoggedIn: boolean;
  fetchImpl?: typeof fetch;
}): Promise<boolean | null> {
  const { liff, isLoggedIn, fetchImpl = fetch } = params;
  if (!isLoggedIn) {
    return null;
  }

  const liffFlag = await resolveOfficialAccountFriendship(liff);
  const liffAccessToken = resolveLiffAccessToken(liff);
  if (liffFlag === true) {
    // 判定自体は即確定しつつ、公式LINEトーク連携（LINE ID ↔ アプリ本人ID 紐付け）のため裏でサーバーへも通知する
    void fetchServerOfficialAccountFriendship(fetchImpl, liffAccessToken).catch(
      () => null
    );
    return true;
  }

  const serverFlag = await fetchServerOfficialAccountFriendship(
    fetchImpl,
    liffAccessToken
  );
  if (serverFlag === true) {
    return true;
  }
  if (serverFlag === false) {
    return false;
  }
  return liffFlag;
}
