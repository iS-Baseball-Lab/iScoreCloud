// filepath: src/app/page.tsx
import React from "react";
import type { Metadata } from "next";
import {
  BarChart3,
  CalendarCheck2,
  CheckCircle2,
  ChevronDown,
  FileSpreadsheet,
  Globe,
  HelpCircle,
  ShieldCheck,
  Smartphone,
  Sparkles,
  UserPlus,
} from "lucide-react";
import { LineMiniAppLaunchCard } from "@/components/common/LineMiniAppLaunchCard";
import {
  PublicBrandLogoImg,
  PublicWebLayoutShell,
} from "@/components/common/PublicWebShell";
import {
  buildLandingJsonLd,
  DEFAULT_DESCRIPTION,
  DEFAULT_TITLE,
  LANDING_FAQ_ITEMS,
  OG_IMAGE_ALT,
  OG_IMAGE_HEIGHT,
  OG_IMAGE_PATH,
  OG_IMAGE_WIDTH,
  serializeJsonLd,
  SITE_NAME,
  SITE_URL,
} from "@/lib/seo";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: {
    absolute: DEFAULT_TITLE,
  },
  description: DEFAULT_DESCRIPTION,
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    url: SITE_URL,
    siteName: SITE_NAME,
    locale: "ja_JP",
    type: "website",
    images: [
      {
        url: OG_IMAGE_PATH,
        width: OG_IMAGE_WIDTH,
        height: OG_IMAGE_HEIGHT,
        alt: OG_IMAGE_ALT,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    images: [OG_IMAGE_PATH],
  },
};

interface FeatureDomainItem {
  number: string;
  accentClass: string;
  checkColorClass: string;
  bgImageSrc: string;
  bgObjectPosition: string;
  badgeText: string;
  title: string;
  lead: string;
  highlights: string[];
  icon: React.ReactNode;
}

interface OnboardingStepItem {
  step: string;
  title: string;
  description: string;
  icon: React.ReactNode;
}

const FEATURE_DOMAINS: FeatureDomainItem[] = [
  {
    number: "01",
    accentClass: "border-primary",
    checkColorClass: "text-primary",
    bgImageSrc: "/feature-bg-scorebook.webp",
    bgObjectPosition: "object-[center_82%]",
    badgeText: "SCOREBOOK, LIVE & AI",
    title: "試合・スコア記録 ＆ AI解析",
    lead: "ベンチでの片手入力から伝統的な早稲田式清書シート出力、1球ごとの速報共有まで一気通貫で連携します。",
    highlights: [
      "早稲田式デジタルスコアブック清書出力（PDF・画像／チーム別21項目の記号流儀＆早見表出力）",
      "紙スコアブックのカメラAI自動読取 ＆ 公認野球規則準拠の自動集計・1マス判定理由ガイド",
      "片手フリック対応「LINE試合速報」（単一担当者ロック・リアルタイム閲覧モード・全角スコア表）",
    ],
    icon: <FileSpreadsheet className="w-4 h-4 text-sky-400" />,
  },
  {
    number: "02",
    accentClass: "border-amber-500",
    checkColorClass: "text-amber-500",
    bgImageSrc: "/feature-bg-team.webp",
    bgObjectPosition: "object-[center_64%]",
    badgeText: "TEAM, PLAYERS, STATS & GALLERY",
    title: "チーム情報・選手名鑑・成績 ＆ 写真共有",
    lead: "クラブの方針や戦績、選手一人ひとりの成長推移、試合の思い出までチーム専用空間に美しく蓄積します。",
    highlights: [
      "指導方針・体制・拠点・主な戦績をまとめた「チーム情報」＆ 正面・背景写真付き「選手名鑑」",
      "試合種別ごとの「チーム成績」＆ 月別推移・休養復帰タイムライン付き「個人成長レポート」",
      "撮影位置EXIFを自動除去する「写真アルバム」（選択ZIP一括保存・7日間限定の元画質共有対応）",
    ],
    icon: <BarChart3 className="w-4 h-4 text-amber-400" />,
  },
  {
    number: "03",
    accentClass: "border-teal-500",
    checkColorClass: "text-teal-600 dark:text-teal-400",
    bgImageSrc: "/feature-bg-ground.webp",
    bgObjectPosition: "object-[center_58%]",
    badgeText: "SCHEDULE, CARPOOL & GROUNDS",
    title: "予定・出欠・遠征配車 ＆ 当日運営",
    lead: "週末の連絡調整や遠征移動、グラウンド注意事項の共有など保護者・スタッフの負担を大幅に軽減します。",
    highlights: [
      "4グループ別（選手・母・父・スタッフ）出欠一覧表・当番班/弁当表示・週末LINE自動リマインド",
      "マイカー・チーム共有バス・道具車対応の「簡易配車エディタ」＆ 渋滞表示付き「隊列ライブマップ」",
      "AI施設調査付き「球場・施設マップ」（駐車台数制限・スパイク規定を試合予定へ自動引当）＆ 当日役割しおり",
    ],
    icon: <CalendarCheck2 className="w-4 h-4 text-teal-400" />,
  },
  {
    number: "04",
    accentClass: "border-[#06C755]",
    checkColorClass: "text-[#06C755]",
    bgImageSrc: "/feature-bg-admin.webp",
    bgObjectPosition: "object-center",
    badgeText: "TEAM ADMIN & SECURITY",
    title: "チーム管理・資料共有 ＆ 安心設計",
    lead: "学童野球から中学・部活・草野球まで、クラブの規模や体制に合わせたきめ細かな権限・資産管理を備えています。",
    highlights: [
      "参加承認制によるチーム単位の完全データ隔離、機微なケガ・体調メモや非公開体重の自動マスク保護",
      "全6画面のチーム管理（メンバー/役職・A/B編成・家族/当番班・車両/バス・大会規定・道具備品）",
      "チームルール・PDF配布資料ビューア・応援歌コール集・よくある質問・関連リンク集を標準搭載",
    ],
    icon: <ShieldCheck className="w-4 h-4 text-[#06C755]" />,
  },
];

const ONBOARDING_STEPS: OnboardingStepItem[] = [
  {
    step: "STEP 1",
    title: "LINEミニアプリを起動",
    description:
      "専用アプリのダウンロードや新規パスワード登録は不要。未参加の状態ではサンプルデータ（体験デモチーム）で全画面の操作感をそのまま確認できます。",
    icon: <Smartphone className="w-4 h-4 text-[#06C755]" />,
  },
  {
    step: "STEP 2",
    title: "招待リンクからチーム参加申請",
    description:
      "所属チームの監督・管理者からグループLINEへ届いた招待リンクをタップして参加申請。LINE未連携メンバーの手動名簿登録にも対応しています（※現在、新規チーム導入は招待制での限定運用となります）。",
    icon: <UserPlus className="w-4 h-4 text-sky-400" />,
  },
  {
    step: "STEP 3",
    title: "参加承認してその日から運用開始",
    description:
      "管理者が役職を選んで承認するだけで参加完了。承認済みメンバーだけの安全な空間で予定・配車・スコアが即座に共有されます。",
    icon: <Sparkles className="w-4 h-4 text-amber-400" />,
  },
];

const TARGET_BADGES = [
  "学童・少年野球",
  "中学硬式・軟式・部活動",
  "草野球・社会人クラブ",
  "アプリDL・新パスワード不要",
] as const;

const HERO_PHOTO_MELT_MASK =
  "linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,0.96) 56%, rgba(0,0,0,0.55) 82%, rgba(0,0,0,0.16) 94%, rgba(0,0,0,0) 100%)";

export default function LandingPage() {
  const landingJsonLd = buildLandingJsonLd();

  return (
    <PublicWebLayoutShell>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(landingJsonLd) }}
      />

      {/* 1. センターヒーロー：専用ナイター球場背景 × A-3 ダークネイビー帯 ＋ LINEミニアプリ起動 ＆ 2次元コード */}
      <section className="relative overflow-hidden bg-[#0b1120]">
        {/* 専用ナイター球場フォトレイヤー（下方向へ段階透過で自然に背景へ溶け込ませる） */}
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none select-none overflow-hidden"
        >
          <img
            src="/hero-bg-stadium.webp"
            alt=""
            width={1376}
            height={768}
            decoding="async"
            fetchPriority="high"
            style={{
              WebkitMaskImage: HERO_PHOTO_MELT_MASK,
              maskImage: HERO_PHOTO_MELT_MASK,
            }}
            className="w-full h-full object-cover object-[center_42%] opacity-90"
          />
          <div className="absolute inset-0 bg-[#0b1120]/30" />
        </div>

        <div className="relative z-10 max-w-4xl mx-auto px-4 sm:px-6 pt-10 pb-14 sm:pt-16 sm:pb-20 text-center space-y-8 sm:space-y-10">
          <div className="space-y-4 sm:space-y-5">
            <p className="text-xs font-black tracking-[0.22em] uppercase text-sky-400">
              BASEBALL SCOREBOOK &amp; TEAM MANAGEMENT
            </p>

            <h1 className="text-3xl sm:text-5xl font-black tracking-tight leading-[1.18] text-white">
              野球の記録も、チーム運営も。
              <span className="block mt-1.5 text-sky-400">
                LINEひとつで、美しく完結。
              </span>
            </h1>

            <p className="text-sm sm:text-base font-medium leading-relaxed text-slate-200 max-w-2xl mx-auto">
              学童野球から中学・草野球チームまで支えるオールインワン運営プラットフォーム「iScoreCloud」。
              伝統の早稲田式スコア清書・AI読取・LINE試合速報から、出欠・遠征配車・選手名鑑・写真共有まで、いつものLINEミニアプリですぐに始められます。
            </p>

            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {TARGET_BADGES.map((label) => (
                <span
                  key={label}
                  className="px-3 py-1 rounded-full bg-[#0f172a] border border-slate-700 text-[11px] sm:text-xs font-black text-slate-100 shadow-2xs"
                >
                  {label}
                </span>
              ))}
            </div>
          </div>

          {/* 中央メインカード：LINEミニアプリ起動ボタン ＋ 2次元コード（A-3 ソリッド規格 × 公式ワードマーク準拠） */}
          <LineMiniAppLaunchCard />
        </div>

        {/* A-3 規格に統一した下端 3px プライマリーカラー区切りバー */}
        <div
          aria-hidden="true"
          className="relative z-10 h-[3px] w-full bg-primary"
        />
      </section>

      {/* 2. 4つの主要領域セクション（最新機能網羅） */}
      <section id="features" className="bg-background py-12 sm:py-20">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 space-y-8 sm:space-y-10">
          <div className="text-center space-y-2.5">
            <p className="text-xs font-black tracking-[0.2em] uppercase text-primary">
              ALL-IN-ONE PLATFORM
            </p>
            <h2 className="flex flex-wrap items-center justify-center gap-x-1.5 sm:gap-x-2 gap-y-1.5 text-2xl sm:text-3xl font-black tracking-tight text-foreground">
              <span className="inline-flex items-center gap-2 sm:gap-2.5">
                <PublicBrandLogoImg
                  size={40}
                  alt=""
                  className="w-9 h-9 sm:w-10 sm:h-10 border border-border/80 shadow-2xs"
                />
                <span className="inline-block pr-1 sm:pr-1.5 font-black italic tracking-tighter leading-none text-foreground">
                  iScore<span className="text-primary">Cloud</span>
                </span>
              </span>
              <span className="leading-none">の主な機能</span>
            </h2>
            <p className="text-xs sm:text-sm font-bold text-muted-foreground max-w-2xl mx-auto">
              監督・コーチ・スコアラー・保護者・選手それぞれの現場目線で磨き上げた機能が、すべてLINEミニアプリ内で連動します。
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {FEATURE_DOMAINS.map((item) => (
              <article
                key={item.number}
                className="group rounded-2xl border border-border bg-card shadow-xs overflow-hidden flex flex-col"
              >
                <div
                  className={cn(
                    "bg-[#0f172a] text-slate-50 border-b-[3px] px-4 py-3 flex items-center justify-between gap-2",
                    item.accentClass
                  )}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {item.icon}
                    <span className="text-[11px] font-black tracking-wider uppercase text-slate-200 truncate">
                      {item.badgeText}
                    </span>
                  </div>
                  <span className="font-mono text-xs font-black text-slate-400 shrink-0">
                    {item.number}
                  </span>
                </div>

                <div className="relative flex-1 flex flex-col bg-card overflow-hidden">
                  {/* 上部から背景（bg-card）へ段々に染み込むフォトレイヤー */}
                  <div
                    aria-hidden="true"
                    className="absolute inset-x-0 top-0 h-50 sm:h-54 pointer-events-none select-none overflow-hidden"
                  >
                    <img
                      src={item.bgImageSrc}
                      alt=""
                      width={960}
                      height={640}
                      loading="lazy"
                      decoding="async"
                      fetchPriority="low"
                      style={{
                        WebkitMaskImage:
                          "linear-gradient(to bottom, rgba(0,0,0,0.96) 0%, rgba(0,0,0,0.88) 36%, rgba(0,0,0,0.28) 66%, rgba(0,0,0,0.05) 85%, rgba(0,0,0,0) 100%)",
                        maskImage:
                          "linear-gradient(to bottom, rgba(0,0,0,0.96) 0%, rgba(0,0,0,0.88) 36%, rgba(0,0,0,0.28) 66%, rgba(0,0,0,0.05) 85%, rgba(0,0,0,0) 100%)",
                      }}
                      className={cn(
                        "w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]",
                        item.bgObjectPosition
                      )}
                    />
                  </div>

                  <div className="relative z-10 px-5 pb-5 pt-34 sm:px-6 sm:pb-6 sm:pt-38 space-y-3.5 flex-1 flex flex-col">
                    <div className="space-y-1.5">
                      <h3 className="text-base sm:text-lg font-black tracking-tight text-foreground">
                        {item.title}
                      </h3>
                      <p className="text-xs sm:text-sm font-bold leading-relaxed text-muted-foreground">
                        {item.lead}
                      </p>
                    </div>

                    <ul className="space-y-2 pt-2.5 border-t border-border">
                      {item.highlights.map((point) => (
                        <li
                          key={point}
                          className="flex items-start gap-2 text-xs leading-relaxed font-medium text-foreground/90"
                        >
                          <CheckCircle2
                            className={cn(
                              "w-3.5 h-3.5 shrink-0 mt-0.5",
                              item.checkColorClass
                            )}
                          />
                          <span>{point}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </article>
            ))}
          </div>

          {/* 実行基盤カード（A-3 ソリッド規格 × Cloudflare 文字商標ガイドライン準拠・ロゴ画像不使用） */}
          <div className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
            <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-[#F6821F] px-4 py-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Globe className="w-4 h-4 text-[#F6821F] shrink-0" />
                <span className="text-[11px] font-black tracking-wider uppercase text-slate-200 truncate">
                  CLOUD INFRASTRUCTURE
                </span>
              </div>
              <span className="font-mono text-[11px] font-black text-slate-400 shrink-0">
                EDGE SERVERLESS
              </span>
            </div>

            <div className="p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1.5 min-w-0">
                <h3 className="text-sm sm:text-base font-black tracking-tight text-foreground">
                  アプリケーション実行基盤に Cloudflare Workers® プラットフォームを採用
                </h3>
                <p className="text-xs leading-relaxed font-medium text-muted-foreground">
                  世界中に分散配置されたエッジサーバーレス基盤上で稼働。グラウンドのスマートフォンからでも待ち時間を感じさせない高速応答と、チームごとの堅牢な通信・データ保護を支えています。
                </p>
              </div>
              <div className="shrink-0 self-start sm:self-center">
                <span className="inline-flex items-center px-3 py-1.5 rounded-xl border border-border bg-muted text-[11px] font-black text-foreground">
                  Runs on Cloudflare Workers® platform
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. ご利用開始までの3ステップ */}
      <section
        id="onboarding"
        className="border-t border-border bg-background py-12 sm:py-16"
      >
        <div className="max-w-5xl mx-auto px-4 sm:px-6 space-y-8">
          <div className="text-center space-y-2">
            <p className="text-xs font-black tracking-[0.2em] uppercase text-primary">
              QUICK ONBOARDING
            </p>
            <h2 className="text-xl sm:text-2xl font-black tracking-tight text-foreground">
              最短1分でチーム導入・共有スタート
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {ONBOARDING_STEPS.map((s) => (
              <div
                key={s.step}
                className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden flex flex-col"
              >
                <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-primary px-4 py-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {s.icon}
                    <span className="text-xs font-black tracking-wider text-white">
                      {s.step}
                    </span>
                  </div>
                </div>
                <div className="p-5 space-y-2 flex-1">
                  <h3 className="text-sm sm:text-base font-black text-foreground">
                    {s.title}
                  </h3>
                  <p className="text-xs leading-relaxed font-medium text-muted-foreground">
                    {s.description}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 4. よくある質問（FAQ：A-3 ソリッド規格 × FAQPage 構造化データ完全同期） */}
      <section
        id="faq"
        className="border-t border-border bg-background py-12 sm:py-16"
      >
        <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-8">
          <div className="text-center space-y-2">
            <p className="text-xs font-black tracking-[0.2em] uppercase text-primary">
              FREQUENTLY ASKED QUESTIONS
            </p>
            <h2 className="text-xl sm:text-2xl font-black tracking-tight text-foreground">
              よくある質問
            </h2>
            <p className="text-xs sm:text-sm font-bold text-muted-foreground max-w-2xl mx-auto">
              学童野球・中学・草野球チームの導入やスコアブック機能、プライバシー保護についてよくいただくご質問をまとめました。
            </p>
          </div>

          <div className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
            <div className="bg-[#0f172a] text-slate-50 border-b-[3px] border-amber-500 px-4 sm:px-5 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <HelpCircle className="w-4 h-4 text-amber-400 shrink-0" />
                <span className="text-[11px] font-black tracking-wider uppercase text-slate-200 truncate">
                  SERVICE &amp; SECURITY Q&amp;A
                </span>
              </div>
              <span className="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 font-mono text-[11px] font-black text-slate-200 shrink-0">
                全{LANDING_FAQ_ITEMS.length}件
              </span>
            </div>

            <div className="divide-y divide-border">
              {LANDING_FAQ_ITEMS.map((item, idx) => (
                <details
                  key={item.id}
                  id={item.id}
                  open={idx < 2}
                  className="group bg-card"
                >
                  <summary className="list-none cursor-pointer px-4 sm:px-6 py-4 sm:py-4.5 flex items-start justify-between gap-3 hover:bg-muted/50 transition-colors select-none [&::-webkit-details-marker]:hidden">
                    <div className="flex items-start gap-3 min-w-0">
                      <span
                        aria-hidden="true"
                        className="mt-0.5 w-6 h-6 rounded-lg bg-[#0f172a] text-sky-400 font-mono text-xs font-black flex items-center justify-center shrink-0"
                      >
                        Q
                      </span>
                      <div className="space-y-1 min-w-0">
                        <span className="inline-block px-2 py-0.5 rounded-md bg-muted border border-border text-[10px] font-black text-muted-foreground">
                          {item.category}
                        </span>
                        <h3 className="text-sm sm:text-[15px] font-black leading-snug text-foreground">
                          {item.question}
                        </h3>
                      </div>
                    </div>
                    <ChevronDown
                      aria-hidden="true"
                      className="w-4 h-4 text-muted-foreground shrink-0 mt-1.5 transition-transform duration-200 group-open:rotate-180"
                    />
                  </summary>

                  <div className="px-4 sm:px-6 pb-4 sm:pb-5 pt-0.5">
                    <div className="ml-0 sm:ml-9 rounded-xl border border-border bg-muted/40 px-4 py-3 flex items-start gap-2.5">
                      <span
                        aria-hidden="true"
                        className="mt-0.5 w-5 h-5 rounded-md bg-primary text-primary-foreground font-mono text-[11px] font-black flex items-center justify-center shrink-0"
                      >
                        A
                      </span>
                      <p className="text-xs sm:text-sm font-medium leading-relaxed text-foreground/90">
                        {item.answer}
                      </p>
                    </div>
                  </div>
                </details>
              ))}
            </div>
          </div>
        </div>
      </section>
    </PublicWebLayoutShell>
  );
}