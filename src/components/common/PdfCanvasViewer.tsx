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
  RefreshCw,
} from "lucide-react";
import { openExternalUrlInDefaultBrowser } from "@/lib/liff/external-link";
import {
  PDFJS_CDN_SOURCES,
  computeSafePdfCanvasSize,
  decodeBase64PdfDataUrl,
  hasPdfMagicHeader,
  isSameOriginViewerUrl,
  resolveViewerTargetUrl,
  type PdfJsCdnSource,
} from "@/lib/liff/pdf-viewer-utils";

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
  cancel?: () => void;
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
  destroy?: () => Promise<void> | void;
}

interface PdfLoadingTask {
  promise: Promise<PdfDocumentProxy>;
  destroy?: () => Promise<void> | void;
}

interface PdfJsLib {
  GlobalWorkerOptions: {
    workerSrc: string;
  };
  getDocument: (params: {
    url?: string;
    data?: Uint8Array;
    withCredentials?: boolean;
    cMapUrl?: string;
    cMapPacked?: boolean;
    standardFontDataUrl?: string;
    useSystemFonts?: boolean;
    isEvalSupported?: boolean;
  }) => PdfLoadingTask;
}

declare global {
  interface Window {
    pdfjsLib?: PdfJsLib;
  }
}

interface LoadedPdfJsRuntime {
  pdfjs: PdfJsLib;
  cdn: PdfJsCdnSource;
}

interface RenderedPageEntry {
  dataUrl: string;
  aspectRatio: number;
}

const PDFJS_SCRIPT_ELEMENT_ID = "pdfjs-cdn-script";
const PDFJS_SCRIPT_LOAD_TIMEOUT_MS = 12_000;

let cachedPdfJsLoadPromise: Promise<LoadedPdfJsRuntime> | null = null;
let cachedLoadedCdn: PdfJsCdnSource | null = null;

function loadSingleScript(
  cdn: PdfJsCdnSource
): Promise<LoadedPdfJsRuntime> {
  return new Promise((resolve, reject) => {
    const stale = document.getElementById(PDFJS_SCRIPT_ELEMENT_ID);
    if (stale) {
      stale.remove();
    }

    const script = document.createElement("script");
    script.id = PDFJS_SCRIPT_ELEMENT_ID;
    script.src = cdn.scriptUrl;
    script.async = true;

    let settled = false;
    const timeoutId = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      script.remove();
      reject(new Error(`Timed out loading PDF.js from ${cdn.name}`));
    }, PDFJS_SCRIPT_LOAD_TIMEOUT_MS);

    script.onload = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      const pdfjs = window.pdfjsLib;
      if (pdfjs) {
        pdfjs.GlobalWorkerOptions.workerSrc = cdn.workerUrl;
        cachedLoadedCdn = cdn;
        resolve({ pdfjs, cdn });
      } else {
        script.remove();
        reject(new Error(`pdfjsLib unavailable from ${cdn.name}`));
      }
    };

    script.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      script.remove();
      reject(new Error(`Failed to load PDF.js from ${cdn.name}`));
    };

    document.head.appendChild(script);
  });
}

// PDF.js CDNスクリプトを複数 instance 間で単一Promise共有して安全にロード（jsDelivr -> unpkg 自動フォールバック）
function loadPdfJsWithCdn(): Promise<LoadedPdfJsRuntime> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Window unavailable"));
  }
  if (window.pdfjsLib) {
    const activeCdn = cachedLoadedCdn ?? PDFJS_CDN_SOURCES[0];
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = activeCdn.workerUrl;
    return Promise.resolve({ pdfjs: window.pdfjsLib, cdn: activeCdn });
  }
  if (cachedPdfJsLoadPromise) {
    return cachedPdfJsLoadPromise;
  }

  cachedPdfJsLoadPromise = (async () => {
    let lastError: unknown = null;
    for (const cdn of PDFJS_CDN_SOURCES) {
      try {
        return await loadSingleScript(cdn);
      } catch (err) {
        lastError = err;
        console.warn(`[PdfCanvasViewer] CDN fallback (${cdn.name}):`, err);
      }
    }
    cachedPdfJsLoadPromise = null;
    throw lastError instanceof Error
      ? lastError
      : new Error("PDFビューアの読み込みに失敗しました");
  })();

  return cachedPdfJsLoadPromise;
}

async function fetchPdfBytes(
  targetUrl: string,
  signal: AbortSignal
): Promise<Uint8Array> {
  if (/^data:/i.test(targetUrl)) {
    const decoded = decodeBase64PdfDataUrl(targetUrl);
    if (!decoded || !hasPdfMagicHeader(decoded)) {
      throw new Error("PDFデータの形式が正しくありません");
    }
    return decoded;
  }

  const sameOrigin =
    typeof window !== "undefined"
      ? isSameOriginViewerUrl(targetUrl, window.location.origin)
      : false;

  let res: Response;
  try {
    res = await fetch(targetUrl, {
      credentials: sameOrigin ? "same-origin" : "omit",
      mode: sameOrigin ? "same-origin" : "cors",
      signal,
    });
  } catch (err) {
    if (signal.aborted) {
      throw err;
    }
    if (!sameOrigin) {
      throw new Error(
        "外部サイトのPDFはアプリ内プレビューに対応していないため、標準ブラウザで開いてご覧ください"
      );
    }
    throw new Error(
      "PDFファイルの通信中にエラーが発生しました。再読み込みをお試しください"
    );
  }

  if (!res.ok) {
    if (res.status === 404) {
      throw new Error("PDFファイルが見つかりませんでした");
    }
    throw new Error("PDFファイルの読み込みに失敗しました");
  }

  const buffer = await res.arrayBuffer();
  if (signal.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength === 0 || !hasPdfMagicHeader(bytes)) {
    throw new Error("PDFファイルの内容が正しくないか、表示できない形式です");
  }

  return bytes;
}

function isCancelledPdfError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: unknown }).name;
  return name === "RenderingCancelledException" || name === "AbortError";
}

export function PdfCanvasViewer({
  url,
  title = "PDF資料",
  className = "",
  aspectRatioA4 = true,
}: PdfCanvasViewerProps) {
  const [loading, setLoading] = useState(true);
  const [isSwitchingPage, setIsSwitchingPage] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [numPages, setNumPages] = useState<number>(1);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [renderedPage, setRenderedPage] = useState<RenderedPageEntry | null>(
    null
  );
  const [retryNonce, setRetryNonce] = useState(0);

  // ページごとのレンダリング結果キャッシュ (ページ切替時のチカチカ・再描画を完全防止)
  const pageCacheRef = useRef<Record<number, RenderedPageEntry>>({});
  const pdfDocRef = useRef<PdfDocumentProxy | null>(null);
  const activeLoadingTaskRef = useRef<PdfLoadingTask | null>(null);
  const activeRenderTaskRef = useRef<PdfRenderTask | null>(null);
  const loadSeqRef = useRef(0);
  const renderSeqRef = useRef(0);

  const renderPageOffscreen = useCallback(
    async (
      doc: PdfDocumentProxy,
      pageNumber: number,
      myLoadSeq: number
    ) => {
      if (!doc || loadSeqRef.current !== myLoadSeq) return;

      const myRenderSeq = ++renderSeqRef.current;
      if (activeRenderTaskRef.current) {
        try {
          activeRenderTaskRef.current.cancel?.();
        } catch {
          // ignore cancel race
        }
        activeRenderTaskRef.current = null;
      }

      const cached = pageCacheRef.current[pageNumber];
      if (cached) {
        setRenderedPage(cached);
        setLoading(false);
        setIsSwitchingPage(false);
        setError(null);
        return;
      }

      setIsSwitchingPage(true);

      let offscreenCanvas: HTMLCanvasElement | null = null;
      let renderTask: PdfRenderTask | null = null;

      try {
        const page = await doc.getPage(pageNumber);
        if (
          loadSeqRef.current !== myLoadSeq ||
          renderSeqRef.current !== myRenderSeq
        ) {
          return;
        }

        const baseViewport = page.getViewport({ scale: 1.0 });
        const { scale, width, height } = computeSafePdfCanvasSize(
          baseViewport.width,
          baseViewport.height,
          1200
        );
        const viewport = page.getViewport({ scale });

        offscreenCanvas = document.createElement("canvas");
        offscreenCanvas.width = width;
        offscreenCanvas.height = height;

        const ctx = offscreenCanvas.getContext("2d", { alpha: false });
        if (!ctx) {
          throw new Error("Canvas 2D context unavailable");
        }

        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, width, height);

        renderTask = page.render({
          canvasContext: ctx,
          viewport,
        });
        activeRenderTaskRef.current = renderTask;
        await renderTask.promise;

        if (activeRenderTaskRef.current === renderTask) {
          activeRenderTaskRef.current = null;
        }

        if (
          loadSeqRef.current !== myLoadSeq ||
          renderSeqRef.current !== myRenderSeq
        ) {
          return;
        }

        let dataUrl = offscreenCanvas.toDataURL("image/webp", 0.92);
        if (!dataUrl || !dataUrl.startsWith("data:image/webp")) {
          dataUrl = offscreenCanvas.toDataURL("image/png");
        }

        if (!dataUrl || dataUrl === "data:," || dataUrl.length <= 32) {
          throw new Error("Rendered PDF canvas produced empty image");
        }

        const entry: RenderedPageEntry = {
          dataUrl,
          aspectRatio: width / Math.max(1, height),
        };
        pageCacheRef.current[pageNumber] = entry;
        setRenderedPage(entry);
        setLoading(false);
        setIsSwitchingPage(false);
        setError(null);
      } catch (err) {
        if (
          isCancelledPdfError(err) ||
          loadSeqRef.current !== myLoadSeq ||
          renderSeqRef.current !== myRenderSeq
        ) {
          return;
        }
        console.error("[PdfCanvasViewer] Render error:", err);
        setError("この端末ではアプリ内PDFプレビューを展開できませんでした");
        setLoading(false);
        setIsSwitchingPage(false);
      } finally {
        if (activeRenderTaskRef.current === renderTask) {
          activeRenderTaskRef.current = null;
        }
        if (offscreenCanvas) {
          offscreenCanvas.width = 0;
          offscreenCanvas.height = 0;
        }
      }
    },
    []
  );

  // 1. PDFドキュメント読み込み
  useEffect(() => {
    const myLoadSeq = ++loadSeqRef.current;
    renderSeqRef.current += 1;

    const abortController = new AbortController();

    setLoading(true);
    setIsSwitchingPage(false);
    setError(null);
    setNumPages(1);
    setCurrentPage(1);
    pageCacheRef.current = {};
    setRenderedPage(null);

    const targetUrl = resolveViewerTargetUrl(url);
    if (!targetUrl) {
      setError("PDFファイルのURLが指定されていません");
      setLoading(false);
      return;
    }

    const loadDocument = async () => {
      try {
        const [{ pdfjs, cdn }, pdfBytes] = await Promise.all([
          loadPdfJsWithCdn(),
          fetchPdfBytes(targetUrl, abortController.signal),
        ]);

        if (loadSeqRef.current !== myLoadSeq || abortController.signal.aborted) {
          return;
        }

        const loadingTask = pdfjs.getDocument({
          data: pdfBytes,
          cMapUrl: cdn.cMapUrl,
          cMapPacked: true,
          standardFontDataUrl: cdn.standardFontDataUrl,
          useSystemFonts: true,
          isEvalSupported: false,
        });
        activeLoadingTaskRef.current = loadingTask;

        const doc = await loadingTask.promise;
        if (activeLoadingTaskRef.current === loadingTask) {
          activeLoadingTaskRef.current = null;
        }

        if (loadSeqRef.current !== myLoadSeq || abortController.signal.aborted) {
          void Promise.resolve(doc.destroy?.()).catch(() => {});
          return;
        }

        pdfDocRef.current = doc;
        setNumPages(doc.numPages || 1);
        setCurrentPage(1);
        void renderPageOffscreen(doc, 1, myLoadSeq);
      } catch (err) {
        if (
          loadSeqRef.current !== myLoadSeq ||
          abortController.signal.aborted ||
          isCancelledPdfError(err)
        ) {
          return;
        }
        console.warn("[PdfCanvasViewer] PDF load error:", err);
        const msg =
          err instanceof Error && err.message
            ? err.message
            : "アプリ内PDFプレビューを読み込めませんでした";
        setError(msg);
        setLoading(false);
        setIsSwitchingPage(false);
      }
    };

    void loadDocument();

    return () => {
      loadSeqRef.current += 1;
      renderSeqRef.current += 1;
      abortController.abort();

      if (activeRenderTaskRef.current) {
        try {
          activeRenderTaskRef.current.cancel?.();
        } catch {
          // ignore
        }
        activeRenderTaskRef.current = null;
      }
      if (activeLoadingTaskRef.current) {
        void Promise.resolve(activeLoadingTaskRef.current.destroy?.()).catch(
          () => {}
        );
        activeLoadingTaskRef.current = null;
      }
      if (pdfDocRef.current) {
        void Promise.resolve(pdfDocRef.current.destroy?.()).catch(() => {});
        pdfDocRef.current = null;
      }
    };
  }, [url, retryNonce, renderPageOffscreen]);

  const handlePageChange = (newPage: number) => {
    if (newPage === currentPage || newPage < 1 || newPage > numPages) return;
    setCurrentPage(newPage);
    if (pdfDocRef.current) {
      void renderPageOffscreen(pdfDocRef.current, newPage, loadSeqRef.current);
    }
  };

  const targetUrl = resolveViewerTargetUrl(url);
  const canOpenExternally = Boolean(
    targetUrl && !/^data:/i.test(targetUrl) && !/^blob:/i.test(targetUrl)
  );

  const containerAspectStyle: React.CSSProperties | undefined =
    renderedPage && !error
      ? { aspectRatio: String(renderedPage.aspectRatio) }
      : aspectRatioA4
      ? { aspectRatio: "210 / 297" }
      : undefined;

  const needsMinHeight = !renderedPage || Boolean(error);

  return (
    <div
      className={`relative w-full rounded-2xl overflow-hidden border border-border bg-card shadow-xs flex flex-col items-center justify-start select-none ${
        needsMinHeight ? "min-h-[240px]" : ""
      } ${className}`}
      style={containerAspectStyle}
    >
      {/* 読込中インジケーター (初回のみ) */}
      {loading && !renderedPage && !error && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-card gap-2">
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
          <span className="text-[11px] font-bold text-muted-foreground">
            PDFを高画質展開中...
          </span>
        </div>
      )}

      {/* ページ切替中の非破壊ローディングピル（前ページを保持したまま表示） */}
      {isSwitchingPage && renderedPage && !error && (
        <div className="absolute top-2.5 right-2.5 z-20 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#0f172a] text-slate-50 border border-slate-700 text-[11px] font-black shadow-sm">
          <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
          <span>ページ {currentPage} を展開中...</span>
        </div>
      )}

      {/* エラー時ソリッドフォールバック（再読み込み＋標準ブラウザ起動） */}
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
          <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
            <button
              type="button"
              onClick={() => setRetryNonce((n) => n + 1)}
              className="h-10 px-4 rounded-xl border border-border bg-card hover:bg-muted text-foreground text-xs font-black inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 shrink-0" />
              <span>再読み込み</span>
            </button>
            {canOpenExternally && (
              <button
                type="button"
                onClick={() => openExternalUrlInDefaultBrowser(targetUrl)}
                className="h-10 px-4 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-black inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
              >
                <span>標準ブラウザでPDFを開く</span>
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* 📄 高画質オフスクリーン描画画像 (チカチカ/ピカピカせず完全に静止表示) */}
      <div className="w-full h-full overflow-y-auto overflow-x-hidden flex flex-col items-center bg-white">
        {renderedPage && (
          <img
            src={renderedPage.dataUrl}
            alt={`${title} - ページ ${currentPage}`}
            className="w-full h-auto block object-contain bg-white shadow-2xs"
            draggable={false}
          />
        )}
      </div>

      {/* 複数ページ時のページネーションバー */}
      {numPages > 1 && !error && (
        <div className="absolute bottom-2.5 inset-x-0 mx-auto w-fit flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#0f172a] text-slate-50 border border-slate-700 border-b-2 border-b-amber-500 shadow-lg text-xs font-black z-20">
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => handlePageChange(currentPage - 1)}
            aria-label="前のページ"
            className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-full text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-30 cursor-pointer transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-[11px] tracking-widest font-bold text-white px-1">
            {currentPage} / {numPages}
          </span>
          <button
            type="button"
            disabled={currentPage >= numPages}
            onClick={() => handlePageChange(currentPage + 1)}
            aria-label="次のページ"
            className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-full text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-30 cursor-pointer transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
