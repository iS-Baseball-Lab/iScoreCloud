// filepath: src/lib/seo.ts

export const SITE_URL = "https://iscorecloud.com";
export const SITE_NAME = "iScoreCloud";
export const PUBLISHER_NAME = "iS Baseball Lab";

export const OG_IMAGE_PATH = "/og-image.png?v=1";
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;
export const OG_IMAGE_ALT =
  "iScoreCloud | LINEで完結する野球スコアブック＆チーム運営";

export const DEFAULT_TITLE =
  "iScoreCloud | LINEで完結する野球スコアブック＆チーム運営";
export const DEFAULT_DESCRIPTION =
  "スマホ片手のベンチ入力から伝統的な早稲田式スコアブックの清書出力、紙スコアのAI自動読取、LINE試合速報、出欠・遠征配車まで。いつものLINEミニアプリで完結する学童野球・中学・草野球チーム向け運営プラットフォーム。";

export interface LandingFaqItem {
  id: string;
  category: string;
  question: string;
  answer: string;
}

export const LANDING_FAQ_ITEMS: readonly LandingFaqItem[] = [
  {
    id: "faq-no-install",
    category: "はじめ方",
    question: "専用アプリのインストールや新しいパスワード登録は必要ですか？",
    answer:
      "いいえ、不要です。いつものLINEからLINEミニアプリとしてそのまま起動できます。App StoreやGoogle Playからのダウンロード、ID・パスワードの新規作成なしで、保護者や選手も迷わず使い始められます。",
  },
  {
    id: "faq-pricing-demo",
    category: "料金・体験",
    question: "利用料金はかかりますか？無料で試せますか？",
    answer:
      "現在は無料でご利用いただけます。チーム未参加の状態でもサンプルデータ（体験デモチーム）で、早稲田式スコアブック清書や出欠表・配車表・選手名鑑など全画面の操作感をそのままご確認いただけます。",
  },
  {
    id: "faq-categories",
    category: "対応チーム",
    question: "どのような野球チームに対応していますか？",
    answer:
      "学童・少年野球（軟式・リトル等）をはじめ、中学硬式・軟式・部活動、草野球・社会人クラブまで幅広いカテゴリーに対応しています。Aチーム・Bチームなど複数編成の管理や、7回制・9回制・練習試合呼称などのチーム独自設定も可能です。",
  },
  {
    id: "faq-paper-scorebook",
    category: "スコアブック",
    question: "紙のスコアブックしか書いたことがなくても使えますか？",
    answer:
      "はい、ご利用いただけます。手書きした紙のスコアブックをスマホで撮影するだけでAIが自動読取し、伝統的な早稲田式デジタルスコアブックとして清書・PDF/画像出力できます。チーム独自の記号ルール（21項目）や1マス記号解説ガイドにも対応しているため、スコア記入に不慣れな方でも安心です。",
  },
  {
    id: "faq-live-report",
    category: "LINE試合速報",
    question: "LINE試合速報は複数人で同時に操作してデータが壊れませんか？",
    answer:
      "試合連動のLINE試合速報は「単一担当者ロック（排他入力）」方式を採用しているため、同時編集によるデータ破損は起きません。入力担当以外のメンバーはリアルタイム閲覧モードで試合経過や整形済みスコア表を確認でき、途中交代も安全に引き継げます。",
  },
  {
    id: "faq-privacy-security",
    category: "セキュリティ",
    question: "子どもの写真や個人情報が外部や他チームから見える心配はありませんか？",
    answer:
      "外部や他チームから閲覧されることはありません。チームごとに承認制でデータを完全隔離しており、承認済みメンバー以外はアクセスできません。さらに、アルバム写真の位置情報（EXIF）自動除去、非公開体重・体調メモの閲覧制限、遠征隊列ライブマップの位置共有ON/OFFおよび自動消去など、学童チームでも安心して運用できる保護設計を備えています。",
  },
  {
    id: "faq-non-line-members",
    category: "名簿・配車",
    question: "LINEを使っていない選手や保護者も名簿や配車に登録できますか？",
    answer:
      "はい、可能です。LINE未連携の選手やご家族も管理者が手動で名簿登録でき、出欠管理・当番班・遠征配車・選手名鑑にそのまま紐づけて運用できます。",
  },
  {
    id: "faq-onboarding",
    category: "チーム導入",
    question: "新しいチームで iScoreCloud を導入するにはどうすればよいですか？",
    answer:
      "現在、新規チーム導入は招待制での限定運用を行っています。すでにご利用中のチームへ参加される場合は、所属チームの監督・管理者から共有された招待リンクをタップして参加申請を行ってください。",
  },
] as const;

export function buildLandingJsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: PUBLISHER_NAME,
        url: SITE_URL,
        logo: {
          "@type": "ImageObject",
          url: `${SITE_URL}/liff-logo.png`,
          width: 640,
          height: 640,
        },
      },
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        url: SITE_URL,
        name: SITE_NAME,
        description: DEFAULT_DESCRIPTION,
        inLanguage: "ja",
        publisher: {
          "@id": `${SITE_URL}/#organization`,
        },
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/#app`,
        name: SITE_NAME,
        alternateName: "iScoreCloud LINEミニアプリ",
        url: SITE_URL,
        image: `${SITE_URL}${OG_IMAGE_PATH}`,
        description: DEFAULT_DESCRIPTION,
        applicationCategory: "SportsApplication",
        operatingSystem: "LINE, iOS, Android, Web",
        inLanguage: "ja",
        isAccessibleForFree: true,
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "JPY",
        },
        publisher: {
          "@id": `${SITE_URL}/#organization`,
        },
        featureList: [
          "早稲田式デジタルスコアブック清書出力（PDF・画像）",
          "紙スコアブックのカメラAI自動読取・公認野球規則準拠の自動集計",
          "片手フリック対応LINE試合速報（単一担当者ロック・リアルタイム閲覧モード）",
          "4グループ別出欠管理・週末LINE自動リマインド",
          "簡易配車エディタ・渋滞表示付き遠征隊列ライブマップ",
          "チーム情報・選手名鑑・個人成長レポート・EXIF自動除去写真アルバム",
        ],
      },
      {
        "@type": "FAQPage",
        "@id": `${SITE_URL}/#faq`,
        mainEntity: LANDING_FAQ_ITEMS.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answer,
          },
        })),
      },
    ],
  };
}

export interface BreadcrumbItem {
  name: string;
  path: string;
}

export function buildBreadcrumbJsonLd(items: readonly BreadcrumbItem[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.path === "/" ? SITE_URL : `${SITE_URL}${item.path}`,
    })),
  };
}

/**
 * JSON-LD 埋め込み時に `</script>` 文字列によるスクリプト脱出を防ぐ安全なシリアライザ
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
