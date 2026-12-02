// filepath: src/lib/liff/squad-sort.ts
/**
 * 🔀 チーム編成一覧 共通ソートエンジン（Single Source of Truth）
 *
 * - クラブ内の編成一覧（/liff/admin/teams, /liff/team, /liff/admin）
 * - ヘッダーのチーム切り替え（/api/liff/hub ➔ LiffHeader）
 * - 公式LINE 1対1チャットの編成切替メニュー（chat-bot.ts）
 * 全画面・全APIで一貫した表示順を適用する（DB依存ゼロ）。
 */

export type SquadSortPreset =
  | "year_desc_tier"
  | "tier_year_desc"
  | "name_asc"
  | "created_desc"
  | "created_asc";

export interface SquadSortPresetOption {
  id: SquadSortPreset;
  label: string;
  shortLabel: string;
  description: string;
}

export const SQUAD_SORT_PRESETS: readonly SquadSortPresetOption[] = [
  {
    id: "year_desc_tier",
    label: "年度（新→古）× 区分順（A→B→C）",
    shortLabel: "年度×区分",
    description: "最新年度を先頭に、A・B・C の区分順で整列",
  },
  {
    id: "tier_year_desc",
    label: "区分順（A→B→C）× 年度（新→古）",
    shortLabel: "区分×年度",
    description: "Aチーム・Bチームなど区分ごとにまとめて整列",
  },
  {
    id: "name_asc",
    label: "編成名（昇順）",
    shortLabel: "編成名順",
    description: "編成名の五十音・英数字順で整列",
  },
  {
    id: "created_desc",
    label: "作成日（新しい順）",
    shortLabel: "新しい順",
    description: "新しく追加した編成を上にして整列",
  },
  {
    id: "created_asc",
    label: "作成日（古い順）",
    shortLabel: "古い順",
    description: "最初に作成した編成を上にして整列",
  },
] as const;

export interface SquadSortableItem {
  id: string;
  name: string;
  year?: number | null;
  tier?: string | null;
  sortOrder?: number | null;
  createdAt?: Date | string | number | null;
}

export interface MultiOrgSortableTeam extends SquadSortableItem {
  organizationId?: string | null;
  orgName?: string | null;
}

/**
 * 編成区分（tier）の並び順ランクを返す。
 * ALL（全体統合）→ A（1軍）→ B（2軍）→ C（3軍）→ D → その他
 */
export function getTierSortRank(tier?: string | null): number {
  const normalized = (tier || "").trim().toUpperCase();
  if (!normalized) return 50;
  if (normalized === "ALL" || normalized === "全体" || normalized === "TOP") return 0;
  if (normalized === "A" || normalized === "1軍" || normalized === "Aチーム") return 1;
  if (normalized === "B" || normalized === "2軍" || normalized === "Bチーム") return 2;
  if (normalized === "C" || normalized === "3軍" || normalized === "Cチーム") return 3;
  if (normalized === "D" || normalized === "4軍" || normalized === "Dチーム") return 4;
  return 20;
}

function toTimestampMs(value?: Date | string | number | null): number {
  if (value == null) return 0;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeSortOrder(value?: number | null): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

function compareNamesJa(a: string, b: string): number {
  return (a || "").localeCompare(b || "", "ja", {
    numeric: true,
    sensitivity: "base",
  });
}

/**
 * デフォルト（sortOrder 未設定時・同値時）の編成比較関数：
 * 年度（降順）→ 区分順（ALL→A→B→C）→ 編成名（昇順）→ 作成日（降順）→ ID（昇順）
 */
export function compareSquadsByDefaultOrder(
  a: SquadSortableItem,
  b: SquadSortableItem
): number {
  const yearDiff = (b.year ?? 0) - (a.year ?? 0);
  if (yearDiff !== 0) return yearDiff;

  const tierDiff = getTierSortRank(a.tier) - getTierSortRank(b.tier);
  if (tierDiff !== 0) return tierDiff;

  const nameDiff = compareNamesJa(a.name, b.name);
  if (nameDiff !== 0) return nameDiff;

  const createdDiff = toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt);
  if (createdDiff !== 0) return createdDiff;

  return a.id.localeCompare(b.id);
}

/**
 * カスタム表示順（teams.sort_order）優先の比較関数。
 * sortOrder が設定されている編成を優先して昇順に並べ、未設定・同値はデフォルト順で安定ソートする。
 */
export function compareSquadsByCustomOrder(
  a: SquadSortableItem,
  b: SquadSortableItem
): number {
  const orderA = normalizeSortOrder(a.sortOrder);
  const orderB = normalizeSortOrder(b.sortOrder);

  if (orderA !== null && orderB !== null && orderA !== orderB) {
    return orderA - orderB;
  }
  if (orderA !== null && orderB === null) {
    return -1;
  }
  if (orderA === null && orderB !== null) {
    return 1;
  }

  return compareSquadsByDefaultOrder(a, b);
}

/**
 * 同一クラブ内の編成一覧を保存済みカスタム順（未設定時はデフォルト順）で整列する。
 */
export function sortSquadsByCustomOrder<T extends SquadSortableItem>(
  items: readonly T[]
): T[] {
  return [...items].sort(compareSquadsByCustomOrder);
}

/**
 * 指定プリセットに従って編成一覧を整列する（管理画面のクイック並び替え用）。
 */
export function sortSquadsByPreset<T extends SquadSortableItem>(
  items: readonly T[],
  preset: SquadSortPreset
): T[] {
  const copy = [...items];
  copy.sort((a, b) => {
    switch (preset) {
      case "year_desc_tier":
        return compareSquadsByDefaultOrder(a, b);

      case "tier_year_desc": {
        const tierDiff = getTierSortRank(a.tier) - getTierSortRank(b.tier);
        if (tierDiff !== 0) return tierDiff;
        const yearDiff = (b.year ?? 0) - (a.year ?? 0);
        if (yearDiff !== 0) return yearDiff;
        const nameDiff = compareNamesJa(a.name, b.name);
        if (nameDiff !== 0) return nameDiff;
        return a.id.localeCompare(b.id);
      }

      case "name_asc": {
        const nameDiff = compareNamesJa(a.name, b.name);
        if (nameDiff !== 0) return nameDiff;
        return compareSquadsByDefaultOrder(a, b);
      }

      case "created_desc": {
        const createdDiff =
          toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt);
        if (createdDiff !== 0) return createdDiff;
        return compareSquadsByDefaultOrder(a, b);
      }

      case "created_asc": {
        const createdDiff =
          toTimestampMs(a.createdAt) - toTimestampMs(b.createdAt);
        if (createdDiff !== 0) return createdDiff;
        return compareSquadsByDefaultOrder(a, b);
      }

      default:
        return compareSquadsByCustomOrder(a, b);
    }
  });
  return copy;
}

/**
 * 複数クラブ（organization）が混在し得るチーム切り替え一覧（ヘッダー・公式LINEチャット等）を整列する。
 * - 同一クラブの編成は必ずまとまって並び、クラブ内では `sortSquadsByCustomOrder`（設定済み sortOrder 順）に従う。
 * - クラブ間は、最新年度（降順）→ クラブ名（日本語昇順）→ 最新作成日（降順）で安定整列する。
 */
export function sortMultiOrgTeamsForSwitcher<T extends MultiOrgSortableTeam>(
  items: readonly T[]
): T[] {
  if (items.length <= 1) return [...items];

  const groups = new Map<string, T[]>();
  for (const item of items) {
    const groupKey = (item.organizationId || "").trim() || `__single__:${item.id}`;
    const bucket = groups.get(groupKey);
    if (bucket) {
      bucket.push(item);
    } else {
      groups.set(groupKey, [item]);
    }
  }

  const sortedGroups = Array.from(groups.entries()).map(([groupKey, list]) => {
    const sortedList = sortSquadsByCustomOrder(list);
    const maxYear = sortedList.reduce(
      (max, item) => Math.max(max, item.year ?? 0),
      0
    );
    const maxCreatedMs = sortedList.reduce(
      (max, item) => Math.max(max, toTimestampMs(item.createdAt)),
      0
    );
    const label =
      (sortedList[0]?.orgName || "").trim() ||
      (sortedList[0]?.name || "").trim();
    return { groupKey, list: sortedList, maxYear, maxCreatedMs, label };
  });

  sortedGroups.sort((a, b) => {
    const yearDiff = b.maxYear - a.maxYear;
    if (yearDiff !== 0) return yearDiff;
    const labelDiff = compareNamesJa(a.label, b.label);
    if (labelDiff !== 0) return labelDiff;
    const createdDiff = b.maxCreatedMs - a.maxCreatedMs;
    if (createdDiff !== 0) return createdDiff;
    return a.groupKey.localeCompare(b.groupKey);
  });

  return sortedGroups.flatMap((g) => g.list);
}
