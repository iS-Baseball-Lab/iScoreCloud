// filepath: src/__tests__/live-report-game-rules.test.ts
import { describe, expect, it } from "vitest";
import {
  createInitialLiveReportDocument,
  evaluateLiveReportReentry,
  formatGameRulesLine,
  formatLiveReportText,
  resolveLiveReportGameRules,
  sanitizeLiveReportDocument,
} from "@/lib/liff/live-report-v2";
import type {
  LiveReportLineupSlot,
  LiveReportV2Document,
} from "@/types/live-report-v2";

function slot(
  order: number,
  position: string,
  playerId: string,
  playerName: string,
  subs: LiveReportLineupSlot["substitutions"] = []
): LiveReportLineupSlot {
  return { order, position, playerId, playerName, substitutions: subs };
}

function sub(
  playerId: string,
  newName: string,
  subType: "PH" | "PR" | "TR" | "DEF" | "P" = "PH",
  inning = 3
) {
  return {
    id: `s-${playerId}-${inning}-${subType}`,
    inning,
    isBottom: false,
    subType,
    oldName: "",
    newName,
    newPosition: "打",
    playerId,
  };
}

function baseDoc(lineup: LiveReportLineupSlot[]): LiveReportV2Document {
  const doc = createInitialLiveReportDocument({});
  return { ...doc, lineup };
}

describe("resolveLiveReportGameRules", () => {
  it("未設定の旧データはスタメン内容から推定する", () => {
    const plain = baseDoc([slot(1, "6", "a", "山田 太郎")]);
    expect(resolveLiveReportGameRules(plain)).toEqual({
      dh: false,
      edh: false,
      reentry: "none",
    });

    const withDh = baseDoc([
      slot(1, "D", "a", "山田 太郎"),
      ...Array.from({ length: 9 }, (_, i) => slot(i + 2, "打", `p${i}`, `選手${i}`)),
    ]);
    const r = resolveLiveReportGameRules(withDh);
    expect(r.dh).toBe(true);
    expect(r.edh).toBe(true);
  });

  it("明示設定を優先する", () => {
    const doc = {
      ...baseDoc([slot(1, "D", "a", "山田 太郎")]),
      gameRules: { dh: false, reentry: "free" as const },
    };
    expect(resolveLiveReportGameRules(doc)).toEqual({
      dh: false,
      edh: false,
      reentry: "free",
    });
  });

  it("sanitize で gameRules を保持し、不正値は落とす", () => {
    const doc = {
      ...baseDoc([slot(1, "6", "a", "山田 太郎")]),
      gameRules: { dh: true, edh: "x", reentry: "bogus" },
    } as unknown as LiveReportV2Document;
    const cleaned = sanitizeLiveReportDocument(doc);
    expect(cleaned?.gameRules).toEqual({ dh: true });
  });
});

describe("evaluateLiveReportReentry", () => {
  // 1番: 先発A → 代打B（3回）
  const lineup = [
    slot(1, "6", "A", "青木 一郎", [sub("B", "番場 二郎")]),
    slot(2, "4", "C", "千葉 三郎"),
  ];

  it("出場中の選手・未出場の控えはリエントリーではない", () => {
    const doc = baseDoc(lineup);
    expect(evaluateLiveReportReentry(doc, { playerId: "C" }, 1).isReentry).toBe(false);
    expect(evaluateLiveReportReentry(doc, { playerId: "Z", name: "控え" }, 1)).toEqual({
      isReentry: false,
      allowed: true,
    });
  });

  it("不可ルールでは退いた選手は再出場できない（名前一致でも判定）", () => {
    const doc = { ...baseDoc(lineup), gameRules: { reentry: "none" as const } };
    const byId = evaluateLiveReportReentry(doc, { playerId: "A" }, 1);
    expect(byId.isReentry).toBe(true);
    expect(byId.allowed).toBe(false);
    const byName = evaluateLiveReportReentry(doc, { name: "青木　一郎" }, 1);
    expect(byName.allowed).toBe(false);
  });

  it("先発のみ1回: 元の打順なら1回だけ戻れる", () => {
    const doc = {
      ...baseDoc(lineup),
      gameRules: { reentry: "starters_once" as const },
    };
    expect(evaluateLiveReportReentry(doc, { playerId: "A" }, 1).allowed).toBe(true);
    // 別の打順へは不可
    expect(evaluateLiveReportReentry(doc, { playerId: "A" }, 2).allowed).toBe(false);

    // 途中出場で退いた選手（B）は先発ではないので不可
    const afterReentry = {
      ...doc,
      lineup: [
        slot(1, "6", "A", "青木 一郎", [
          sub("B", "番場 二郎", "PH", 3),
          sub("A", "青木 一郎", "DEF", 4),
        ]),
        slot(2, "4", "C", "千葉 三郎"),
      ],
    };
    expect(evaluateLiveReportReentry(afterReentry, { playerId: "B" }, 1).allowed).toBe(false);

    // 再出場済みの A が再び退いた後は 2回目なので不可
    const twice = {
      ...afterReentry,
      lineup: [
        slot(1, "6", "A", "青木 一郎", [
          sub("B", "番場 二郎", "PH", 3),
          sub("A", "青木 一郎", "DEF", 4),
          sub("D", "大野 四郎", "PH", 6),
        ]),
        slot(2, "4", "C", "千葉 三郎"),
      ],
    };
    const res = evaluateLiveReportReentry(twice, { playerId: "A" }, 1);
    expect(res.isReentry).toBe(true);
    expect(res.allowed).toBe(false);
  });

  it("臨時代走（TR）は出場履歴に含めない", () => {
    const doc = {
      ...baseDoc([
        slot(1, "2", "A", "青木 一郎", [sub("T", "田中 五郎", "TR")]),
      ]),
      gameRules: { reentry: "none" as const },
    };
    expect(evaluateLiveReportReentry(doc, { playerId: "T" }, 1).isReentry).toBe(false);
  });

  it("自由ルールでは再出場できる", () => {
    const doc = { ...baseDoc(lineup), gameRules: { reentry: "free" as const } };
    const res = evaluateLiveReportReentry(doc, { playerId: "A" }, 2);
    expect(res).toMatchObject({ isReentry: true, allowed: true });
  });
});

describe("formatGameRulesLine", () => {
  it("スタメン発表にルール行を入れる", () => {
    const doc = {
      ...baseDoc([slot(1, "6", "a", "山田 太郎")]),
      gameRules: { dh: true, edh: true, reentry: "starters_once" as const },
    };
    const line = formatGameRulesLine(doc);
    expect(line).toBe(
      "ルール: DH制・全員打ち(EDH)・リエントリー可（先発選手のみ・元の打順に1回）"
    );
    expect(formatLiveReportText(doc, "lineup")).toContain(line);
  });
});
