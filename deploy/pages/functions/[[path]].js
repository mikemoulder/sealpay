// sealpay.pages.dev: a stable public address for the SealPay app.
// The app has to run next to its Fiber nodes (buyer, shop, courier), so it is served from that
// machine through a Cloudflare tunnel. This function forwards every request to the tunnel, so the
// public address stays the same when the tunnel is restarted: only APP_ORIGIN changes.
const APP_ORIGIN = 'https://quarterly-people-wise-conjunction.trycloudflare.com';

export async function onRequest({ request, env }) {
  const origin = env.APP_ORIGIN || APP_ORIGIN;
  const url = new URL(request.url);
  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.set('x-forwarded-proto', 'https');
  headers.set('x-forwarded-host', url.host);
  const res = await fetch(new URL(url.pathname + url.search, origin), {
    method: request.method,
    headers,
    body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
    redirect: 'manual',
  });
  return new Response(res.body, res);
}
