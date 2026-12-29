import { assertPublicOrigin, normalizeStoreUrl } from "./url-guard.js";

const DEFAULT_TIMEOUT_MS = 8000;
const MAX_RESPONSE_BYTES = 1_500_000;
const USER_AGENT =
  "ShopifyAIReadinessScanner/1.0 (+https://github.com/shopify-ai-readiness)";

export const AI_BOTS = [
  { agent: "OAI-SearchBot", owner: "ChatGPT Search", role: "search", weight: "high" },
  { agent: "ChatGPT-User", owner: "ChatGPT browsing", role: "search", weight: "medium" },
  { agent: "PerplexityBot", owner: "Perplexity Shopping & Search", role: "search", weight: "high" },
  { agent: "GPTBot", owner: "OpenAI training/indexing", role: "training", weight: "high" },
  { agent: "ClaudeBot", owner: "Anthropic Claude", role: "training", weight: "medium" },
  { agent: "Google-Extended", owner: "Google Gemini AI", role: "training", weight: "high" },
  { agent: "CCBot", owner: "Common Crawl (AI datasets)", role: "training", weight: "low" },
];

export function stripHtml(html = "") {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractMeta(html = "") {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const descMatch =
    html.match(
      /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i,
    ) ||
    html.match(
      /<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i,
    );
  const ogTitleMatch = html.match(
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["']/i,
  );
  return {
    title: stripHtml(titleMatch?.[1] || ogTitleMatch?.[1] || ""),
    description: stripHtml(descMatch?.[1] || ""),
  };
}

export function parseRobotsTxt(text = "") {
  const groups = [];
  let current = null;

  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (key === "user-agent") {
      if (current && current.rulesStarted) {
        current = { agents: [], rules: [], rulesStarted: false };
        groups.push(current);
      } else if (!current) {
        current = { agents: [], rules: [], rulesStarted: false };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
    } else if (key === "allow" || key === "disallow") {
      if (!current) {
        current = { agents: ["*"], rules: [], rulesStarted: true };
        groups.push(current);
      }
      current.rulesStarted = true;
      current.rules.push({ type: key, path: value });
    }
  }

  return groups;
}

export function evaluateBotAccess(groups, botName) {
  const target = botName.toLowerCase();
  const specific = groups.filter((g) => g.agents.includes(target));
  const wildcard = groups.filter((g) => g.agents.includes("*"));
  const matched = specific.length > 0 ? specific : wildcard;

  if (matched.length === 0) {
    return { status: "allowed", source: "default", blockedPaths: [] };
  }

  const rules = matched.flatMap((g) => g.rules);
  const rootDisallow = rules.some(
    (r) => r.type === "disallow" && r.path.trim() === "/",
  );
  const rootAllow = rules.some(
    (r) => r.type === "allow" && r.path.trim() === "/",
  );
  const blockedProductPaths = rules
    .filter((r) => {
      if (r.type !== "disallow") return false;
      const p = r.path.trim();
      // Ignore standard Shopify crawl-trap rules for filters, sorts, and tag combos
      if (/sort_by|filter|\+|%2b|quickview/i.test(p)) return false;
      return /^\/(products|collections)(\/|\/?\*)?$/i.test(p);
    })
    .map((r) => r.path.trim());

  if (rootDisallow && !rootAllow) {
    return {
      status: "blocked",
      source: specific.length > 0 ? "explicit" : "wildcard",
      blockedPaths: ["/"],
    };
  }
  if (blockedProductPaths.length > 0) {
    return {
      status: "partial",
      source: specific.length > 0 ? "explicit" : "wildcard",
      blockedPaths: [...new Set(blockedProductPaths)],
    };
  }
  return {
    status: "allowed",
    source: specific.length > 0 ? "explicit" : "wildcard",
    blockedPaths: [],
  };
}

export function extractJsonLdObjects(html = "") {
  const regex =
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  const objects = [];
  let parseErrors = 0;
  let match;

  while ((match = regex.exec(html)) !== null) {
    const raw = match[1].trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      collectSchemaNodes(parsed, objects);
    } catch {
      parseErrors += 1;
    }
  }
  return { objects, parseErrors };
}

function collectSchemaNodes(node, out) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectSchemaNodes(item, out);
    return;
  }
  if (node["@type"]) {
    out.push(node);
  }
  if (Array.isArray(node["@graph"])) {
    for (const item of node["@graph"]) collectSchemaNodes(item, out);
  }
}

function hasType(node, expectedType) {
  const t = node?.["@type"];
  if (!t) return false;
  if (typeof t === "string") return t.toLowerCase() === expectedType.toLowerCase();
  if (Array.isArray(t)) {
    return t.some(
      (entry) =>
        typeof entry === "string" &&
        entry.toLowerCase() === expectedType.toLowerCase(),
    );
  }
  return false;
}

function extractOffer(productNode) {
  const offers = productNode?.offers;
  if (!offers) return null;
  if (Array.isArray(offers)) return offers[0] || null;
  return offers;
}

export function generateLlmsTxt({ origin, title, description, products, collections }) {
  const siteName = title || new URL(origin).hostname;
  const summary =
    description ||
    `Official Shopify store for ${siteName}. Browse verified products, pricing, and availability.`;

  const lines = [
    `# ${siteName}`,
    "",
    `> ${summary}`,
    "",
    "## Store Links",
    `- [Home](${origin}/)`,
    `- [All Products](${origin}/collections/all)`,
    `- [Sitemap](${origin}/sitemap.xml)`,
  ];

  if (collections.length > 0) {
    lines.push("", "## Key Collections");
    for (const col of collections.slice(0, 6)) {
      lines.push(`- [${col.title}](${origin}/collections/${col.handle})`);
    }
  }

  if (products.length > 0) {
    lines.push("", "## Featured Products");
    for (const p of products.slice(0, 10)) {
      const desc = stripHtml(p.body_html || "").slice(0, 120);
      const price = p.variants?.[0]?.price;
      const suffix = [price ? `(${price})` : "", desc ? `— ${desc}` : ""]
        .filter(Boolean)
        .join(" ");
      lines.push(
        `- [${p.title}](${origin}/products/${p.handle})${suffix ? ` ${suffix}` : ""}`,
      );
    }
  }

  return `${lines.join("\n")}\n`;
}

export function generateProductJsonLdSnippet() {
  return `{%- comment -%} Drop into your main product section for richer AI shopping visibility {%- endcomment -%}
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Product",
  "name": {{ product.title | json }},
  "description": {{ product.description | strip_html | truncate: 500 | json }},
  "url": {{ shop.url | append: product.url | json }},
  "image": [{{ product.featured_image | image_url: width: 1200 | prepend: "https:" | json }}],
  "brand": { "@type": "Brand", "name": {{ product.vendor | default: shop.name | json }} },
  "sku": {{ product.selected_or_first_available_variant.sku | json }},
  {%- if product.selected_or_first_available_variant.barcode != blank %}
  "gtin": {{ product.selected_or_first_available_variant.barcode | json }},
  {%- endif %}
  "offers": {
    "@type": "Offer",
    "url": {{ shop.url | append: product.url | json }},
    "priceCurrency": {{ cart.currency.iso_code | json }},
    "price": {{ product.selected_or_first_available_variant.price | money_without_currency | remove: "," | json }},
    "availability": "https://schema.org/{% if product.available %}InStock{% else %}OutOfStock{% endif %}"
  }
}
</script>`;
}

async function safeFetch(url, { accept = "*/*", timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": USER_AGENT,
        Accept: accept,
      },
    });
    const contentType = res.headers.get("content-type") || "";
    const raw = await res.text();
    const text = raw.length > MAX_RESPONSE_BYTES ? raw.slice(0, MAX_RESPONSE_BYTES) : raw;
    return { ok: res.ok, status: res.status, contentType, text, finalUrl: res.url || url };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      contentType: "",
      text: "",
      finalUrl: url,
      error: err?.name === "AbortError" ? "Timed out" : err?.message || "Network error",
    };
  } finally {
    clearTimeout(timer);
  }
}

export function gradeFromScore(score) {
  if (score >= 90) return "A";
  if (score >= 80) return "B";
  if (score >= 65) return "C";
  if (score >= 50) return "D";
  return "F";
}

export async function scanShopifyStore(rawUrl, options = {}) {
  const origin = normalizeStoreUrl(rawUrl);
  if (!options.skipDnsCheck) {
    await assertPublicOrigin(origin);
  }
  const fetchImpl = options.fetchImpl || fetch;

  const [robotsRes, llmsRes, ucpRes, agentsRes, homeRes, productsRes, collectionsRes] =
    await Promise.all([
      safeFetch(`${origin}/robots.txt`, { accept: "text/plain,*/*", fetchImpl }),
      safeFetch(`${origin}/llms.txt`, { accept: "text/plain,text/markdown,*/*", fetchImpl }),
      safeFetch(`${origin}/.well-known/ucp`, { accept: "application/json,*/*", fetchImpl }),
      safeFetch(`${origin}/agents.md`, { accept: "text/markdown,text/plain,*/*", fetchImpl }),
      safeFetch(`${origin}/`, { accept: "text/html,*/*", fetchImpl }),
      safeFetch(`${origin}/products.json?limit=25`, { accept: "application/json", fetchImpl }),
      safeFetch(`${origin}/collections.json?limit=10`, { accept: "application/json", fetchImpl }),
    ]);

  // 1. Shopify detection
  const homeHtml = homeRes.ok ? homeRes.text : "";
  const isShopify =
    /cdn\.shopify\.com|Shopify\.theme|shopify-digital-wallet|myshopify\.com/i.test(
      homeHtml,
    ) ||
    /\.myshopify\.com$/i.test(new URL(origin).hostname) ||
    (productsRes.ok && productsRes.text.includes('"products"'));

  const meta = extractMeta(homeHtml);

  // 2. robots.txt AI crawler checks (25 pts)
  // Search/shopping bots count most (18 pts); training bots count as 7 pts (many brands intentionally block training).
  const robotsGroups = robotsRes.ok ? parseRobotsTxt(robotsRes.text) : [];
  const hasContentSignal = robotsRes.ok && /^Content-Signal:/im.test(robotsRes.text);
  const botResults = AI_BOTS.map((bot) => ({
    ...bot,
    ...evaluateBotAccess(robotsGroups, bot.agent),
  }));
  const searchBots = botResults.filter((b) => b.role === "search");
  const trainingBots = botResults.filter((b) => b.role === "training");
  const blockedSearchBots = searchBots.filter((b) => b.status === "blocked");
  const blockedTrainingBots = trainingBots.filter((b) => b.status === "blocked");
  const partialBots = botResults.filter((b) => b.status === "partial");
  const searchAllowed = searchBots.filter((b) => b.status === "allowed").length;
  const trainingAllowed = trainingBots.filter((b) => b.status === "allowed").length;
  const robotsScore = robotsRes.ok
    ? Math.round(
        (searchAllowed / searchBots.length) * 18 +
          (trainingAllowed / trainingBots.length) * 7,
      )
    : 15; // no robots.txt defaults to allowed, minor deduction for missing sitemap pointer

  const ucpFound =
    ucpRes.ok &&
    !/text\/html/i.test(ucpRes.contentType) &&
    ucpRes.text.trim().startsWith("{");
  const agentsMdFound =
    agentsRes.ok &&
    !/text\/html/i.test(agentsRes.contentType) &&
    !/^\s*<!doctype html/i.test(agentsRes.text) &&
    agentsRes.text.trim().length > 20;

  // 3. llms.txt check (15 pts)
  const llmsIsRealText =
    llmsRes.ok &&
    !/text\/html/i.test(llmsRes.contentType) &&
    !/^\s*<!doctype html/i.test(llmsRes.text) &&
    llmsRes.text.trim().length > 20;
  const llmsHasHeading = llmsIsRealText && /^#\s+\S/m.test(llmsRes.text);
  const llmsHasLinks = llmsIsRealText && /https?:\/\//i.test(llmsRes.text);
  let llmsScore = 0;
  if (llmsIsRealText) {
    llmsScore = 8 + (llmsHasHeading ? 3 : 0) + (llmsHasLinks ? 4 : 0);
  }

  // 4. Catalog completeness via /products.json (30 pts)
  let products = [];
  let collections = [];
  let productsJsonAvailable = false;
  if (productsRes.ok) {
    try {
      const data = JSON.parse(productsRes.text);
      if (Array.isArray(data?.products)) {
        products = data.products;
        productsJsonAvailable = true;
      }
    } catch {
      productsJsonAvailable = false;
    }
  }
  if (collectionsRes.ok) {
    try {
      const data = JSON.parse(collectionsRes.text);
      if (Array.isArray(data?.collections)) {
        collections = data.collections;
      }
    } catch {
      collections = [];
    }
  }

  const catalogSampleSize = products.length;
  let catalogStats = {
    available: productsJsonAvailable,
    sampleSize: catalogSampleSize,
    withDescriptionPct: 0,
    withSkuPct: 0,
    withImagePct: 0,
    withTypePct: 0,
    withVendorPct: 0,
    thinProducts: [],
  };
  let catalogScore = 0;
  if (catalogSampleSize > 0) {
    let withDesc = 0;
    let withSku = 0;
    let withImage = 0;
    let withType = 0;
    let withVendor = 0;
    const thinProducts = [];

    for (const p of products) {
      const plainDesc = stripHtml(p.body_html || "");
      const hasDesc = plainDesc.length >= 80;
      const hasSku = Boolean(p.variants?.some((v) => v?.sku && String(v.sku).trim()));
      const hasImg = Array.isArray(p.images) && p.images.length > 0;
      const hasTypeVal = Boolean(p.product_type && String(p.product_type).trim());
      const hasVendorVal = Boolean(p.vendor && String(p.vendor).trim());

      if (hasDesc) withDesc += 1;
      if (hasSku) withSku += 1;
      if (hasImg) withImage += 1;
      if (hasTypeVal) withType += 1;
      if (hasVendorVal) withVendor += 1;

      if (!hasDesc || !hasSku || !hasImg) {
        const missing = [];
        if (!hasDesc) missing.push(plainDesc.length === 0 ? "description" : "thin description");
        if (!hasSku) missing.push("SKU");
        if (!hasImg) missing.push("image");
        thinProducts.push({
          title: p.title,
          handle: p.handle,
          url: `${origin}/products/${p.handle}`,
          missing,
        });
      }
    }

    const pct = (n) => Math.round((n / catalogSampleSize) * 100);
    catalogStats = {
      available: true,
      sampleSize: catalogSampleSize,
      withDescriptionPct: pct(withDesc),
      withSkuPct: pct(withSku),
      withImagePct: pct(withImage),
      withTypePct: pct(withType),
      withVendorPct: pct(withVendor),
      thinProducts: thinProducts.slice(0, 6),
    };

    catalogScore = Math.round(
      (withDesc / catalogSampleSize) * 12 +
        (withSku / catalogSampleSize) * 6 +
        (withImage / catalogSampleSize) * 6 +
        (withType / catalogSampleSize) * 3 +
        (withVendor / catalogSampleSize) * 3,
    );
  } else if (productsRes.status === 404 || productsRes.status === 403 || !productsJsonAvailable) {
    catalogScore = 0;
  }

  // 5. JSON-LD Structured Data (homepage + first product page) (30 pts)
  const homeLd = extractJsonLdObjects(homeHtml);
  let productPageUrl = null;
  let productLd = { objects: [], parseErrors: 0 };
  if (products.length > 0 && products[0]?.handle) {
    productPageUrl = `${origin}/products/${products[0].handle}`;
    const productPageRes = await safeFetch(productPageUrl, {
      accept: "text/html,*/*",
      fetchImpl,
    });
    if (productPageRes.ok) {
      productLd = extractJsonLdObjects(productPageRes.text);
    }
  }

  const allLd = [...homeLd.objects, ...productLd.objects];
  const hasOrg = allLd.some((n) => hasType(n, "Organization") || hasType(n, "OnlineStore"));
  const hasWebsite = allLd.some((n) => hasType(n, "WebSite"));
  const hasFaq = allLd.some((n) => hasType(n, "FAQPage"));
  const productNode =
    productLd.objects.find((n) => hasType(n, "Product") || hasType(n, "ProductGroup")) ||
    homeLd.objects.find((n) => hasType(n, "Product") || hasType(n, "ProductGroup")) ||
    null;
  const offerNode = productNode ? extractOffer(productNode) : null;

  const schemaChecks = {
    organization: hasOrg,
    website: hasWebsite,
    faqPage: hasFaq,
    product: Boolean(productNode),
    productDescription: Boolean(productNode?.description),
    productBrand: Boolean(productNode?.brand),
    productIdentifier: Boolean(
      productNode?.sku ||
        productNode?.gtin ||
        productNode?.gtin12 ||
        productNode?.gtin13 ||
        productNode?.mpn ||
        offerNode?.sku,
    ),
    productOfferPrice: Boolean(offerNode?.price && offerNode?.priceCurrency),
    productOfferAvailability: Boolean(offerNode?.availability),
    productRating: Boolean(productNode?.aggregateRating),
    parseErrors: homeLd.parseErrors + productLd.parseErrors,
    sampleProductUrl: productPageUrl,
  };

  let schemaScore = 0;
  if (schemaChecks.organization) schemaScore += 4;
  if (schemaChecks.website) schemaScore += 3;
  if (schemaChecks.product) schemaScore += 5;
  if (schemaChecks.productDescription) schemaScore += 4;
  if (schemaChecks.productBrand) schemaScore += 3;
  if (schemaChecks.productIdentifier) schemaScore += 4;
  if (schemaChecks.productOfferPrice) schemaScore += 4;
  if (schemaChecks.productOfferAvailability) schemaScore += 3;

  const totalScore = Math.min(100, robotsScore + llmsScore + catalogScore + schemaScore);

  // 6. Prioritized actionable recommendations
  const recommendations = [];
  if (blockedSearchBots.length > 0) {
    recommendations.push({
      priority: "high",
      category: "AI Crawlers",
      title: `Unblock ${blockedSearchBots.length} AI search crawler(s) in robots.txt`,
      detail: `Blocked: ${blockedSearchBots.map((b) => b.agent).join(", ")}. AI shopping assistants cannot cite products they cannot crawl.`,
    });
  }
  if (blockedTrainingBots.length > 0) {
    recommendations.push({
      priority: "low",
      category: "AI Crawlers",
      title: `${blockedTrainingBots.length} AI training crawler(s) intentionally or explicitly blocked`,
      detail: `Blocked: ${blockedTrainingBots.map((b) => b.agent).join(", ")}. Blocking training scrapers is valid brand policy, though allowing search/retrieval bots keeps products discoverable.`,
    });
  }
  if (partialBots.length > 0) {
    recommendations.push({
      priority: "medium",
      category: "AI Crawlers",
      title: "Review partial AI crawler blocks on product/collection paths",
      detail: `Check robots.txt rules for: ${partialBots.map((b) => b.agent).join(", ")}.`,
    });
  }
  if (!llmsIsRealText) {
    recommendations.push({
      priority: "high",
      category: "llms.txt",
      title: "Publish a clean /llms.txt file",
      detail: "No valid llms.txt was found. Copy the generated draft below and serve it from your storefront or app proxy.",
    });
  }
  if (!schemaChecks.product) {
    recommendations.push({
      priority: "high",
      category: "Structured Data",
      title: "Add Product JSON-LD schema on product pages",
      detail: "AI engines rely on Product + Offer schema for price, stock, and brand facts. Use the Liquid snippet below.",
    });
  } else {
    const missingSchema = [];
    if (!schemaChecks.productBrand) missingSchema.push("brand");
    if (!schemaChecks.productIdentifier) missingSchema.push("sku/gtin");
    if (!schemaChecks.productOfferPrice) missingSchema.push("price/currency");
    if (!schemaChecks.productOfferAvailability) missingSchema.push("availability");
    if (!schemaChecks.productDescription) missingSchema.push("description");
    if (missingSchema.length > 0) {
      recommendations.push({
        priority: "medium",
        category: "Structured Data",
        title: `Complete missing Product JSON-LD fields (${missingSchema.join(", ")})`,
        detail: "Filling every core Offer & Product property improves AI shopping recommendation confidence.",
      });
    }
  }
  if (schemaChecks.parseErrors > 0) {
    recommendations.push({
      priority: "high",
      category: "Structured Data",
      title: `Fix ${schemaChecks.parseErrors} malformed JSON-LD script block(s)`,
      detail: "Invalid JSON-LD causes crawlers to ignore structured product data on that page.",
    });
  }
  if (catalogSampleSize > 0 && catalogStats.withDescriptionPct < 80) {
    recommendations.push({
      priority: "high",
      category: "Catalog",
      title: `Enrich product descriptions (${catalogStats.withDescriptionPct}% pass 80+ chars)`,
      detail: "Add concrete specs, materials, use-cases, and sizing so LLMs can match buyer prompts.",
    });
  }
  if (catalogSampleSize > 0 && catalogStats.withSkuPct < 80) {
    recommendations.push({
      priority: "medium",
      category: "Catalog",
      title: `Add SKUs to more variants (${catalogStats.withSkuPct}% populated)`,
      detail: "SKUs/GTINs help AI shopping surfaces deduplicate and verify products across sources.",
    });
  }
  if (!schemaChecks.organization) {
    recommendations.push({
      priority: "low",
      category: "Structured Data",
      title: "Add Organization JSON-LD on the homepage",
      detail: "Helps AI search engines connect your brand name, domain, logo, and social profiles.",
    });
  }
  if (!schemaChecks.faqPage) {
    recommendations.push({
      priority: "low",
      category: "Content",
      title: "Add FAQPage schema for shipping, returns, and sizing",
      detail: "Answer-engine queries often pull direct Q&A facts from structured FAQs.",
    });
  }

  return {
    scannedAt: new Date().toISOString(),
    origin,
    isShopify,
    siteTitle: meta.title || new URL(origin).hostname,
    siteDescription: meta.description,
    score: totalScore,
    grade: gradeFromScore(totalScore),
    breakdown: {
      robots: {
        score: robotsScore,
        max: 25,
        found: robotsRes.ok,
        hasContentSignal,
        ucpFound,
        agentsMdFound,
        bots: botResults,
      },
      llms: {
        score: llmsScore,
        max: 15,
        found: llmsIsRealText,
        hasHeading: llmsHasHeading,
        hasLinks: llmsHasLinks,
        status: llmsRes.status,
      },
      catalog: { score: catalogScore, max: 30, ...catalogStats },
      schema: { score: schemaScore, max: 30, ...schemaChecks },
    },
    recommendations,
    fixes: {
      llmsTxtDraft: generateLlmsTxt({
        origin,
        title: meta.title,
        description: meta.description,
        products,
        collections,
      }),
      productJsonLdSnippet: generateProductJsonLdSnippet(),
    },
  };
}
