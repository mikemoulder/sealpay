// SealPay backend: cash on delivery, without the cash, on the Fiber Network.
//
// Roles in the demo:
//   buyer node    (BUYER_RPC)    pays the hold invoices
//   merchant node (MERCHANT_RPC) issues the hold invoice for the item price
//   courier node  (COURIER_RPC)  issues the hold invoice for the delivery fee. The buyer pays it
//                                through the merchant node (buyer -> merchant -> courier), so
//                                one secret settles a direct and a two hop payment together.
//                                Without COURIER_RPC the merchant node issues both.
// One secret (preimage) created in the buyer's browser releases BOTH invoices:
//   price invoice -> payment_hash = ckb_hash(secret)   (hash_algorithm: ckb_hash)
//   fee invoice   -> payment_hash = sha256(secret)     (hash_algorithm: sha256)
const express = require('express');
const path = require('node:path');
const crypto = require('node:crypto');
const { ledger, terminal, check } = require('./orders');
let rpcId = 0;
async function rpc(url, method, params = {}) {
  const id = ++rpcId;
  const res = await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params: [params] }),
  });
  if (!res.ok) throw Error('Node unavailable');
  const body = await res.json();
  if (body.id !== id || body.error || !('result' in body)) throw Error('RPC failed: ' + method);
  return body.result;
}
const ckb = h => h == null ? null : Number(BigInt(h)) / 1e8;

async function network(nodes, rpc) {
  const out = {};
  for (const [role, url] of [['buyer', nodes.buyer], ['merchant', nodes.merchant], ...(nodes.courier ? [['courier', nodes.courier]] : [])]) {
    try {
      const info = await rpc(url, 'node_info', {});
      const { channels } = await rpc(url, 'list_channels', {});
      out[role] = {
        online: true,
        pubkey: info.pubkey,
        name: info.node_name,
        peers: Number(BigInt(info.peers_count)),
        channels: channels.map((c) => ({
          id: c.channel_id,
          peer: c.pubkey,
          state: c.state?.state_name || c.state,
          local: ckb(c.local_balance),
          remote: ckb(c.remote_balance),
          offeredLocked: ckb(c.offered_tlc_balance),
          receivedLocked: ckb(c.received_tlc_balance),
          pendingTlcs: (c.pending_tlcs || []).length,
        })),
      };
    } catch (e) {
      out[role] = { online: false, error: 'Node unavailable' };
    }
  }
  const ready = (from, to) => from?.online && to?.online &&
    from.channels.some(c => c.peer === to.pubkey && /^(channel_?ready|ready)$/i.test(c.state));
  out.ready = Boolean(ready(out.buyer, out.merchant) && (!nodes.courier || ready(out.merchant, out.courier)));
  return out;
}

function createApp(options = {}) {
  const nodes = options.nodes || {
    buyer: process.env.BUYER_RPC || 'http://127.0.0.1:8227',
    merchant: process.env.MERCHANT_RPC || 'http://127.0.0.1:8237',
    courier: process.env.COURIER_RPC || null,
  };
  const hours = Number(process.env.DELIVERY_WINDOW_HOURS || 48);
  check(Number.isInteger(hours) && hours >= 16 && hours <= 336, 'Invalid delivery window');
  check(!process.env.FIBER_CURRENCY || process.env.FIBER_CURRENCY === 'Fibt', 'Demo requires Fibt testnet.');
  const store = ledger({ file: path.join(__dirname, 'orders.sqlite'), hours, rpc, hourlyLimit: Number(process.env.DEMO_HOURLY_CKB || 500), ...options, nodes });
  const app = express();
  app.locals.store = store;
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set('Content-Security-Policy', "default-src 'self'; script-src 'self' 'sha256-5MNiik5OIxIPmB0XjI1b9VQjTbJrokaXFcxbniyhM5E=' 'sha256-8555dxXEPQ8RtRUnZwIs+CNx2iZQCmotJURnGeH3i/Y='; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; font-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    res.set('Referrer-Policy', 'no-referrer');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('Cache-Control', 'no-store');
    if (req.path.startsWith('/api/') || req.accepts('html') && !path.extname(req.path) || req.path.endsWith('.html')) {
      let key = req.headers.cookie?.match(/(?:^|; *)sp=([a-f0-9]{64})(?:;|$)/)?.[1];
      if (!key) {
        key = crypto.randomBytes(32).toString('hex');
        res.cookie('sp', key, { httpOnly: true, sameSite: 'strict', secure: req.secure ||
          req.headers['x-forwarded-proto'] === 'https', maxAge: 30 * 86400000 });
      }
      req.owner = crypto.createHash('sha256').update(key).digest('hex');
    }
    next();
  });
  app.use(express.static(path.join(__dirname, 'public'), { index: false }));
  // Osu Market, the demo storefront, is one page that routes in the browser.
  const STORE_ROUTES = ['/', '/shop', '/p/:slug', '/cart', '/checkout', '/order/:id', '/courier', '/admin'];
  app.get(STORE_ROUTES, (req, res) => res.sendFile(path.join(__dirname, 'public', 'store.html')));
  app.get('/how-it-works', (req, res) => res.sendFile(path.join(__dirname, 'public', 'how-it-works.html')));
  app.use('/vendor/noble', express.static(path.join(__dirname, 'node_modules/@noble/hashes/esm')));
  app.use('/vendor/jsqr', express.static(path.join(__dirname, 'node_modules/jsqr/dist')));

  app.get('/vendor/qr.js', (_, res) => res.sendFile(require.resolve('qrcode-generator')));
  app.use('/api', express.json({ limit: '16kb' }));
  app.use('/api', (req, res, next) => {
    if (req.method === 'POST') {
      check(req.is('application/json') && req.body && typeof req.body === 'object', 'JSON required.', 415);
      check(!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin', 'Invalid origin.', 403);
    }
    next();
  });
  let cached, expires = 0;
  app.get('/api/network', async (_, res) => {
    if (Date.now() >= expires) {
      cached = network(nodes, options.rpc || rpc);
      expires = Date.now() + 3000;
    }
    res.json({ ...await cached, windowHours: hours });
  });
  const view = ({priceInvoice, feeInvoice, attempts, ...o}) => o;
  const events = o => o.history.map(h => ({ t: h.t, orderId: o.id, who: 'merchant',
    text: [h.stage.replaceAll('_', ' '), h.invoices?.price, h.invoices?.fee].filter(Boolean).join(' · ') }));
  app.get('/api/events', (req, res) => res.json(store.list(req.owner).flatMap(events).sort((a,b) => a.t-b.t).slice(-60)));
  app.get('/api/orders', async (req, res) => {
    const orders = store.list(req.owner);
    res.json(await Promise.all(orders.map(async o => view(terminal(o) ? o : await store.refresh(o.id, req.owner)))));
  });
  app.post('/api/orders', async (req, res) => res.json(view(await store.create(req.owner, req.body))));
  app.get('/api/orders/:id', async (req, res) => {
    const o = await store.refresh(req.params.id, req.owner);
    res.json({ ...view(o), events: events(o) });
  });
  app.get('/api/orders/:id/status', async (req, res) => {
    const {id, stage, feeNode, invoices, payments} = await store.refresh(req.params.id, req.owner);
    res.json({id, stage, feeNode, invoices, payments});
  });
  for (const action of ['pay','settle','cancel']) {
    app.post('/api/orders/:id/' + action, async (req, res) => {
      // A courier on a separate device presents the full handover credential.
      // No address, invoice or buyer details are returned to that device.
      const scan = action === 'settle';
      const o = await store.act(req.params.id, scan ? undefined : req.owner, action, req.body.secret);
      const confirmed = scan ? o.stage === 'settled' : action === 'pay' ? o.stage === 'locked' : terminal(o);
      res.status(confirmed ? 200 : 202).json(scan ? { id: o.id, stage: o.stage, fee: o.fee } : view(o));
    });
  }
  app.use((err, req, res, next) => {
    const status = err.status || 500;
    if (status >= 500) console.error('SealPay request failed', err.code || status);
    res.status(status).json({error: err.type ? 'Invalid request body.' : err.status ? err.message : 'Service unavailable.'});
  });
  return app;
}
if (require.main === module) {
  const app = createApp();
  const port = Number(process.env.PORT || 3000);
  app.listen(port, '127.0.0.1', () => console.log('SealPay on http://127.0.0.1:' + port));
  async function recover() {
    try { await app.locals.store.sweep(); }
    catch { console.error('Recovery interrupted. Check node and storage health.'); }
    finally { setTimeout(recover, 15000).unref(); }
  }
  recover();
}
module.exports = { createApp };
