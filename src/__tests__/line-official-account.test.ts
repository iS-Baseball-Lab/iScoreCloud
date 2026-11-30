// filepath: src/__tests__/line-official-account.test.ts
import { describe, expect, it, vi } from "vitest";
import type { Liff } from "@line/liff";
import {
  DEFAULT_LINE_OFFICIAL_ACCOUNT_ID,
  buildLineOfficialAccountAddUrl,
  normalizeLineOfficialAccountId,
  resolveOfficialAccountFriendship,
  shouldRenderOfficialAccountHomeBanner,
} from "@/lib/line-official-account";

describe("line-official-account helper", () => {
  it("normalizes Basic IDs with or without leading @", () => {
    expect(normalizeLineOfficialAccountId(undefined)).toBe(
      DEFAULT_LINE_OFFICIAL_ACCOUNT_ID
    );
    expect(normalizeLineOfficialAccountId("261gfepc")).toBe("@261gfepc");
    expect(normalizeLineOfficialAccountId(" @261gfepc ")).toBe("@261gfepc");
  });

  it("builds standard line.me add-friend URL and respects explicit override URL", () => {
    expect(buildLineOfficialAccountAddUrl({ accountId: "@261gfepc" })).toBe(
      "https://line.me/R/ti/p/@261gfepc"
    );
    expect(
      buildLineOfficialAccountAddUrl({
        overrideUrl: "https://lin.ee/AbCdEfG",
        accountId: "@261gfepc",
      })
    ).toBe("https://lin.ee/AbCdEfG");
  });

  it("safely resolves LIFF getFriendship() status without throwing on errors or logged-out states", async () => {
    expect(await resolveOfficialAccountFriendship(null)).toBeNull();

    const loggedOutLiff = {
      isLoggedIn: () => false,
      getFriendship: vi.fn(),
    } as unknown as Liff;
    expect(await resolveOfficialAccountFriendship(loggedOutLiff)).toBeNull();

    const friendLiff = {
      isLoggedIn: () => true,
      getFriendship: vi.fn().mockResolvedValue({ friendFlag: true }),
    } as unknown as Liff;
    expect(await resolveOfficialAccountFriendship(friendLiff)).toBe(true);

    const nonFriendLiff = {
      isLoggedIn: () => true,
      getFriendship: vi.fn().mockResolvedValue({ friendFlag: false }),
    } as unknown as Liff;
    expect(await resolveOfficialAccountFriendship(nonFriendLiff)).toBe(false);

    const throwingLiff = {
      isLoggedIn: () => true,
      getFriendship: vi.fn().mockRejectedValue(new Error("OA not linked")),
    } as unknown as Liff;
    expect(await resolveOfficialAccountFriendship(throwingLiff)).toBeNull();
  });

  it("prevents SSR/hydration/async reload flicker while keeping banner visible for non-friends", () => {
    // Static HTML / pre-hydration must never render banner (zero reload flicker)
    expect(
      shouldRenderOfficialAccountHomeBanner({
        mounted: false,
        dismissed: false,
        cachedConfirmedFriend: false,
        friendFlag: null,
        isAwaitingFriendshipCheck: false,
      })
    ).toBe(false);

    // Waiting for liff.getFriendship() must hold off so friends never see a flash
    expect(
      shouldRenderOfficialAccountHomeBanner({
        mounted: true,
        dismissed: false,
        cachedConfirmedFriend: false,
        friendFlag: null,
        isAwaitingFriendshipCheck: true,
      })
    ).toBe(false);

    // Confirmed non-friend -> stays visible across reloads
    expect(
      shouldRenderOfficialAccountHomeBanner({
        mounted: true,
        dismissed: false,
        cachedConfirmedFriend: false,
        friendFlag: false,
        isAwaitingFriendshipCheck: false,
      })
    ).toBe(true);

    // Non-friend even if stale cachedConfirmedFriend was true -> live false overrides cache
    expect(
      shouldRenderOfficialAccountHomeBanner({
        mounted: true,
        dismissed: false,
        cachedConfirmedFriend: true,
        friendFlag: false,
        isAwaitingFriendshipCheck: false,
      })
    ).toBe(true);

    // Channel unlinked (friendFlag === null) after check finishes -> stays visible unless dismissed
    expect(
      shouldRenderOfficialAccountHomeBanner({
        mounted: true,
        dismissed: false,
        cachedConfirmedFriend: false,
        friendFlag: null,
        isAwaitingFriendshipCheck: false,
      })
    ).toBe(true);

    // Confirmed friend or explicitly dismissed -> hidden with zero flicker
    expect(
      shouldRenderOfficialAccountHomeBanner({
        mounted: true,
        dismissed: false,
        cachedConfirmedFriend: false,
        friendFlag: true,
        isAwaitingFriendshipCheck: false,
      })
    ).toBe(false);

    expect(
      shouldRenderOfficialAccountHomeBanner({
        mounted: true,
        dismissed: true,
        cachedConfirmedFriend: false,
        friendFlag: false,
        isAwaitingFriendshipCheck: false,
      })
    ).toBe(false);
  });
});
