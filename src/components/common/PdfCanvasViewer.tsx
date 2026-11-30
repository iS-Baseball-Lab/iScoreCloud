// filepath: src/components/common/PdfCanvasViewer.tsx
"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Loader2,
  AlertCircle,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  FileText,
} from "lucide-react";
import { openExternalUrlInDefaultBrowser } from "@/lib/liff/external-link";

interface PdfCanvasViewerProps {
  url: string;
  title?: string;
  className?: string;
  aspectRatioA4?: boolean;
}

interface PdfViewport {
  width: number;
  height: number;
}

interface PdfRenderTask {
  promise: Promise<void>;
}

interface PdfPageProxy {
  getViewport: (params: { scale: number }) => PdfViewport;
  render: (params: {
    canvasContext: CanvasRenderingContext2D;
    viewport: PdfViewport;
  }) => PdfRenderTask;
}

interface PdfDocumentProxy {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfPageProxy>;
}

interface PdfJsLib {
  GlobalWorkerOptions: {
    workerSrc: string;
  };
  getDocument: (params: {
    url: string;
    withCredentials?: boolean;
    cMapUrl?: string;
    cMapPacked?: boolean;
  }) => {
    promise: Promise<PdfDocumentProxy>;
  };
}

declare global {
  interface Window {
    pdfjsLib?: PdfJsLib;
  }
}

const PDFJS_VERSION = "3.11.174";
const PDFJS_SCRIPT_URL = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.min.js`;
const PDFJS_WORKER_URL = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.worker.min.js`;
const PDFJS_CMAP_URL = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/cmaps/`;

// PDF.js CDNスクリプトをクライアント側で安全に一度だけロード
const loadPdfJs = (): Promise<PdfJsLib> => {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Window unavailable"));
  }
  if (window.pdfjsLib) {
    return Promise.resolve(window.pdfjsLib);
  }

  return new Promise((resolve, reject) => {
    const existing = document.getElementById("pdfjs-cdn-script");
    if (existing) {
      existing.addEventListener("load", () => {
        if (window.pdfjsLib) {
          resolve(window.pdfjsLib);
        } else {
          reject(new Error("pdfjsLib not available"));
        }
      });
      existing.addEventListener("error", () =>
        reject(new Error("Failed to load PDF.js script"))
      );
      return;
    }

    const script = document.createElement("script");
    script.id = "pdfjs-cdn-script";
    script.src = PDFJS_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      const pdfjs = window.pdfjsLib;
      if (pdfjs) {
        pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
        resolve(pdfjs);
      } else {
        reject(new Error("pdfjsLib not available"));
      }
    };
    script.onerror = () => reject(new Error("Failed to load PDF.js script"));
    document.head.appendChild(script);
  });
};

function resolveViewerTargetUrl(url: string): string {
  if (!url) return "";
  if (
    url.startsWith("http://") ||
    url.startsWith("https://") ||
    url.startsWith("data:")
  ) {
    return url;
  }
  return url.startsWith("/") ? url : `/${url}`;
}

export function PdfCanvasViewer({
  url,
  title = "PDF資料",
  className = "",
  aspectRatioA4 = true,
}: PdfCanvasViewerProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [numPages, setNumPages] = useState<number>(1);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [renderedImageUrl, setRenderedImageUrl] = useState<string | null>(null);

  // ページごとのレンダリング結果キャッシュ (ページ切替時のチカチカ・再描画を完全防止)
  const pageCacheRef = useRef<Record<number, string>>({});
  const pdfDocRef = useRef<PdfDocumentProxy | null>(null);
  const isRenderingRef = useRef(false);

  // 2. オフスクリーンCanvasで描画し、DataURLとして画像化する (チカチカ/ピカピカを完全防止)
  const renderPageOffscreen = useCallback(
    async (
      doc: PdfDocumentProxy,
      pageNumber: number,
      isCancelledCheck = false
    ) => {
      if (!doc || isRenderingRef.current) return;

      if (pageCacheRef.current[pageNumber]) {
        setRenderedImageUrl(pageCacheRef.current[pageNumber]);
        setLoading(false);
        return;
      }

      try {
        isRenderingRef.current = true;
        const page = await doc.getPage(pageNumber);
        if (isCancelledCheck) return;

        // 高解像度（Retina/ピンチズームでも文字が綺麗）でオフスクリーン描画
        const baseViewport = page.getViewport({ scale: 1.0 });
        const targetWidth = 1200;
        const scale = targetWidth / Math.max(1, baseViewport.width);
        const viewport = page.getViewport({ scale });

        const offscreenCanvas = document.createElement("canvas");
        offscreenCanvas.width = Math.floor(viewport.width);
        offscreenCanvas.height = Math.floor(viewport.height);

        const ctx = offscreenCanvas.getContext("2d", { alpha: false });
        if (!ctx) {
          throw new Error("Canvas 2D context unavailable");
        }

        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, offscreenCanvas.width, offscreenCanvas.height);

        await page.render({
          canvasContext: ctx,
          viewport,
        }).promise;

        let dataUrl = offscreenCanvas.toDataURL("image/webp", 0.95);
        if (!dataUrl || !dataUrl.startsWith("data:image/webp")) {
          dataUrl = offscreenCanvas.toDataURL("image/png");
        }

        pageCacheRef.current[pageNumber] = dataUrl;
        setRenderedImageUrl(dataUrl);
        setLoading(false);
      } catch (err) {
        console.error("[PdfCanvasViewer] Render error:", err);
        setError("この端末ではアプリ内PDFプレビューを展開できませんでした");
        setLoading(false);
      } finally {
        isRenderingRef.current = false;
      }
    },
    []
  );

  // 1. PDFドキュメント読み込み
  useEffect(() => {
    let isCancelled = false;
    setLoading(true);
    setError(null);
    pageCacheRef.current = {};
    setRenderedImageUrl(null);

    const targetUrl = resolveViewerTargetUrl(url);
    if (!targetUrl) {
      setError("PDFファイルのURLが指定されていません");
      setLoading(false);
      return;
    }

    loadPdfJs()
      .then((pdfjs) => {
        if (isCancelled) return null;
        return pdfjs.getDocument({
          url: targetUrl,
          withCredentials: false,
          cMapUrl: PDFJS_CMAP_URL,
          cMapPacked: true,
        }).promise;
      })
      .then((doc) => {
        if (isCancelled || !doc) return;
        pdfDocRef.current = doc;
        setNumPages(doc.numPages || 1);
        setCurrentPage(1);
        void renderPageOffscreen(doc, 1, isCancelled);
      })
      .catch((err) => {
        if (isCancelled) return;
        console.warn("[PdfCanvasViewer] PDF.js load error:", err);
        setError("アプリ内PDFプレビューを読み込めませんでした");
        setLoading(false);
      });

    return () => {
      isCancelled = true;
      pdfDocRef.current = null;
    };
  }, [url, renderPageOffscreen]);

  const handlePageChange = (newPage: number) => {
    if (newPage === currentPage || newPage < 1 || newPage > numPages) return;
    setCurrentPage(newPage);
    if (pdfDocRef.current) {
      void renderPageOffscreen(pdfDocRef.current, newPage);
    }
  };

  const canOpenExternally = Boolean(url && !url.startsWith("data:"));

  return (
    <div
      className={`relative w-full rounded-2xl overflow-hidden border border-border bg-card shadow-xs flex flex-col items-center justify-start select-none ${className}`}
      style={aspectRatioA4 ? { aspectRatio: "210 / 297" } : undefined}
    >
      {/* 読込中インジケーター (初回のみ) */}
      {loading && !renderedImageUrl && !error && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-card gap-2">
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
          <span className="text-[11px] font-bold text-muted-foreground">
            PDFを高画質展開中...
          </span>
        </div>
      )}

      {/* エラー時ソリッドフォールバック（外部サーバーへ内部URLを送信しない安全設計） */}
      {error && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-card p-5 text-center gap-2.5">
          <span className="w-11 h-11 rounded-2xl bg-amber-500/12 text-amber-600 border border-amber-500/30 flex items-center justify-center">
            {canOpenExternally ? (
              <FileText className="w-5 h-5" />
            ) : (
              <AlertCircle className="w-5 h-5 text-rose-500" />
            )}
          </span>
          <p className="text-xs font-black text-foreground">{title}</p>
          <p className="text-[11px] font-bold text-muted-foreground leading-relaxed max-w-xs">
            {error}
          </p>
          {canOpenExternally && (
            <button
              type="button"
              onClick={() => openExternalUrlInDefaultBrowser(url)}
              className="h-10 px-4 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black inline-flex items-center gap-1.5 mt-1 transition-colors cursor-pointer shadow-xs"
            >
              <span>標準ブラウザでPDFを開く</span>
              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
            </button>
          )}
        </div>
      )}

      {/* 📄 高画質オフスクリーン描画画像 (チカチカ/ピカピカせず完全に静止表示) */}
      <div className="w-full h-full overflow-y-auto overflow-x-hidden flex flex-col items-center bg-white">
        {renderedImageUrl && (
          <img
            src={renderedImageUrl}
            alt={`${title} - ページ ${currentPage}`}
            className="w-full h-auto block object-contain bg-white shadow-2xs"
            draggable={false}
          />
        )}
      </div>

      {/* 複数ページ時のページネーションバー */}
      {numPages > 1 && !error && (
        <div className="absolute bottom-2.5 inset-x-0 mx-auto w-fit flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#0f172a] text-slate-50 border border-slate-700 border-b-2 border-b-amber-500 shadow-lg text-xs font-black z-20">
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => handlePageChange(currentPage - 1)}
            aria-label="前のページ"
            className="p-0.5 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-30 cursor-pointer transition-colors"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <span className="text-[11px] tracking-widest font-bold text-white">
            {currentPage} / {numPages}
          </span>
          <button
            type="button"
            disabled={currentPage >= numPages}
            onClick={() => handlePageChange(currentPage + 1)}
            aria-label="次のページ"
            className="p-0.5 rounded-full text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-30 cursor-pointer transition-colors"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
