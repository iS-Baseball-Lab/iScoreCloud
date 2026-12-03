// filepath: scripts/inline-public-css.mjs
/**
 * 公開静的ページ（`/`・`/terms`・`/privacy`）向けのクリーン CSS インライン化スクリプト
 *
 * 【背景】
 * Next.js 16 の `experimental.inlineCss: true` は全ルートへグローバル適用され、かつ
 * `<style>` と RSC ペイロード内に同一 CSS が 3 重出力されるため HTML が約 920KB（gzip 141KiB）へ
 * 肥大化し、特に毎回 `no-store` で読み込まれる `/liff/*` の速度を悪化させる。
 *
 * 本スクリプトは `next build`（`output: "export"`）完了後に、公開 Web 3 ページのみを対象として
 * `<link rel="stylesheet" href="/_next/static/chunks/*.css" .../>` を `<style>` へ 1 回だけ
 * インライン展開する。これにより：
 * - 公開ページのレンダリングブロック外部 CSS リクエストを 0 件化（FCP / LCP 改善）
 * - CSS の 3 重重複を回避し、HTML+CSS の総転送量を最小化
 * - `/liff/*` は従来の外部 immutable キャッシュ CSS（`max-age=31536000, immutable`）を維持
 */

import fs from "node:fs";
import path from "node:path";

const OUT_DIR = path.resolve(process.cwd(), "out");
const PUBLIC_HTML_FILES = ["index.html", "terms.html", "privacy.html"];

const STYLESHEET_LINK_RE =
  /<link\s+rel="stylesheet"\s+href="(\/_next\/static\/chunks\/[^"]+\.css)"(?:\s+data-precedence="([^"]*)")?\s*\/?>/g;

function rewriteRelativeCssUrls(cssText, cssHref) {
  const cssDir = path.posix.dirname(cssHref); // e.g. /_next/static/chunks
  return cssText.replace(/url\((['"]?)([^)'"]+)\1\)/g, (full, quote, rawUrl) => {
    const trimmed = rawUrl.trim();
    if (
      !trimmed ||
      trimmed.startsWith("data:") ||
      trimmed.startsWith("http://") ||
      trimmed.startsWith("https://") ||
      trimmed.startsWith("/") ||
      trimmed.startsWith("#")
    ) {
      return full;
    }
    const resolved = path.posix.normalize(path.posix.join(cssDir, trimmed));
    return `url(${quote}${resolved}${quote})`;
  });
}

function escapeStyleContent(cssText) {
  return cssText.replace(/<\/style/gi, "<\\/style");
}

function inlinePublicPageCss(htmlRelPath) {
  const htmlPath = path.join(OUT_DIR, htmlRelPath);
  if (!fs.existsSync(htmlPath)) {
    return { htmlRelPath, inlinedCount: 0, skipped: true };
  }

  let html = fs.readFileSync(htmlPath, "utf8");
  const inlinedHrefs = [];

  html = html.replace(STYLESHEET_LINK_RE, (fullMatch, href, precedence) => {
    const cssFilePath = path.join(OUT_DIR, href.replace(/^\/+/, ""));
    if (!fs.existsSync(cssFilePath)) {
      return fullMatch;
    }
    const rawCss = fs.readFileSync(cssFilePath, "utf8");
    const rewrittenCss = escapeStyleContent(rewriteRelativeCssUrls(rawCss, href));
    inlinedHrefs.push(href);

    const precAttr = precedence ? ` data-precedence="${precedence}"` : "";
    return `<style data-href="${href}"${precAttr}>${rewrittenCss}</style>`;
  });

  // インライン化済み CSS に対する RSC Early Hint (`:HL["/_next/static/chunks/....css","style"]\n`) を除去して
  // 初期ロード時の不要な重複フェッチを防ぐ
  for (const href of inlinedHrefs) {
    const escapedHref = href.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const hlPattern = new RegExp(`:HL\\[\\\\"${escapedHref}\\\\",\\\\"style\\\\"\\]\\\\n`, "g");
    html = html.replace(hlPattern, "");
  }

  fs.writeFileSync(htmlPath, html, "utf8");
  return { htmlRelPath, inlinedCount: inlinedHrefs.length, skipped: false };
}

function main() {
  if (!fs.existsSync(OUT_DIR)) {
    console.log("[inline-public-css] out/ directory not found, skipping.");
    return;
  }

  let totalInlined = 0;
  for (const rel of PUBLIC_HTML_FILES) {
    const res = inlinePublicPageCss(rel);
    totalInlined += res.inlinedCount;
  }

  console.log(
    `[inline-public-css] Inlined ${totalInlined} stylesheets across ${PUBLIC_HTML_FILES.length} public pages.`
  );
}

main();
