import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanShopifyStore } from "./lib/scanner.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const PORT = Number(process.env.PORT || 3030);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || "/", `http://localhost:${PORT}`);

  if (reqUrl.pathname === "/api/scan") {
    if (req.method !== "GET" && req.method !== "POST") {
      return sendJson(res, 405, { error: "Method not allowed." });
    }
    let targetUrl = reqUrl.searchParams.get("url") || "";
    if (req.method === "POST" && !targetUrl) {
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 8192) {
          return sendJson(res, 413, { error: "Request body too large." });
        }
      }
      try {
        targetUrl = JSON.parse(raw || "{}").url || "";
      } catch {
        return sendJson(res, 400, { error: "Invalid JSON body." });
      }
    }
    try {
      const report = await scanShopifyStore(String(targetUrl));
      return sendJson(res, 200, report);
    } catch (err) {
      return sendJson(res, 400, { error: err?.message || "Scan failed." });
    }
  }

  let safePath = reqUrl.pathname === "/" ? "/index.html" : reqUrl.pathname;
  const resolved = path.resolve(PUBLIC_DIR, `.${safePath}`);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    const content = await fs.readFile(resolved);
    const ext = path.extname(resolved);
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(content);
  } catch {
    res.writeHead(404);
    res.end("Not found");
  }
});

server.listen(PORT, () => {
  console.log(`Shopify AI Readiness Scanner running at http://localhost:${PORT}`);
});
