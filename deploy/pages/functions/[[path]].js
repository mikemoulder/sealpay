// sealpay.pages.dev forwards every request to the SealPay app, which runs next to its three
// Fiber testnet nodes on the team's machine behind a Cloudflare quick tunnel. start-demo.sh
// rewrites APP_ORIGIN and redeploys whenever the tunnel gets a new address.
const APP_ORIGIN = 'https://excel-sunday-recycling-thanksgiving.trycloudflare.com';

const LINKS = {
  video: 'https://drive.google.com/drive/folders/1T_NPOEiSKpoqaw6fWVf1oSPKqZJe84KU?usp=sharing',
  code: 'https://github.com/MikeMoulder/sealpay',
  evidence: 'https://github.com/MikeMoulder/sealpay/blob/main/evidence/README.md',
};

// When the machine with the nodes is off, say so plainly instead of showing a gateway error.
function offline(path) {
  if (path.startsWith('/api/')) {
    return Response.json({ error: 'The SealPay demo nodes are offline right now.' }, { status: 503 });
  }
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SealPay demo offline</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4efe6;color:#1d1d1b;font:17px/1.55 system-ui,sans-serif}main{max-width:560px;padding:32px}h1{font-size:30px;margin:0 0 12px}p{color:#4a4a45}a{display:inline-block;margin:6px 14px 0 0;color:#1f6f4a;font-weight:600}</style></head>
<body><main><h1>The live demo is offline right now</h1>
<p>SealPay runs on three real Fiber Network testnet nodes (buyer, shop and courier) on the team's machine, and that machine is switched off at the moment. Please try again later.</p>
<p>Meanwhile you can watch the full walkthrough, read the code, or check the payment receipts read from the nodes:</p>
<p><a href="${LINKS.video}">Demo video</a><a href="${LINKS.code}">Code on GitHub</a><a href="${LINKS.evidence}">Testnet receipts</a></p></main></body></html>`;
  return new Response(html, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'retry-after': '600' } });
}

export async function onRequest({ request, env }) {
  const origin = env.APP_ORIGIN || APP_ORIGIN;
  const url = new URL(request.url);
  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.set('x-forwarded-proto', 'https');
  headers.set('x-forwarded-host', url.host);
  let res;
  try {
    res = await fetch(new URL(url.pathname + url.search, origin), {
      method: request.method,
      headers,
      body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
      redirect: 'manual',
    });
  } catch {
    return offline(url.pathname);
  }
  // 502-504 and 520-530 are what Cloudflare returns when the tunnel or the app behind it is gone
  if ([502, 503, 504].includes(res.status) || (res.status >= 520 && res.status <= 530)) return offline(url.pathname);
  return new Response(res.body, res);
}
