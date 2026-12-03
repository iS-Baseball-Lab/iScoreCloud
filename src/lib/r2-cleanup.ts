// filepath: src/lib/r2-cleanup.ts
import { purgeR2EdgeCacheKeys } from "@/lib/r2-edge-cache";
import { validateSafeHttpUrl } from "@/lib/utils";

/**
 * 🧹 R2 オブジェクトストレージ 孤立ファイル防止・安全クリーンアップヘルパー
 * - アプリ内配信パス（`/api/documents/files/...`・`/api/images/...`）から正規 R2 キーを安全に逆引き
 * - パストラバーサル（`..`）や外部URL（`https://...`）は一切削除対象にしない
 */

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;

export function validateScopedImageAssetUrl(
  rawUrl: unknown,
  options: {
    allowedR2KeyPrefixes: ReadonlyArray<string>;
    allowDataImage?: boolean;
  }
): { ok: true; url: string | null } | { ok: false; error: string } {
  if (rawUrl === null || rawUrl === undefined) {
    return { ok: true, url: null };
  }
  const trimmed = String(rawUrl).trim();
  if (!trimmed) {
    return { ok: true, url: null };
  }
  if (/[\u0000-\u001F\u007F\\]/.test(trimmed) || trimmed.includes("..")) {
    return { ok: false, error: "不正なURLまたはパスは指定できません" };
  }
  if (/^data:/i.test(trimmed)) {
    if (options.allowDataImage && SAFE_DATA_IMAGE_RE.test(trimmed)) {
      return { ok: true, url: trimmed };
    }
    return { ok: false, error: "不正なデータURLは指定できません" };
  }
  if (trimmed.startsWith("/api/images/") || trimmed.startsWith("/api/documents/files/")) {
    if (trimmed.includes("?") || trimmed.includes("#")) {
      return { ok: false, error: "不正なアプリ内ファイルURLです" };
    }
    const key = extractR2KeyFromAppUrl(trimmed);
    if (!key) {
      return { ok: false, error: "不正なアプリ内ファイルURLです" };
    }
    const validPrefixes = options.allowedR2KeyPrefixes.filter(
      (p) => Boolean(p && !p.includes(".."))
    );
    if (validPrefixes.length === 0 || !validPrefixes.some((p) => key.startsWith(p))) {
      return { ok: false, error: "他チームまたは許可されていないファイルURLは指定できません" };
    }
    return { ok: true, url: trimmed };
  }
  const httpCheck = validateSafeHttpUrl(trimmed, { allowEmpty: false });
  if (!httpCheck.ok || !httpCheck.url) {
    return {
      ok: false,
      error: httpCheck.ok ? "不正なURLです" : httpCheck.error,
    };
  }
  return { ok: true, url: httpCheck.url };
}

export function extractR2KeyFromAppUrl(
  rawUrl: string | null | undefined
): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.includes("..") || trimmed.includes("\\")) {
    return null;
  }

  let pathname = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    return null;
  }
  const qIdx = pathname.indexOf("?");
  if (qIdx >= 0) {
    pathname = pathname.slice(0, qIdx);
  }
  const hashIdx = pathname.indexOf("#");
  if (hashIdx >= 0) {
    pathname = pathname.slice(0, hashIdx);
  }

  if (pathname.startsWith("/api/documents/files/")) {
    const rel = pathname.slice("/api/documents/files/".length).replace(/^\/+/, "");
    if (!rel || rel.includes("..")) return null;
    return `documents/${rel}`;
  }

  if (pathname.startsWith("/api/images/")) {
    const rel = pathname.slice("/api/images/".length).replace(/^\/+/, "");
    if (!rel || rel.includes("..")) return null;
    return rel;
  }

  return null;
}

export interface DeleteR2UrlsOptions {
  /** 指定時は抽出された R2 キーがいずれかのプレフィックスに一致する場合のみ削除する（テナント外キー誤削除・悪用防止） */
  allowedKeyPrefixes?: ReadonlyArray<string>;
}

export async function deleteR2UrlsSafely(
  bucket: R2Bucket | null | undefined,
  urls: ReadonlyArray<string | null | undefined>,
  options?: DeleteR2UrlsOptions
): Promise<number> {
  if (!bucket || urls.length === 0) return 0;

  const prefixes =
    options?.allowedKeyPrefixes && options.allowedKeyPrefixes.length > 0
      ? options.allowedKeyPrefixes.filter((p) => Boolean(p && !p.includes("..")))
      : null;

  const uniqueKeys = new Set<string>();
  for (const u of urls) {
    const key = extractR2KeyFromAppUrl(u);
    if (!key) continue;
    if (prefixes && !prefixes.some((prefix) => key.startsWith(prefix))) {
      continue;
    }
    uniqueKeys.add(key);
  }
  if (uniqueKeys.size === 0) return 0;

  const keys = Array.from(uniqueKeys);
  const CHUNK_SIZE = 500;
  let deleted = 0;
  for (let i = 0; i < keys.length; i += CHUNK_SIZE) {
    const chunk = keys.slice(i, i + CHUNK_SIZE);
    try {
      await bucket.delete(chunk);
      deleted += chunk.length;
    } catch {
      // 個別フォールバックで他キーの削除漏れを防ぐ
      for (const k of chunk) {
        try {
          await bucket.delete(k);
          deleted += 1;
        } catch {
          // ignore single missing/locked key
        }
      }
    }
  }
  await purgeR2EdgeCacheKeys(keys);
  return deleted;
}
