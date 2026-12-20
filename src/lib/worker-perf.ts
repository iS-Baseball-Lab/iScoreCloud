// filepath: src/lib/worker-perf.ts
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import * as schema from "@/db/schema";

export {
  JA_COLLATOR,
  JA_NUMBER_FORMAT,
  JA_NUMERIC_COLLATOR,
  JA_SENSITIVITY_BASE_NUMERIC_COLLATOR,
  compareJa,
  compareJaBaseNumeric,
  compareJaNumeric,
  formatJaMonthDayWeekday,
  formatJaNumber,
  formatJaYmdSlash,
  getJstDateKeyFast,
  getJstYmdPartsFast,
} from "@/lib/intl-fast";

type PlainDrizzleDb = DrizzleD1Database<Record<string, never>> & {
  $client: D1Database;
};
type SchemaDrizzleDb = DrizzleD1Database<typeof schema> & {
  $client: D1Database;
};

/**
 * Isolate 単位で Drizzle インスタンスをキャッシュする。
 * 特に `drizzle(d1, { schema })` は 40+ テーブルのリレーション構造を同期構築するため、
 * WeakMap キャッシュによりリクエストごとの再構築 CPU を削減する。
 */
const drizzlePlainCache = new WeakMap<D1Database, PlainDrizzleDb>();
const drizzleSchemaCache = new WeakMap<D1Database, SchemaDrizzleDb>();

export function getCachedDrizzle(d1: D1Database): PlainDrizzleDb {
  const cached = drizzlePlainCache.get(d1);
  if (cached) return cached;
  const created = drizzle(d1);
  drizzlePlainCache.set(d1, created);
  return created;
}

export function getCachedDrizzleWithSchema(d1: D1Database): SchemaDrizzleDb {
  const cached = drizzleSchemaCache.get(d1);
  if (cached) return cached;
  const created = drizzle(d1, { schema });
  drizzleSchemaCache.set(d1, created);
  return created;
}

/**
 * `nodejs_compat` のネイティブ `Buffer` を優先して高速 Base64 変換を行う（1MB あたり約 174ms → 約 2ms）。
 */
export function uint8ArrayToBase64Fast(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
      "base64"
    );
  }
  let binary = "";
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...Array.from(sub));
  }
  return btoa(binary);
}

export function arrayBufferToBase64Fast(buffer: ArrayBuffer): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(buffer).toString("base64");
  }
  return uint8ArrayToBase64Fast(new Uint8Array(buffer));
}

export function base64ToUint8ArrayFast(base64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(base64, "base64");
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToDataUrlFast(bytes: Uint8Array, mimeType: string): string {
  return `data:${mimeType};base64,${uint8ArrayToBase64Fast(bytes)}`;
}
