// filepath: src/components/liff/LiffPageHeader.tsx
"use client";

import React, { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, Share2 } from "lucide-react";
import { useLiff } from "./LiffProvider";
import { buildShareableLiffPageUrl } from "@/lib/liff/liff-client";
import { canGoBackInLiff, navigateToLiffRoot } from "@/lib/liff/navigation";

const LineTextShareModal = dynamic(
  () =>
    import("./LineTextShareModal").then((m) => m.LineTextShareModal),
  { ssr: false }
);

interface LiffPageHeaderProps {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  showBack?: boolean;
  rightElement?: React.ReactNode;
  shareData?: {
    title: string;
    text: string;
    url?: string;
  };
}

export function LiffPageHeader({
  title,
  subtitle,
  icon,
  showBack = true,
  rightElement,
  shareData,
}: LiffPageHeaderProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { liff, currentTeam } = useLiff();
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);

  const resolvedShareUrl = useMemo(() => {
    if (!shareData || !isShareModalOpen) return "";
    return buildShareableLiffPageUrl({
      explicitUrl: shareData.url,
      pathname,
      teamId: currentTeam?.id || null,
    });
  }, [shareData, isShareModalOpen, pathname, currentTeam?.id]);

  const initialShareBody = useMemo(() => {
    if (!shareData) return "";
    const cleanTitle = shareData.title.trim() || title;
    const cleanText = shareData.text.trim();
    return cleanText ? `⚾ ${cleanTitle}\n\n${cleanText}` : `⚾ ${cleanTitle}`;
  }, [shareData, title]);

  return (
    <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-border">
      <div className="flex items-center gap-2 min-w-0">
        {showBack && (
          <button
            type="button"
            onClick={() => {
              if (canGoBackInLiff()) {
                router.back();
              } else {
                navigateToLiffRoot(router, pathname);
              }
            }}
            className="p-2 -ml-1 rounded-2xl bg-card border border-border text-foreground hover:bg-muted active:scale-95 transition-all shadow-xs shrink-0 cursor-pointer"
            aria-label="戻る"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        <div className="flex items-center gap-2 min-w-0">
          {icon && <div className="shrink-0">{icon}</div>}
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-black tracking-tight text-foreground truncate">
              {title}
            </h1>
            {subtitle && (
              <p className="text-[11px] font-bold text-muted-foreground truncate">
                {subtitle}
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {rightElement}
        {shareData && (
          <button
            type="button"
            onClick={() => setIsShareModalOpen(true)}
            className="p-2 rounded-2xl bg-card border border-border text-foreground hover:bg-muted hover:border-[#06C755]/40 active:scale-95 transition-all shadow-xs cursor-pointer"
            aria-label="テキスト確認・共有"
            title="共有テキストを確認・編集してコピーまたはLINE転送"
          >
            <Share2 className="w-4 h-4 text-[#06C755]" />
          </button>
        )}
      </div>

      {shareData && isShareModalOpen && (
        <LineTextShareModal
          isOpen={isShareModalOpen}
          onClose={() => setIsShareModalOpen(false)}
          title="ページ共有テキストの作成・共有"
          subtitle={shareData.title || title}
          accent="teal"
          contextKey={`${pathname}:${shareData.title}`}
          initialText={initialShareBody}
          shareUrl={resolvedShareUrl}
          shareUrlChipLabel="ミニアプリURL"
          shareUrlPrefix="📲 ミニアプリで開く:"
          defaultIncludeUrl={true}
          liff={liff}
          copySuccessMessage="共有テキストをクリップボードにコピーしました！"
          lineSuccessMessage="LINEへ共有テキストを送信しました！"
        />
      )}
    </div>
  );
}
