'use strict';
const { DatabaseSync } = require('node:sqlite');
const { randomUUID, createHash } = require('node:crypto');
const { blake2b } = require('@noble/hashes/blake2b');
const fs = require('node:fs');
const path = require('node:path');

// Generated catalogue is also a browser ES module. Parse only its JSON payload.
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, 'public/catalog-data.js'), 'utf8')
  .split('export const ITEMS = ')[1].trim().replace(/;$/, ''));
const demos = [
  ['Handwoven kente scarf', 12, 2], ['Leather sandals', 20, 3], ['Shea butter set', 8, 2],
];
function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
function quote(body) {
  if (Number.isInteger(body.demo) && demos[body.demo]) {
    const [item, price, fee] = demos[body.demo];
    return { item, price, fee };
  }
  check(Array.isArray(body.items) && body.items.length && body.items.length <= 20, 'Choose 1 to 20 cart lines.');
  const seen = new Set();
  const items = body.items.map(line => {
    const { slug, qty, size } = line || {};
    const p = catalog.find(x => x.slug === slug);
    check(p && Number.isSafeInteger(qty) && qty >= 1 && qty <= 10, 'Invalid product or quantity (1–10).');
    check(p.sizes ? p.sizes.some(s => s.size === size && s.stock) : !size, 'Select an available size.');
    const key = JSON.stringify([slug, size || null]);
    check(!seen.has(key), 'Duplicate variant.');
    seen.add(key);
    return { slug, name: p.name + (size ? ', size ' + size : ''), qty, price: p.price };
  });
  const price = items.reduce((sum, l) => sum + l.qty * l.price, 0);
  check(Number.isSafeInteger(price) && price > 0 && price + 3 <= 200, 'Demo limit is 200 CKB including delivery.');
  return { items, price, fee: 3, item: items[0].name + (items.length > 1 ? ' and ' + (items.length - 1) + ' more' : '') };
}
const legs = ['price', 'fee'];
const terminal = o => ['settled', 'refunded', 'expired', 'cancelled'].includes(o.stage);
const closed = s => ['Cancelled', 'Expired'].includes(s);
const hex = n => '0x' + BigInt(n).toString(16);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function verify(o, input) {
  const secret = String(input || '').trim().replace('sealpay:' + o.id + ':', '').toLowerCase();
  check(/^0x[0-9a-f]{64}$/.test(secret), 'Check the handover code and order.');
  const bytes = Buffer.from(secret.slice(2), 'hex');
  const price = blake2b(bytes, { dkLen: 32, personalization: Buffer.from('ckb-default-hash') });
  check('0x' + Buffer.from(price).toString('hex') === o.priceHash &&
    '0x' + createHash('sha256').update(bytes).digest('hex') === o.feeHash, 'Wrong handover code.');
  return secret;
}

function ledger({ file, rpc, nodes, hours, waitMs = 4000, now = Date.now, hourlyLimit = 500 }) {
  check(Number.isSafeInteger(hourlyLimit) && hourlyLimit > 0, 'Invalid test wallet limit.');
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, priceHash TEXT UNIQUE, feeHash TEXT UNIQUE,
      created INTEGER NOT NULL, active INTEGER NOT NULL, data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS by_owner ON orders(owner,created);
    CREATE INDEX IF NOT EXISTS active_orders ON orders(active,created);`);
  const save = o => db.prepare('UPDATE orders SET data=?, active=? WHERE id=?')
    .run(JSON.stringify(o), Number(!terminal(o)), o.id);
  const read = row => row && JSON.parse(row.data);
  function get(id, owner) {
    const row = db.prepare('SELECT owner,data FROM orders WHERE id=?').get(id);
    check(row && (owner === undefined || row.owner === owner), 'Order not found.', 404);
    return read(row);
  }
  function list(owner) {
    return db.prepare('SELECT data FROM orders WHERE owner=? ORDER BY created DESC').all(owner).map(read);
  }
  const busy = new Map();
  const reading = new Map();
  function exclusive(id, fn) {
    check(!busy.has(id), 'Order update in progress. Refresh shortly.', 409);
    const task = Promise.resolve().then(fn).finally(() => busy.delete(id));
    busy.set(id, task);
    return task;
  }
  function transition(o, stage) {
    if (o.stage !== stage) {
      o.stage = stage;
      o.history.push({ t: now(), stage, invoices: { ...o.invoices } });
    }
    save(o);
    return o;
  }
  function issuer(o, leg) {
    const url = leg === 'price' ? nodes.merchant : nodes[o.feeNode];
    check(url, 'Original invoice node unavailable.', 503);
    return url;
  }
  async function create(owner, body) {
    const { priceHash, feeHash, buyerName, address } = body;
    const q = quote(body);
    check(body.price === q.price && body.fee === q.fee, 'Quote changed. Refresh your cart.');
    check([priceHash, feeHash].every(h => typeof h === 'string' && /^0x[0-9a-f]{64}$/.test(h))
      && priceHash !== feeHash, 'Invalid payment hashes.');
    check(typeof buyerName === 'string' && buyerName.trim() && buyerName.length <= 80 &&
      typeof address === 'string' && address.trim() && address.length <= 240, 'Check delivery details.');
    const existing = db.prepare('SELECT * FROM orders WHERE priceHash=? OR feeHash=?').get(priceHash, feeHash);
    if (existing) {
      const old = read(existing);
      check(existing.owner === owner && old.priceHash === priceHash && old.feeHash === feeHash &&
        JSON.stringify(old.items) === JSON.stringify(q.items) && old.item === q.item &&
        old.buyerName === buyerName && old.address === address, 'Order conflict.', 409);
      return old;
    }
    const recent = db.prepare('SELECT count(*) n FROM orders WHERE created>=?').get(now()-60000);
    check(recent.n < 20, 'Demo checkout is busy. Try again in a minute.', 429);
    const count = db.prepare('SELECT count(*) n FROM orders WHERE active=1 AND owner=?').get(owner);
    check(count.n < 5, 'Finish an existing demo order first.', 429);
    const o = { id: 'SP-' + randomUUID(), ...q, buyerName, address, priceHash, feeHash,
      feeNode: nodes.courier ? 'courier' : 'merchant', windowHours: hours,
      stage: 'creating', createdAt: now(), invoices: {}, payments: {}, attempts: {}, metrics: {},
      history: [{ t: now(), stage: 'creating' }] };
    db.prepare('INSERT INTO orders VALUES(?,?,?,?,?,1,?)')
      .run(o.id, owner, priceHash, feeHash, o.createdAt, JSON.stringify(o));
    return exclusive(o.id, async () => {
      for (const leg of legs) {
        o.creating = leg;
        save(o);
        try {
          const r = await rpc(issuer(o, leg), 'new_invoice', {
            amount: hex(BigInt(o[leg]) * 100000000n), currency: 'Fibt',
            description: 'SealPay ' + o.id + ' ' + leg, payment_hash: o[leg + 'Hash'],
            hash_algorithm: leg === 'price' ? 'ckb_hash' : 'sha256',
            expiry: hex(86400), final_expiry_delta: hex(hours * 3600000),
          });
          if (!r.invoice_address) throw Error('Missing invoice');
          o[leg + 'Invoice'] = r.invoice_address;
          save(o);
        } catch {
          return abandon(o);
        }
      }
      delete o.creating;
      return transition(o, 'awaiting_payment');
    });
  }
  // An interrupted checkout has never sent funds. Revoke any invoice that exists.
  async function abandon(o) {
    for (const leg of legs) {
      if (!o[leg + 'Invoice']) { if (o.creating === leg) o.cleanupUnconfirmed = true; continue; }
      try {
        await rpc(issuer(o, leg), 'cancel_invoice', { payment_hash: o[leg + 'Hash'] });
      } catch { o.cleanupUnconfirmed = true; }
    }
    return transition(o, 'cancelled');
  }

  async function observe(o) {
    await Promise.all(legs.map(async leg => {
      const args = { payment_hash: o[leg + 'Hash'] };
      try { o.invoices[leg] = (await rpc(issuer(o, leg), 'get_invoice', args)).status || 'Unknown'; }
      catch { o.invoices[leg] = 'Unknown'; }
      if (o.attempts[leg]) {
        try {
          const payment = await rpc(nodes.buyer, 'get_payment', args);
          o.payments[leg] = payment.status || 'Unknown';
          if (payment.fee != null) {
            o.routeFees ??= {};
            o.routeFees[leg] = Number(BigInt(payment.fee));
          }
        }
        catch { o.payments[leg] = 'Unknown'; }
      }
    }));
    const { price: p, fee: f } = o.invoices;
    if ([p, f].includes('Unknown')) return transition(o, 'unavailable');
    if (p === 'Paid' && f === 'Paid') {
      o.settledAt = now();
      if (o.releaseAt) o.metrics.paidMs = now() - o.releaseAt;
      return transition(o, 'settled');
    }
    if (p === 'Paid' && f === 'Received') return transition(o, 'fee_pending');
    if (p === 'Paid' || f === 'Paid') return transition(o, 'split');
    if (closed(p) && closed(f)) {
      if (!o.paySentAt) return transition(o, [p,f].includes('Expired') ? 'expired' : 'cancelled');
      const returned = legs.every(k => !o.attempts[k] || o.payments[k] === 'Failed');
      return transition(o, returned ? 'refunded' : 'returning');
    }
    if (o.cancelAt) return transition(o, 'returning');
    if (o.releaseAt) return transition(o, 'releasing');
    if (p === 'Received' && f === 'Received') {
      o.lockedAt ??= now();
      o.refundBy = (o.paySentAt || o.lockedAt) + o.windowHours * 3600000;
      if (o.paySentAt) o.metrics.lockMs = o.lockedAt - o.paySentAt;
      return transition(o, 'locked');
    }
    if (!o.paySentAt && p === 'Open' && f === 'Open') return transition(o, 'awaiting_payment');
    if (o.paySentAt && now() - o.paySentAt < 30000 && !Object.values(o.payments).includes('Failed')
      && [p,f].every(s => ['Open','Received'].includes(s))) return transition(o, 'paying');
    return transition(o, 'split');
  }
  async function cancel(o) {
    check(!o.releaseAt && !Object.values(o.invoices).includes('Paid'), 'Release already initiated.', 409);
    o.cancelAt ??= now();
    o.lastCancelAt = now();
    transition(o, 'returning');
    for (const leg of legs) {
      if (!['Open','Received'].includes(o.invoices[leg])) continue;
      try { await rpc(issuer(o, leg), 'cancel_invoice', { payment_hash: o[leg + 'Hash'] }); }
      catch { /* The next read determines which invoice still needs cancellation. */ }
    }
    return observe(o);
  }
  async function update(o) {
    if (terminal(o)) return o;
    if (o.stage === 'creating') return abandon(o);
    await observe(o);
    if (o.cancelAt && o.stage === 'returning' && now() - o.lastCancelAt >= 15000 &&
        Object.values(o.invoices).some(s => ['Open','Received'].includes(s))) return cancel(o);
    return o;
  }
  async function refresh(id, owner) {
    const o = get(id, owner);
    if (reading.has(id)) return reading.get(id);
    if (busy.has(id)) return o;
    const task = exclusive(id, () => update(o)).finally(() => reading.delete(id));
    reading.set(id, task);
    return task;
  }
  async function wait(o, pending) {
    const until = Date.now() + waitMs;
    do {
      await observe(o);
      if (o.stage !== pending || Date.now() >= until) return o;
      await sleep(200);
    } while (true);
  }
  async function pay(o) {
    if (o.paySentAt) return o; // Never replay an ambiguous send.
    check(o.stage === 'awaiting_payment', 'Order is not payable.', 409);
    // Single writer. Reserve the shared test wallet budget before the first await.
    const spent = db.prepare(`SELECT COALESCE(SUM(json_extract(data,'$.price') +
      json_extract(data,'$.fee')),0) total FROM orders
      WHERE json_extract(data,'$.paySentAt') >= ?`).get(now()-3600000);
    check(spent.total + o.price + o.fee <= hourlyLimit, 'Hourly test wallet limit reached.', 429);
    o.paySentAt = now();
    transition(o, 'paying');
    for (const leg of legs) {
      o.attempts[leg] = now();
      save(o);
      try {
        const r = await rpc(nodes.buyer, 'send_payment', {
          invoice: o[leg + 'Invoice'], timeout: hex(86400),
          tlc_expiry_limit: hex(o.windowHours * 3600000 + 3 * 86400000),
        });
        o.payments[leg] = r.status;
        save(o);
        if (r.status === 'Failed') break;
      } catch { break; }
    }
    return wait(o, 'paying');
  }
  async function settle(o, secret) {
    if (o.stage === 'settled') return o;
    check(!o.cancelAt && ['locked','fee_pending','releasing'].includes(o.stage) &&
      ['Received','Paid'].includes(o.invoices.price) && o.invoices.fee === 'Received', 'Release blocked. Check both invoices.', 409);
    o.releaseAt ??= now();
    transition(o, 'releasing');
    for (const leg of legs) {
      if (o.invoices[leg] === 'Paid') continue;
      try {
        await rpc(issuer(o, leg), 'settle_invoice', { payment_hash: o[leg + 'Hash'], payment_preimage: secret });
      } catch { break; }
    }
    return wait(o, 'releasing');
  }
  function act(id, owner, action, input) {
    if (reading.has(id)) return reading.get(id).then(() => act(id, owner, action, input));
    const o = get(id, owner);
    const secret = action === 'settle' ? verify(o, input) : null;
    return exclusive(id, async () => {
      await update(o);
      if (action === 'pay') return pay(o);
      if (action === 'settle') return settle(o, secret);
      if (['refunded','expired','cancelled'].includes(o.stage)) return o;
      check(o.stage !== 'unavailable', 'Check both nodes before cancelling.', 409);
      return cancel(o);
    });
  }
  async function sweep() {
    const rows = db.prepare('SELECT id FROM orders WHERE active=1 ORDER BY created').all();
    for (const {id} of rows) await refresh(id);
  }
  return { create, get, list, refresh, act, sweep, close: () => db.close() };
}
module.exports = { ledger, quote, terminal, check };
