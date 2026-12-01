// filepath: src/lib/user-active-team-logic.ts
/* 💡 クライアント・サーバー共通の「選択中チーム編成」優先解決ロジック（DB依存ゼロ） */

export type ActiveTeamSyncSource = "liff" | "line_chat";

export interface PreferredActiveTeamRecord {
  teamId: string;
  source: ActiveTeamSyncSource;
  updatedAt: number;
}

/**
 * ミニアプリ側でサーバー保存済みチーム（LINEチャット切替含む）とローカル選択中チームの
 * どちらを優先するか決定する純粋関数。
 */
export function resolvePreferredTeamForClient(params: {
  allowedTeamIds: readonly string[];
  urlTeamId?: string | null;
  hasExplicitLocalSelection?: boolean;
  explicitDemo?: boolean;
  localTeamId?: string | null;
  localUpdatedAt?: number | null;
  serverTeamId?: string | null;
  serverUpdatedAt?: number | null;
}): {
  selectedTeamId: string | null;
  adoptedFromServer: boolean;
  shouldSeedServer: boolean;
} {
  const allowedSet = new Set(
    params.allowedTeamIds.filter((id) => id && id !== "demo-team")
  );

  if (params.explicitDemo) {
    return {
      selectedTeamId: "demo-team",
      adoptedFromServer: false,
      shouldSeedServer: false,
    };
  }

  const cleanUrlTeam = (params.urlTeamId || "").trim();
  if (
    cleanUrlTeam &&
    !params.hasExplicitLocalSelection &&
    allowedSet.has(cleanUrlTeam)
  ) {
    return {
      selectedTeamId: cleanUrlTeam,
      adoptedFromServer: false,
      shouldSeedServer: false,
    };
  }

  const cleanServerTeam = (params.serverTeamId || "").trim();
  const validServerTeam = allowedSet.has(cleanServerTeam)
    ? cleanServerTeam
    : null;
  const serverTs = Number(params.serverUpdatedAt || 0) || 0;

  const cleanLocalTeam = (params.localTeamId || "").trim();
  const validLocalTeam = allowedSet.has(cleanLocalTeam) ? cleanLocalTeam : null;
  const localTs = Number(params.localUpdatedAt || 0) || 0;

  // サーバー側に新しい切替（LINEチャットでの切替など）があれば無条件にそちらを採用
  if (validServerTeam && (!validLocalTeam || serverTs > localTs)) {
    return {
      selectedTeamId: validServerTeam,
      adoptedFromServer: validServerTeam !== validLocalTeam,
      shouldSeedServer: false,
    };
  }

  // ローカル選択が有効で、サーバー未保存またはローカルの方が新しい場合
  if (validLocalTeam) {
    return {
      selectedTeamId: validLocalTeam,
      adoptedFromServer: false,
      shouldSeedServer: !validServerTeam || localTs > serverTs,
    };
  }

  // フォールバック：サーバーまたは先頭チーム
  if (validServerTeam) {
    return {
      selectedTeamId: validServerTeam,
      adoptedFromServer: true,
      shouldSeedServer: false,
    };
  }

  const firstAllowed =
    params.allowedTeamIds.find((id) => id && id !== "demo-team") || null;
  return {
    selectedTeamId: firstAllowed,
    adoptedFromServer: false,
    shouldSeedServer: Boolean(firstAllowed),
  };
}
