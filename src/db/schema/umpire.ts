// filepath: src/db/schema/umpire.ts
import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { teams } from "./team";
import { matches } from "./match";

// ==========================================
// ⚖️ チームメンバー審判スキル・資格・所有用具台帳テーブル
// ==========================================
export const teamUmpireProfiles = sqliteTable(
  "team_umpire_profiles",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    memberId: text("member_id").notNull(),
    memberName: text("member_name").notNull(),
    // 'auto' | 'staff' | 'father' | 'mother' | 'player' | 'other'
    memberCategory: text("member_category"),
    // 'jsbb_1' | 'jsbb_2' | 'jsbb_3' | 'league_cert' | 'club_exp' | 'beginner' | 'none'
    certification: text("certification").notNull().default("none"),
    canPlate: integer("can_plate", { mode: "boolean" }).notNull().default(false),
    // 'official' | 'practice_only' | 'none'
    plateScope: text("plate_scope").notNull().default("none"),
    canFirstThird: integer("can_first_third", { mode: "boolean" })
      .notNull()
      .default(false),
    canSecond: integer("can_second", { mode: "boolean" }).notNull().default(false),
    canLeagueDispatch: integer("can_league_dispatch", { mode: "boolean" })
      .notNull()
      .default(false),
    experienceYears: integer("experience_years"),
    ownedGearJson: text("owned_gear_json").notNull().default("[]"),
    availabilityNote: text("availability_note"),
    updatedByUserId: text("updated_by_user_id"),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(strftime('%s', 'now'))`),
  },
  (table) => ({
    teamMemberUniq: uniqueIndex("idx_umpire_profiles_team_member_uniq").on(
      table.teamId,
      table.memberId
    ),
    teamIdx: index("idx_umpire_profiles_team_id").on(table.teamId),
  })
);

// ==========================================
// ⚾ 自チーム試合の審判クルー詳細割当テーブル（matches.match_day_ops と双方向同期）
// ==========================================
export const matchUmpirePlans = sqliteTable(
  "match_umpire_plans",
  {
    matchId: text("match_id")
      .primaryKey()
      .references(() => matches.id, { onDelete: "cascade" }),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    crewSize: integer("crew_size").notNull().default(4), // 1 | 2 | 3 | 4
    // 'mutual' | 'team_accompany' | 'self_all' | 'league_assigned'
    arrangementMode: text("arrangement_mode").notNull().default("mutual"),
    slotsJson: text("slots_json").notNull().default("[]"),
    groundRuleMemo: text("ground_rule_memo"),
    updatedByName: text("updated_by_name"),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(strftime('%s', 'now'))`),
  },
  (table) => ({
    teamIdx: index("idx_match_umpire_plans_team_id").on(table.teamId),
  })
);

// ==========================================
// 🚩 連盟派遣審判・大会本部割当・審判講習会 実績テーブル
// ==========================================
export const umpireDispatchRecords = sqliteTable(
  "umpire_dispatch_records",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    dispatchDate: text("dispatch_date").notNull(), // 'YYYY-MM-DD'
    startTime: text("start_time"), // 'HH:MM'
    endTime: text("end_time"), // 'HH:MM'
    // 'league_game' | 'tournament_hq' | 'exchange_support' | 'clinic'
    dispatchType: text("dispatch_type").notNull().default("league_game"),
    // 'scheduled' | 'completed' | 'cancelled'
    status: text("status").notNull().default("scheduled"),
    title: text("title").notNull(),
    leagueOrTournament: text("league_or_tournament"),
    venueName: text("venue_name"),
    matchCardText: text("match_card_text"),
    crewSize: integer("crew_size").notNull().default(4), // 2 | 3 | 4
    assignmentsJson: text("assignments_json").notNull().default("[]"),
    belongingsOrUniform: text("belongings_or_uniform"),
    importantNotice: text("important_notice"),
    notes: text("notes"),
    createdByUserId: text("created_by_user_id"),
    createdByName: text("created_by_name"),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(strftime('%s', 'now'))`),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(strftime('%s', 'now'))`),
  },
  (table) => ({
    teamDateStatusIdx: index("idx_umpire_dispatches_team_date_status").on(
      table.teamId,
      table.dispatchDate,
      table.status
    ),
  })
);
