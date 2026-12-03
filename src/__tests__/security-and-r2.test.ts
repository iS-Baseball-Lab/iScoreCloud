// filepath: src/__tests__/security-and-r2.test.ts
import { describe, expect, it } from "vitest";
import {
  deleteR2UrlsSafely,
  extractR2KeyFromAppUrl,
  validateScopedImageAssetUrl,
} from "@/lib/r2-cleanup";
import {
  buildInternalR2EdgeCacheUrl,
  matchesIfNoneMatch,
  serveR2WithEdgeCache,
} from "@/lib/r2-edge-cache";
import {
  peekJsonBodyFields,
  sanitizeIncomingApiRequest,
} from "@/lib/team-access";
import { sanitizeSafeExternalHref, validateSafeHttpUrl } from "@/lib/utils";
import type { WorkerEnv } from "@/types/api";
import type { Context } from "hono";

describe("R2 orphan cleanup & URL XSS security helpers", () => {
  it("extracts valid R2 keys from internal app endpoints while blocking traversal & external URLs", () => {
    expect(
      extractR2KeyFromAppUrl("/api/documents/files/team1/2026/guide.pdf")
    ).toBe("documents/team1/2026/guide.pdf");

    expect(
      extractR2KeyFromAppUrl("/api/images/rules/team1/helmet.webp?v=2")
    ).toBe("rules/team1/helmet.webp");

    expect(
      extractR2KeyFromAppUrl("/api/images/players/action/p1.jpg#top")
    ).toBe("players/action/p1.jpg");

    // Path traversal & external URLs must be rejected
    expect(
      extractR2KeyFromAppUrl("/api/documents/files/../../secret.txt")
    ).toBeNull();
    expect(extractR2KeyFromAppUrl("/api/images/..\\evil.png")).toBeNull();
    expect(
      extractR2KeyFromAppUrl("https://example.com/api/images/logo.png")
    ).toBeNull();
    expect(extractR2KeyFromAppUrl("/player-bg-pitcher.webp")).toBeNull();
    expect(extractR2KeyFromAppUrl(null)).toBeNull();
  });

  it("deduplicates keys and deletes safely from R2 bucket mock", async () => {
    const deletedBatches: Array<string | string[]> = [];
    const mockBucket = {
      delete: async (keys: string | string[]) => {
        deletedBatches.push(keys);
      },
    } as unknown as R2Bucket;

    const count = await deleteR2UrlsSafely(mockBucket, [
      "/api/images/links/t1/a.png",
      "/api/images/links/t1/a.png",
      "/api/documents/files/t1/doc.pdf",
      "https://youtube.com/watch?v=123",
      null,
    ]);

    expect(count).toBe(2);
    expect(deletedBatches).toEqual([
      ["links/t1/a.png", "documents/t1/doc.pdf"],
    ]);
  });

  it("enforces allowedKeyPrefixes in deleteR2UrlsSafely to block cross-tenant R2 deletion", async () => {
    const deletedBatches: Array<string | string[]> = [];
    const mockBucket = {
      delete: async (keys: string | string[]) => {
        deletedBatches.push(keys);
      },
    } as unknown as R2Bucket;

    const count = await deleteR2UrlsSafely(
      mockBucket,
      [
        "/api/images/players/teamA/p1.jpg",
        "/api/images/players/teamB/victim.jpg",
        "/api/documents/files/teamB/secret.pdf",
      ],
      { allowedKeyPrefixes: ["players/teamA/"] }
    );

    expect(count).toBe(1);
    expect(deletedBatches).toEqual([["players/teamA/p1.jpg"]]);
  });

  it("validates scoped image asset URLs and rejects cross-team paths and unsafe schemes", () => {
    expect(
      validateScopedImageAssetUrl("/api/images/players/teamA/p1.jpg", {
        allowedR2KeyPrefixes: ["players/teamA/"],
      })
    ).toEqual({ ok: true, url: "/api/images/players/teamA/p1.jpg" });

    expect(
      validateScopedImageAssetUrl("/api/images/players/teamB/p2.jpg", {
        allowedR2KeyPrefixes: ["players/teamA/"],
      }).ok
    ).toBe(false);

    expect(
      validateScopedImageAssetUrl("/api/documents/files/teamB/doc.pdf", {
        allowedR2KeyPrefixes: ["players/teamA/"],
      }).ok
    ).toBe(false);

    expect(
      validateScopedImageAssetUrl("javascript:alert(1)", {
        allowedR2KeyPrefixes: ["players/teamA/"],
      }).ok
    ).toBe(false);

    expect(
      validateScopedImageAssetUrl("data:text/html,<script>alert(1)</script>", {
        allowedR2KeyPrefixes: ["players/teamA/"],
        allowDataImage: true,
      }).ok
    ).toBe(false);

    expect(
      validateScopedImageAssetUrl("data:image/png;base64,iVBORw0KGgo=", {
        allowedR2KeyPrefixes: ["players/teamA/"],
        allowDataImage: true,
      }).ok
    ).toBe(true);
  });

  it("blocks javascript:/data: XSS schemes while allowing clean http/https URLs", () => {
    expect(validateSafeHttpUrl("javascript:alert(1)").ok).toBe(false);
    expect(
      validateSafeHttpUrl("data:text/html,<script>alert(1)</script>").ok
    ).toBe(false);
    expect(validateSafeHttpUrl("vbscript:msgbox(1)").ok).toBe(false);

    const good = validateSafeHttpUrl("https://maps.google.com/?q=baseball");
    expect(good.ok).toBe(true);

    expect(sanitizeSafeExternalHref("javascript:alert(1)")).toBe("#");
    expect(sanitizeSafeExternalHref("https://line.me/R/")).toBe(
      "https://line.me/R/"
    );
  });

  it("inspects JSON body fields even when Content-Type is spoofed as application/octet-stream on JSON endpoints", async () => {
    const req = new Request("https://iscorecloud.com/api/matches/create?teamId=demo-team", {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: JSON.stringify({ teamId: "real-victim-team", opponent: "Test" }),
    });
    const fakeCtx = {
      req: {
        method: req.method,
        url: req.url,
        raw: req,
        header: (name: string) => req.headers.get(name) ?? undefined,
      },
    } as unknown as Context;

    const fields = await peekJsonBodyFields(fakeCtx);
    expect(fields?.teamId).toBe("real-victim-team");
  });

  it("strips spoofed userId even when encoded with JSON Unicode escapes in sanitizeIncomingApiRequest", async () => {
    const req = new Request("https://iscorecloud.com/api/liff/profile", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"\\u0075serId":"victim-uid","teamId":"demo-team"}',
    });
    const fakeEnv = { BETTER_AUTH_SECRET: "unit-test-secret" } as unknown as WorkerEnv;
    const { sanitizedRequest } = await sanitizeIncomingApiRequest(req, fakeEnv);
    const rewritten = (await sanitizedRequest.json()) as { userId?: string };
    expect(rewritten.userId).toBe("");
  });

  it("handles ETag If-None-Match (strong/weak/comma-separated) and 304 Not Modified with private Cache-Control", async () => {
    expect(matchesIfNoneMatch('"abc123"', '"abc123"')).toBe(true);
    expect(matchesIfNoneMatch('W/"abc123"', '"abc123"')).toBe(true);
    expect(matchesIfNoneMatch('"other", "abc123"', '"abc123"')).toBe(true);
    expect(matchesIfNoneMatch('"different"', '"abc123"')).toBe(false);
    expect(buildInternalR2EdgeCacheUrl("players/p1.webp")).toBe(
      "https://r2-edge-cache.iscorecloud.internal/players/p1.webp"
    );

    const mockBucket = {
      get: async () => ({
        httpEtag: '"etag-v1"',
        size: 4,
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3, 4]));
            controller.close();
          },
        }),
        writeHttpMetadata(h: Headers) {
          h.set("content-type", "image/webp");
        },
      }),
    } as unknown as R2Bucket;

    const notModifiedRes = await serveR2WithEdgeCache({
      bucket: mockBucket,
      r2Key: "players/p1.webp",
      requestHeaders: new Headers({ "if-none-match": '"etag-v1"' }),
      edgeTtlSeconds: 0,
      buildResponseHeaders: ({ httpEtag }) =>
        new Headers({
          ETag: httpEtag,
          "Content-Type": "image/webp",
          "Cache-Control": "private, max-age=86400",
        }),
    });

    expect(notModifiedRes?.status).toBe(304);
    expect(notModifiedRes?.headers.get("Cache-Control")).toBe(
      "private, max-age=86400"
    );
  });
});
