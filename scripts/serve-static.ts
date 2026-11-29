/**
 * pnpm serve:static [--port 4173]
 * Serves out/ (pnpm build:static) the way GitHub Pages does, for local checks: mounted under PAGES_BASE_PATH,
 * `dir/` → `dir/index.html`, `.txt` as text/plain, and anything missing → out/404.html with HTTP 404.
 * No dependencies; read-only; refuses paths that escape out/.
 */
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const OUT = path.resolve("out");
const BASE = (process.env.PAGES_BASE_PATH ?? "").replace(/\/$/, "");
const portArg = process.argv.indexOf("--port");
const PORT = portArg > 0 ? Number(process.argv[portArg + 1]) : 4173;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

async function resolveFile(urlPath: string): Promise<string | null> {
  if (BASE && !(urlPath === BASE || urlPath.startsWith(`${BASE}/`))) return null;
  const rel = decodeURIComponent(urlPath.slice(BASE.length)) || "/";
  const file = path.resolve(OUT, `.${rel}`);
  if (file !== OUT && !file.startsWith(`${OUT}${path.sep}`)) return null;
  for (const candidate of [file, path.join(file, "index.html")]) {
    const s = await stat(candidate).catch(() => null);
    if (s?.isFile()) return candidate;
  }
  return null;
}

createServer(async (req, res) => {
  const urlPath = new URL(req.url ?? "/", "http://localhost").pathname;
  // Like GitHub Pages: a directory without its trailing slash redirects to it.
  if (BASE && urlPath === BASE) {
    res.writeHead(301, { location: `${BASE}/` }).end();
    return;
  }
  const file = await resolveFile(urlPath);
  if (!file) {
    const body = await readFile(path.join(OUT, "404.html")).catch(() => Buffer.from("Not found"));
    res.writeHead(404, { "content-type": TYPES[".html"] }).end(body);
    return;
  }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
  res.end(await readFile(file));
}).listen(PORT, () => {
  console.log(`Serving ${path.relative(process.cwd(), OUT)}/ at http://localhost:${PORT}${BASE}/`);
});
