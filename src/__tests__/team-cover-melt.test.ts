// filepath: src/__tests__/team-cover-melt.test.ts
import { describe, expect, it } from "vitest";
import {
  TEAM_COVER_PHOTO_MELT_MASK,
  TEAM_COVER_PHOTO_MELT_STYLE,
} from "@/lib/liff/team-cover-melt";

describe("Team header cover photo-melt mask specification", () => {
  it("fades smoothly from opaque top to fully transparent bottom (100%)", () => {
    expect(TEAM_COVER_PHOTO_MELT_MASK).toContain("linear-gradient(to bottom");
    expect(TEAM_COVER_PHOTO_MELT_MASK).toContain("0%");
    expect(TEAM_COVER_PHOTO_MELT_MASK).toContain("rgba(0,0,0,0) 100%");
    expect(TEAM_COVER_PHOTO_MELT_STYLE.maskImage).toBe(TEAM_COVER_PHOTO_MELT_MASK);
    expect(TEAM_COVER_PHOTO_MELT_STYLE.WebkitMaskImage).toBe(TEAM_COVER_PHOTO_MELT_MASK);
  });
});
