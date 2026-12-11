// filepath: src/__tests__/pdf-viewer-and-cache.test.ts
import { afterEach, describe, expect, it } from "vitest";
import {
  shouldAttachClientAuthHeaders,
  shouldCacheApiPath,
} from "@/lib/liff/api-cache";
import {
  PDFJS_CDN_SOURCES,
  PDFJS_VERSION,
  computeSafePdfCanvasSize,
  decodeBase64PdfDataUrl,
  hasPdfMagicHeader,
  isImageDocumentSource,
  isPdfDocumentSource,
  isSameOriginViewerUrl,
  resolveViewerTargetUrl,
} from "@/lib/liff/pdf-viewer-utils";

describe("api-cache binary PDF & auth header exclusions", () => {
  const originalWindowDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "window"
  );

  afterEach(() => {
    if (originalWindowDescriptor) {
      Object.defineProperty(globalThis, "window", originalWindowDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }
  });

  it("excludes binary document and image routes from shouldCacheApiPath while keeping JSON list endpoints cached", () => {
    expect(shouldCacheApiPath("/api/documents/files/team-1/abc.pdf")).toBe(
      false
    );
    expect(shouldCacheApiPath("/api/liff/documents/files/team-1/abc.pdf")).toBe(
      false
    );
    expect(shouldCacheApiPath("/api/images/rules/team-1/a.pdf")).toBe(false);
    expect(shouldCacheApiPath("/api/images/notices/team-1/b.pdf")).toBe(false);
    expect(shouldCacheApiPath("/api/liff/gallery/media/team-1/p1.webp")).toBe(
      false
    );

    // 資料一覧のJSON API自体はSWRキャッシュ対象として維持
    expect(shouldCacheApiPath("/api/liff/documents")).toBe(true);
    expect(shouldCacheApiPath("/api/liff/rules")).toBe(true);
    expect(shouldCacheApiPath("/api/liff/notices")).toBe(true);
  });

  it("excludes binary document and image routes from shouldAttachClientAuthHeaders", () => {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      writable: true,
      value: {
        location: {
          origin: "https://iscorecloud.com",
        },
      },
    });

    expect(
      shouldAttachClientAuthHeaders("/api/documents/files/team-1/abc.pdf")
    ).toBe(false);
    expect(
      shouldAttachClientAuthHeaders("/api/liff/documents/files/team-1/abc.pdf")
    ).toBe(false);
    expect(
      shouldAttachClientAuthHeaders("/api/images/rules/team-1/a.pdf")
    ).toBe(false);
    expect(
      shouldAttachClientAuthHeaders("/api/images/notices/team-1/b.pdf")
    ).toBe(false);
    expect(
      shouldAttachClientAuthHeaders(
        "https://iscorecloud.com/api/documents/files/team-1/abc.pdf"
      )
    ).toBe(false);

    expect(
      shouldAttachClientAuthHeaders("/api/liff/documents?teamId=team-1")
    ).toBe(true);
    expect(
      shouldAttachClientAuthHeaders("https://example.com/api/documents/list")
    ).toBe(false);
  });
});

describe("pdf-viewer-utils", () => {
  it("configures jsDelivr & unpkg CDN sources for matched pdfjs-dist version without cdnjs cmaps", () => {
    expect(PDFJS_CDN_SOURCES.length).toBeGreaterThanOrEqual(2);
    expect(PDFJS_CDN_SOURCES[0].name).toBe("jsdelivr");
    expect(PDFJS_CDN_SOURCES[1].name).toBe("unpkg");

    for (const cdn of PDFJS_CDN_SOURCES) {
      expect(cdn.scriptUrl).toContain(`pdfjs-dist@${PDFJS_VERSION}`);
      expect(cdn.workerUrl).toContain(`pdfjs-dist@${PDFJS_VERSION}`);
      expect(cdn.cMapUrl).toContain(`pdfjs-dist@${PDFJS_VERSION}`);
      expect(cdn.standardFontDataUrl).toContain(`pdfjs-dist@${PDFJS_VERSION}`);
      expect(cdn.cMapUrl.endsWith("/")).toBe(true);
      expect(cdn.standardFontDataUrl.endsWith("/")).toBe(true);
      expect(cdn.cMapUrl).not.toContain("cdnjs.cloudflare.com");
      expect(cdn.standardFontDataUrl).not.toContain("cdnjs.cloudflare.com");
    }
  });

  it("detects PDF and image document sources reliably regardless of case or query string", () => {
    expect(isPdfDocumentSource("PDF", "https://example.com/view?id=1")).toBe(
      true
    );
    expect(isPdfDocumentSource("pdf", "/api/documents/files/t1/file")).toBe(
      true
    );
    expect(isPdfDocumentSource("", "/api/documents/files/t1/doc.PDF")).toBe(
      true
    );
    expect(
      isPdfDocumentSource("WEB", "https://example.com/files/guide.pdf?v=2#page=1")
    ).toBe(true);
    expect(
      isPdfDocumentSource("", "data:application/pdf;base64,JVBERi0xLjQK")
    ).toBe(true);

    expect(isPdfDocumentSource("XLSX", "/api/documents/files/t1/sheet.xlsx")).toBe(
      false
    );
    expect(isPdfDocumentSource("DOCX", "/api/documents/files/t1/note.docx")).toBe(
      false
    );
    expect(isPdfDocumentSource("IMG", "/api/documents/files/t1/map.png")).toBe(
      false
    );

    expect(isImageDocumentSource("", "/api/images/rules/t1/map.png?v=1")).toBe(
      true
    );
    expect(isImageDocumentSource("", "https://example.com/pic.WEBP")).toBe(
      true
    );
    expect(
      isImageDocumentSource("", "data:image/jpeg;base64,/9j/4AAQSkZJRg==")
    ).toBe(true);
    expect(isImageDocumentSource("PDF", "/api/documents/files/t1/doc.pdf")).toBe(
      false
    );
  });

  it("decodes base64 PDF data URLs accurately and rejects invalid inputs", () => {
    const sample = "%PDF-1.4\n1 0 obj\n<<>>\nendobj";
    const b64 = Buffer.from(sample, "utf-8").toString("base64");
    const decoded = decodeBase64PdfDataUrl(
      `data:application/pdf;base64,${b64.slice(0, 8)}\n${b64.slice(8)}`
    );
    expect(decoded).not.toBeNull();
    expect(Buffer.from(decoded!).toString("utf-8")).toBe(sample);
    expect(hasPdfMagicHeader(decoded!)).toBe(true);

    expect(decodeBase64PdfDataUrl("data:text/html,<script>1</script>")).toBeNull();
    expect(decodeBase64PdfDataUrl("data:application/pdf;base64,!!!")).toBeNull();
    expect(decodeBase64PdfDataUrl("https://example.com/a.pdf")).toBeNull();
  });

  it("validates %PDF- magic headers within first 1024 bytes and rejects HTML/JSON", () => {
    const atStart = new TextEncoder().encode("%PDF-1.7\n...");
    expect(hasPdfMagicHeader(atStart)).toBe(true);

    const padded = new Uint8Array(600);
    padded.set(new TextEncoder().encode("%PDF-1.4"), 512);
    expect(hasPdfMagicHeader(padded)).toBe(true);

    const htmlErr = new TextEncoder().encode("<!DOCTYPE html><html></html>");
    expect(hasPdfMagicHeader(htmlErr)).toBe(false);

    const jsonErr = new TextEncoder().encode('{"success":false,"error":"not found"}');
    expect(hasPdfMagicHeader(jsonErr)).toBe(false);
  });

  it("computes safe canvas sizes preserving aspect ratio within mobile WKWebView limits", () => {
    const a4Portrait = computeSafePdfCanvasSize(595.28, 841.89, 1200);
    expect(a4Portrait.width).toBe(1200);
    expect(a4Portrait.height).toBeGreaterThan(1650);
    expect(a4Portrait.height).toBeLessThan(1720);
    expect(a4Portrait.width * a4Portrait.height).toBeLessThanOrEqual(5_000_000);

    const a4Landscape = computeSafePdfCanvasSize(841.89, 595.28, 1200);
    expect(a4Landscape.width).toBe(1200);
    expect(a4Landscape.height).toBeLessThan(a4Landscape.width);
    expect(a4Landscape.width * a4Landscape.height).toBeLessThanOrEqual(5_000_000);

    const extremeTall = computeSafePdfCanvasSize(400, 5000, 1200);
    expect(extremeTall.width).toBeLessThanOrEqual(2048);
    expect(extremeTall.height).toBeLessThanOrEqual(3200);
    expect(extremeTall.width * extremeTall.height).toBeLessThanOrEqual(5_000_000);

    const extremeWide = computeSafePdfCanvasSize(8000, 4000, 1200);
    expect(extremeWide.width).toBeLessThanOrEqual(2048);
    expect(extremeWide.height).toBeLessThanOrEqual(3200);
    expect(extremeWide.width * extremeWide.height).toBeLessThanOrEqual(5_000_000);
  });

  it("resolves safe viewer target URLs and blocks unsafe schemes", () => {
    expect(resolveViewerTargetUrl(" /api/documents/files/t1/doc.pdf ")).toBe(
      "/api/documents/files/t1/doc.pdf"
    );
    expect(resolveViewerTargetUrl("api/documents/files/t1/doc.pdf")).toBe(
      "/api/documents/files/t1/doc.pdf"
    );
    expect(resolveViewerTargetUrl("https://iscorecloud.com/a.pdf")).toBe(
      "https://iscorecloud.com/a.pdf"
    );
    expect(
      resolveViewerTargetUrl("data:application/pdf;base64,JVBERi0xLjQK")
    ).toBe("data:application/pdf;base64,JVBERi0xLjQK");
    expect(resolveViewerTargetUrl("javascript:alert(1)")).toBe("");
    expect(resolveViewerTargetUrl("//evil.example.com/x.pdf")).toBe("");

    expect(
      isSameOriginViewerUrl(
        "/api/documents/files/t1/a.pdf",
        "https://iscorecloud.com"
      )
    ).toBe(true);
    expect(
      isSameOriginViewerUrl(
        "https://iscorecloud.com/api/images/rules/t1/a.pdf",
        "https://iscorecloud.com"
      )
    ).toBe(true);
    expect(
      isSameOriginViewerUrl(
        "https://external.example.com/a.pdf",
        "https://iscorecloud.com"
      )
    ).toBe(false);
  });
});
