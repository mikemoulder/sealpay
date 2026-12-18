import { blake2b } from '/vendor/noble/blake2b.js';
import { sha256 } from '/vendor/noble/sha256.js';

const $ = (s) => document.querySelector(s);
const view = new URLSearchParams(location.search).get('view') || 'all';
const can = (role) => view === 'all' || view === role;
document.querySelectorAll('.views a').forEach((a) => { if (a.dataset.v === view) a.setAttribute('aria-current', 'page'); });
if (!can('buyer')) $('#neworder').hidden = true;

const toHex = (u8) => '0x' + Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
const PERSONAL = new TextEncoder().encode('ckb-default-hash');
const fmt = (n) => (Math.round(n * 100) / 100).toLocaleString('en');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// The buyer's secrets stay on the buyer's device.
const SECRETS_KEY = 'sealpay-secrets';
const secrets = JSON.parse(localStorage.getItem(SECRETS_KEY) || '{}');
const saveSecrets = () => localStorage.setItem(SECRETS_KEY, JSON.stringify(secrets));

function toast(msg, err) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (err ? ' err' : '');
  clearTimeout(t._h);
  t._h = setTimeout(() => (t.className = 'toast'), 4500);
}
async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
async function busy(btn, working, fn) {
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = working;
  try { await fn(); } catch (e) { toast(e.message, true); } finally { btn.disabled = false; btn.textContent = label; refresh(); }
}

let selected = null;
let orders = [];

// ---------- actions ----------
$('#neworder').onsubmit = (e) => {
  e.preventDefault();
  busy($('#o-place'), 'Placing…', async () => {
    const [item, price, fee] = $('#o-item').value.split('|');
    const secret = crypto.getRandomValues(new Uint8Array(32));
    const o = await api('/api/orders', {
      item, price: Number(price), fee: Number(fee), address: $('#o-address').value, buyerName: 'Efua',
      priceHash: toHex(blake2b(secret, { dkLen: 32, personalization: PERSONAL })), // ckb_hash
      feeHash: toHex(sha256(secret)),
    });
    secrets[o.id] = toHex(secret);
    saveSecrets();
    selected = o.id;
    toast(`Order ${o.id} placed. Pay to seal the money until delivery.`);
  });
};

const pay = (id, btn) => busy(btn, 'Sealing…', async () => {
  await api(`/api/orders/${id}/pay`, {});
  selected = id;
  toast('Payment sealed in Fiber. It is released only at the door.');
});
const cancel = (id, btn) => busy(btn, 'Returning…', async () => {
  await api(`/api/orders/${id}/cancel`, {});
  selected = id;
  toast('Delivery refused. The sealed money went back to the buyer.');
});

// courier scanner
let scanningFor = null, stream = null, raf = null;
async function openScanner(id) {
  selected = scanningFor = id;
  render();
  $('#scanner').hidden = false;
  $('#manual').value = '';
  $('#manual').focus();
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const v = $('#cam');
    v.hidden = false;
    v.srcObject = stream;
    await v.play();
    const c = $('#camcanvas'), ctx = c.getContext('2d', { willReadFrequently: true });
    const tick = () => {
      if (v.readyState === v.HAVE_ENOUGH_DATA) {
        c.width = v.videoWidth; c.height = v.videoHeight;
        ctx.drawImage(v, 0, 0);
        const code = window.jsQR(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
        if (code && code.data.startsWith('sealpay:')) return release(code.data);
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
  } catch { $('#cam').hidden = true; }
}
function closeScanner() {
  cancelAnimationFrame(raf);
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  $('#scanner').hidden = true;
}
async function release(code) {
  const id = scanningFor;
  if (!code.trim()) return toast('Scan or paste the handover code first.', true);
  closeScanner();
  try {
    await api(`/api/orders/${id}/settle`, { secret: code });
    selected = id;
    toast('Handover confirmed. One code paid the shop and the courier.');
  } catch (e) { toast(e.message, true); }
  refresh();
}
$('#manual-go').onclick = () => release($('#manual').value);
$('#manual').onkeydown = (e) => { if (e.key === 'Enter') release($('#manual').value); };
$('#scan-close').onclick = closeScanner;

// ---------- rendering ----------
const words = { awaiting_payment: 'Not paid yet', locked: 'Sealed in Fiber', settled: 'Paid on handover', refunded: 'Returned to buyer' };
const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };
let lastStages = {};
const flash = new Set();

function actionFor(o) {
  if (o.stage === 'awaiting_payment' && can('buyer')) {
    const b = el(`<button class="act small">Pay ${fmt(o.price + o.fee)} and seal</button>`);
    b.onclick = (e) => { e.stopPropagation(); pay(o.id, b); };
    return b;
  }
  if (o.stage === 'locked' && can('courier')) {
    const b = el(`<button class="act small go">Scan handover code</button>`);
    b.onclick = (e) => { e.stopPropagation(); openScanner(o.id); };
    return b;
  }
  if (o.stage === 'locked' && can('merchant')) {
    const b = el(`<button class="warn">Refused: return money</button>`);
    b.onclick = (e) => { e.stopPropagation(); cancel(o.id, b); };
    return b;
  }
  return null;
}

function renderRows() {
  const body = $('#rows');
  if (!orders.length) { body.innerHTML = '<tr class="none"><td colspan="6">No orders yet. Place one above to seal a payment.</td></tr>'; return; }
  body.replaceChildren();
  for (const o of orders) {
    const tr = el(`<tr class="${o.id === selected ? 'sel' : ''} ${flash.has(o.id) ? 'flash' : ''}" tabindex="0">
      <th scope="row">${esc(o.item)}<small data-code>${esc(o.id)}</small></th>
      <td class="addr">${esc(o.address || o.buyerName)}</td>
      <td data-number>${fmt(o.price)}</td>
      <td data-number>${fmt(o.fee)}</td>
      <td><span class="money ${o.stage}">${words[o.stage]}</span></td>
      <td class="act-cell"></td></tr>`);
    const a = actionFor(o);
    if (a) tr.lastElementChild.append(a);
    tr.onclick = () => { selected = o.id; render(); };
    tr.onkeydown = (e) => { if (e.key === 'Enter' && e.target === tr) { selected = o.id; render(); } };
    body.append(tr);
  }
}

function renderScope() {
  const sum = (st, f) => orders.filter((o) => o.stage === st).reduce((a, o) => a + f(o), 0);
  const all = orders.reduce((a, o) => a + o.price + o.fee, 0);
  $('#scope').innerHTML = orders.length
    ? `<span>${orders.length} order${orders.length > 1 ? 's' : ''}</span>
       <span><b>${fmt(sum('locked', (o) => o.price + o.fee))}</b> of ${fmt(all)} CKB sealed</span>
       <span><b>${fmt(sum('settled', (o) => o.price))}</b> paid to the shop</span>
       <span><b>${fmt(sum('settled', (o) => o.fee))}</b> paid to the courier</span>
       <span>${fmt(sum('refunded', (o) => o.price + o.fee))} returned</span>`
    : '<span>0 orders</span>';
}

function renderDetail() {
  const o = orders.find((x) => x.id === selected);
  const box = $('#detail');
  if (!o) { box.hidden = true; return; }
  box.hidden = false;
  const total = o.price + o.fee;
  const text = {
    awaiting_payment: [`${o.item}: ready to seal`, `Paying puts ${fmt(total)} CKB in the Fiber Network. Neither the shop nor the courier can spend it yet.`],
    locked: [`${o.item}: sealed, on its way`, `${fmt(total)} CKB is held in Fiber. It is released only when the buyer's handover code is scanned at ${o.address || 'the door'}.`],
    settled: [`${o.item}: handed over`, `One scan released ${fmt(o.price)} CKB to the shop and ${fmt(o.fee)} CKB to the courier at the same moment. No cash changed hands.`],
    refunded: [`${o.item}: refused at the door`, `The shop cancelled both sealed invoices and ${fmt(total)} CKB went back to the buyer.`],
  }[o.stage];
  $('#d-title').textContent = text[0];
  $('#d-sub').textContent = text[1];
  const idx = { awaiting_payment: 0, locked: 1, settled: 2, refunded: 1 }[o.stage];
  document.querySelectorAll('#track li').forEach((li, i) => {
    li.className = i < idx ? 'done' : i === idx ? (o.stage === 'settled' ? 'paid' : o.stage === 'refunded' ? 'back' : 'now') : '';
  });
  const sealed = o.stage === 'locked' ? total : 0, paid = o.stage === 'settled';
  const body = $('#d-body');
  body.replaceChildren(el(`<div class="split">
      <div class="${sealed ? 'live' : ''}"><span>Sealed now</span><strong>${fmt(sealed)} CKB</strong></div>
      <div class="${paid ? 'won' : ''}"><span>Shop receives</span><strong>${fmt(paid ? o.price : 0)} of ${fmt(o.price)}</strong></div>
      <div class="${paid ? 'won' : ''}"><span>Courier receives</span><strong>${fmt(paid ? o.fee : 0)} of ${fmt(o.fee)}</strong></div>
    </div>`));
  const mine = secrets[o.id];
  if (o.stage === 'locked' && mine && can('buyer')) {
    const code = `sealpay:${o.id}:${mine}`;
    const h = el(`<div class="handover"><img src="/api/qr?d=${encodeURIComponent(code)}" alt="Handover code for order ${esc(o.id)}" />
      <p><b>The buyer's handover code.</b> Show it only after checking the parcel. Scanning it pays the shop and the courier.<br /><button class="link" type="button">Copy code</button></p></div>`);
    h.querySelector('.link').onclick = () => { navigator.clipboard.writeText(code); toast('Handover code copied.'); };
    body.append(h);
  }
  const a = actionFor(o);
  if (a) body.append(a);
}

function renderNetwork(n) {
  const ok = n.buyer?.online && n.merchant?.online;
  $('#pip').classList.toggle('on', !!ok);
  const ch = (n.buyer?.channels || []).find((c) => c.peer === n.merchant?.pubkey) || (n.buyer?.channels || [])[0];
  $('#net-text').textContent = !ok ? 'Fiber nodes offline' : ch ? `Fiber testnet, channel ${/ready/i.test(ch.state) ? 'open' : 'opening'}` : 'Fiber testnet, nodes online';
  $('#chan').textContent = ch
    ? `Channel: buyer ${fmt(ch.local)} CKB, shop ${fmt(ch.remote)} CKB${ch.offeredLocked ? `, ${fmt(ch.offeredLocked)} CKB sealed in flight` : ''}`
    : 'Channel between buyer and shop: not open yet';
}

const whoName = { buyer: 'Buyer', merchant: 'Shop', courier: 'Courier' };
function renderFeed(ev) {
  $('#feed').innerHTML = ev.length
    ? ev.slice().reverse().map((e) => `<li><time>${new Date(e.t).toLocaleTimeString('en-GB')}</time><span class="who">${whoName[e.who] || esc(e.who)}</span><span>${esc(e.text)}</span></li>`).join('')
    : '<li class="empty">Nothing yet. Each Fiber call appears here as it happens.</li>';
}

function render() { renderRows(); renderScope(); renderDetail(); }

async function refresh() {
  try {
    const [o, net, ev] = await Promise.all([api('/api/orders'), api('/api/network'), api('/api/events')]);
    orders = o;
    for (const x of orders) {
      if (lastStages[x.id] && lastStages[x.id] !== x.stage) { flash.add(x.id); selected = x.id; }
      lastStages[x.id] = x.stage;
    }
    if (!selected && orders[0]) selected = orders[0].id;
    render();
    renderNetwork(net);
    renderFeed(ev);
    flash.clear();
  } catch (e) { console.warn(e); }
}
refresh();
setInterval(refresh, 2500);
