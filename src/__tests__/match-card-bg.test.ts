// filepath: src/__tests__/match-card-bg.test.ts
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MATCH_RESULT_PHOTO_MELT_POOL,
  SCHEDULED_MATCH_PHOTO_MELT_ASSET,
  pickDeterministicMatchBgIndex,
  resolveMatchCardPhotoMelt,
  resolveMatchCardStatusModel,
} from "@/lib/liff/match-card-bg";

describe("MatchScoreCard photo-melt background resolver", () => {
  it("always returns the scorebook photo for scheduled matches", () => {
    expect(
      resolveMatchCardPhotoMelt({
        matchId: "match-001",
        isScheduledMatch: true,
        isRainout: false,
      })
    ).toEqual(SCHEDULED_MATCH_PHOTO_MELT_ASSET);
  });

  it("returns null only when the match is rained out", () => {
    expect(
      resolveMatchCardPhotoMelt({
        matchId: "match-003",
        isScheduledMatch: false,
        isRainout: true,
      })
    ).toBeNull();
  });

  it("deterministically assigns one of the 5 post-game photos for finished/live matches regardless of video without flickering", () => {
    const first = resolveMatchCardPhotoMelt({
      matchId: "finished-match-abc",
      isScheduledMatch: false,
      isRainout: false,
    });
    const second = resolveMatchCardPhotoMelt({
      matchId: "finished-match-abc",
      isScheduledMatch: false,
      isRainout: false,
    });

    expect(first).not.toBeNull();
    expect(first).toEqual(second);
    expect(MATCH_RESULT_PHOTO_MELT_POOL).toContainEqual(first);
  });

  it("spreads sequential match IDs across all 5 pool images", () => {
    const hitIndices = new Set<number>();
    for (let i = 1; i <= 40; i++) {
      hitIndices.add(
        pickDeterministicMatchBgIndex(
          `match-${i}`,
          MATCH_RESULT_PHOTO_MELT_POOL.length
        )
      );
    }
    expect(hitIndices.size).toBe(MATCH_RESULT_PHOTO_MELT_POOL.length);
  });

  it("ensures every referenced WebP asset exists under public/", () => {
    const publicDir = resolve(process.cwd(), "public");
    const allAssets = [
      SCHEDULED_MATCH_PHOTO_MELT_ASSET,
      ...MATCH_RESULT_PHOTO_MELT_POOL,
    ];
    for (const asset of allAssets) {
      const filePath = resolve(publicDir, asset.src.replace(/^\//, ""));
      expect(existsSync(filePath), `Missing asset: ${filePath}`).toBe(true);
    }
  });
});

describe("MatchScoreCard 3-lamp status & WIN/LOSE/DRAW score plate resolver", () => {
  const fixedNowMs = new Date("2026-11-30T03:00:00.000Z").getTime();

  it("lights up all 3 lamps (scorebook, photo, video) and resolves WIN when myScore > opponentScore", () => {
    const status = resolveMatchCardStatusModel(
      {
        id: "m-win",
        date: "2026/11/08 09:00",
        status: "finished",
        myScore: 7,
        opponentScore: 4,
        matchType: "official",
        tournamentName: "秋季大会 準決勝",
        battingOrder: "first",
        hasScorebook: true,
        hasPhotos: true,
        photoCount: 12,
        galleryAlbumId: "album-123",
        youtubeUrl: "https://www.youtube.com/watch?v=qkRUcYHJ1JI",
      },
      "OP戦",
      fixedNowMs
    );

    expect(status.hasScorebook).toBe(true);
    expect(status.hasPhotos).toBe(true);
    expect(status.hasVideo).toBe(true);
    expect(status.photoGalleryHref).toBe("/liff/gallery?albumId=album-123");
    expect(status.resultKind).toBe("win");
    expect(status.resultCapLabel).toBe("WIN");
    expect(status.mySideSublabel).toBe("自・先");
    expect(status.headerTournamentLabel).toBe("秋季大会 準決勝");
  });

  it("keeps unlit lamps off and resolves LOSE / DRAW accurately regardless of batting order", () => {
    const loseStatus = resolveMatchCardStatusModel(
      {
        id: "m-lose",
        date: "2026/11/08 08:30",
        status: "finished",
        myScore: 0,
        opponentScore: 17,
        matchType: "practice",
        tournamentName: "OP戦",
        battingOrder: "second",
        hasScorebook: true,
        hasPhotos: false,
        photoCount: 0,
        youtubeUrl: null,
      },
      "OP戦",
      fixedNowMs
    );

    expect(loseStatus.hasScorebook).toBe(true);
    expect(loseStatus.hasPhotos).toBe(false);
    expect(loseStatus.hasVideo).toBe(false);
    expect(loseStatus.resultKind).toBe("lose");
    expect(loseStatus.resultCapLabel).toBe("LOSE");
    expect(loseStatus.mySideSublabel).toBe("自・後");
    expect(loseStatus.headerTournamentLabel).toBeNull();

    const drawStatus = resolveMatchCardStatusModel(
      {
        id: "m-draw",
        date: "2026/10/25 13:00",
        status: "finished",
        myScore: 12,
        opponentScore: 12,
        matchType: "practice",
        battingOrder: "second",
        hasScorebook: false,
        photoCount: 4,
        youtubeUrl: "https://youtu.be/L25-Iw6kJ7w",
      },
      "OP戦",
      fixedNowMs
    );

    expect(drawStatus.hasScorebook).toBe(false);
    expect(drawStatus.hasPhotos).toBe(true);
    expect(drawStatus.hasVideo).toBe(true);
    expect(drawStatus.photoGalleryHref).toBe("/liff/gallery?matchId=m-draw");
    expect(drawStatus.resultKind).toBe("draw");
    expect(drawStatus.resultCapLabel).toBe("DRAW");
    expect(drawStatus.isFinished).toBe(true);
    expect(drawStatus.showLineupAction).toBe(false);
  });

  it("hides lineup edit button on finished and rainout cards while keeping it for scheduled and live matches", () => {
    const scheduled = resolveMatchCardStatusModel(
      {
        id: "m-sched",
        date: "2026/12/06 09:00",
        status: "scheduled",
        myScore: 0,
        opponentScore: 0,
      },
      "OP戦",
      fixedNowMs
    );
    expect(scheduled.isFinished).toBe(false);
    expect(scheduled.showLineupAction).toBe(true);

    const live = resolveMatchCardStatusModel(
      {
        id: "m-live",
        date: "2026/11/30 10:00",
        status: "live",
        myScore: 3,
        opponentScore: 2,
      },
      "OP戦",
      fixedNowMs
    );
    expect(live.isFinished).toBe(false);
    expect(live.showLineupAction).toBe(true);

    const finished = resolveMatchCardStatusModel(
      {
        id: "m-fin",
        date: "2026/11/20 10:00",
        status: "finished",
        myScore: 5,
        opponentScore: 3,
      },
      "OP戦",
      fixedNowMs
    );
    expect(finished.isFinished).toBe(true);
    expect(finished.showLineupAction).toBe(false);

    const rainout = resolveMatchCardStatusModel(
      {
        id: "m-rain",
        date: "2026/11/21 10:00",
        status: "rainout",
        myScore: 0,
        opponentScore: 0,
      },
      "OP戦",
      fixedNowMs
    );
    expect(rainout.showLineupAction).toBe(false);
  });
});

