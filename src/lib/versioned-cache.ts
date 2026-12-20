// filepath: src/lib/versioned-cache.ts
/**
 * 依存ゼロの汎用バージョン検証付き有界 LRU キャッシュ（Worker / Browser 共通安全）。
 *
 * - Isolate メモリ上限（128MB）を圧迫しないよう `maxEntries` で厳格に上限制御する。
 * - `version`（D1 の軽量集計シグネチャ等）が一致した時のみキャッシュヒットするため、
 *   データ更新直後に古い内容を返す心配なく重い集計・JSON パース・大量 D1 読取をスキップできる。
 */

interface VersionedCacheEntry<T> {
  version: string;
  value: T;
  expiresAt: number;
}

export class BoundedVersionedCache<T> {
  private readonly store = new Map<string, VersionedCacheEntry<T>>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(options: { maxEntries: number; ttlMs: number }) {
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries));
    this.ttlMs = Math.max(1_000, Math.floor(options.ttlMs));
  }

  get(key: string, version: string, now: number = Date.now()): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= now || entry.version !== version) {
      this.store.delete(key);
      return undefined;
    }
    // LRU 順序更新
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, version: string, value: T, now: number = Date.now()): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, {
      version,
      value,
      expiresAt: now + this.ttlMs,
    });
  }

  delete(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}
