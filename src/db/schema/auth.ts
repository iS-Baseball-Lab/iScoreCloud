// filepath: src/db/schema/auth.ts
import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core";

// ==========================================
// 💡 Auth 関連テーブル
// ==========================================

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull(),
  image: text("image"),
  role: text("role").notNull().default("GUEST"),
  banned: integer("banned", { mode: "boolean" }),
  banReason: text("ban_reason"),
  banExpires: integer("ban_expires", { mode: "timestamp" }),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    impersonatedBy: text("impersonated_by"),
  },
  (table) => [index("idx_session_user_id").on(table.userId)]
);

export const account = sqliteTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: integer("access_token_expires_at", {
      mode: "timestamp",
    }),
    refreshTokenExpiresAt: integer("refresh_token_expires_at", {
      mode: "timestamp",
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    index("idx_account_user_id").on(table.userId),
    index("idx_account_account_id").on(table.accountId),
  ]
);

export const verification = sqliteTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }),
    updatedAt: integer("updated_at", { mode: "timestamp" }),
  },
  (table) => [index("idx_verification_identifier").on(table.identifier)]
);

// ==========================================
// 🔄 ユーザーの選択中チーム編成（ミニアプリ ⇄ 公式LINE 1対1チャット双方向同期）
// ==========================================
export const userActiveTeams = sqliteTable(
  "user_active_teams",
  {
    userId: text("user_id").primaryKey(),
    teamId: text("team_id").notNull(),
    source: text("source").notNull().default("liff"), // 'liff' | 'line_chat'
    updatedAt: integer("updated_at").notNull(), // epoch ms
  },
  (table) => [index("idx_user_active_teams_team_id").on(table.teamId)]
);

// ==========================================
// 📲 外部ブラウザ / ホーム画面アプリ（PWA）ワンタイム引き継ぎトークン & 6桁コード
// ==========================================
export const browserHandoffTokens = sqliteTable(
  "browser_handoff_tokens",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(), // 'url_token' | 'pair_code'
    secretHash: text("secret_hash").notNull().unique(),
    userId: text("user_id").notNull(),
    userName: text("user_name").notNull(),
    pictureUrl: text("picture_url"),
    teamId: text("team_id"),
    targetPath: text("target_path"),
    expiresAt: integer("expires_at").notNull(), // epoch ms
    consumedAt: integer("consumed_at"), // epoch ms
    createdAt: integer("created_at").notNull(), // epoch ms
  },
  (table) => [
    index("idx_browser_handoff_expires_at").on(table.expiresAt),
    index("idx_browser_handoff_user_id").on(table.userId),
  ]
);