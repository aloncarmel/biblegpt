// biblegpt reader Worker.
// Serves the reader (web/) and its data (web/data/) straight from the GitHub repo, so a push to the
// data branch updates the site without a redeploy. Responses are cached at the edge.
//
//   /                       -> web/index.html (path-routing mode)
//   /book/genesis/12 etc.   -> web/index.html (the app routes on the path)
//   /app.js, /style.css     -> web/app.js, web/style.css
//   /data/...               -> web/data/...
//
// vars: GITHUB_REPO ("owner/name"), DATA_REF (branch, tag or commit), CACHE_SECONDS

import { handleAsk, MODEL } from "./ask.mjs";

const TYPES = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", json: "application/json; charset=utf-8", png: "image/png", jpeg: "image/jpeg", jpg: "image/jpeg", svg: "image/svg+xml", ico: "image/x-icon" };
const STATIC = new Set(["/app.js", "/style.css", "/favicon.ico", "/robots.txt"]);
const SECURITY = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const loadJson = async (source) => JSON.parse(new TextDecoder().decode(await (await repoFile(env, ctx, source)).arrayBuffer()));
    if (url.pathname === "/api/ask") {
      if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { allow: "POST" } });
      if (request.headers.get("origin") && new URL(request.headers.get("origin")).host !== url.host) return new Response("Forbidden", { status: 403 });
      return handleAsk(request, env, ctx, loadJson);
    }
    if (url.pathname === "/api/status") return text(JSON.stringify({ ask: Boolean(env.OPENAI_API_KEY || env.ALLOW_PROXY_AUTH === "1"), model: MODEL }), TYPES.json);
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
    let path = decodeURIComponent(url.pathname);
    if (path.includes("..")) return new Response("Bad path", { status: 400 });

    if (path === "/robots.txt") return text("User-agent: *\nAllow: /\n", "text/plain; charset=utf-8");
    if (path === "/healthz") return text(JSON.stringify({ ok: true, repo: env.GITHUB_REPO, ref: env.DATA_REF }), TYPES.json);

    const isData = path.startsWith("/data/");
    const isFile = isData || STATIC.has(path);
    const source = isFile ? `web${path}` : "web/index.html"; // every other path is an app route
    const ext = source.split(".").pop();

    let res;
    try { res = await repoFile(env, ctx, source); } catch (error) {
      if (error.status === 404) return isFile ? new Response("Not found", { status: 404 }) : unavailable();
      return new Response(`Upstream ${error.status || "error"}`, { status: 502 });
    }
    if (source === "web/index.html") {
      // switch the app to path routing and make asset URLs absolute (routes are nested)
      const html = new TextDecoder().decode(await res.arrayBuffer())
        .replace('<meta name="routing" content="hash">', '<meta name="routing" content="path">')
        .replace('href="style.css"', 'href="/style.css"')
        .replace('src="app.js"', 'src="/app.js"');
      res = new Response(html, res);
    }
    const out = new Response(request.method === "HEAD" ? null : res.body, res);
    for (const [k, v] of Object.entries(SECURITY)) out.headers.set(k, v);
    return out;
  }
};

// One repository file, edge-cached; throws { status } when GitHub has no such file.
async function repoFile(env, ctx, source) {
  const cache = caches.default;
  const cacheKey = new Request(`https://cache.internal/${env.DATA_REF}/${source}`);
  const hit = await cache.match(cacheKey);
  if (hit) return hit;
  const upstream = await fetch(`https://raw.githubusercontent.com/${env.GITHUB_REPO}/${encodeURIComponent(env.DATA_REF).replace(/%2F/g, "/")}/${source}?w=2`, { cf: { cacheEverything: true, cacheTtlByStatus: { "200-299": Number(env.CACHE_SECONDS || 300), "300-599": 0 } } });
  if (!upstream.ok) throw Object.assign(new Error(`upstream ${upstream.status}`), { status: upstream.status });
  const ext = source.split(".").pop();
  const res = new Response(await upstream.arrayBuffer(), { headers: { "content-type": TYPES[ext] || "application/octet-stream", "cache-control": `public, max-age=${source.startsWith("web/data/") ? Number(env.CACHE_SECONDS || 300) : 60}` } });
  ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}

const text = (body, type) => new Response(body, { headers: { "content-type": type, ...SECURITY } });
const unavailable = () => new Response(`<!DOCTYPE html><meta charset="utf-8"><title>Tanakh reader</title>
<body style="font-family:system-ui;max-width:40rem;margin:4rem auto;padding:0 1rem;color:#23201b;background:#f7f4ee">
<h1>The reader is not reachable yet</h1>
<p>This site reads its pages and data from the GitHub repository. The repository is private or the configured branch does not exist, so nothing can be loaded.</p></body>`,
  { status: 503, headers: { "content-type": TYPES.html, "retry-after": "300", ...SECURITY } });
