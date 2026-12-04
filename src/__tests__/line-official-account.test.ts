// filepath: src/__tests__/line-official-account.test.ts
import { describe, expect, it, vi } from "vitest";
import type { Liff } from "@line/liff";
import {
  DEFAULT_LINE_OFFICIAL_ACCOUNT_ID,
  buildLineOfficialAccountAddUrl,
  normalizeLineOfficialAccountId,
  resolveCombinedOfficialAccountFriendship,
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

  it("falls back to server Messaging API friendship check when LIFF channel is unlinked or returns false", async () => {
    const mockFetchTrue = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, isFriend: true }),
    }) as unknown as typeof fetch;

    const mockFetchFalse = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, isFriend: false }),
    }) as unknown as typeof fetch;

    const unlinkedLiff = {
      isLoggedIn: () => true,
      getFriendship: vi.fn().mockRejectedValue(new Error("No linked bot")),
    } as unknown as Liff;

    // Even when LIFF channel is unlinked, server Messaging API confirms friendFlag = true
    expect(
      await resolveCombinedOfficialAccountFriendship({
        liff: unlinkedLiff,
        isLoggedIn: true,
        fetchImpl: mockFetchTrue,
      })
    ).toBe(true);

    // When both say not friend -> false
    expect(
      await resolveCombinedOfficialAccountFriendship({
        liff: unlinkedLiff,
        isLoggedIn: true,
        fetchImpl: mockFetchFalse,
      })
    ).toBe(false);

    // When LIFF itself already returns true -> resolves true immediately (server is only notified in background for chat-bot linking)
    const friendLiff = {
      isLoggedIn: () => true,
      getFriendship: vi.fn().mockResolvedValue({ friendFlag: true }),
    } as unknown as Liff;
    const neverResolvingFetch = vi.fn(
      () => new Promise(() => {})
    ) as unknown as typeof fetch;
    expect(
      await resolveCombinedOfficialAccountFriendship({
        liff: friendLiff,
        isLoggedIn: true,
        fetchImpl: neverResolvingFetch,
      })
    ).toBe(true);
    expect(neverResolvingFetch).toHaveBeenCalledTimes(1);
  });

  it("forwards the current LIFF access token so the server checks the actually signed-in LINE user", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, isFriend: true }),
    });
    const liffFalse = {
      isLoggedIn: () => true,
      getAccessToken: () => "liff-access-token-abcdefghijklmnop",
      getFriendship: vi.fn().mockResolvedValue({ friendFlag: false }),
    } as unknown as Liff;

    expect(
      await resolveCombinedOfficialAccountFriendship({
        liff: liffFalse,
        isLoggedIn: true,
        fetchImpl: mockFetch as unknown as typeof fetch,
      })
    ).toBe(true);
    const init = mockFetch.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)["X-Liff-Access-Token"]).toBe(
      "liff-access-token-abcdefghijklmnop"
    );
  });

  it("prevents SSR/hydration/async reload flicker while keeping banner visible for non-friends", () => {
    expect(
      shouldRenderOfficialAccountHomeBanner({
        mounted: false,
        dismissed: false,
        cachedConfirmedFriend: false,
        friendFlag: null,
        isAwaitingFriendshipCheck: false,
      })
    ).toBe(false);

    expect(
      shouldRenderOfficialAccountHomeBanner({
        mounted: true,
        dismissed: false,
        cachedConfirmedFriend: false,
        friendFlag: null,
        isAwaitingFriendshipCheck: true,
      })
    ).toBe(false);

    expect(
      shouldRenderOfficialAccountHomeBanner({
        mounted: true,
        dismissed: false,
        cachedConfirmedFriend: false,
        friendFlag: false,
        isAwaitingFriendshipCheck: false,
      })
    ).toBe(true);

    expect(
      shouldRenderOfficialAccountHomeBanner({
        mounted: true,
        dismissed: false,
        cachedConfirmedFriend: true,
        friendFlag: false,
        isAwaitingFriendshipCheck: false,
      })
    ).toBe(true);

    expect(
      shouldRenderOfficialAccountHomeBanner({
        mounted: true,
        dismissed: false,
        cachedConfirmedFriend: false,
        friendFlag: null,
        isAwaitingFriendshipCheck: false,
      })
    ).toBe(true);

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
