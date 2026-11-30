# LINE公式アカウント リッチメニュー設定ガイド

## 画像アセット

- ファイル：`docs/assets/line-richmenu-compact-stadium.jpg`
- デザイン：A-3 上帯ダークキャップ × ナイタースタジアム斜めスラッシュ版
- 規格：テンプレート **「小（コンパクト）」・1メニュー（全面1ボタン）**
- 解像度：`2500 × 843 px`（JPEG / 約234KB・1MB上限対応）

## LINE Official Account Manager での設定手順

1. **LINE Official Account Manager** →「トークルーム管理」→「**リッチメニュー**」→「作成」
2. **表示設定**
   - タイトル：`iScoreCloud アプリ起動`（管理用）
   - 表示期間：任意の開始日〜長期間
   - メニューバーのテキスト：`iScoreCloud を開く`（または `メニュー`）
   - メニューのデフォルト表示：**「表示する」**
3. **コンテンツ設定**
   - テンプレートを選択：**サイズ「小」** → **1枠（分割なし）**
   - 背景画像をアップロード：`line-richmenu-compact-stadium.jpg`
   - アクション（A）：
     - タイプ：**リンク**
     - URL：`https://liff.line.me/{LIFF_ID}`（※ `https://iscorecloud.com/liff` ではなく LIFF URL を指定）
     - アクションラベル：`iScoreCloud を開く`
