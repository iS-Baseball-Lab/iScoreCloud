// filepath: src/lib/intl-fast.ts
/**
 * クライアント・Cloudflare Worker 双方から安全に利用できる軽量 Intl / 日付ヘルパー
 * （D1・Drizzle・Node専用APIへの依存ゼロ）
 */

const JA_WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"] as const;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export const JA_COLLATOR = new Intl.Collator("ja");
export const JA_NUMERIC_COLLATOR = new Intl.Collator("ja", { numeric: true });
export const JA_SENSITIVITY_BASE_NUMERIC_COLLATOR = new Intl.Collator("ja", {
  numeric: true,
  sensitivity: "base",
});
export const JA_NUMBER_FORMAT = new Intl.NumberFormat("ja-JP");

export function compareJa(
  a: string | null | undefined,
  b: string | null | undefined
): number {
  return JA_COLLATOR.compare(a ?? "", b ?? "");
}

export function compareJaNumeric(
  a: string | null | undefined,
  b: string | null | undefined
): number {
  return JA_NUMERIC_COLLATOR.compare(a ?? "", b ?? "");
}

export function compareJaBaseNumeric(
  a: string | null | undefined,
  b: string | null | undefined
): number {
  return JA_SENSITIVITY_BASE_NUMERIC_COLLATOR.compare(a ?? "", b ?? "");
}

export function formatJaNumber(value: number): string {
  return JA_NUMBER_FORMAT.format(value);
}

/**
 * `d.toLocaleDateString("ja-JP", { month: "numeric", day: "numeric", weekday: "short" })`
 * と同一出力（例: `"10/10(土)"`）を Intl 生成ゼロで算出する。
 */
export function formatJaMonthDayWeekday(d: Date): string {
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getMonth() + 1}/${d.getDate()}(${JA_WEEKDAYS[d.getDay()]})`;
}

/**
 * `d.toLocaleDateString("ja-JP", { year: "numeric", month: "2-digit", day: "2-digit" })`
 * と同一出力（例: `"2026/05/03"`）を Intl 生成ゼロで算出する。
 */
export function formatJaYmdSlash(d: Date): string {
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}/${m}/${day}`;
}

/**
 * JST (UTC+9 固定、夏時間なし) の YYYY-MM-DD を `new Intl.DateTimeFormat` なしで高速算出する。
 */
export function getJstDateKeyFast(date: Date = new Date()): string {
  const jst = new Date(date.getTime() + JST_OFFSET_MS);
  const y = jst.getUTCFullYear();
  const m = String(jst.getUTCMonth() + 1).padStart(2, "0");
  const d = String(jst.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * JST (UTC+9 固定) の年月日パーツを `new Intl.DateTimeFormat` なしで高速算出する。
 */
export function getJstYmdPartsFast(date: Date = new Date()): {
  year: number;
  month: number;
  day: number;
  dateKey: string;
} {
  const jst = new Date(date.getTime() + JST_OFFSET_MS);
  const year = jst.getUTCFullYear();
  const month = jst.getUTCMonth() + 1;
  const day = jst.getUTCDate();
  const dateKey = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { year, month, day, dateKey };
}

/**
 * Unix 秒を JST (UTC+9 固定) の `"M/D HH:MM"` 文字列へ `Intl.DateTimeFormat` 生成ゼロで変換する。
 */
export function formatJstShortMonthDayTime(unixSec: number): string {
  if (!unixSec || unixSec <= 0 || !Number.isFinite(unixSec)) return "";
  const jst = new Date(unixSec * 1000 + JST_OFFSET_MS);
  if (Number.isNaN(jst.getTime())) return "";
  const m = jst.getUTCMonth() + 1;
  const d = jst.getUTCDate();
  const hh = String(jst.getUTCHours()).padStart(2, "0");
  const mm = String(jst.getUTCMinutes()).padStart(2, "0");
  return `${m}/${d} ${hh}:${mm}`;
}
