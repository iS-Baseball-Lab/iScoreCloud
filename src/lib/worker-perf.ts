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

export { BoundedVersionedCache } from "@/lib/versioned-cache";
import { BoundedVersionedCache } from "@/lib/versioned-cache";

const STATS_CACHE_MAX_JSON_CHARS = 512_000;
const teamStatsJsonCache = new BoundedVersionedCache<string>({
  maxEntries: 24,
  ttlMs: 5 * 60 * 1000,
});

/**
 * `/api/liff/stats` が参照する全テーブル（teams/organizations/matches/snapshots/players/at_bats/base_advances/play_logs/match_lineups/tournaments/venues）の
 * 軽量バージョン指紋を D1 単一クエリで取得する。
 * データ更新直後に指紋が変化するため、陳腐化を防ぎつつ巨大スナップショット読取＆集計 CPU をスキップできる。
 */
export async function computeTeamStatsVersionKey(
  d1: D1Database,
  teamId: string
): Promise<string | null> {
  try {
    const row = await d1
      .prepare(
        `SELECT
          (SELECT COALESCE(t.name,'') || '|' || COALESCE(t.manager_name,'') || '|' || COALESCE(t.year,0) || '|' ||
                  COALESCE(o.name,'') || '|' || COALESCE(o.logo_image_url,'') || '|' || COALESCE(o.cover_image_url,'')
             FROM teams t LEFT JOIN organizations o ON t.organization_id = o.id
            WHERE t.id = ?1) AS teamSig,
          (SELECT COUNT(*) || ':' || COALESCE(SUM(CASE WHEN status = 'finished' THEN 1 ELSE 0 END), 0) || ':' ||
                  COALESCE(SUM(COALESCE(my_score,0) * 31 + COALESCE(opponent_score,0) * 17 +
                               COALESCE(my_hits,0) * 7 + COALESCE(opponent_hits,0) * 5 +
                               COALESCE(my_errors,0) * 3 + COALESCE(opponent_errors,0) +
                               COALESCE(innings,0) +
                               CASE WHEN is_cold_game THEN 1 ELSE 0 END +
                               CASE WHEN is_tiebreaker THEN 2 ELSE 0 END), 0) || ':' ||
                  COALESCE(SUM(LENGTH(COALESCE(opponent,'')) + LENGTH(COALESCE(date,'')) +
                               LENGTH(COALESCE(match_type,'')) + LENGTH(COALESCE(batting_order,'')) +
                               LENGTH(COALESCE(my_inning_scores,'')) + LENGTH(COALESCE(opponent_inning_scores,'')) +
                               LENGTH(COALESCE(surface_details,'')) + LENGTH(COALESCE(tournament_id,'')) +
                               LENGTH(COALESCE(venue_id,''))), 0) || ':' ||
                  COALESCE(MAX(created_at), 0)
             FROM matches WHERE team_id = ?1) AS matchSig,
          (SELECT COUNT(*) || ':' || COALESCE(MAX(s.updated_at), 0) || ':' ||
                  COALESCE(SUM(LENGTH(COALESCE(s.top_at_bats_json,'')) + LENGTH(COALESCE(s.bottom_at_bats_json,'')) +
                               LENGTH(COALESCE(s.top_structure_json,'')) + LENGTH(COALESCE(s.bottom_structure_json,''))), 0)
             FROM match_scorebook_snapshots s
            INNER JOIN matches m ON s.match_id = m.id
            WHERE m.team_id = ?1) AS snapSig,
          (SELECT COUNT(*) || ':' || COALESCE(SUM(LENGTH(COALESCE(name,'')) + LENGTH(COALESCE(uniform_number,''))), 0) || ':' ||
                  COALESCE(MAX(created_at), 0)
             FROM players WHERE team_id = ?1) AS playerSig,
          (SELECT COUNT(*) || ':' || COALESCE(MAX(ab.created_at), 0) || ':' || COALESCE(SUM(LENGTH(COALESCE(ab.result,''))), 0)
             FROM at_bats ab
            INNER JOIN matches m ON ab.match_id = m.id
            WHERE m.team_id = ?1) AS abSig,
          (SELECT COUNT(*) || ':' || COALESCE(MAX(ba.created_at), 0)
             FROM base_advances ba
            INNER JOIN matches m ON ba.match_id = m.id
            WHERE m.team_id = ?1) AS advSig,
          (SELECT COUNT(*) || ':' || COALESCE(MAX(pl.created_at), 0) || ':' || COALESCE(SUM(LENGTH(COALESCE(pl.description,''))), 0)
             FROM play_logs pl
            INNER JOIN matches m ON pl.match_id = m.id
            WHERE m.team_id = ?1) AS plSig,
          (SELECT COUNT(*)
             FROM match_lineups ml
            INNER JOIN matches m ON ml.match_id = m.id
            WHERE m.team_id = ?1) AS luSig,
          (SELECT COALESCE(SUM(LENGTH(COALESCE(tr.name,''))), 0)
             FROM tournaments tr
            WHERE tr.id IN (SELECT tournament_id FROM matches WHERE team_id = ?1 AND tournament_id IS NOT NULL)) AS trSig,
          (SELECT COALESCE(SUM(LENGTH(COALESCE(v.name,'')) + LENGTH(COALESCE(v.short_name,''))), 0)
             FROM venues v
            WHERE v.id IN (SELECT venue_id FROM matches WHERE team_id = ?1 AND venue_id IS NOT NULL)) AS vSig`
      )
      .bind(teamId)
      .first<Record<string, string | number | null>>();
    if (!row) return null;
    return [
      row.teamSig ?? "",
      row.matchSig ?? "",
      row.snapSig ?? "",
      row.playerSig ?? "",
      row.abSig ?? "",
      row.advSig ?? "",
      row.plSig ?? "",
      row.luSig ?? "",
      row.trSig ?? "",
      row.vSig ?? "",
    ].join("#");
  } catch {
    return null;
  }
}

export function getCachedTeamStatsJson(
  teamId: string,
  versionKey: string
): string | undefined {
  return teamStatsJsonCache.get(teamId, versionKey);
}

export function setCachedTeamStatsJson(
  teamId: string,
  versionKey: string,
  jsonText: string
): void {
  if (jsonText.length <= STATS_CACHE_MAX_JSON_CHARS) {
    teamStatsJsonCache.set(teamId, versionKey, jsonText);
  }
}
