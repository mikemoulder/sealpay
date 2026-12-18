// SealPay backend: cash on delivery, without the cash, on the Fiber Network.
//
// Roles in the demo:
//   buyer node    (BUYER_RPC)    pays the hold invoices
//   merchant node (MERCHANT_RPC) issues the hold invoices: the item price and the courier fee
// One secret (preimage) created in the buyer's browser releases BOTH invoices:
//   price invoice -> payment_hash = ckb_hash(secret)   (hash_algorithm: ckb_hash)
//   fee invoice   -> payment_hash = sha256(secret)     (hash_algorithm: sha256)
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { blake2b } = require('@noble/hashes/blake2b');

const PORT = process.env.PORT || 3000;
const BUYER_RPC = process.env.BUYER_RPC || 'http://127.0.0.1:8227';
const MERCHANT_RPC = process.env.MERCHANT_RPC || 'http://127.0.0.1:8237';
const CURRENCY = process.env.FIBER_CURRENCY || 'Fibt';
const DELIVERY_WINDOW_HOURS = Math.min(336, Math.max(16, Number(process.env.DELIVERY_WINDOW_HOURS) || 48));
const DB_FILE = path.join(__dirname, 'orders.json');

// ---------- Fiber JSON-RPC ----------
let rpcId = 0;
async function rpc(url, method, params = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params: [params] }),
  });
  const body = await res.json();
  if (body.error) {
    const err = new Error(`${method}: ${body.error.message}${body.error.data ? ' (' + JSON.stringify(body.error.data) + ')' : ''}`);
    err.rpc = body.error;
    throw err;
  }
  return body.result;
}
const hex = (n) => '0x' + BigInt(n).toString(16);
const ckb = (h) => (h == null ? null : Number(BigInt(h)) / 1e8);

// ---------- hashes ----------
const PERSONAL = new TextEncoder().encode('ckb-default-hash');
function ckbHash(bytes) {
  return Buffer.from(blake2b(bytes, { dkLen: 32, personalization: PERSONAL })).toString('hex');
}
function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}
function hashesOf(preimageHex) {
  const b = Buffer.from(preimageHex.replace(/^0x/, ''), 'hex');
  if (b.length !== 32) throw new Error('secret must be 32 bytes');
  return { priceHash: '0x' + ckbHash(b), feeHash: '0x' + sha256(b) };
}

// ---------- order store ----------
let orders = {};
try { orders = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch { orders = {}; }
const save = () => fs.writeFileSync(DB_FILE, JSON.stringify(orders, null, 2));
const events = []; // activity log for the live feed
function log(orderId, who, text) {
  events.push({ t: Date.now(), orderId, who, text });
  if (events.length > 200) events.shift();
  console.log(`[${who}] ${orderId || ''} ${text}`);
}

// ---------- app ----------
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public'), { index: false }));
// Osu Market, the demo storefront, is one page that routes in the browser.
const STORE_ROUTES = ['/', '/shop', '/p/:slug', '/cart', '/checkout', '/order/:id', '/courier', '/admin'];
app.get(STORE_ROUTES, (req, res) => res.sendFile(path.join(__dirname, 'public', 'store.html')));
app.get('/how-it-works', (req, res) => res.sendFile(path.join(__dirname, 'public', 'how-it-works.html')));
app.use('/vendor/noble', express.static(path.join(__dirname, 'node_modules/@noble/hashes/esm')));
app.use('/vendor/jsqr', express.static(path.join(__dirname, 'node_modules/jsqr/dist')));

const wrap = (fn) => (req, res) =>
  fn(req, res).catch((e) => {
    console.error(e.message);
    res.status(400).json({ error: e.message });
  });

// Network status: nodes, the channel between them and balances
app.get('/api/network', wrap(async (req, res) => {
  const out = {};
  for (const [role, url] of [['buyer', BUYER_RPC], ['merchant', MERCHANT_RPC]]) {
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
      out[role] = { online: false, error: e.message };
    }
  }
  res.json(out);
}));

app.get('/api/events', (req, res) => res.json(events.slice(-60)));

// ---------- the node is the source of truth ----------
// An order's stage is derived from the two invoice states on the merchant node, not
// from what this server last did. Open+Open: waiting for payment. Received+Received:
// locked. Paid+Paid: released. Cancelled/Expired: returned. Anything else is a split
// state that must never be released, and is shown as such.
async function invoiceStatus(hash) {
  try { return (await rpc(MERCHANT_RPC, 'get_invoice', { payment_hash: hash })).status; }
  catch { return 'Unknown'; }
}
function stageFrom(p, f) {
  if (p === 'Paid' && f === 'Paid') return 'settled';
  if (p === 'Received' && f === 'Received') return 'locked';
  if (p === 'Open' && f === 'Open') return 'awaiting_payment';
  if (['Cancelled', 'Expired'].includes(p) && ['Cancelled', 'Expired'].includes(f)) return 'refunded';
  return 'split';
}
async function reconcile(o) {
  if (o.stage === 'settled' || o.stage === 'refunded') return o; // final states
  const [p, f] = await Promise.all([invoiceStatus(o.priceHash), invoiceStatus(o.feeHash)]);
  o.invoices = { price: p, fee: f };
  if (p === 'Unknown' || f === 'Unknown') return o; // node unreachable: keep the last known stage
  const stage = stageFrom(p, f);
  // While send_payment is in flight the node still reports Open on one or both invoices
  // for a moment. That is neither "not paid" nor split: keep waiting.
  if (o.stage === 'paying' && (stage === 'split' || stage === 'awaiting_payment')) return o;
  if (stage !== o.stage) {
    if (stage === 'locked' && o.paySentAt && !o.metrics?.lockMs) o.metrics = { ...o.metrics, lockMs: Date.now() - o.paySentAt };
    o.stage = stage;
    o.history.push({ t: Date.now(), stage, invoices: o.invoices });
    if (stage === 'locked') {
      o.lockedAt = Date.now();
      o.refundBy = o.lockedAt + (o.windowHours || 48) * 3600 * 1000;
      log(o.id, 'merchant', `both hold invoices Received: ${o.price + o.fee} CKB locked, auto-refund by ${new Date(o.refundBy).toISOString().slice(0, 16)}Z`);
    }
    if (stage === 'split') log(o.id, 'merchant', `invoices disagree (price ${p}, fee ${f}): release blocked`);
    save();
  }
  return o;
}

app.get('/api/orders', wrap(async (req, res) => {
  const list = Object.values(orders).sort((a, b) => b.createdAt - a.createdAt);
  await Promise.all(list.map(reconcile));
  res.json(list);
}));

// 1. Checkout: buyer sends only the two hashes of its secret. The merchant node issues two HOLD invoices.
app.post('/api/orders', wrap(async (req, res) => {
  const { item, price, fee, priceHash, feeHash, buyerName, address } = req.body;
  // A cart: keep the lines for the receipt, but the amounts that get locked are price and fee.
  const items = Array.isArray(req.body.items)
    ? req.body.items.slice(0, 20).map((l) => ({ name: String(l.name).slice(0, 80), qty: Number(l.qty) || 1, price: Number(l.price) || 0, slug: String(l.slug || '').slice(0, 60) }))
    : undefined;
  if (items && Math.abs(items.reduce((a, l) => a + l.qty * l.price, 0) - Number(price)) > 1e-6)
    throw new Error('cart lines do not add up to the price');
  if (!(Number(price) > 0) || !(Number(fee) > 0)) throw new Error('price and fee must be positive');
  if (!/^0x[0-9a-f]{64}$/.test(priceHash || '') || !/^0x[0-9a-f]{64}$/.test(feeHash || ''))
    throw new Error('priceHash and feeHash must be 32-byte hex');
  const id = 'SP-' + crypto.randomBytes(3).toString('hex').toUpperCase();
  const priceShannons = BigInt(Math.round(Number(price) * 1e8));
  const feeShannons = BigInt(Math.round(Number(fee) * 1e8));
  const expiry = 60 * 60 * 24; // the buyer has 24h to pay the invoice
  // Delivery window: how long a paid order may stay locked before the held payment times
  // out and returns to the buyer on its own. fnn accepts 16 hours to 14 days.
  const windowMs = DELIVERY_WINDOW_HOURS * 3600 * 1000;

  const holdInvoice = (amount, description, payment_hash, hash_algorithm) =>
    rpc(MERCHANT_RPC, 'new_invoice', {
      amount: hex(amount), currency: CURRENCY, description, payment_hash, hash_algorithm,
      expiry: hex(expiry), final_expiry_delta: hex(windowMs),
    });
  const priceInv = await holdInvoice(priceShannons, `SealPay ${id}: ${item}`, priceHash, 'ckb_hash');
  const feeInv = await holdInvoice(feeShannons, `SealPay ${id}: courier fee`, feeHash, 'sha256');

  orders[id] = {
    id, item, items, price: Number(price), fee: Number(fee),
    buyerName: buyerName || 'Buyer', address: address || '',
    priceHash, feeHash,
    priceInvoice: priceInv.invoice_address,
    feeInvoice: feeInv.invoice_address,
    stage: 'awaiting_payment',
    windowHours: DELIVERY_WINDOW_HOURS,
    createdAt: Date.now(),
    history: [{ t: Date.now(), stage: 'awaiting_payment' }],
  };
  save();
  log(id, 'merchant', `issued 2 hold invoices (${price} + ${fee} CKB), locked to the buyer's secret`);
  res.json(orders[id]);
}));

// 2. Buyer pays both invoices from its Fiber node. Funds become LOCKED (held TLCs), not paid.
app.post('/api/orders/:id/pay', wrap(async (req, res) => {
  const o = orders[req.params.id];
  if (!o) throw new Error('order not found');
  if (o.stage !== 'awaiting_payment') throw new Error(`order ${o.id} is not waiting for payment`);
  o.stage = 'paying';
  o.paySentAt = Date.now();
  o.history.push({ t: o.paySentAt, stage: 'paying' });
  const results = [];
  for (const inv of [o.priceInvoice, o.feeInvoice]) {
    const r = await rpc(BUYER_RPC, 'send_payment', { invoice: inv, timeout: hex(60 * 60 * 24) });
    results.push(r);
  }
  o.paymentStatus = results.map((r) => r.status);
  save();
  log(o.id, 'buyer', `send_payment ×2 for ${o.price + o.fee} CKB (${o.paymentStatus.join(', ')}). Waiting for the shop's node to hold both`);
  // The stage moves to "locked" only when the merchant node reports both invoices Received.
  const until = Date.now() + 20000;
  while (Date.now() < until && o.stage === 'paying') {
    await reconcile(o);
    if (o.stage === 'paying') await new Promise((r) => setTimeout(r, 250));
  }
  res.json(o);
}));

// 3. Courier scans the buyer's QR at the door -> secret -> settle BOTH invoices with one secret.
app.post('/api/orders/:id/settle', wrap(async (req, res) => {
  const o = orders[req.params.id];
  if (!o) throw new Error('order not found');
  let secret = String(req.body.secret || '').trim();
  const m = secret.match(/sealpay:([^:]+):(0x[0-9a-fA-F]{64})/);
  if (m) {
    if (m[1] !== o.id) throw new Error(`this QR belongs to order ${m[1]}, not ${o.id}`);
    secret = m[2];
  }
  secret = secret.toLowerCase();
  const { priceHash, feeHash } = hashesOf(secret);
  if (priceHash !== o.priceHash || feeHash !== o.feeHash) throw new Error('wrong secret: this QR does not unlock this order');

  // Release both or neither: read both invoices from the node first. Only when BOTH are
  // Received (funds held) do we settle. A half-paid order is never released.
  const t0 = Date.now();
  const [p, f] = await Promise.all([invoiceStatus(o.priceHash), invoiceStatus(o.feeHash)]);
  const retryingFee = p === 'Paid' && f === 'Received'; // a previous scan released the price only
  if (!retryingFee && (p !== 'Received' || f !== 'Received'))
    throw new Error(`not released: the shop's node reports price ${p} and fee ${f}, both must be Received`);
  if (!retryingFee) await rpc(MERCHANT_RPC, 'settle_invoice', { payment_hash: o.priceHash, payment_preimage: secret });
  try {
    await rpc(MERCHANT_RPC, 'settle_invoice', { payment_hash: o.feeHash, payment_preimage: secret });
  } catch (e) {
    // The price is already released. The fee keeps its preimage on record so a retry settles it.
    o.stage = 'split';
    o.history.push({ t: Date.now(), stage: 'split', error: e.message });
    save();
    log(o.id, 'courier', `price released but the fee settle failed (${e.message}). Retry the scan to finish`);
    throw new Error('price released, fee settle failed: scan again to finish');
  }
  const settleMs = Date.now() - t0;
  // Measure until the node reports both Paid, so the number is end to end, not the RPC call alone.
  let paidMs = null;
  for (const until = Date.now() + 10000; Date.now() < until;) {
    const [pp, ff] = await Promise.all([invoiceStatus(o.priceHash), invoiceStatus(o.feeHash)]);
    if (pp === 'Paid' && ff === 'Paid') { paidMs = Date.now() - t0; o.invoices = { price: pp, fee: ff }; break; }
    await new Promise((r) => setTimeout(r, 100));
  }
  o.metrics = { ...o.metrics, settleMs, paidMs };
  o.stage = paidMs != null ? 'settled' : o.stage;
  o.settledAt = Date.now();
  o.history.push({ t: Date.now(), stage: o.stage });
  save();
  log(o.id, 'courier', `scanned the handover code: settle_invoice ×2 in ${settleMs} ms, both invoices Paid after ${paidMs ?? 'more than 10000'} ms. ${o.price} CKB to the shop, ${o.fee} CKB courier fee`);
  res.json(o);
}));

// Refused at the door / lost parcel: cancel both invoices, so the locked funds go back to the buyer.
app.post('/api/orders/:id/cancel', wrap(async (req, res) => {
  const o = orders[req.params.id];
  if (!o) throw new Error('order not found');
  if (o.stage === 'settled') throw new Error('already handed over and paid, nothing to return');
  for (const h of [o.priceHash, o.feeHash]) {
    try { await rpc(MERCHANT_RPC, 'cancel_invoice', { payment_hash: h }); }
    catch (e) { log(o.id, 'merchant', `cancel ${h.slice(0, 10)}… failed: ${e.message}`); throw e; }
  }
  o.stage = 'refunded';
  o.invoices = { price: await invoiceStatus(o.priceHash), fee: await invoiceStatus(o.feeHash) };
  o.history.push({ t: Date.now(), stage: 'refunded' });
  save();
  log(o.id, 'merchant', `delivery refused, both invoices cancelled, ${o.price + o.fee} CKB returned to the buyer`);
  res.json(o);
}));

// One order, reconciled against the shop's node first
app.get('/api/orders/:id', wrap(async (req, res) => {
  const o = orders[req.params.id];
  if (!o) throw new Error('order not found');
  await reconcile(o);
  res.json({ ...o, events: events.filter((e) => e.orderId === o.id) });
}));

// Live status for one order, straight from both nodes
app.get('/api/orders/:id/status', wrap(async (req, res) => {
  const o = orders[req.params.id];
  if (!o) throw new Error('order not found');
  const inv = async (h) => { try { return (await rpc(MERCHANT_RPC, 'get_invoice', { payment_hash: h })).status; } catch (e) { return 'unknown'; } };
  const pay = async (h) => { try { return (await rpc(BUYER_RPC, 'get_payment', { payment_hash: h })).status; } catch (e) { return null; } };
  const [pi, fi, pp, fp] = await Promise.all([inv(o.priceHash), inv(o.feeHash), pay(o.priceHash), pay(o.feeHash)]);
  res.json({ id: o.id, stage: o.stage, invoices: { price: pi, fee: fi }, payments: { price: pp, fee: fp } });
}));

// QR code image for the buyer's handover code
app.get('/api/qr', wrap(async (req, res) => {
  const png = await QRCode.toBuffer(String(req.query.d || ''), { width: 320, margin: 1, errorCorrectionLevel: 'M' });
  res.type('png').send(png);
}));

app.listen(PORT, () => console.log(`SealPay on http://localhost:${PORT}  buyer=${BUYER_RPC} merchant=${MERCHANT_RPC}`));
