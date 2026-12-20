// filepath: src/__tests__/worker-perf.test.ts
import { describe, expect, it } from "vitest";
import type { Context } from "hono";
import {
  compareJa,
  compareJaBaseNumeric,
  compareJaNumeric,
  formatJaMonthDayWeekday,
  formatJaNumber,
  formatJaYmdSlash,
  formatJstShortMonthDayTime,
  getJstDateKeyFast,
  getJstYmdPartsFast,
} from "@/lib/intl-fast";
import {
  base64ToUint8ArrayFast,
  bytesToDataUrlFast,
  getCachedDrizzle,
  getCachedDrizzleWithSchema,
  uint8ArrayToBase64Fast,
} from "@/lib/worker-perf";
import {
  peekJsonBodyFields,
  sanitizeIncomingApiRequest,
} from "@/lib/team-access";
import type { WorkerEnv } from "@/types/api";

describe("Worker CPU optimization helpers", () => {
  it("formats Japanese month/day/weekday and YYYY/MM/DD identically to toLocaleDateString", () => {
    const samples = [
      new Date(2026, 0, 1, 12, 0, 0),
      new Date(2026, 4, 9, 8, 30, 0),
      new Date(2026, 9, 10, 0, 0, 0),
      new Date(2026, 11, 31, 23, 59, 0),
    ];

    for (const d of samples) {
      expect(formatJaMonthDayWeekday(d)).toBe(
        d.toLocaleDateString("ja-JP", {
          month: "numeric",
          day: "numeric",
          weekday: "short",
        })
      );
      expect(formatJaYmdSlash(d)).toBe(
        d.toLocaleDateString("ja-JP", {
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        })
      );
    }
  });

  it("computes JST YYYY-MM-DD and M/D HH:MM accurately across UTC midnight boundaries", () => {
    // 2026-12-31T15:00:00Z === 2027-01-01 00:00 JST
    const rollover = new Date("2026-12-31T15:00:00Z");
    expect(getJstDateKeyFast(rollover)).toBe("2027-01-01");
    expect(getJstYmdPartsFast(rollover)).toEqual({
      year: 2027,
      month: 1,
      day: 1,
      dateKey: "2027-01-01",
    });
    expect(
      formatJstShortMonthDayTime(Math.floor(rollover.getTime() / 1000))
    ).toBe("1/1 00:00");

    // 2026-08-15T14:59:00Z === 2026-08-15 23:59 JST
    const beforeMidnight = new Date("2026-08-15T14:59:00Z");
    expect(getJstDateKeyFast(beforeMidnight)).toBe("2026-08-15");
    expect(
      formatJstShortMonthDayTime(Math.floor(beforeMidnight.getTime() / 1000))
    ).toBe("8/15 23:59");

    expect(formatJstShortMonthDayTime(0)).toBe("");
  });

  it("sorts Japanese strings and numeric strings consistently with cached Collators", () => {
    expect(["10", "2", "1"].sort(compareJaNumeric)).toEqual(["1", "2", "10"]);
    expect(["いとう", "あべ", "うえだ"].sort(compareJa)).toEqual([
      "あべ",
      "いとう",
      "うえだ",
    ]);
    expect(["Bチーム", "aチーム", "2軍", "10軍"].sort(compareJaBaseNumeric)).toEqual([
      "2軍",
      "10軍",
      "aチーム",
      "Bチーム",
    ]);
    expect(formatJaNumber(1234567)).toBe("1,234,567");
  });

  it("round-trips binary buffers through Buffer-backed fast Base64 helpers", () => {
    const sample = new Uint8Array(1024);
    for (let i = 0; i < sample.length; i++) {
      sample[i] = (i * 31) & 0xff;
    }
    const encoded = uint8ArrayToBase64Fast(sample);
    const decoded = base64ToUint8ArrayFast(encoded);
    expect(Array.from(decoded)).toEqual(Array.from(sample));

    const dataUrl = bytesToDataUrlFast(new Uint8Array([1, 2, 3]), "image/png");
    expect(dataUrl).toBe("data:image/png;base64,AQID");
  });

  it("caches Drizzle instances per D1 binding reference", () => {
    const fakeD1A = { prepare: () => ({}) } as unknown as D1Database;
    const fakeD1B = { prepare: () => ({}) } as unknown as D1Database;

    expect(getCachedDrizzle(fakeD1A)).toBe(getCachedDrizzle(fakeD1A));
    expect(getCachedDrizzle(fakeD1A)).not.toBe(getCachedDrizzle(fakeD1B));

    expect(getCachedDrizzleWithSchema(fakeD1A)).toBe(
      getCachedDrizzleWithSchema(fakeD1A)
    );
    expect(getCachedDrizzleWithSchema(fakeD1A)).not.toBe(
      getCachedDrizzleWithSchema(fakeD1B)
    );
  });

  it("reuses parsed JSON body between sanitizeIncomingApiRequest and peekJsonBodyFields without re-cloning", async () => {
    const req = new Request("https://iscorecloud.com/api/liff/profile", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ teamId: "team-123", name: "山田" }),
    });
    const fakeEnv = { BETTER_AUTH_SECRET: "unit-test-secret" } as unknown as WorkerEnv;
    const { sanitizedRequest } = await sanitizeIncomingApiRequest(req, fakeEnv);

    // clone() を壊しても WeakMap キャッシュから即返却されることを確認
    const poisoned = Object.create(sanitizedRequest) as Request;
    expect(sanitizedRequest).toBeTruthy();
    const origClone = sanitizedRequest.clone.bind(sanitizedRequest);
    let cloneCalled = false;
    Object.defineProperty(sanitizedRequest, "clone", {
      value: () => {
        cloneCalled = true;
        return origClone();
      },
      configurable: true,
    });

    const fakeCtx = {
      req: {
        method: sanitizedRequest.method,
        url: sanitizedRequest.url,
        raw: sanitizedRequest,
        header: (name: string) => sanitizedRequest.headers.get(name) ?? undefined,
      },
    } as unknown as Context;

    const fields = await peekJsonBodyFields(fakeCtx);
    expect(fields?.teamId).toBe("team-123");
    expect(cloneCalled).toBe(false);
    expect(poisoned).toBeTruthy();
  });

  it("skips parsing oversized chunked JSON bodies (>1MiB) in peekJsonBodyFields even without Content-Length", async () => {
    const hugePayload = JSON.stringify({
      teamId: "team-123",
      imageBase64: "A".repeat(1_100_000),
    });
    const req = new Request("https://iscorecloud.com/api/liff/scorebook/save", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: hugePayload,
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
    expect(fields).toBeNull();
  });

  it("validates version, TTL expiration, and LRU eviction in BoundedVersionedCache", async () => {
    const { BoundedVersionedCache } = await import("@/lib/versioned-cache");
    const cache = new BoundedVersionedCache<string>({
      maxEntries: 2,
      ttlMs: 10_000,
    });

    cache.set("team-a", "v1", "payload-a1", 1_000);
    cache.set("team-b", "v1", "payload-b1", 1_000);
    expect(cache.size).toBe(2);

    // Hit refreshes LRU order for team-a
    expect(cache.get("team-a", "v1", 2_000)).toBe("payload-a1");
    // Version mismatch immediately invalidates without returning stale data
    expect(cache.get("team-b", "v2", 2_000)).toBeUndefined();
    expect(cache.size).toBe(1);

    // Re-insert team-b and add team-c -> evicts oldest (team-a if team-b is newer)
    cache.set("team-b", "v2", "payload-b2", 3_000);
    cache.set("team-c", "v1", "payload-c1", 4_000);
    expect(cache.size).toBe(2);
    expect(cache.get("team-a", "v1", 5_000)).toBeUndefined();
    expect(cache.get("team-b", "v2", 5_000)).toBe("payload-b2");
    expect(cache.get("team-c", "v1", 5_000)).toBe("payload-c1");

    // Expired entry is evicted on read
    expect(cache.get("team-c", "v1", 20_000)).toBeUndefined();
  });

  it("caches team stats JSON by version key and skips oversized payloads", async () => {
    const { getCachedTeamStatsJson, setCachedTeamStatsJson } = await import(
      "@/lib/worker-perf"
    );
    setCachedTeamStatsJson("team-stats-test", "ver-1", '{"ok":true}');
    expect(getCachedTeamStatsJson("team-stats-test", "ver-1")).toBe('{"ok":true}');
    expect(getCachedTeamStatsJson("team-stats-test", "ver-2")).toBeUndefined();

    // Oversized JSON (> 512KB) is not retained to protect 128MB isolate memory limit
    setCachedTeamStatsJson("team-stats-huge", "ver-1", "x".repeat(600_000));
    expect(getCachedTeamStatsJson("team-stats-huge", "ver-1")).toBeUndefined();
  });

  it("declares Paid-plan safety limits, source maps, and Observability in wrangler.toml", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const toml = fs.readFileSync(
      path.resolve(process.cwd(), "wrangler.toml"),
      "utf8"
    );
    expect(toml).toContain("upload_source_maps = true");
    expect(toml).toMatch(/\[limits\][\s\S]*cpu_ms\s*=\s*\d+/);
    expect(toml).toMatch(/\[limits\][\s\S]*subrequests\s*=\s*\d+/);
    expect(toml).toContain("redact_query_string = true");
    expect(toml).toContain("[observability.traces]");
    expect(toml).toContain("head_sampling_rate = 0.05");
    expect(toml).toContain("[observability.issues]");
  });
});
