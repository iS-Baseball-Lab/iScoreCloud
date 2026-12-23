// filepath: src/__tests__/scorebook-grid-edges.test.ts
import { describe, expect, it } from "vitest";
import { syncStructureBoxesFromCorners } from "@/lib/liff/scorebook-grid";
import { clampSingleCornerInQuad } from "@/app/liff/tools/scorebook-import/_components/FourCornerFineTuner";
import type { ScorebookSheetStructure } from "@/types/scorebook-v2";

function createMinimalStructure(): ScorebookSheetStructure {
  return {
    isTop: true,
    isMyTeamBatting: true,
    lineupRightX: 310,
    totalRuns: 0,
    totalHits: 0,
    totalErrors: 0,
    batters: Array.from({ length: 9 }, (_, i) => ({
      battingOrder: i + 1,
      name: `選手${i + 1}`,
      uniformNumber: String(i + 1),
      position: String(i + 1),
      playerId: null,
      substitutions: [],
    })),
    pitchers: [],
    innings: Array.from({ length: 7 }, (_, i) => ({
      inning: i + 1,
      columnCount: 1,
      runs: 0,
      hits: 0,
    })),
  };
}

describe("scorebook-grid edge-to-edge calibration bounds", () => {
  it("allows right and bottom corners to reach exact 1000 and top/left to reach 0", () => {
    const base = createMinimalStructure();
    const synced = syncStructureBoxesFromCorners(base, {
      tl: [0, 0],
      tr: [1000, 0],
      br: [1000, 1000],
      bl: [0, 1000],
    });

    expect(synced.gridCorners).toEqual({
      tl: [0, 0],
      tr: [1000, 0],
      br: [1000, 1000],
      bl: [0, 1000],
    });
    expect(synced.innings[synced.innings.length - 1]?.columnBox?.[3]).toBe(1000);
    expect(synced.batters[synced.batters.length - 1]?.rowBox?.[2]).toBe(1000);
    expect(synced.batters[0]?.rowBox?.[0]).toBe(0);
  });

  it("allows skewed right/bottom edges up to 998-1000 without snapping back to 992", () => {
    const base = createMinimalStructure();
    const synced = syncStructureBoxesFromCorners(base, {
      tl: [295, 8],
      tr: [999, 12],
      br: [1000, 1000],
      bl: [290, 998],
    });

    expect(synced.gridCorners?.tr).toEqual([999, 12]);
    expect(synced.gridCorners?.br).toEqual([1000, 1000]);
    expect(synced.gridCorners?.bl).toEqual([290, 998]);
    expect(synced.gridCorners?.tl).toEqual([295, 8]);
  });

  it("clamps out-of-range coordinates into 0..1000 while preserving minimum quad dimensions", () => {
    const base = createMinimalStructure();
    const synced = syncStructureBoxesFromCorners(base, {
      tl: [960, 950],
      tr: [1050, 950],
      br: [1050, 1050],
      bl: [960, 1050],
    });

    expect(synced.gridCorners?.tr[0]).toBe(1000);
    expect(synced.gridCorners?.tl[0]).toBe(920);
    expect(synced.gridCorners?.br[1]).toBe(1000);
    expect(synced.gridCorners?.tr[1]).toBe(880);
  });

  it("clampSingleCornerInQuad allows dragging tr and br all the way to 1000", () => {
    const corners = {
      tl: [300, 20] as [number, number],
      tr: [980, 20] as [number, number],
      br: [980, 980] as [number, number],
      bl: [300, 980] as [number, number],
    };

    expect(clampSingleCornerInQuad(corners, "tr", 1020, -10, 90, 125)).toEqual([
      1000, 0,
    ]);
    expect(clampSingleCornerInQuad(corners, "br", 1020, 1030, 90, 125)).toEqual([
      1000, 1000,
    ]);
  });
});
