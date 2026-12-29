# Shopify AI Readiness Scanner

A zero-dependency audit tool that checks any Shopify store's readiness for AI shopping assistants (ChatGPT, Perplexity, Claude, and Gemini) and generates ready-to-paste fixes.

## What it checks (0–100 score)
1. **AI Crawler Access (`robots.txt`, 25 pts):** Parses explicit and wildcard rules for `GPTBot`, `OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `ClaudeBot`, `Google-Extended`, and `CCBot`.
2. **`llms.txt` Discoverability (15 pts):** Confirms a valid non-HTML `/llms.txt` with headings and absolute links, and auto-generates a ready-to-copy draft from the live store.
3. **Catalog Completeness (`/products.json`, 30 pts):** Samples up to 25 products for 80+ char descriptions, SKUs, images, product types, and vendors, listing specific incomplete items.
4. **Structured Data (`JSON-LD`, 30 pts):** Checks homepage and sample product page for `Organization`, `WebSite`, `Product`/`ProductGroup`, `Offer` price/currency/availability, `brand`, `sku`/`gtin`, `FAQPage`, and `aggregateRating`. Generates a Liquid `Product` JSON-LD snippet.

## Run locally
```bash
npm test
npm start
# open http://localhost:3030
```

## CLI usage
```bash
node bin/scan.js https://yourstore.myshopify.com
node bin/scan.js https://yourstore.myshopify.com --json
```

## Deploy to Vercel
Zero build step required — import the folder/repo into Vercel (or run `npx vercel --prod`). `api/scan.js` runs as a serverless function with SSRF protections (blocks localhost, private IPs, and non-public DNS resolutions).
