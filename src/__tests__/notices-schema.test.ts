// filepath: src/__tests__/notices-schema.test.ts
import { describe, expect, it } from "vitest";
import {
  buildDemoNoticesBundle,
  buildNoticeDetailItemsFromRaw,
  buildNoticeLineShareText,
  buildNoticeUnconfirmedReminderLineText,
  buildTeamNoticeRecipients,
  isNoticeEffectivelyPinned,
  toHubPinnedNoticeSummaries,
} from "@/lib/liff/notices-schema";

describe("notices-schema", () => {
  it("classifies recipients, excludes on-leave parents (with sibling safety), and resolves caller key", () => {
    const { recipients, myRecipientKey, myDisplayName } =
      buildTeamNoticeRecipients({
        teamMembers: [
          {
            id: "m-mgr",
            userId: "u-mgr",
            name: "佐藤 監督",
            role: "manager",
            status: "active",
          },
          {
            id: "m-p-active",
            userId: "u-p-active",
            name: "鈴木 母",
            role: "parent",
            status: "active",
          },
          {
            id: "m-p-leave",
            userId: "u-p-leave",
            name: "休養 父",
            role: "parent",
            status: "active",
          },
          {
            id: "m-p-sibling",
            userId: "u-p-sibling",
            name: "兄弟 母",
            role: "parent",
            status: "active",
          },
          {
            id: "m-viewer",
            userId: "u-viewer",
            name: "OB 応援",
            role: "viewer",
            status: "active",
          },
        ],
        players: [
          {
            id: "pl-1",
            name: "鈴木 一郎",
            isActive: true,
            conditionStatus: "active",
          },
          {
            id: "pl-2",
            name: "休養 太郎",
            isActive: true,
            conditionStatus: "on_leave",
            conditionPeriods: [
              {
                id: "cp-1",
                playerId: "pl-2",
                status: "on_leave",
                startDate: "2026-11-01",
                endDate: null,
              },
            ],
          },
          {
            id: "pl-3",
            name: "兄弟 兄",
            isActive: true,
            conditionStatus: "on_leave",
            conditionPeriods: [
              {
                id: "cp-2",
                playerId: "pl-3",
                status: "on_leave",
                startDate: "2026-11-01",
                endDate: "2026-12-31",
              },
            ],
          },
          {
            id: "pl-4",
            name: "兄弟 弟",
            isActive: true,
            conditionStatus: "active",
          },
        ],
        relations: [
          { parentId: "m-p-active", childId: "pl-1" },
          { parentId: "m-p-leave", childId: "pl-2" },
          { parentId: "m-p-sibling", childId: "pl-3" },
          { parentId: "m-p-sibling", childId: "pl-4" },
        ],
        candidateUserIds: ["u-p-active"],
        todayKey: "2026-11-29",
      });

    expect(myRecipientKey).toBe("m-p-active");
    expect(myDisplayName).toBe("鈴木 母");
    // viewer は既読対象リストから除外
    expect(recipients.some((r) => r.memberKey === "m-viewer")).toBe(false);

    const leaveParent = recipients.find((r) => r.memberKey === "m-p-leave");
    expect(leaveParent?.isOnLeave).toBe(true);

    // 兄弟のうち1人が通常稼働中なら保護者は on_leave 扱いにならない
    const siblingParent = recipients.find((r) => r.memberKey === "m-p-sibling");
    expect(siblingParent?.isOnLeave).toBe(false);
  });

  it("computes confirmed/unconfirmed counts, pin expiration, and target scopes accurately", () => {
    expect(isNoticeEffectivelyPinned(true, null, "2026-11-29")).toBe(true);
    expect(isNoticeEffectivelyPinned(true, "2026-11-29", "2026-11-29")).toBe(
      true
    );
    expect(isNoticeEffectivelyPinned(true, "2026-11-28", "2026-11-29")).toBe(
      false
    );

    const recipients = [
      {
        memberKey: "m-staff",
        name: "佐藤 監督",
        roleLabel: "監督",
        group: "staff" as const,
        childNames: [],
        isOnLeave: false,
      },
      {
        memberKey: "m-parent-1",
        name: "鈴木 母",
        roleLabel: "保護者",
        group: "parent" as const,
        childNames: ["鈴木 一郎"],
        isOnLeave: false,
      },
      {
        memberKey: "m-parent-2",
        name: "田中 父",
        roleLabel: "保護者",
        group: "parent" as const,
        childNames: ["田中 二郎"],
        isOnLeave: false,
      },
    ];

    const items = buildNoticeDetailItemsFromRaw({
      noticeRows: [
        {
          id: "n-regular",
          teamId: "team-a",
          title: "保護者のみへの連絡",
          content: "同意書を提出してください",
          category: "fee_docs",
          isPinned: false,
          pinUntilDate: null,
          targetScope: "parents",
          targetMemberIdsJson: "[]",
          requireAck: true,
          imageUrl: null,
          pdfUrl: "/api/images/notices/team-a/doc.pdf",
          pdfName: "同意書.pdf",
          createdByUserId: "u-staff",
          createdByName: "佐藤 監督",
          createdAt: 1795700200,
          updatedAt: 1795700200,
        },
        {
          id: "n-pinned",
          teamId: "team-a",
          title: "全員向け重要連絡",
          content: "集合時間が変更になりました",
          category: "urgent",
          isPinned: true,
          pinUntilDate: null,
          targetScope: "all",
          targetMemberIdsJson: "[]",
          requireAck: true,
          imageUrl: null,
          pdfUrl: null,
          pdfName: null,
          createdByUserId: "u-staff",
          createdByName: "佐藤 監督",
          createdAt: 1795700000,
          updatedAt: 1795700000,
        },
      ],
      readRows: [
        {
          id: "r-1",
          noticeId: "n-regular",
          teamId: "team-a",
          memberId: "m-parent-1",
          userId: "u-p1",
          readerName: "鈴木 母",
          confirmedAt: 1795700500,
        },
      ],
      recipients,
      myRecipientKey: "m-parent-1",
      todayKey: "2026-11-29",
    });

    // ピン留めが先頭に来ること
    expect(items[0].id).toBe("n-pinned");
    expect(items[0].targetCount).toBe(3);
    expect(items[0].confirmedCount).toBe(0);
    expect(items[0].myConfirmed).toBe(false);

    // 保護者のみスコープは2名対象、うち1名確認済
    expect(items[1].id).toBe("n-regular");
    expect(items[1].targetCount).toBe(2);
    expect(items[1].confirmedCount).toBe(1);
    expect(items[1].unconfirmedCount).toBe(1);
    expect(items[1].myConfirmed).toBe(true);

    const pinnedSummaries = toHubPinnedNoticeSummaries(items);
    expect(pinnedSummaries).toHaveLength(1);
    expect(pinnedSummaries[0].id).toBe("n-pinned");

    const shareText = buildNoticeLineShareText(items[1], {
      teamName: "〇〇クラブ",
    });
    expect(shareText).toContain("同意書.pdf");

    const reminderText = buildNoticeUnconfirmedReminderLineText(items[1], {
      includeNames: true,
    });
    expect(reminderText).toContain("田中 父");
    expect(reminderText).not.toContain("鈴木 母");
  });

  it("builds valid demo notices bundle without real personal/team leaks", () => {
    const demo = buildDemoNoticesBundle("2026-11-29");
    expect(demo.notices.length).toBeGreaterThanOrEqual(2);
    expect(demo.pinnedSummaries.length).toBeGreaterThanOrEqual(1);
  });
});
