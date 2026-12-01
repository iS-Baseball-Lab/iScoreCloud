# LINE公式アカウント アセット＆設定ガイド

- 公式アカウントID：`@261gfepc`
- 友だち追加URL：`https://line.me/R/ti/p/@261gfepc`（アプリ内 `src/lib/line-official-account.ts` にて全導線へ連携済み）

## 1. リッチメニュー画像（小・1メニュー）

- ファイル：`docs/assets/line-richmenu-compact-stadium.jpg`
- デザイン：A-3 上帯ダークキャップ × ナイタースタジアム斜めスラッシュ版
- 規格：テンプレート **「小（コンパクト）」・1メニュー（全面1ボタン）**
- 解像度：`2500 × 843 px`（JPEG / 約234KB・1MB上限対応）

### LINE Official Account Manager での設定手順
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

---

## 2. ビジネスプロフィール背景（カバー）画像

推奨比率（`1000 × 635`）の2倍高解像度版（`2000 × 1270 px`・下部アイコン重なり回避セーフエリア設計済み）を2パターン収録しています。

- **パターンA（次世代スマートスタジアム × データ軌跡）**
  - ファイル：`docs/assets/line-profile-cover-futuristic-stadium.jpg`（`2000 × 1270 px` / 約554KB）
- **パターンB（3Dホログラム・ダイヤモンド × モダンテック）**
  - ファイル：`docs/assets/line-profile-cover-modern-wireframe.jpg`（`2000 × 1270 px` / 約391KB）

### 設定手順
- **LINE Official Account Manager** →「プロフィール」→「**背景画像**」から任意のパターンをアップロード
- 丸型プロフィールアイコンには `public/channel-icon-640x640.png`（`640 × 640 px`）を使用

---

## 3. 友だち追加時のあいさつメッセージ（2吹き出し版・完全招待制向け）

> `{友だちの表示名}` は LINE Official Account Manager の編集画面下部「友だちの表示名」ボタンで挿入してください。

### 1吹き出し目
```text
{友だちの表示名}さん、友だち追加ありがとうございます！⚾
野球スコア＆チーム運営アプリ「iScoreCloud」公式アカウントです。

👇 下のメニュー「アプリ起動」ボタンをタップすると、予定・出欠・スコア・配車画面をすぐ開けます。

📌 このトークを「ピン留め」しておくと、毎回探さずにワンタップで起動できておすすめです！
```

### 2吹き出し目
```text
【はじめてご利用の方へ】
■ チームに参加する方
監督・管理者から共有された「チーム招待リンク」をタップして参加申請を行ってください（承認後、自チーム画面に切り替わります）。

■ 未参加の状態について
下の「アプリ起動」ボタンからは「体験デモ」をご覧いただけます。
※現在、新規チームでのご利用は招待制（限定運用）となっております。

※本アカウントはアプリ起動・お知らせ専用のため、個別のご返信には対応しておりません。
```

---

## 4. Web版ヒーロー ＆ X（旧Twitter）ヘッダー画像

- **Web版ヒーロー用（`1920 × 1080 px` / 16:9）**
  - `docs/assets/web-hero-futuristic-stadium.jpg`（次世代スマートスタジアム版）
  - `docs/assets/web-hero-modern-wireframe.jpg`（3Dホログラム・ダイヤモンド版）
- **X（旧Twitter）ヘッダー用（`1500 × 500 px` / 3:1・左下アイコン回避設計）**
  - `docs/assets/x-header-futuristic-stadium.jpg`（次世代スマートスタジアム版）
  - `docs/assets/x-header-modern-wireframe.jpg`（3Dホログラム・ダイヤモンド版）

