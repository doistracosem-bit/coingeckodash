// CoinGecko Radar — servidor intermediário (Node 18+, sem dependências).
// Guarda a chave da CoinGecko no servidor, repassa só rotas permitidas e faz cache.
const http = require("http");
const fs = require("fs");
const path = require("path");

// Carrega .env simples (CHAVE=valor), sem sobrescrever variáveis já definidas.
try {
  for (const l of fs.readFileSync(path.join(__dirname, ".env"), "utf8").split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
} catch {}

const PORT = +process.env.PORT || 8765;
const KEY = process.env.CG_API_KEY || "";
const PLAN = (process.env.CG_PLAN || "demo").toLowerCase() === "pro" ? "pro" : "demo";
const BASE = KEY && PLAN === "pro" ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";
const KEYED = !!KEY;
const LIVE_TTL = KEYED ? 15e3 : 60e3; // preços/global
const CHART_TTL = 5 * 60e3;           // gráficos históricos
const RATE_PER_MIN = +process.env.RATE_LIMIT || 120;

// Somente estas rotas da CoinGecko podem ser acessadas por quem visita o site.
const ALLOW = [
  [/^\/global$/, LIVE_TTL],
  [/^\/global\/market_cap_chart$/, CHART_TTL],
  [/^\/coins\/markets$/, LIVE_TTL],
  [/^\/coins\/[a-z0-9-]{1,80}\/market_chart$/, CHART_TTL],
  [/^\/simple\/price$/, LIVE_TTL],
  [/^\/ping$/, LIVE_TTL],
];

const cache = new Map();     // url -> {t, status, body}
const inflight = new Map();  // url -> Promise
const hits = new Map();      // ip -> {n, reset}

async function upstream(url, ttl) {
  const c = cache.get(url);
  if (c && Date.now() - c.t < ttl) return c;
  if (inflight.has(url)) return inflight.get(url);
  const p = (async () => {
    try {
      const headers = { accept: "application/json" };
      if (KEYED) headers[PLAN === "pro" ? "x-cg-pro-api-key" : "x-cg-demo-api-key"] = KEY;
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(10e3) });
      const body = await r.text();
      if (r.ok) { const v = { t: Date.now(), status: 200, body }; cache.set(url, v); return v; }
      if (c) return c; // serve dado antigo se a API falhar
      return { t: Date.now(), status: r.status, body: JSON.stringify({ error: "upstream " + r.status }) };
    } catch {
      if (c) return c;
      return { t: Date.now(), status: 502, body: JSON.stringify({ error: "upstream unavailable" }) };
    } finally { inflight.delete(url); }
  })();
  inflight.set(url, p);
  return p;
}

function limited(ip) {
  const now = Date.now();
  let h = hits.get(ip);
  if (!h || now > h.reset) { h = { n: 0, reset: now + 60e3 }; hits.set(ip, h); }
  return ++h.n > RATE_PER_MIN;
}
setInterval(() => { const n = Date.now(); for (const [k, v] of hits) if (n > v.reset) hits.delete(k); for (const [k, v] of cache) if (n - v.t > 3600e3) cache.delete(k); }, 60e3).unref();

const SEC = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy": "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
};
const send = (res, status, body, type = "application/json; charset=utf-8", extra = {}) => {
  res.writeHead(status, { "content-type": type, ...SEC, ...extra });
  res.end(body);
};

http.createServer(async (req, res) => {
  try {
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, '{"error":"method"}');
    const u = new URL(req.url, "http://x");
    const p = u.pathname;

    if (p === "/" || p === "/index.html")
      return send(res, 200, fs.readFileSync(path.join(__dirname, "index.html")), "text/html; charset=utf-8", { "cache-control": "no-cache" });

    if (p === "/mapa" || p === "/mapa.html")
      return send(res, 200, fs.readFileSync(path.join(__dirname, "mapa.html")), "text/html; charset=utf-8", { "cache-control": "no-cache" });

    if (p === "/carteira" || p === "/carteira.html")
      return send(res, 200, fs.readFileSync(path.join(__dirname, "carteira.html")), "text/html; charset=utf-8", { "cache-control": "no-cache" });

    const A = p.match(/^\/assets\/(coingecko-[a-z-]+\.svg)$/);
    if (A) return send(res, 200, fs.readFileSync(path.join(__dirname, "assets", A[1])), "image/svg+xml", { "cache-control": "public, max-age=86400" });

    if (p === "/api/health") return send(res, 200, JSON.stringify({ ok: true, keyed: KEYED, plan: KEYED ? PLAN : "public" }), undefined, { "cache-control": "no-store" });

    if (p === "/api/fng") { // Medo e Ganância (alternative.me)
      const r = await upstream("https://api.alternative.me/fng/", 5 * 60e3);
      return send(res, r.status, r.body, undefined, { "cache-control": "public, max-age=60" });
    }

    if (p.startsWith("/api/cg/")) {
      const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
      if (limited(ip)) return send(res, 429, '{"error":"rate limit"}', undefined, { "retry-after": "60" });
      const sub = p.slice("/api/cg".length);
      const rule = ALLOW.find(([re]) => re.test(sub));
      if (!rule) return send(res, 404, '{"error":"not allowed"}');
      // Ordena os parâmetros para melhorar o aproveitamento do cache; chave nunca vem do cliente.
      u.searchParams.delete("x_cg_pro_api_key"); u.searchParams.delete("x_cg_demo_api_key");
      u.searchParams.sort();
      const q = u.searchParams.toString();
      if (q.length > 600) return send(res, 414, '{"error":"query too long"}');
      const r = await upstream(BASE + sub + (q ? "?" + q : ""), rule[1]);
      return send(res, r.status, r.body, undefined, { "cache-control": `public, max-age=${Math.floor(rule[1] / 2000)}` });
    }

    send(res, 404, '{"error":"not found"}');
  } catch { send(res, 500, '{"error":"server"}'); }
}).listen(PORT, () => console.log(`CoinGecko Radar em http://localhost:${PORT} · API ${KEYED ? "CoinGecko " + PLAN + " (chave no servidor)" : "pública (sem chave)"}`));
