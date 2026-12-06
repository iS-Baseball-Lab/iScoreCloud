// filepath: src/db/schema/team.ts
import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { user } from "./auth";

// ==========================================
// 🏢 組織（クラブ全体）テーブル
// 一つのクラブが複数の年代やカテゴリを持つ場合の「大元」となる箱
// ==========================================
export const organizations = sqliteTable("organizations", {
  id: text("id").primaryKey(),
  name: text("name").notNull(), // 例: "川崎中央シニア", "東京草野球アタッカーズ"
  shortName: text("short_name"), // スコアボード表示用の略称（例: "川崎中央", "東京A"）
  logoImageUrl: text("logo_image_url"), // PDFスコアブックのヘッダーに印字するチームロゴ
  coverImageUrl: text("cover_image_url"), // 選手名鑑・チームヘッダー背景用のカバー画像
  googleMapsApiKey: text("google_maps_api_key"), // 遠征・隊列ライブマップ用の Google Maps JavaScript API キー（任意・クラブ共通）
  description: text("description"), // チームのスローガンや紹介文
  foundedYear: integer("founded_year"), // 結成された年（西暦）
  category: text("category").notNull().default('other'), // 学童、中学硬式、草野球など
  profileJson: text("profile_json"), // チーム情報ページ用の拡張プロフィールJSON（スローガン・指導方針・活動日時・加盟連盟・戦績等）
  createdAt: integer("created_at", { mode: "timestamp" }).notNull().default(sql`(strftime('%s', 'now'))`),
});

// ==========================================
// 🧢 チーム（年度ごと・階層ごとの編成）テーブル
// ==========================================
export const teams = sqliteTable('teams', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').references(() => organizations.id),
  name: text('name').notNull(), // 例: "2026年度 1軍", "秋季大会用メンバー"
  year: integer('year').notNull().default(2026), // データの混在を防ぐ年度キー
  managerName: text('manager_name'), // 監督名（スコアブックのヘッダーに印字）
  captainId: text('captain_id'), // 主将の選手ID（名簿画面で「C」マークをつける用）
  homeGround: text('home_ground'), // 普段よく使う練習場所やグラウンド
  tier: text('tier'), // 'A', 'B', '1軍', '2軍' などの階層
  teamType: text('team_type').default('regular'), // 'regular'(公式用), 'practice'(練習用)
  lineGroupId: text('line_group_id'),
  isAutoReportEnabled: integer('is_auto_report_enabled', { mode: 'boolean' }).default(false),
  reportPlayballEnabled: integer('report_playball_enabled', { mode: 'boolean' }).notNull().default(true),
  reportInningEnabled: integer('report_inning_enabled', { mode: 'boolean' }).notNull().default(true),
  reportGameSetEnabled: integer('report_game_set_enabled', { mode: 'boolean' }).notNull().default(true),
  createdBy: text('created_by').notNull().references(() => user.id),
  scorebookLegendUrl: text('scorebook_legend_url'),
  scorebookSymbolRules: text('scorebook_symbol_rules'),
  memberSortOrder: text('member_sort_order'),
  attendanceStatusConfig: text('attendance_status_config'),
  memberSubLabels: text('member_sub_labels'),
  scheduleDefaultTimes: text('schedule_default_times'),
  scheduleSettings: text('schedule_settings'),
  scoreSettings: text('score_settings'),
  cheerSongsJson: text('cheer_songs_json'),
  weekendReminderSettings: text('weekend_reminder_settings'),
  equipmentSetsJson: text('equipment_sets_json'), // 道具セット（公式戦・硬式戦・OP戦・遠征等）の一括割当用JSON
  hubTickerJson: text('hub_ticker_json'), // トップページ最上部ティッカー設定＆手動ピン留め連絡JSON
  rolePermissionsJson: text('role_permissions_json'), // 規定9役職カスタム・チーム独自役職＆7軸権限設定JSON
  umpireSettingsJson: text('umpire_settings_json'), // 審判スキル設定一覧の対象メンバーカテゴリー設定JSON
  sortOrder: integer('sort_order'), // クラブ内チーム編成一覧の表示順（小さい順に表示、未設定時は年度降順→区分順→名称順）
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(strftime('%s', 'now'))`),
}, (table) => ({
  orgIdx: index("idx_teams_org_id").on(table.organizationId),
  createdByIdx: index("idx_teams_created_by").on(table.createdBy),
}));

// ==========================================
// 👤 選手名簿（ロースター）テーブル
// ==========================================
export const players = sqliteTable('players', {
  id: text('id').primaryKey(),
  teamId: text('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  name: text('name').notNull(), // 選手名
  nameKana: text('name_kana'), // 選手名のよみがな
  uniformNumber: text('uniform_number').notNull(), // 背番号
  nickname: text('nickname'), 
  primaryPosition: text('primary_position'), // メインポジション
  subPositions: text('sub_positions', { mode: 'json' }).$type<string[]>(), 
  throws: text('throws'), // 'R'(右投), 'L'(左投)
  bats: text('bats'),     // 'R'(右打), 'L'(左打), 'B'(両打)
  height: integer('height'), 
  weight: integer('weight'), 
  profileImageUrl: text('profile_image_url'), 
  userId: text('user_id').references(() => user.id), // ログインユーザーIDの紐付け (二重登録防止)
  notes: text('notes'), 
  conditionStatus: text('condition_status').default('active'), // 'active' | 'restricted' | 'rehab' | 'on_leave'
  conditionNote: text('condition_note'), // 指導者・管理者限定の補足メモ（故障箇所・制限内容・休部期間等）
  profileDetails: text('profile_details'), // 本人入力対応・選手名鑑詳細プロフィールJSON
  isActive: integer('is_active', { mode: 'boolean' }).default(true), 
  joinedAt: integer('joined_at', { mode: 'timestamp' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(strftime('%s', 'now'))`),
}, (table) => ({
  teamIdx: index("idx_players_team_id").on(table.teamId),
  userIdx: index("idx_players_user_id").on(table.userId),
}));

// ==========================================
// 🩹 選手の休部・故障・制限期間履歴テーブル
// ==========================================
export const playerConditionPeriods = sqliteTable("player_condition_periods", {
  id: text("id").primaryKey(),
  teamId: text("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
  playerId: text("player_id").notNull().references(() => players.id, { onDelete: "cascade" }),
  status: text("status").notNull(), // 'restricted' | 'rehab' | 'on_leave'
  startDate: text("start_date").notNull(), // 'YYYY-MM-DD'
  endDate: text("end_date"), // 'YYYY-MM-DD' | null (null = 未定)
  privateNote: text("private_note"), // 指導者・管理者限定メモ（一般閲覧者には非公開）
  createdAt: integer("created_at", { mode: "timestamp" }).notNull().default(sql`(strftime('%s', 'now'))`),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull().default(sql`(strftime('%s', 'now'))`),
}, (table) => ({
  teamIdx: index("idx_player_cond_periods_team_id").on(table.teamId),
  playerIdx: index("idx_player_cond_periods_player_id").on(table.playerId),
}));

// ==========================================
// 📋 スタメンテンプレート（事前オーダー保存）テーブル
// ==========================================
export const lineupTemplates = sqliteTable("lineup_templates", {
  id: text("id").primaryKey(),
  teamId: text('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  name: text("name").notNull(), 
  lineupData: text("lineup_data", { mode: "json" }).notNull(), 
  createdAt: integer("created_at", { mode: "timestamp" }).notNull().default(sql`(strftime('%s', 'now'))`),
}, (table) => ({
  teamIdx: index("idx_lineup_templates_team_id").on(table.teamId),
}));

// ==========================================
// 🏢 組織メンバー（権限管理）テーブル
// ==========================================
export const organizationMembers = sqliteTable("organization_members", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id), 
  role: text("role").notNull(), 
  status: text("status").notNull().default("active"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull().default(sql`(strftime('%s', 'now'))`),
}, (table) => ({
  orgIdx: index("idx_org_members_org_id").on(table.organizationId),
  userIdx: index("idx_org_members_user_id").on(table.userId),
}));

// ==========================================
// 🤝 チーム所属メンバー（名簿 & 権限テーブル）
// ==========================================
export const teamMembers = sqliteTable('team_members', {
  id: text('id').primaryKey(),
  teamId: text('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  userId: text('user_id').references(() => user.id), // 💡 Nullable (アカウント未紐付けのメンバー対応)
  
  // 💡 名簿管理用の追加カラム
  name: text('name'),                                // 名前
  nameKana: text('name_kana'),                       // フリガナ
  memberType: text('member_type').notNull().default('parent'), // 'staff' | 'parent' | 'other'
  phone: text('phone'),                              // 電話番号
  email: text('email'),                              // メールアドレス
  avatarUrl: text('avatar_url'),                      // アバター画像URL (カスタム)
  
  role: text('role').notNull().default('player'), // 例: 'MANAGER'(監督・スコアラー), 'PLAYER'(閲覧のみ), 'pending'(申請中)
  subRoles: text('sub_roles'), // 💡 兼務（マルチロール）用JSON配列文字列 例: '["scorer", "parent"]'
  isOrgWide: integer('is_org_wide', { mode: 'boolean' }).notNull().default(false), // 🌐 チーム全体（全編成）連携フラグ
  orgMemberKey: text('org_member_key'), // 🔗 編成をまたぐ同一人物を紐付ける共通キー
  isAttendanceTarget: integer('is_attendance_target', { mode: 'boolean' }).notNull().default(true), // 📋 この編成の通常活動予定の出欠対象フラグ
  attendanceGroup: text('attendance_group'), // 📊 出欠表の表示カテゴリ明示指定: null('auto') | 'mother' | 'father' | 'staff' | 'none'
  status: text("status").notNull().default("active"),
  joinedAt: integer('joined_at', { mode: 'timestamp' }).notNull().default(sql`(strftime('%s', 'now'))`),
}, (table) => ({
  teamIdx: index("idx_team_members_team_id").on(table.teamId),
  userIdx: index("idx_team_members_user_id").on(table.userId),
  orgMemberKeyIdx: index("idx_team_members_org_key").on(table.orgMemberKey),
}));

export const teamRoleSettings = sqliteTable('team_role_settings', {
  id: text('id').primaryKey(),                  // 設定ID (ULID等)
  teamId: text('team_id').notNull(),            // チームIDへの参照
  role: text('role').notNull(),                  // 'MANAGER', 'COACH' 等のシステムロールキー
  customLabel: text('custom_label').notNull(),  // '代表', 'ヘッドコーチ' などのカスタム呼称
}, (table) => ({
  // 1つのチーム内で1つのロールに対して設定は1つのみ
  teamRoleIdx: uniqueIndex('team_role_idx').on(table.teamId, table.role),
}));

// ==========================================
// 👥 チーム内グループ（親子・階層構造対応）
// ==========================================
export const teamGroups = sqliteTable('team_groups', {
  id: text('id').primaryKey(),
  teamId: text('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),                      // グループ名 (例: "保護者会")
  parentId: text('parent_id').references((): any => teamGroups.id, { onDelete: 'cascade' }), // 親グループID (階層構造用)
  isAttendanceLinked: integer('is_attendance_linked', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(strftime('%s', 'now'))`),
}, (table) => ({
  teamIdx: index("idx_team_groups_team_id").on(table.teamId),
  parentIdx: index("idx_team_groups_parent_id").on(table.parentId),
}));

// ==========================================
// 🔗 グループ所属メンバーと役割（選手・その他メンバー両対応）
// ==========================================
export const teamGroupMembers = sqliteTable('team_group_members', {
  id: text('id').primaryKey(),
  groupId: text('group_id').notNull().references(() => teamGroups.id, { onDelete: 'cascade' }),
  playerId: text('player_id').references(() => players.id, { onDelete: 'cascade' }),       // 選手ID (Nullable)
  teamMemberId: text('team_member_id').references(() => teamMembers.id, { onDelete: 'cascade' }), // 選手以外ID (Nullable)
  role: text('role'),                                 // グループ内での役割 (例: "会計", "車当番", "ヘッドコーチ")
  systemRole: text('system_role'),                    // システムロール (例: "manager", "scorer")
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(strftime('%s', 'now'))`),
}, (table) => ({
  groupIdx: index("idx_tg_members_group_id").on(table.groupId),
  playerIdx: index("idx_tg_members_player_id").on(table.playerId),
  teamMemberIdx: index("idx_tg_members_team_member_id").on(table.teamMemberId),
}));

// ==========================================
// 📄 チーム・組織共有資料テーブル
// ==========================================
export const teamDocuments = sqliteTable('team_documents', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').references(() => organizations.id, { onDelete: 'cascade' }), // チーム全体用
  teamId: text('team_id').references(() => teams.id, { onDelete: 'cascade' }),                         // 編成限定用 (Nullable)
  title: text('title').notNull(),
  category: text('category').notNull().default('other'), // 'rules' | 'manual' | 'equipment' | 'insurance' | 'form' | 'other'
  fileUrl: text('file_url').notNull(),
  fileType: text('file_type').default('PDF'), // 'PDF' | 'DOCX' | 'XLSX' | 'LINK'
  fileSize: text('file_size'),
  description: text('description'),
  scope: text('scope').$type<'organization' | 'team'>().notNull().default('team'),
  createdById: text('created_by_id'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(strftime('%s', 'now'))`),
}, (table) => ({
  orgIdx: index("idx_team_docs_org_id").on(table.organizationId),
  teamIdx: index("idx_team_docs_team_id").on(table.teamId),
}));

// ==========================================
// ❓ チーム・編成別 Q&A (FAQ) テーブル
// ==========================================
export const teamFaqs = sqliteTable('team_faqs', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').references(() => organizations.id, { onDelete: 'cascade' }), // チーム全体用
  teamId: text('team_id').references(() => teams.id, { onDelete: 'cascade' }),                         // 編成限定用 (Nullable)
  question: text('question').notNull(),
  answer: text('answer').notNull(),
  category: text('category').notNull().default('general'), // 'rain' | 'duty' | 'equipment' | 'cost' | 'manner' | 'trip' | 'general'
  scope: text('scope').$type<'organization' | 'team'>().notNull().default('team'),
  createdById: text('created_by_id'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(strftime('%s', 'now'))`),
}, (table) => ({
  orgIdx: index("idx_team_faqs_org_id").on(table.organizationId),
  teamIdx: index("idx_team_faqs_team_id").on(table.teamId),
}));

// ==========================================
// ⚠️ チーム・編成別 ルール & 注意事項 (Rules/Notices) テーブル
// ==========================================
export const teamRules = sqliteTable('team_rules', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').references(() => organizations.id, { onDelete: 'cascade' }), // チーム全体用
  teamId: text('team_id').references(() => teams.id, { onDelete: 'cascade' }),                         // 編成限定用 (Nullable)
  title: text('title').notNull(),
  content: text('content').notNull(),
  category: text('category').notNull().default('general'), // 'match' | 'carpool' | 'duty' | 'venue' | 'equipment' | 'safety' | 'emergency' | 'general'
  scope: text('scope').$type<'organization' | 'team'>().notNull().default('team'),
  priority: integer('priority').default(0), // 表示順
  isImportant: integer('is_important', { mode: 'boolean' }).default(false), // 重要フラグ（重要バッジ）
  imageUrl: text('image_url'), // 添付画像URL (R2またはBase64)
  pdfUrl: text('pdf_url'), // 添付PDF URL (R2またはBase64)
  pdfName: text('pdf_name'), // 添付PDFファイル名
  createdById: text('created_by_id'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(strftime('%s', 'now'))`),
}, (table) => ({
  orgIdx: index("idx_team_rules_org_id").on(table.organizationId),
  teamIdx: index("idx_team_rules_team_id").on(table.teamId),
}));

// ==========================================
// 🔗 チーム・編成別 関連リンク (Links) テーブル
// ==========================================
export const teamLinks = sqliteTable('team_links', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').references(() => organizations.id, { onDelete: 'cascade' }), // チーム全体用
  teamId: text('team_id').references(() => teams.id, { onDelete: 'cascade' }),                         // 編成限定用 (Nullable)
  title: text('title').notNull(),
  url: text('url').notNull(),
  description: text('description'),
  category: text('category').notNull().default('other'), // 'league' | 'tournament' | 'sns' | 'grounds' | 'weather' | 'partner' | 'other'
  scope: text('scope').$type<'organization' | 'team'>().notNull().default('team'),
  priority: integer('priority').default(0), // 表示順
  isImportant: integer('is_important', { mode: 'boolean' }).default(false), // おすすめ・公式ピン留め
  imageUrl: text('image_url'), // ロゴまたはサムネイル
  subLinks: text('sub_links'), // サブリンク一覧 JSON (TeamSubLinkItem[])
  createdById: text('created_by_id'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(strftime('%s', 'now'))`),
}, (table) => ({
  orgIdx: index("idx_team_links_org_id").on(table.organizationId),
  teamIdx: index("idx_team_links_team_id").on(table.teamId),
}));

// ==========================================
// 🤝 関連チーム・所属連盟チーム名鑑 (Related Teams) テーブル
// ==========================================
export const relatedTeams = sqliteTable('related_teams', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').references(() => organizations.id, { onDelete: 'cascade' }),
  teamId: text('team_id').references(() => teams.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  shortName: text('short_name'),
  leagueName: text('league_name'),
  relationType: text('relation_type').notNull().default('league_member'),
  teamCategory: text('team_category'),
  area: text('area'),
  homeGround: text('home_ground'),
  websiteUrl: text('website_url'),
  linksJson: text('links_json'),
  description: text('description'),
  scope: text('scope').$type<'organization' | 'team'>().notNull().default('organization'),
  isFavorite: integer('is_favorite', { mode: 'boolean' }).default(false),
  priority: integer('priority').default(0),
  createdById: text('created_by_id'),
  createdAt: integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(strftime('%s', 'now'))`),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull().default(sql`(strftime('%s', 'now'))`),
}, (table) => ({
  orgIdx: index("idx_related_teams_org_id").on(table.organizationId),
  teamIdx: index("idx_related_teams_team_id").on(table.teamId),
}));
