import { describe, expect, it } from "vitest";
import {
  getTierSortRank,
  sortMultiOrgTeamsForSwitcher,
  sortSquadsByCustomOrder,
  sortSquadsByPreset,
  type MultiOrgSortableTeam,
  type SquadSortableItem,
} from "@/lib/liff/squad-sort";

describe("squad-sort", () => {
  const sampleSquads: SquadSortableItem[] = [
    {
      id: "sq-2025-a",
      name: "2025年度 Aチーム",
      year: 2025,
      tier: "A",
      sortOrder: null,
      createdAt: "2025-04-01T00:00:00.000Z",
    },
    {
      id: "sq-2026-c",
      name: "2026年度 Cチーム",
      year: 2026,
      tier: "C",
      sortOrder: null,
      createdAt: "2026-03-01T00:00:00.000Z",
    },
    {
      id: "sq-2026-a",
      name: "2026年度 Aチーム",
      year: 2026,
      tier: "A",
      sortOrder: null,
      createdAt: "2026-01-10T00:00:00.000Z",
    },
    {
      id: "sq-2026-b",
      name: "2026年度 Bチーム",
      year: 2026,
      tier: "B",
      sortOrder: null,
      createdAt: "2026-02-15T00:00:00.000Z",
    },
  ];

  it("sortOrder 未設定時は 年度降順 → 区分順(ALL→A→B→C) → 編成名順 で整列する", () => {
    const sorted = sortSquadsByCustomOrder(sampleSquads);
    expect(sorted.map((s) => s.id)).toEqual([
      "sq-2026-a",
      "sq-2026-b",
      "sq-2026-c",
      "sq-2025-a",
    ]);
  });

  it("カスタム sortOrder が設定されている編成を数値昇順で最優先に並べる", () => {
    const custom: SquadSortableItem[] = [
      { ...sampleSquads[0], sortOrder: 0 }, // 2025 A -> 1番目
      { ...sampleSquads[1], sortOrder: 1 }, // 2026 C -> 2番目
      { ...sampleSquads[2], sortOrder: 3 }, // 2026 A -> 4番目
      { ...sampleSquads[3], sortOrder: 2 }, // 2026 B -> 3番目
    ];
    const sorted = sortSquadsByCustomOrder(custom);
    expect(sorted.map((s) => s.id)).toEqual([
      "sq-2025-a",
      "sq-2026-c",
      "sq-2026-b",
      "sq-2026-a",
    ]);
  });

  it("sortOrder 設定済みと未設定が混在する場合、設定済みが先頭・未設定は末尾でデフォルト順に並ぶ", () => {
    const mixed: SquadSortableItem[] = [
      { ...sampleSquads[0], sortOrder: null },
      { ...sampleSquads[1], sortOrder: 0 },
      { ...sampleSquads[2], sortOrder: null },
      { ...sampleSquads[3], sortOrder: 1 },
    ];
    const sorted = sortSquadsByCustomOrder(mixed);
    expect(sorted.map((s) => s.id)).toEqual([
      "sq-2026-c",
      "sq-2026-b",
      "sq-2026-a",
      "sq-2025-a",
    ]);
  });

  it("各種クイックプリセットが仕様どおりに整列する", () => {
    expect(
      sortSquadsByPreset(sampleSquads, "year_desc_tier").map((s) => s.id)
    ).toEqual(["sq-2026-a", "sq-2026-b", "sq-2026-c", "sq-2025-a"]);

    expect(
      sortSquadsByPreset(sampleSquads, "tier_year_desc").map((s) => s.id)
    ).toEqual(["sq-2026-a", "sq-2025-a", "sq-2026-b", "sq-2026-c"]);

    expect(
      sortSquadsByPreset(sampleSquads, "name_asc").map((s) => s.id)
    ).toEqual(["sq-2025-a", "sq-2026-a", "sq-2026-b", "sq-2026-c"]);

    expect(
      sortSquadsByPreset(sampleSquads, "created_desc").map((s) => s.id)
    ).toEqual(["sq-2026-c", "sq-2026-b", "sq-2026-a", "sq-2025-a"]);

    expect(
      sortSquadsByPreset(sampleSquads, "created_asc").map((s) => s.id)
    ).toEqual(["sq-2025-a", "sq-2026-a", "sq-2026-b", "sq-2026-c"]);
  });

  it("getTierSortRank が ALL/A/B/C および 1軍/2軍 を正しくランク付けする", () => {
    expect(getTierSortRank("ALL")).toBeLessThan(getTierSortRank("A"));
    expect(getTierSortRank("A")).toBeLessThan(getTierSortRank("B"));
    expect(getTierSortRank("B")).toBeLessThan(getTierSortRank("C"));
    expect(getTierSortRank("1軍")).toBe(getTierSortRank("A"));
    expect(getTierSortRank("2軍")).toBe(getTierSortRank("B"));
  });

  it("複数クラブ混在の切替リストでは同一クラブをグルーピングし、各クラブ内で sortOrder 順を維持する", () => {
    const multiOrg: MultiOrgSortableTeam[] = [
      {
        id: "orgB-2",
        organizationId: "org-b",
        orgName: "イーグルス",
        name: "Bチーム",
        year: 2026,
        tier: "B",
        sortOrder: 0,
      },
      {
        id: "orgA-2",
        organizationId: "org-a",
        orgName: "アローズ",
        name: "2026年度 Bチーム",
        year: 2026,
        tier: "B",
        sortOrder: 0,
      },
      {
        id: "orgB-1",
        organizationId: "org-b",
        orgName: "イーグルス",
        name: "Aチーム",
        year: 2026,
        tier: "A",
        sortOrder: 1,
      },
      {
        id: "orgA-1",
        organizationId: "org-a",
        orgName: "アローズ",
        name: "2026年度 Aチーム",
        year: 2026,
        tier: "A",
        sortOrder: 1,
      },
    ];

    const sorted = sortMultiOrgTeamsForSwitcher(multiOrg);
    expect(sorted.map((t) => t.id)).toEqual([
      "orgA-2",
      "orgA-1",
      "orgB-2",
      "orgB-1",
    ]);
  });
});
