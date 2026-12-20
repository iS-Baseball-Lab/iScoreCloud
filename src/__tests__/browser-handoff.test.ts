import { describe, expect, it } from "vitest";
import {
  extractHandoffTokenFromSearch,
  formatSixDigitPairingCode,
  generateSixDigitCode,
  generateUrlHandoffToken,
  hashHandoffSecret,
  normalizeSixDigitPairingCode,
  sanitizeBrowserHandoffTargetPath,
  sanitizeHandoffPictureUrl,
  stripHandoffParamFromUrl,
} from "@/lib/liff/browser-handoff";

describe("browser-handoff utilities", () => {
  it("normalizes ASCII, spaced, hyphenated, and full-width 6-digit codes", () => {
    expect(normalizeSixDigitPairingCode("123456")).toBe("123456");
    expect(normalizeSixDigitPairingCode("123 456")).toBe("123456");
    expect(normalizeSixDigitPairingCode("123-456")).toBe("123456");
    expect(normalizeSixDigitPairingCode("１２３　４５６")).toBe("123456");
    expect(normalizeSixDigitPairingCode("０００−９８７")).toBe("000987");
    expect(normalizeSixDigitPairingCode("12345")).toBe("");
    expect(normalizeSixDigitPairingCode("1234567")).toBe("");
    expect(normalizeSixDigitPairingCode("12ab56")).toBe("");
    expect(normalizeSixDigitPairingCode("")).toBe("");
  });

  it("formats 6-digit pairing codes into readable groups", () => {
    expect(formatSixDigitPairingCode("123456")).toBe("123 456");
    expect(formatSixDigitPairingCode("００７８９０")).toBe("007 890");
    expect(formatSixDigitPairingCode("abc")).toBe("abc");
  });

  it("sanitizes target paths to /liff routes and strips transient params", () => {
    expect(sanitizeBrowserHandoffTargetPath("/liff")).toBe("/liff");
    expect(
      sanitizeBrowserHandoffTargetPath(
        "/liff/matches?id=m1&section=scorebook&handoff=secret123&code=oauth&liff.state=xyz&openExternalBrowser=1"
      )
    ).toBe("/liff/matches?id=m1&section=scorebook");
    expect(
      sanitizeBrowserHandoffTargetPath("/liff/tools/news-generator?matchId=m42&teamId=t1")
    ).toBe("/liff/tools/news-generator?matchId=m42&teamId=t1");
    expect(sanitizeBrowserHandoffTargetPath("//evil.com/liff")).toBe("/liff");
    expect(sanitizeBrowserHandoffTargetPath("https://evil.com/liff")).toBe("/liff");
    expect(sanitizeBrowserHandoffTargetPath("/admin")).toBe("/liff");
    expect(sanitizeBrowserHandoffTargetPath("/liff\r\nSet-Cookie: bad=1")).toBe("/liff");
    expect(sanitizeBrowserHandoffTargetPath("")).toBe("/liff");
  });

  it("restricts picture URLs to https or /api/", () => {
    expect(
      sanitizeHandoffPictureUrl("https://profile.line-scdn.net/abc123")
    ).toBe("https://profile.line-scdn.net/abc123");
    expect(sanitizeHandoffPictureUrl("/api/images/avatars/u1.png")).toBe(
      "/api/images/avatars/u1.png"
    );
    expect(sanitizeHandoffPictureUrl("http://insecure.example/a.png")).toBeNull();
    expect(sanitizeHandoffPictureUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeHandoffPictureUrl(`https://a.com/${"x".repeat(520)}`)).toBeNull();
  });

  it("extracts and strips handoff query param safely", () => {
    const token = generateUrlHandoffToken();
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(extractHandoffTokenFromSearch(`?matchId=m1&handoff=${token}`)).toBe(token);
    expect(extractHandoffTokenFromSearch("?handoff=short")).toBeNull();
    expect(extractHandoffTokenFromSearch("?handoff=invalid!chars$here_12345")).toBeNull();

    expect(
      stripHandoffParamFromUrl(
        `https://iscorecloud.com/liff/matches?id=m1&handoff=${token}&section=video#top`
      )
    ).toBe("https://iscorecloud.com/liff/matches?id=m1&section=video#top");
    expect(
      stripHandoffParamFromUrl(`/liff?handoff=${token}`)
    ).toBe("/liff");
  });

  it("generates valid 6-digit codes and separates hashes by kind", async () => {
    for (let i = 0; i < 20; i++) {
      const code = generateSixDigitCode();
      expect(code).toMatch(/^\d{6}$/);
    }
    const urlHash = await hashHandoffSecret("url_token", "123456");
    const codeHash = await hashHandoffSecret("pair_code", "123456");
    expect(urlHash).toMatch(/^[0-9a-f]{64}$/);
    expect(codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(urlHash).not.toBe(codeHash);
  });
});
