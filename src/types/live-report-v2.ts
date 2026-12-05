// filepath: src/types/live-report-v2.ts

import type {
  PlayerConditionPeriod,
  PlayerConditionStatus,
} from "@/lib/liff/player-condition";

export type LiveReportOutputMode = "full" | "latest_inning" | "lineup" | "game_set";

export type LiveReportBaseNum = 1 | 2 | 3;

export type LiveReportSubType = "P" | "PH" | "PR" | "TR" | "DEF";

export type LiveReportAttendanceStatus = "bench" | "absent" | "excluded";

/**
 * リエントリー（一度退いた選手の再出場）ルール
 * - "none": 不可（公認野球規則準拠）
 * - "starters_once": 先発選手のみ、元の打順に1回まで再出場可（学童・少年野球で一般的）
 * - "free": 制限なし
 */
export type LiveReportReentryRule = "none" | "starters_once" | "free";

/** 試合ごとの出場ルール設定（LINE速報の設定タブで管理） */
export interface LiveReportGameRules {
  /** DH制（指名打者）を使うか */
  dh: boolean;
  /** EDH（全員打ち・打順10番以降の追加）を使うか */
  edh: boolean;
  /** リエントリールール */
  reentry: LiveReportReentryRule;
}

/** 確定時「一言」ボタンの攻守別プリセット（チームごとに端末へ保存・設定タブで編集可） */
export interface LiveReportReactionPresets {
  /** 攻撃時の一言プリセット */
  attack: string[];
  /** 守備時の一言プリセット */
  defense: string[];
}

export interface LiveReportLineupSubRecord {
  id: string;
  inning: number;
  isBottom: boolean;
  subType: LiveReportSubType;
  oldName: string;
  newName: string;
  newPosition: string;
  playerId: string | null;
}

export interface LiveReportSubMeta {
  subType: LiveReportSubType;
  slotOrder: number;
  oldName: string;
  newName: string;
  newPosition: string;
  playerId: string | null;
  runnerBase?: LiveReportBaseNum | null;
}

export interface LiveReportLineupSlot {
  order: number;
  position: string; // "1"〜"9", "D" (DH), "打"
  playerId: string | null;
  playerName: string;
  uniformNumber?: string;
  substitutions: LiveReportLineupSubRecord[];
}

export interface LiveReportDhStarterPitcher {
  playerId: string | null;
  playerName: string;
  uniformNumber?: string;
}

export interface LiveReportOpponentLineupSlot {
  order: number;
  position: string;
  playerName: string;
  uniformNumber?: string;
}

export interface LiveReportOpponentBenchPlayer {
  id: string;
  playerName: string;
  uniformNumber?: string;
  position?: string;
}

/**
 * 同一打者行の後ろに連結される走塁イベント（例: 「三送りバント　⚫️⚫️2塁　二塁走者飛び出し封殺　⚫️⚫️⚫️」）
 */
export interface LiveReportChainedPlay {
  id: string;
  playText: string;
  outsAfter: number;
  runnersAfter: LiveReportBaseNum[];
  runsScored: number;
}

export type LiveReportPitchType =
  | "ball"
  | "strike"
  | "swinging_strike"
  | "bunt_swinging"
  | "foul"
  | "bunt_foul"
  | "pickoff_1b"
  | "pickoff_2b"
  | "pickoff_3b"
  | "pickoff"
  | "in_play";

export interface LiveReportPlayEntry {
  id: string;
  entryType: "batter" | "substitution" | "note";
  /** 打者行の場合の打順 (1〜) */
  battingOrder: number;
  /** 打者氏名（自チーム攻撃回で使用。相手攻撃回は出力時に省略） */
  batterName: string;
  /** 打者選手ID（自チーム攻撃回・任意） */
  batterPlayerId?: string | null;
  /** 打撃・走塁結果本文（例: "空三振", "右前適時ヒット1点", "中前ヒット中暴投", "遊内野安打"） */
  playText: string;
  /** 応援・好守備リアクション追記（例: "❗️", "赤羽ナイスキャッチ❗️", "‼️ナイスバッティング‼️"） */
  reactionText: string;
  /** このプレー直後のアウトカウント (0〜3) */
  outsAfter: number;
  /** このプレー直後の残塁状況（3アウト時は出力時に自動非表示） */
  runnersAfter: LiveReportBaseNum[];
  /** この打席（連結走塁含む）で入った合計得点 */
  runsScored: number;
  /** 同一打者行に続けて起きた走塁死・進塁などの連結セグメント */
  chainedPlays: LiveReportChainedPlay[];
  /** 選手交代・自由メモ行のテキスト（entryType !== "batter" 時） */
  eventText: string;
  /** スコアブック下書き自動変換用の構造化コード（任意・後方互換） */
  resultCode?: string;
  battedDirection?: string;
  rbi?: number;
  subMeta?: LiveReportSubMeta;
  /** 1球ごと球数カウント・牽制イベント配列 */
  pitches?: LiveReportPitchType[];
  /** この打席で投じた正式球数合計（牽制球を除く pitches の件数、または手動補正値） */
  pitchCount?: number;
  /** 投球した投手ID（主に自チーム守備イニングでの肩肘保護・球数集計用） */
  pitcherPlayerId?: string | null;
  /** 投球した投手氏名 */
  pitcherName?: string;
}

export interface LiveReportHalfInning {
  inning: number;
  isBottom: boolean;
  entries: LiveReportPlayEntry[];
  /** null の場合は entries の runsScored 合計を自動採用。数値指定時はその得点を優先 */
  manualRunsOverride: number | null;
  /** 現在のアウトカウント手動補正（0〜3、次プレー記録時に自動で null リセット） */
  manualOutsOverride?: number | null;
  /** 現在の塁上走者手動補正（[1,2,3] 部分集合、次プレー記録時に自動で null リセット） */
  manualRunnersOverride?: LiveReportBaseNum[] | null;
}

export interface LiveReportV2Document {
  version: 2;
  matchId: string | null;
  dateText: string;
  tournamentText: string;
  opponentName: string;
  venueName: string;
  startTime: string;
  endTime: string;
  /** 自チームの先攻("first"=表攻撃) / 後攻("second"=裏攻撃) */
  battingOrder: "first" | "second";
  regulationInnings: number;
  /** 相手チームの打順人数（通常9人、全員打ちルール時は10〜25人） */
  opponentBatterCount?: number;
  firstTeamShortName: string;
  secondTeamShortName: string;
  /** 選手名を苗字のみで出力するか */
  showSurnameOnly: boolean;
  /** 上部スタメン欄にも途中交代（→〇〇）を併記するか */
  appendSubsToTopLineup: boolean;
  /** 最終回裏の攻撃省略時に "x" を表示するか（false=サンプル通り空白） */
  showWalkoffX: boolean;
  /** 試合ルール（DH・EDH・リエントリー）。未設定（旧データ）は resolveLiveReportGameRules で既存スタメンから推定 */
  gameRules?: Partial<LiveReportGameRules>;
  lineup: LiveReportLineupSlot[];
  /** DH制使用時の打席なし先発投手（order=0, position="1" 相当） */
  dhStarterPitcher?: LiveReportDhStarterPitcher | null;
  /** 自チームの控え・欠席・対象外振り分け状態（フリー速報時はドキュメント内のみ保持、試合連動時は matches.myAttendance と同期） */
  myAttendance?: Record<string, LiveReportAttendanceStatus>;
  /** 相手チームのスターティングメンバー（フリー速報時はドキュメント内のみ保持、試合連動時は matches.opponentLineup と同期） */
  opponentLineup?: LiveReportOpponentLineupSlot[];
  /** 相手チームの控えメンバー */
  opponentBench?: LiveReportOpponentBenchPlayer[];
  halfInnings: LiveReportHalfInning[];
  activeInning: number;
  activeIsBottom: boolean;
  nextMyOrder: number;
  nextOpponentOrder: number;
  isGameFinished: boolean;
  closingComment: string;
  reporterNames: string;
  /** 投手ごとの球数手動微調整（key = playerId || `name:${playerName}` || "__opponent__"） */
  pitcherPitchAdjustments?: Record<string, number>;
  /** この試合の球数制限手動上書き（70 / 85 / 100 / "none" / null=大会規定・チーム設定に従う） */
  pitchLimitOverride?: number | "none" | null;
  /** 出力単位ごとの全文直接手直しテキスト（構造化データ更新時は最新生成を優先するため自動クリア） */
  manualTextOverrides?: Partial<Record<LiveReportOutputMode, string>>;
}

export interface LiveReportMatchOption {
  id: string;
  date: string;
  opponent: string;
  matchType: string;
  status: string;
  battingOrder: "first" | "second";
  innings: number;
  opponentBatterCount?: number;
  myScore: number;
  opponentScore: number;
  myInningScores: number[];
  opponentInningScores: number[];
  tournamentId?: string | null;
  tournamentName: string | null;
  tournamentCategory?: string | null;
  tournamentTimeLimit?: string | null;
  tournamentColdGameRule?: string | null;
  tournamentTiebreakerRule?: string | null;
  tournamentPitchLimitRule?: string | null;
  tournamentBracketUrl?: string | null;
  venueName: string | null;
  venueShortName: string | null;
  hasScorebook: boolean;
  hasLineup: boolean;
  lineLiveAssignees: string[];
  isMyLineLiveAssigned?: boolean;
  editorOwnerKey?: string | null;
  editorName?: string | null;
  editorUpdatedAt?: number | null;
}

export interface LiveReportRosterPlayer {
  id: string;
  name: string;
  uniformNumber: string;
  mainPosition: string | null;
  isActive?: number | boolean;
  conditionStatus?: PlayerConditionStatus;
  conditionNote?: string | null;
  conditionPeriods?: PlayerConditionPeriod[];
  activeConditionPeriod?: PlayerConditionPeriod | null;
  joinedAt?: number | string | null;
  createdAt?: number | string | null;
  yesterdayPitches?: number;
  last7DaysPitches?: number;
  lastPitchedDate?: string | null;
  lastPitchedPitches?: number | null;
}
