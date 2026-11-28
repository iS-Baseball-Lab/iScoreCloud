// filepath: src/lib/liff/team-cover-melt.ts
import type { CSSProperties } from "react";

/**
 * チームヘッダー（チーム情報・選手名鑑・チーム成績・設定プレビュー共通）の
 * A-3 上帯ダークキャップ直下に配置する背景カバー写真 下方向段階透過（photo-melt）マスク。
 * 試合カード（MatchScoreCard）および月間カレンダー（CalendarMonthPhotoMelt）と統一された染み込み表現。
 */
export const TEAM_COVER_PHOTO_MELT_MASK =
  "linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,0.96) 54%, rgba(0,0,0,0.48) 74%, rgba(0,0,0,0.12) 89%, rgba(0,0,0,0) 100%)";

export const TEAM_COVER_PHOTO_MELT_STYLE: CSSProperties = {
  WebkitMaskImage: TEAM_COVER_PHOTO_MELT_MASK,
  maskImage: TEAM_COVER_PHOTO_MELT_MASK,
};
