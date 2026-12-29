// Convex relay for Cloudflare Workers (free plan). Deployed separately from the Next.js app.
//
// Why: Convex is served through Cloudflare with Encrypted Client Hello (ECH) turned on. Some internet
// providers reset every TLS connection that uses ECH, so Chrome's connection to *.convex.cloud drops at
// random ("Loading…" forever, saves that never arrive). *.workers.dev publishes no ECH key, so browsers
// connect here normally and this Worker talks to Convex server-to-server.
//
// It forwards everything unchanged (WebSocket sync + HTTP) to one fixed Convex deployment, so it is not an
// open proxy, and it stores nothing. Optional variable CONVEX_URL overrides the deployment below.

const DEFAULT_UPSTREAM = "https://vivid-scorpion-708.convex.cloud";

// Browsers only accept close codes 1000 and 3000-4999 from script.
const safeCode = (code) => (code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000);

function upstreamOf(env) {
  const u = new URL(env.CONVEX_URL || DEFAULT_UPSTREAM);
  if (u.protocol !== "https:" || !u.hostname.endsWith(".convex.cloud")) throw new Error("CONVEX_URL must be https://<deployment>.convex.cloud");
  return u;
}

async function relaySocket(request, target) {
  const headers = new Headers({ Upgrade: "websocket" });
  const proto = request.headers.get("Sec-WebSocket-Protocol");
  if (proto) headers.set("Sec-WebSocket-Protocol", proto);
  const res = await fetch(target, { headers });
  const upstream = res.webSocket;
  if (!upstream) return new Response("Upstream refused the WebSocket", { status: 502 });
  upstream.accept();

  const [client, server] = Object.values(new WebSocketPair());
  server.accept();

  const closeBoth = (code, reason) => {
    for (const s of [server, upstream]) {
      try { s.close(safeCode(code), String(reason || "").slice(0, 120)); } catch { /* already closed */ }
    }
  };
  server.addEventListener("message", (e) => { try { upstream.send(e.data); } catch { closeBoth(1000, "upstream gone"); } });
  upstream.addEventListener("message", (e) => { try { server.send(e.data); } catch { closeBoth(1000, "client gone"); } });
  server.addEventListener("close", (e) => closeBoth(e.code, e.reason));
  upstream.addEventListener("close", (e) => closeBoth(e.code, e.reason));
  server.addEventListener("error", () => closeBoth(1000, "client error"));
  upstream.addEventListener("error", () => closeBoth(1000, "upstream error"));

  const out = new Headers();
  const chosen = res.headers.get("Sec-WebSocket-Protocol");
  if (chosen) out.set("Sec-WebSocket-Protocol", chosen);
  return new Response(null, { status: 101, webSocket: client, headers: out });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const target = new URL(url.pathname + url.search, upstreamOf(env));

    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") return relaySocket(request, target);

    const headers = new Headers(request.headers);
    for (const h of ["host", "cf-connecting-ip", "cf-ipcountry", "cf-ray", "cf-visitor", "x-forwarded-proto", "x-real-ip"]) headers.delete(h);
    const res = await fetch(target, {
      method: request.method,
      headers,
      body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
      redirect: "manual",
    });
    return new Response(res.body, res);
  },
};
