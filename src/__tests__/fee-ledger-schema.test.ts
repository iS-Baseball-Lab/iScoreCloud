// filepath: src/__tests__/fee-ledger-schema.test.ts
import { describe, expect, it } from "vitest";
import {
  buildDemoFeeLedgerBundle,
  buildFeeEventDetailItemsFromRaw,
  buildFeeEventLineShareText,
  buildFeeLedgerCsvContent,
  buildFeeTargetCandidates,
} from "@/lib/liff/fee-ledger-schema";

describe("fee-ledger-schema", () => {
  it("resolves parent-child target ownership (including siblings) and flags on-leave players", () => {
    const { candidates, myTargetKeys, myDisplayName } = buildFeeTargetCandidates({
      players: [
        {
          id: "pl-1",
          name: "鈴木 一郎",
          uniformNumber: "1",
          isActive: true,
          conditionStatus: "active",
        },
        {
          id: "pl-2",
          name: "鈴木 次郎",
          uniformNumber: "12",
          isActive: true,
          conditionStatus: "active",
        },
        {
          id: "pl-3",
          name: "田中 健太",
          uniformNumber: "5",
          isActive: true,
          conditionStatus: "on_leave",
          conditionPeriods: [
            {
              id: "cp-leave",
              playerId: "pl-3",
              status: "on_leave",
              startDate: "2026-11-01",
              endDate: null,
            },
          ],
        },
      ],
      teamMembers: [
        {
          id: "m-suzuki-mom",
          userId: "u-suzuki-mom",
          name: "鈴木 母",
          role: "parent",
          status: "active",
        },
        {
          id: "m-tanaka-dad",
          userId: "u-tanaka-dad",
          name: "田中 父",
          role: "parent",
          status: "active",
        },
      ],
      relations: [
        { parentId: "m-suzuki-mom", childId: "pl-1" },
        { parentId: "m-suzuki-mom", childId: "pl-2" },
        { parentId: "m-tanaka-dad", childId: "pl-3" },
      ],
      candidateUserIds: ["u-suzuki-mom"],
      todayKey: "2026-11-29",
    });

    expect(myDisplayName).toBe("鈴木 母");
    // 兄弟2人とも保護者アカウントの対象として自動認識されること
    expect(myTargetKeys.has("player:pl-1")).toBe(true);
    expect(myTargetKeys.has("player:pl-2")).toBe(true);
    expect(myTargetKeys.has("player:pl-3")).toBe(false);

    const leaveCand = candidates.find((c) => c.targetKey === "player:pl-3");
    expect(leaveCand?.isOnLeave).toBe(true);
  });

  it("aggregates 3-state fee ledger totals, overdue flags, LINE share text, and CSV safely", () => {
    const candidates = [
      {
        targetKey: "player:pl-1",
        targetType: "player" as const,
        targetId: "pl-1",
        name: "鈴木 一郎",
        uniformNumber: "1",
        subLabel: "保護者：鈴木 母",
        parentNames: ["鈴木 母"],
        isOnLeave: false,
        isMyTarget: true,
      },
      {
        targetKey: "player:pl-2",
        targetType: "player" as const,
        targetId: "pl-2",
        name: "田中 蓮",
        uniformNumber: "6",
        subLabel: "保護者：田中 父",
        parentNames: ["田中 父"],
        isOnLeave: false,
        isMyTarget: false,
      },
      {
        targetKey: "player:pl-3",
        targetType: "player" as const,
        targetId: "pl-3",
        name: "山本 陽向",
        uniformNumber: "8",
        subLabel: "保護者：山本 母",
        parentNames: ["山本 母"],
        isOnLeave: false,
        isMyTarget: false,
      },
    ];

    const events = buildFeeEventDetailItemsFromRaw({
      eventRows: [
        {
          id: "fev-1",
          teamId: "team-a",
          title: "12月分 部費",
          category: "club_dues",
          defaultAmount: 3000,
          dueDate: "2026-11-25",
          allowedMethodsJson: '["cash","paypay"]',
          paymentGuide: "集金袋またはPayPay送金",
          status: "open",
          createdByUserId: "u-admin",
          createdByName: "会計係",
          createdAt: 1795700000,
          updatedAt: 1795700000,
        },
      ],
      recordRows: [
        {
          id: "rec-1",
          feeEventId: "fev-1",
          teamId: "team-a",
          targetType: "player",
          targetId: "pl-1",
          targetName: "鈴木 一郎",
          uniformNumber: "1",
          amount: 3000,
          status: "unpaid",
          paymentMethod: null,
          payerNote: null,
          reportedAt: null,
          reportedByUserId: null,
          reportedByName: null,
          confirmedAt: null,
          confirmedByUserId: null,
          confirmedByName: null,
          adminNote: null,
          updatedAt: 1795700000,
        },
        {
          id: "rec-2",
          feeEventId: "fev-1",
          teamId: "team-a",
          targetType: "player",
          targetId: "pl-2",
          targetName: "田中 蓮",
          uniformNumber: "6",
          amount: 3000,
          status: "reported",
          paymentMethod: "paypay",
          payerNote: "=HYPERLINK(\"evil\") PayPay送金済",
          reportedAt: 1795700300,
          reportedByUserId: "u-p2",
          reportedByName: "田中 父",
          confirmedAt: null,
          confirmedByUserId: null,
          confirmedByName: null,
          adminNote: null,
          updatedAt: 1795700300,
        },
        {
          id: "rec-3",
          feeEventId: "fev-1",
          teamId: "team-a",
          targetType: "player",
          targetId: "pl-3",
          targetName: "山本 陽向",
          uniformNumber: "8",
          amount: 2500, // 兄弟割等の個別金額
          status: "confirmed",
          paymentMethod: "cash",
          payerNote: "土曜練習で提出",
          reportedAt: 1795700100,
          reportedByUserId: "u-p3",
          reportedByName: "山本 母",
          confirmedAt: 1795700500,
          confirmedByUserId: "u-admin",
          confirmedByName: "会計係",
          adminNote: "領収済",
          updatedAt: 1795700500,
        },
      ],
      candidates,
      myTargetKeys: new Set(["player:pl-1"]),
      todayKey: "2026-11-29",
    });

    expect(events).toHaveLength(1);
    const ev = events[0];
    expect(ev.summary.expectedTotalYen).toBe(8500);
    expect(ev.summary.confirmedTotalYen).toBe(2500);
    expect(ev.summary.reportedTotalYen).toBe(3000);
    expect(ev.summary.unpaidTotalYen).toBe(3000);
    expect(ev.summary.unpaidCount).toBe(1);
    expect(ev.summary.reportedCount).toBe(1);
    expect(ev.summary.confirmedCount).toBe(1);
    expect(ev.summary.isOverdue).toBe(true);
    expect(ev.myTargetRecords).toHaveLength(1);
    expect(ev.myTargetRecords[0].targetId).toBe("pl-1");

    // 確認待ちが先頭に来るソート順
    expect(ev.records[0].status).toBe("reported");
    expect(ev.records[1].status).toBe("unpaid");
    expect(ev.records[2].status).toBe("confirmed");

    const reminder = buildFeeEventLineShareText(ev, {
      mode: "reminder",
      includeUnpaidNames: true,
      teamName: "〇〇チーム",
    });
    expect(reminder).toContain("鈴木 一郎");
    expect(reminder).not.toContain("山本 陽向");

    const csv = buildFeeLedgerCsvContent(ev);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    // 数式インジェクション防御（先頭 '=' がシングルクォートで無害化されていること）
    expect(csv).toContain("'=HYPERLINK");
  });

  it("builds valid demo fee ledger bundle", () => {
    const demo = buildDemoFeeLedgerBundle("2026-11-29");
    expect(demo.events.length).toBeGreaterThanOrEqual(2);
    expect(demo.candidates.length).toBeGreaterThanOrEqual(4);
  });
});
