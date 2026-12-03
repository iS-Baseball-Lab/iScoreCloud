// filepath: src/__tests__/seo.test.ts
import { describe, expect, it } from "vitest";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import {
  buildBreadcrumbJsonLd,
  buildLandingJsonLd,
  LANDING_FAQ_ITEMS,
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  serializeJsonLd,
  SITE_URL,
} from "@/lib/seo";

describe("SEO configuration and structured data", () => {
  it("generates robots.txt rules allowing public routes and pointing to sitemap.xml", () => {
    const result = robots();
    expect(result.sitemap).toBe(`${SITE_URL}/sitemap.xml`);
    expect(result.host).toBe(SITE_URL);

    const rules = Array.isArray(result.rules) ? result.rules : [result.rules];
    expect(rules[0]?.userAgent).toBe("*");
    expect(rules[0]?.allow).toBe("/");
    expect(rules[0]?.disallow).toContain("/api/");
  });

  it("generates sitemap.xml with public routes only and excludes /liff", () => {
    const entries = sitemap();
    const urls = entries.map((e) => e.url);

    expect(urls).toEqual([SITE_URL, `${SITE_URL}/terms`, `${SITE_URL}/privacy`]);
    expect(urls.every((u) => !u.includes("/liff"))).toBe(true);
    expect(entries[0]?.priority).toBe(1.0);
  });

  it("builds landing JSON-LD graph with Organization, WebSite, SoftwareApplication, and synchronized FAQPage", () => {
    const jsonLd = buildLandingJsonLd();
    expect(jsonLd["@context"]).toBe("https://schema.org");

    const types = jsonLd["@graph"].map((node) => node["@type"]);
    expect(types).toEqual([
      "Organization",
      "WebSite",
      "SoftwareApplication",
      "FAQPage",
    ]);

    const faqNode = jsonLd["@graph"].find(
      (node) => node["@type"] === "FAQPage"
    ) as { mainEntity: Array<{ name: string; acceptedAnswer: { text: string } }> };

    expect(faqNode.mainEntity).toHaveLength(LANDING_FAQ_ITEMS.length);
    LANDING_FAQ_ITEMS.forEach((item, idx) => {
      expect(faqNode.mainEntity[idx]?.name).toBe(item.question);
      expect(faqNode.mainEntity[idx]?.acceptedAnswer.text).toBe(item.answer);
    });
  });

  it("uses standard 1200x630 OGP image dimensions", () => {
    expect(OG_IMAGE_WIDTH).toBe(1200);
    expect(OG_IMAGE_HEIGHT).toBe(630);
  });

  it("builds valid BreadcrumbList JSON-LD with 1-indexed positions", () => {
    const crumb = buildBreadcrumbJsonLd([
      { name: "トップページ", path: "/" },
      { name: "サービス利用規約", path: "/terms" },
    ]);

    expect(crumb["@type"]).toBe("BreadcrumbList");
    expect(crumb.itemListElement).toEqual([
      {
        "@type": "ListItem",
        position: 1,
        name: "トップページ",
        item: SITE_URL,
      },
      {
        "@type": "ListItem",
        position: 2,
        name: "サービス利用規約",
        item: `${SITE_URL}/terms`,
      },
    ]);
  });

  it("escapes opening angle brackets in serialized JSON-LD to prevent script breakout", () => {
    const raw = serializeJsonLd({ text: "</script><script>alert(1)</script>" });
    expect(raw).not.toContain("</script>");
    expect(raw).toContain("\\u003c/script>");
  });
});
