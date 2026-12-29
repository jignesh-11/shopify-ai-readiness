#!/usr/bin/env node
import { scanShopifyStore } from "../lib/scanner.js";

const target = process.argv[2];
const jsonMode = process.argv.includes("--json");

if (!target) {
  console.error("Usage: node bin/scan.js <store-url> [--json]");
  process.exit(1);
}

try {
  const report = await scanShopifyStore(target);
  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
    process.exit(0);
  }

  console.log(`\nStore: ${report.origin} (${report.isShopify ? "Shopify detected" : "Shopify not confirmed"})`);
  console.log(`Score: ${report.score}/100 (Grade ${report.grade})`);
  console.log("─".repeat(52));
  console.log(`AI Crawlers (robots.txt): ${report.breakdown.robots.score}/${report.breakdown.robots.max} (UCP: ${report.breakdown.robots.ucpFound ? "yes" : "no"}, agents.md: ${report.breakdown.robots.agentsMdFound ? "yes" : "no"}, Content-Signal: ${report.breakdown.robots.hasContentSignal ? "yes" : "no"})`);
  console.log(`llms.txt:                 ${report.breakdown.llms.score}/${report.breakdown.llms.max} (${report.breakdown.llms.found ? "found" : "missing"})`);
  console.log(`Catalog (/products.json): ${report.breakdown.catalog.score}/${report.breakdown.catalog.max} (${report.breakdown.catalog.sampleSize} sampled)`);
  console.log(`Structured Data (JSON-LD):${report.breakdown.schema.score}/${report.breakdown.schema.max}`);

  if (report.recommendations.length > 0) {
    console.log("\nTop Fixes:");
    for (const rec of report.recommendations) {
      console.log(`  [${rec.priority.toUpperCase()}] ${rec.title}`);
    }
  }
  console.log("");
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exit(1);
}
