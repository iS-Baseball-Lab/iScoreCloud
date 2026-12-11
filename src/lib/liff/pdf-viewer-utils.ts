// filepath: src/lib/liff/pdf-viewer-utils.ts

export const PDFJS_VERSION = "3.11.174";

export interface PdfJsCdnSource {
  name: string;
  scriptUrl: string;
  workerUrl: string;
  cMapUrl: string;
  standardFontDataUrl: string;
}

/**
 * pdfjs-dist@3.11.174 の完全アセット（build / cmaps / standard_fonts）を配信する CDN 優先順
 * ※ cdnjs には cmaps/ や standard_fonts/ が存在せず日本語 CID フォント PDF が白紙化するため使用しない
 */
export const PDFJS_CDN_SOURCES: ReadonlyArray<PdfJsCdnSource> = [
  {
    name: "jsdelivr",
    scriptUrl: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.min.js`,
    workerUrl: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.worker.min.js`,
    cMapUrl: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/cmaps/`,
    standardFontDataUrl: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/standard_fonts/`,
  },
  {
    name: "unpkg",
    scriptUrl: `https://unpkg.com/pdfjs-dist@${PDFJS_VERSION}/build/pdf.min.js`,
    workerUrl: `https://unpkg.com/pdfjs-dist@${PDFJS_VERSION}/build/pdf.worker.min.js`,
    cMapUrl: `https://unpkg.com/pdfjs-dist@${PDFJS_VERSION}/cmaps/`,
    standardFontDataUrl: `https://unpkg.com/pdfjs-dist@${PDFJS_VERSION}/standard_fonts/`,
  },
];

const SAFE_VIEWER_SCHEME_RE = /^(https?:\/\/|data:|blob:)/i;
const ANY_URI_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

/**
 * ビューアで読み込むターゲット URL を安全に正規化する
 * （http/https/data/blob・相対パスを許可し、javascript: 等の危険スキームを遮断）
 */
export function resolveViewerTargetUrl(url: string | null | undefined): string {
  const trimmed = (url || "").trim();
  if (!trimmed) return "";
  if (SAFE_VIEWER_SCHEME_RE.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith("//")) {
    return "";
  }
  if (ANY_URI_SCHEME_RE.test(trimmed)) {
    return "";
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

/**
 * ファイル種別または URL から PDF 資料かどうかを判定する（大文字小文字・クエリ文字列対応）
 */
export function isPdfDocumentSource(
  fileType: string | null | undefined,
  fileUrl: string | null | undefined
): boolean {
  const normalizedType = (fileType || "").trim().toUpperCase();
  if (normalizedType === "PDF") return true;
  const trimmedUrl = (fileUrl || "").trim();
  if (!trimmedUrl) return false;
  if (/^data:application\/pdf\b/i.test(trimmedUrl)) return true;
  return /\.pdf($|[?#])/i.test(trimmedUrl);
}

/**
 * ファイル種別または URL から画像資料かどうかを判定する（大文字小文字・クエリ文字列対応）
 */
export function isImageDocumentSource(
  fileType: string | null | undefined,
  fileUrl: string | null | undefined
): boolean {
  const normalizedType = (fileType || "").trim().toUpperCase();
  if (normalizedType === "IMG") return true;
  const trimmedUrl = (fileUrl || "").trim();
  if (!trimmedUrl) return false;
  if (/^data:image\//i.test(trimmedUrl)) return true;
  return /\.(png|jpe?g|webp|gif)($|[?#])/i.test(trimmedUrl);
}

/**
 * 指定 URL が現在のオリジンと同一かどうか判定する
 */
export function isSameOriginViewerUrl(
  targetUrl: string,
  currentOrigin: string
): boolean {
  if (!targetUrl || !currentOrigin) return false;
  try {
    const parsed = new URL(targetUrl, currentOrigin);
    return parsed.origin === currentOrigin;
  } catch {
    return false;
  }
}

/**
 * `data:application/pdf...` Data URL を Uint8Array へ安全にデコードする
 */
export function decodeBase64PdfDataUrl(dataUrl: string): Uint8Array | null {
  const trimmed = (dataUrl || "").trim();
  if (!trimmed.toLowerCase().startsWith("data:")) return null;

  const commaIdx = trimmed.indexOf(",");
  if (commaIdx <= 5) return null;

  const meta = trimmed.slice(5, commaIdx).toLowerCase();
  if (!meta.startsWith("application/pdf")) {
    return null;
  }

  const rawPayload = trimmed.slice(commaIdx + 1);
  if (!rawPayload) return null;

  const isBase64 = meta.split(";").some((part) => part.trim() === "base64");
  if (isBase64) {
    try {
      const normalized = rawPayload.replace(/\s+/g, "");
      if (!normalized) return null;
      const binary = atob(normalized);
      if (!binary.length) return null;
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return bytes;
    } catch {
      return null;
    }
  }

  try {
    const decoded = decodeURIComponent(rawPayload);
    if (!decoded.length) return null;
    const bytes = new Uint8Array(decoded.length);
    for (let i = 0; i < decoded.length; i += 1) {
      bytes[i] = decoded.charCodeAt(i) & 0xff;
    }
    return bytes;
  } catch {
    return null;
  }
}

/**
 * 先頭 1024 バイト以内に PDF マジックヘッダ `%PDF-` が含まれるか検証する
 * （HTML/JSON エラー応答や破損データを PDF.js へ渡して白紙化する事故を防ぐ）
 */
export function hasPdfMagicHeader(bytes: Uint8Array): boolean {
  if (!bytes || bytes.byteLength < 5) return false;
  const limit = Math.min(bytes.byteLength, 1024);
  for (let i = 0; i <= limit - 5; i += 1) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

const MAX_PDF_CANVAS_WIDTH = 2048;
const MAX_PDF_CANVAS_HEIGHT = 3200;
const MAX_PDF_CANVAS_PIXELS = 5_000_000;
const MAX_PDF_UPSCALE = 3.0;

/**
 * iOS WKWebView の Canvas メモリ上限（4096px / 15.5MP）を超過しない安全解像度を計算する
 */
export function computeSafePdfCanvasSize(
  baseWidth: number,
  baseHeight: number,
  targetWidth = 1200
): { scale: number; width: number; height: number } {
  const safeBaseW =
    Number.isFinite(baseWidth) && baseWidth > 0 ? baseWidth : 1;
  const safeBaseH =
    Number.isFinite(baseHeight) && baseHeight > 0 ? baseHeight : 1;
  const safeTargetW =
    Number.isFinite(targetWidth) && targetWidth > 0 ? targetWidth : 1200;

  let scale = Math.min(MAX_PDF_UPSCALE, safeTargetW / safeBaseW);
  if (!Number.isFinite(scale) || scale <= 0) {
    scale = 1;
  }

  if (safeBaseW * scale > MAX_PDF_CANVAS_WIDTH) {
    scale = Math.min(scale, MAX_PDF_CANVAS_WIDTH / safeBaseW);
  }
  if (safeBaseH * scale > MAX_PDF_CANVAS_HEIGHT) {
    scale = Math.min(scale, MAX_PDF_CANVAS_HEIGHT / safeBaseH);
  }

  const projectedPixels = safeBaseW * scale * (safeBaseH * scale);
  if (projectedPixels > MAX_PDF_CANVAS_PIXELS) {
    scale = Math.min(
      scale,
      Math.sqrt(MAX_PDF_CANVAS_PIXELS / (safeBaseW * safeBaseH))
    );
  }

  const width = Math.max(1, Math.floor(safeBaseW * scale));
  const height = Math.max(1, Math.floor(safeBaseH * scale));
  return { scale, width, height };
}
