const form = document.getElementById("scan-form");
const urlInput = document.getElementById("store-url");
const scanBtn = document.getElementById("scan-btn");
const errorBox = document.getElementById("error-box");
const loadingEl = document.getElementById("loading");
const resultsEl = document.getElementById("results");

function scoreColor(ratio) {
  if (ratio >= 0.8) return "#059669";
  if (ratio >= 0.6) return "#d97706";
  return "#dc2626";
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function setBar(id, valId, score, max) {
  const pct = max > 0 ? Math.round((score / max) * 100) : 0;
  const bar = document.getElementById(id);
  bar.style.width = `${pct}%`;
  bar.style.background = scoreColor(max > 0 ? score / max : 0);
  document.getElementById(valId).textContent = `${score}/${max}`;
}

function renderReport(data) {
  const ring = document.getElementById("score-ring");
  const color = scoreColor(data.score / 100);
  ring.style.borderColor = color;
  document.getElementById("score-value").textContent = String(data.score);
  const grade = document.getElementById("grade-badge");
  grade.textContent = data.grade;
  grade.style.background = color;

  const shopBadge = document.getElementById("shopify-badge");
  shopBadge.textContent = data.isShopify ? "Shopify store detected" : "Shopify not confirmed";
  shopBadge.className = data.isShopify ? "badge" : "badge warn";
  document.getElementById("origin-label").textContent = data.origin;
  document.getElementById("site-title").textContent = data.siteTitle || data.origin;
  document.getElementById("site-desc").textContent =
    data.siteDescription || "No homepage meta description found.";

  setBar("bar-robots", "val-robots", data.breakdown.robots.score, data.breakdown.robots.max);
  setBar("bar-llms", "val-llms", data.breakdown.llms.score, data.breakdown.llms.max);
  setBar("bar-catalog", "val-catalog", data.breakdown.catalog.score, data.breakdown.catalog.max);
  setBar("bar-schema", "val-schema", data.breakdown.schema.score, data.breakdown.schema.max);

  // Recommendations
  const recsList = document.getElementById("recs-list");
  recsList.innerHTML = "";
  document.getElementById("rec-count").textContent = `${data.recommendations.length} item(s)`;
  if (data.recommendations.length === 0) {
    recsList.appendChild(
      el("div", "rec-item", "No major AI visibility blockers detected. Keep catalog data fresh."),
    );
  } else {
    for (const rec of data.recommendations) {
      const card = el("div", `rec-item ${rec.priority}`);
      const titleRow = el("div", "rec-title");
      const pill = el("span", `badge ${rec.priority === "high" ? "bad" : rec.priority === "medium" ? "warn" : ""}`, rec.priority.toUpperCase());
      titleRow.appendChild(pill);
      titleRow.appendChild(el("span", "", rec.title));
      card.appendChild(titleRow);
      card.appendChild(el("p", "rec-detail", rec.detail));
      recsList.appendChild(card);
    }
  }

  // Bots
  const robotsSignals = [
    data.breakdown.robots.found ? "robots.txt found" : "no robots.txt",
    data.breakdown.robots.hasContentSignal ? "Content-Signal" : null,
    data.breakdown.robots.ucpFound ? "UCP" : null,
    data.breakdown.robots.agentsMdFound ? "agents.md" : null,
  ].filter(Boolean);
  document.getElementById("robots-status").textContent = robotsSignals.join(" · ");
  const botsList = document.getElementById("bots-list");
  botsList.innerHTML = "";
  for (const bot of data.breakdown.robots.bots) {
    const li = el("li", "check-item");
    const left = el("div");
    left.appendChild(el("strong", "", bot.agent));
    left.appendChild(el("small", "", `${bot.owner} (${bot.role})`));
    const right = el(
      "span",
      `badge ${bot.status === "blocked" ? (bot.role === "search" ? "bad" : "warn") : bot.status === "partial" ? "warn" : ""}`,
      bot.status === "allowed" ? "Allowed" : bot.status === "partial" ? "Partial" : "Blocked",
    );
    li.append(left, right);
    botsList.appendChild(li);
  }

  // Schema
  const schema = data.breakdown.schema;
  document.getElementById("schema-status").textContent = schema.sampleProductUrl
    ? "Homepage + sample product"
    : "Homepage only";
  const schemaList = document.getElementById("schema-list");
  schemaList.innerHTML = "";
  const schemaItems = [
    ["Organization / OnlineStore", schema.organization],
    ["WebSite", schema.website],
    ["Product / ProductGroup", schema.product],
    ["Offer price + currency", schema.productOfferPrice],
    ["Offer availability", schema.productOfferAvailability],
    ["Product brand", schema.productBrand],
    ["SKU / GTIN identifier", schema.productIdentifier],
    ["FAQPage (bonus)", schema.faqPage],
    ["AggregateRating (bonus)", schema.productRating],
  ];
  for (const [label, present] of schemaItems) {
    const li = el("li", "check-item");
    li.appendChild(el("span", "", label));
    li.appendChild(el("span", `badge ${present ? "" : "warn"}`, present ? "Found" : "Missing"));
    schemaList.appendChild(li);
  }

  // Catalog
  const cat = data.breakdown.catalog;
  document.getElementById("catalog-status").textContent = cat.available
    ? `${cat.sampleSize} products sampled`
    : "/products.json unavailable";
  const metrics = document.getElementById("catalog-metrics");
  metrics.innerHTML = "";
  if (cat.available && cat.sampleSize > 0) {
    const rows = [
      [`${cat.withDescriptionPct}%`, "80+ char desc"],
      [`${cat.withSkuPct}%`, "With SKU"],
      [`${cat.withImagePct}%`, "With image"],
      [`${cat.withTypePct}%`, "Product type"],
      [`${cat.withVendorPct}%`, "Vendor set"],
    ];
    for (const [val, label] of rows) {
      const box = el("div", "metric-box");
      box.appendChild(el("strong", "", val));
      box.appendChild(el("span", "", label));
      metrics.appendChild(box);
    }
  } else {
    metrics.appendChild(
      el("p", "muted", "Public /products.json was disabled or empty, so catalog completeness could not be sampled."),
    );
  }

  const thinWrap = document.getElementById("thin-products-wrap");
  const thinList = document.getElementById("thin-products");
  thinList.innerHTML = "";
  if (cat.thinProducts && cat.thinProducts.length > 0) {
    thinWrap.classList.remove("hidden");
    for (const p of cat.thinProducts) {
      const li = el("li");
      li.textContent = `${p.title} — missing: ${p.missing.join(", ")}`;
      thinList.appendChild(li);
    }
  } else {
    thinWrap.classList.add("hidden");
  }

  // Generated fixes
  document.getElementById("llms-output").textContent = data.fixes.llmsTxtDraft;
  document.getElementById("jsonld-output").textContent = data.fixes.productJsonLdSnippet;

  resultsEl.classList.remove("hidden");
}

async function runScan(rawUrl) {
  errorBox.classList.add("hidden");
  resultsEl.classList.add("hidden");
  loadingEl.classList.remove("hidden");
  scanBtn.disabled = true;

  try {
    const res = await fetch(`/api/scan?url=${encodeURIComponent(rawUrl)}`);
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Unable to scan that store.");
    }
    renderReport(data);
  } catch (err) {
    errorBox.textContent = err.message || "Scan failed.";
    errorBox.classList.remove("hidden");
  } finally {
    loadingEl.classList.add("hidden");
    scanBtn.disabled = false;
  }
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  const value = urlInput.value.trim();
  if (value) runScan(value);
});

document.querySelectorAll(".chip").forEach((btn) => {
  btn.addEventListener("click", () => {
    urlInput.value = btn.dataset.url;
    runScan(btn.dataset.url);
  });
});

document.querySelectorAll(".copy-btn").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const target = document.getElementById(btn.dataset.copy);
    if (!target) return;
    await navigator.clipboard.writeText(target.textContent);
    const prev = btn.textContent;
    btn.textContent = "Copied!";
    setTimeout(() => {
      btn.textContent = prev;
    }, 1500);
  });
});
