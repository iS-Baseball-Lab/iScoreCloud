// filepath: src/db/schema/notice.ts
import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { teams } from "./team";

// ==========================================
// 1. お知らせ掲示板・回覧板テーブル (team_notices)
// ==========================================
export const teamNotices = sqliteTable(
  "team_notices",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    content: text("content").notNull(),
    // 'urgent' | 'schedule' | 'match' | 'carpool_duty' | 'fee_docs' | 'equipment' | 'event' | 'general'
    category: text("category").notNull().default("general"),
    // ホーム上部および掲示板先頭への重要ピン留め
    isPinned: integer("is_pinned", { mode: "boolean" }).notNull().default(false),
    // ピン留め自動解除日 (YYYY-MM-DD / null = 手動解除まで常時)
    pinUntilDate: text("pin_until_date"),
    // 'all' | 'parents_and_staff' | 'parents' | 'staff' | 'players' | 'selected'
    targetScope: text("target_scope").notNull().default("all"),
    // targetScope === 'selected' 時の対象メンバーキー配列 JSON
    targetMemberIdsJson: text("target_member_ids_json").notNull().default("[]"),
    // 1タップ「確認しました」既読スタンプ集計を行うか
    requireAck: integer("require_ack", { mode: "boolean" }).notNull().default(true),
    imageUrl: text("image_url"),
    pdfUrl: text("pdf_url"),
    pdfName: text("pdf_name"),
    createdByUserId: text("created_by_user_id"),
    createdByName: text("created_by_name"),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(strftime('%s', 'now'))`),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(strftime('%s', 'now'))`),
  },
  (table) => [
    index("idx_team_notices_team_pinned_created").on(
      table.teamId,
      table.isPinned,
      table.createdAt
    ),
  ]
);

// ==========================================
// 2. お知らせ既読・確認スタンプテーブル (team_notice_reads)
// ==========================================
export const teamNoticeReads = sqliteTable(
  "team_notice_reads",
  {
    id: text("id").primaryKey(),
    noticeId: text("notice_id")
      .notNull()
      .references(() => teamNotices.id, { onDelete: "cascade" }),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    memberId: text("member_id").notNull(),
    userId: text("user_id"),
    readerName: text("reader_name").notNull(),
    confirmedAt: integer("confirmed_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(strftime('%s', 'now'))`),
  },
  (table) => [
    uniqueIndex("idx_team_notice_reads_uniq").on(table.noticeId, table.memberId),
    index("idx_team_notice_reads_team_notice").on(table.teamId, table.noticeId),
  ]
);
