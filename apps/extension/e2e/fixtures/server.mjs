// Static server for the e2e fixture pages; any request under /api/ fails with HTTP 500 so the
// tests can check that failed requests are captured. Stdlib only.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("./site/", import.meta.url));
const port = Number(process.env.E2E_PORT ?? 8766);
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  const path = url.pathname;
  // ?delay=<ms> holds the response back, like a slow server.
  const delay = Number(url.searchParams.get("delay") ?? 0);
  if (delay > 0) await new Promise((r) => setTimeout(r, Math.min(delay, 10_000)));
  if (path.startsWith("/api/")) {
    res.writeHead(500, { "content-type": "application/json" }).end('{"error":"internal"}');
    return;
  }
  const file = normalize(join(root, path === "/" ? "index.html" : path));
  if (!file.startsWith(root)) return void res.writeHead(403).end();
  try {
    const body = await readFile(file);
    res
      .writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" })
      .end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
}).listen(port, "127.0.0.1", () => console.log(`fixtures on http://127.0.0.1:${port}`));
