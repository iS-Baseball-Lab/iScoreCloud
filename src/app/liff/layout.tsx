// filepath: src/app/liff/layout.tsx
import React from "react";
import type { Metadata, Viewport } from "next";
import { LiffProvider } from "@/components/liff/LiffProvider";
import { LiffMainShell } from "@/components/liff/LiffMainShell";

const LIFF_TITLE = "iScoreCloud LINEミニアプリ";
const LIFF_DESCRIPTION =
  "LINEで出欠回答・配車表・予定確認・試合動画がサクサク確認できる草野球・学童野球チーム向けミニアプリ「iScoreCloud LINEミニアプリ」";

export const metadata: Metadata = {
  title: {
    absolute: LIFF_TITLE,
  },
  description: LIFF_DESCRIPTION,
  robots: {
    index: false,
    follow: false,
    googleBot: {
      index: false,
      follow: false,
    },
  },
  icons: {
    icon: [
      { url: "/favicon.ico?v=3", sizes: "any" },
      { url: "/liff-logo.png?v=3", type: "image/png", sizes: "640x640" },
      { url: "/liff-logo.webp?v=3", type: "image/webp", sizes: "640x640" },
    ],
    shortcut: "/liff-logo.png?v=3",
    apple: [
      { url: "/apple-logo.png?v=2", sizes: "180x180", type: "image/png" },
      { url: "/channel-icon-640x640.png?v=3", sizes: "640x640", type: "image/png" },
    ],
  },
  openGraph: {
    title: LIFF_TITLE,
    description:
      "LINEで出欠回答・配車表・予定確認・試合動画がサクサク確認できる草野球・学童野球チーム向けミニアプリ",
    siteName: LIFF_TITLE,
    locale: "ja_JP",
    type: "website",
    images: [
      {
        url: "/channel-icon-640x640.png?v=3",
        width: 640,
        height: 640,
        alt: LIFF_TITLE,
      },
    ],
  },
  twitter: {
    card: "summary",
    title: LIFF_TITLE,
    description:
      "LINEで出欠回答・配車表・予定確認・試合動画がサクサク確認できる草野球・学童野球チーム向けミニアプリ",
    images: ["/channel-icon-640x640.png?v=3"],
  },
  appleWebApp: {
    capable: true,
    title: "iScoreCloud",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#0f172a",
};

export default function LiffLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <LiffProvider>
      <LiffMainShell>{children}</LiffMainShell>
    </LiffProvider>
  );
}
