import test from "node:test";
import assert from "node:assert/strict";
import { normalizeStoreUrl, isPrivateIp } from "../lib/url-guard.js";
import {
  parseRobotsTxt,
  evaluateBotAccess,
  extractJsonLdObjects,
  scanShopifyStore,
} from "../lib/scanner.js";

test("normalizeStoreUrl accepts bare domains and rejects private/invalid URLs", () => {
  assert.equal(
    normalizeStoreUrl("example.myshopify.com"),
    "https://example.myshopify.com",
  );
  assert.equal(
    normalizeStoreUrl("https://shop.example.com/collections/all"),
    "https://shop.example.com",
  );
  assert.throws(() => normalizeStoreUrl("http://localhost:3000"));
  assert.throws(() => normalizeStoreUrl("http://127.0.0.1"));
  assert.throws(() => normalizeStoreUrl("http://169.254.169.254/latest/meta-data"));
  assert.throws(() => normalizeStoreUrl("ftp://example.com"));
  assert.throws(() => normalizeStoreUrl("https://user:pass@example.com"));
  assert.equal(isPrivateIp("10.0.0.1"), true);
  assert.equal(isPrivateIp("192.168.1.5"), true);
  assert.equal(isPrivateIp("8.8.8.8"), false);
});

test("parseRobotsTxt and evaluateBotAccess respect explicit rules over wildcard", () => {
  const robots = `
User-agent: *
Disallow: /admin

User-agent: GPTBot
Disallow: /

User-agent: PerplexityBot
Disallow: /collections/private

User-agent: OAI-SearchBot
Disallow: /collections/*sort_by*
Disallow: /collections/*+*
`;
  const groups = parseRobotsTxt(robots);
  assert.equal(evaluateBotAccess(groups, "GPTBot").status, "blocked");
  assert.equal(evaluateBotAccess(groups, "PerplexityBot").status, "allowed");
  assert.equal(evaluateBotAccess(groups, "OAI-SearchBot").status, "allowed");
});

test("evaluateBotAccess flags full /collections/ or /products/ blocks", () => {
  const groups = parseRobotsTxt("User-agent: PerplexityBot\nDisallow: /products/\n");
  assert.equal(evaluateBotAccess(groups, "PerplexityBot").status, "partial");
});

test("extractJsonLdObjects flattens @graph and counts malformed blocks", () => {
  const html = `
    <script type="application/ld+json">
      {"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Demo"},{"@type":"WebSite","name":"Demo"}]}
    </script>
    <script type="application/ld+json">{bad json</script>
  `;
  const { objects, parseErrors } = extractJsonLdObjects(html);
  assert.equal(objects.length, 2);
  assert.equal(parseErrors, 1);
});

test("scanShopifyStore scores a mock Shopify storefront accurately", async () => {
  const responses = new Map([
    ["https://demo.myshopify.com/robots.txt", { status: 200, type: "text/plain", body: "User-agent: GPTBot\nDisallow: /\n" }],
    ["https://demo.myshopify.com/llms.txt", { status: 404, type: "text/html", body: "<!doctype html><html></html>" }],
    ["https://demo.myshopify.com/", {
      status: 200,
      type: "text/html",
      body: `<html><head><title>Demo Shop</title><meta name="description" content="Quality gear built for adventure."><script type="application/ld+json">{"@type":"Organization","name":"Demo Shop"}</script><script type="application/ld+json">{"@type":"WebSite","name":"Demo Shop"}</script></head><body>cdn.shopify.com</body></html>`,
    }],
    ["https://demo.myshopify.com/products.json?limit=25", {
      status: 200,
      type: "application/json",
      body: JSON.stringify({
        products: [
          {
            title: "Canvas Pack",
            handle: "canvas-pack",
            body_html: "<p>Heavyweight waxed canvas backpack built for daily commuting and weekend trips with brass hardware.</p>",
            product_type: "Bags",
            vendor: "Demo",
            variants: [{ sku: "CP-001", price: "99.00" }],
            images: [{ src: "https://cdn.shopify.com/pack.jpg" }],
          },
        ],
      }),
    }],
    ["https://demo.myshopify.com/collections.json?limit=10", {
      status: 200,
      type: "application/json",
      body: JSON.stringify({ collections: [{ title: "Bags", handle: "bags" }] }),
    }],
    ["https://demo.myshopify.com/products/canvas-pack", {
      status: 200,
      type: "text/html",
      body: `<html><head><script type="application/ld+json">{"@type":"Product","name":"Canvas Pack","description":"Waxed canvas backpack","brand":{"@type":"Brand","name":"Demo"},"sku":"CP-001","offers":{"@type":"Offer","price":"99.00","priceCurrency":"USD","availability":"https://schema.org/InStock"}}</script></head></html>`,
    }],
  ]);

  const fakeFetch = async (url) => {
    const entry = responses.get(url) || { status: 404, type: "text/plain", body: "" };
    return new Response(entry.body, {
      status: entry.status,
      headers: { "content-type": entry.type },
    });
  };

  const report = await scanShopifyStore("demo.myshopify.com", {
    skipDnsCheck: true,
    fetchImpl: fakeFetch,
  });

  assert.equal(report.isShopify, true);
  assert.equal(report.breakdown.llms.found, false);
  assert.equal(report.breakdown.catalog.score, 30);
  assert.equal(report.breakdown.schema.score, 30);
  assert.equal(report.breakdown.robots.bots.find((b) => b.agent === "GPTBot").status, "blocked");
  assert.match(report.fixes.llmsTxtDraft, /# Demo Shop/);
  assert.match(report.fixes.llmsTxtDraft, /Canvas Pack/);
  assert.ok(report.recommendations.some((r) => r.category === "AI Crawlers"));
  assert.ok(report.recommendations.some((r) => r.category === "llms.txt"));
});
