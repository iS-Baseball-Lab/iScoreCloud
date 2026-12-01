// filepath: src/lib/line/rich-menu.ts
/* 💡 iScoreCloud 公式LINE 6分割リッチメニュー（2500×1686）定義 ＆ Messaging API 自動配信ヘルパー */

export const RICH_MENU_6PANEL_NAME = "iScoreCloud 6分割メニュー";
export const RICH_MENU_CHAT_BAR_TEXT = "メニューを開く";
export const RICH_MENU_6PANEL_IMAGE_PATH = "/line-richmenu-6panel.jpg";

export interface LineRichMenuBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type LineRichMenuAreaAction =
  | {
      type: "uri";
      label: string;
      uri: string;
    }
  | {
      type: "message";
      label: string;
      text: string;
    };

export interface LineRichMenuArea {
  bounds: LineRichMenuBounds;
  action: LineRichMenuAreaAction;
}

export interface LineRichMenuDefinition {
  size: {
    width: number;
    height: number;
  };
  selected: boolean;
  name: string;
  chatBarText: string;
  areas: LineRichMenuArea[];
}

export interface LineRichMenuSummary {
  richMenuId: string;
  name: string;
  chatBarText: string;
  selected: boolean;
  size?: { width: number; height: number };
  areaCount: number;
}

/**
 * LINE Official Account Manager 標準テンプレート「大・6分割（3列×2段 / 2500×1686）」と
 * 1pxのズレもなく一致する 6分割リッチメニュー定義を生成する。
 */
export function buildSixPanelRichMenuDefinition(
  appLaunchUrl: string
): LineRichMenuDefinition {
  const cleanUri = appLaunchUrl.trim();
  if (!/^https:\/\//i.test(cleanUri)) {
    throw new Error("アプリ起動URLは https:// で始まる必要があります");
  }

  return {
    size: {
      width: 2500,
      height: 1686,
    },
    selected: true,
    name: RICH_MENU_6PANEL_NAME,
    chatBarText: RICH_MENU_CHAT_BAR_TEXT,
    areas: [
      // 上段左 (A): アプリ起動（LIFF / LINEミニアプリ）
      {
        bounds: { x: 0, y: 0, width: 833, height: 843 },
        action: {
          type: "uri",
          label: "アプリ起動",
          uri: cleanUri,
        },
      },
      // 上段中 (B): 今週末まとめ
      {
        bounds: { x: 833, y: 0, width: 834, height: 843 },
        action: {
          type: "message",
          label: "今週末まとめ",
          text: "今週末",
        },
      },
      // 上段右 (C): 出欠・回答
      {
        bounds: { x: 1667, y: 0, width: 833, height: 843 },
        action: {
          type: "message",
          label: "出欠・回答",
          text: "出欠",
        },
      },
      // 下段左 (D): 配車確認
      {
        bounds: { x: 0, y: 843, width: 833, height: 843 },
        action: {
          type: "message",
          label: "配車確認",
          text: "配車",
        },
      },
      // 下段中 (E): 試合・スコア
      {
        bounds: { x: 833, y: 843, width: 834, height: 843 },
        action: {
          type: "message",
          label: "試合・スコア",
          text: "試合",
        },
      },
      // 下段右 (F): 全メニュー
      {
        bounds: { x: 1667, y: 843, width: 833, height: 843 },
        action: {
          type: "message",
          label: "全メニュー",
          text: "メニュー",
        },
      },
    ],
  };
}

export async function getLineRichMenuStatus(accessToken: string): Promise<{
  defaultRichMenuId: string | null;
  richMenus: LineRichMenuSummary[];
}> {
  const headers = {
    Authorization: `Bearer ${accessToken}`,
  };

  const [defaultRes, listRes] = await Promise.all([
    fetch("https://api.line.me/v2/bot/user/all/richmenu", {
      method: "GET",
      headers,
    }),
    fetch("https://api.line.me/v2/bot/richmenu/list", {
      method: "GET",
      headers,
    }),
  ]);

  let defaultRichMenuId: string | null = null;
  if (defaultRes.ok) {
    const json = (await defaultRes.json()) as { richMenuId?: string };
    defaultRichMenuId = json.richMenuId?.trim() || null;
  }

  let richMenus: LineRichMenuSummary[] = [];
  if (listRes.ok) {
    const json = (await listRes.json()) as {
      richmenus?: Array<{
        richMenuId?: string;
        name?: string;
        chatBarText?: string;
        selected?: boolean;
        size?: { width: number; height: number };
        areas?: unknown[];
      }>;
    };
    richMenus = (json.richmenus || [])
      .filter((m): m is Required<Pick<typeof m, "richMenuId">> & typeof m =>
        Boolean(m.richMenuId)
      )
      .map((m) => ({
        richMenuId: m.richMenuId,
        name: m.name || "(無題)",
        chatBarText: m.chatBarText || "",
        selected: Boolean(m.selected),
        size: m.size,
        areaCount: Array.isArray(m.areas) ? m.areas.length : 0,
      }));
  }

  return { defaultRichMenuId, richMenus };
}

async function deleteLineRichMenuById(
  accessToken: string,
  richMenuId: string
): Promise<boolean> {
  try {
    const res = await fetch(
      `https://api.line.me/v2/bot/richmenu/${encodeURIComponent(richMenuId)}`,
      {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function clearDefaultLineRichMenu(
  accessToken: string
): Promise<{ success: boolean; error?: string }> {
  const res = await fetch("https://api.line.me/v2/bot/user/all/richmenu", {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok && res.status !== 404) {
    const errText = await res.text();
    return {
      success: false,
      error: `デフォルト解除に失敗しました (${res.status}): ${errText.slice(0, 140)}`,
    };
  }
  return { success: true };
}

/**
 * 6分割リッチメニューを LINE Messaging API へ一括作成・画像アップロード・全友だちデフォルト設定する。
 * 既存の同名リッチメニューがあれば新しいメニュー反映後に安全に削除する。
 */
export async function deploySixPanelRichMenu(params: {
  accessToken: string;
  appLaunchUrl: string;
  imageBytes: ArrayBuffer;
  cleanupOldManagedMenus?: boolean;
}): Promise<{
  success: boolean;
  richMenuId?: string;
  cleanedCount?: number;
  error?: string;
}> {
  const {
    accessToken,
    appLaunchUrl,
    imageBytes,
    cleanupOldManagedMenus = true,
  } = params;

  if (!accessToken.trim()) {
    return {
      success: false,
      error: "LINE_CHANNEL_ACCESS_TOKEN が設定されていません。",
    };
  }
  if (!imageBytes || imageBytes.byteLength === 0) {
    return {
      success: false,
      error: "リッチメニュー画像の読み込みに失敗しました。",
    };
  }
  if (imageBytes.byteLength > 1024 * 1024) {
    return {
      success: false,
      error: "リッチメニュー画像のサイズが1MB上限を超えています。",
    };
  }

  let oldMenuIdsToClean: string[] = [];
  if (cleanupOldManagedMenus) {
    try {
      const current = await getLineRichMenuStatus(accessToken);
      oldMenuIdsToClean = current.richMenus
        .filter((m) => m.name === RICH_MENU_6PANEL_NAME)
        .map((m) => m.richMenuId);
    } catch {
      oldMenuIdsToClean = [];
    }
  }

  const definition = buildSixPanelRichMenuDefinition(appLaunchUrl);

  // 1. リッチメニュー定義を作成
  const createRes = await fetch("https://api.line.me/v2/bot/richmenu", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(definition),
  });

  if (!createRes.ok) {
    const errBody = await createRes.text();
    return {
      success: false,
      error: `リッチメニュー作成に失敗しました (${createRes.status}): ${errBody.slice(0, 180)}`,
    };
  }

  const createdJson = (await createRes.json()) as { richMenuId?: string };
  const richMenuId = (createdJson.richMenuId || "").trim();
  if (!richMenuId) {
    return {
      success: false,
      error: "LINE API から richMenuId が返却されませんでした。",
    };
  }

  // 2. 背景画像をアップロード（失敗時は作成した孤立メニューをロールバック削除）
  const uploadRes = await fetch(
    `https://api-data.line.me/v2/bot/richmenu/${encodeURIComponent(richMenuId)}/content`,
    {
      method: "POST",
      headers: {
        "Content-Type": "image/jpeg",
        Authorization: `Bearer ${accessToken}`,
      },
      body: imageBytes,
    }
  );

  if (!uploadRes.ok) {
    const errBody = await uploadRes.text();
    await deleteLineRichMenuById(accessToken, richMenuId);
    return {
      success: false,
      error: `リッチメニュー画像のアップロードに失敗しました (${uploadRes.status}): ${errBody.slice(0, 180)}`,
    };
  }

  // 3. 全友だちのデフォルトリッチメニューへ設定
  const defaultRes = await fetch(
    `https://api.line.me/v2/bot/user/all/richmenu/${encodeURIComponent(richMenuId)}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );

  if (!defaultRes.ok) {
    const errBody = await defaultRes.text();
    await deleteLineRichMenuById(accessToken, richMenuId);
    return {
      success: false,
      error: `デフォルトリッチメニュー設定に失敗しました (${defaultRes.status}): ${errBody.slice(0, 180)}`,
    };
  }

  // 4. 旧同名リッチメニューをクリーンアップ
  let cleanedCount = 0;
  for (const oldId of oldMenuIdsToClean) {
    if (oldId === richMenuId) continue;
    const deleted = await deleteLineRichMenuById(accessToken, oldId);
    if (deleted) cleanedCount += 1;
  }

  return {
    success: true,
    richMenuId,
    cleanedCount,
  };
}
