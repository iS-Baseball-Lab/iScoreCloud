// filepath: src/lib/line-official-account.ts
import type { Liff } from "@line/liff";

/** iScoreCloud LINE公式アカウントのデフォルト・ベーシックID */
export const DEFAULT_LINE_OFFICIAL_ACCOUNT_ID = "@261gfepc";

const DISMISSED_STORAGE_KEY = "iscore_oa_friend_banner_dismissed_v1";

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
 * ホーム画面の公式LINE友だち追加バナーが手動非表示（追加済み）になっているか判定する
 */
export function isOfficialAccountBannerDismissed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(DISMISSED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * ホーム画面の公式LINE友だち追加バナーを非表示として記録する
 */
export function dismissOfficialAccountBanner(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(DISMISSED_STORAGE_KEY, "1");
  } catch {
    // ignore storage errors
  }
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
