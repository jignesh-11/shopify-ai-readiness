import { scanShopifyStore } from "../lib/scanner.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (req.method !== "GET" && req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed. Use GET or POST." });
  }

  let targetUrl = "";
  if (req.method === "GET") {
    const queryUrl = req.query?.url;
    targetUrl = Array.isArray(queryUrl) ? queryUrl[0] : queryUrl || "";
  } else {
    let body = req.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        return res.status(400).json({ error: "Invalid JSON request body." });
      }
    }
    targetUrl = body?.url || "";
  }

  if (!targetUrl || String(targetUrl).trim().length === 0) {
    return res.status(400).json({ error: "Missing required parameter: url" });
  }

  try {
    const report = await scanShopifyStore(String(targetUrl));
    return res.status(200).json(report);
  } catch (err) {
    return res.status(400).json({
      error: err?.message || "Failed to scan store URL.",
    });
  }
}
