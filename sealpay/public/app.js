import { remember, handover, finished, canScan, canCancel, qrData, states, releaseMessage } from '/handover.js';
import { blake2b } from '/vendor/noble/blake2b.js';
import { sha256 } from '/vendor/noble/sha256.js';

const $ = (s) => document.querySelector(s);
const view = new URLSearchParams(location.search).get('view') || 'all';
document.querySelectorAll('.views a').forEach((a) => { if (a.dataset.v === view) a.setAttribute('aria-current', 'page'); });
if (view !== 'all') {
  document.querySelectorAll('.pane').forEach((p) => (p.hidden = p.dataset.role !== view));
  $('#people').classList.add('single');
}

const toHex = (u8) => '0x' + Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
const PERSONAL = new TextEncoder().encode('ckb-default-hash');
const fmt = (n) => (Math.round(n * 100) / 100).toLocaleString('en');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ms = (n) => (n == null ? null : n < 1000 ? `${n} ms` : `${(n / 1000).toFixed(1)} s`);
const when = (t) => new Date(t).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' });

// The buyer's secrets stay on the buyer's device.
const GOODS = [
  { item: 'Handwoven kente scarf', price: 12, fee: 2, swatch: 'repeating-linear-gradient(90deg,#c7372b 0 7px,#e8b23b 7px 12px,#1f6b45 12px 18px,#1f1b16 18px 21px)' },
  { item: 'Leather sandals', price: 20, fee: 3, swatch: 'linear-gradient(135deg,#8a5a32,#c08a55)' },
  { item: 'Shea butter set', price: 8, fee: 2, swatch: 'linear-gradient(135deg,#efe1bf,#d9c08a)' },
];
let pick = 0;
let address = '14 Oxford Street, Osu, Accra';
let focus = null;      // the order the story and the three panes follow
let orders = [];

function toast(msg, err) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (err ? ' err' : '');
  clearTimeout(t._h);
  t._h = setTimeout(() => (t.className = 'toast'), 5000);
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
const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };

// ---------- actions ----------
const placeOrder = (btn) => busy(btn, 'Placing order…', async () => {
  const g = GOODS[pick];
  const secret = crypto.getRandomValues(new Uint8Array(32));
  remember(toHex(blake2b(secret, { dkLen: 32, personalization: PERSONAL })), toHex(secret));
  const o = await api('/api/orders', {
    demo: pick, item: g.item, price: g.price, fee: g.fee, address, buyerName: 'Efua',
    priceHash: toHex(blake2b(secret, { dkLen: 32, personalization: PERSONAL })), // ckb_hash
    feeHash: toHex(sha256(secret)),
  });

  focus = o.id;
});
const pay = (id, btn) => busy(btn, 'Sealing the payment…', async () => {
  const o = await api(`/api/orders/${id}/pay`, {});
  focus = id;
  if (o.stage !== 'locked') toast('Payment sent. Waiting for the shop\'s node to hold it.');
});
const refuse = (id, btn) => busy(btn, 'Returning the money…', async () => {
  await api(`/api/orders/${id}/cancel`, {});
  focus = id;
});

// courier scanner
let scanningFor = null, stream = null, raf = null;
async function openScanner(id) {
  scanningFor = focus = id;
  $('#scanner').hidden = false;
  $('#manual').value = '';
  try {
    const incoming = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    if ($('#scanner').hidden || scanningFor !== id) { incoming.getTracks().forEach(t => t.stop()); return; }
    stream = incoming;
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
  } catch { $('#cam').hidden = true; $('#manual').focus(); }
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
  try { toast(releaseMessage(await api(`/api/orders/${id}/settle`, { secret: code }))); focus = id; }
  catch (e) { toast(e.message, true); }
  refresh();
}
$('#manual-go').onclick = () => release($('#manual').value);
$('#manual').onkeydown = (e) => { if (e.key === 'Enter') release($('#manual').value); };
$('#scan-close').onclick = closeScanner;

// ---------- the story ----------
function renderStory(o) {
  const set = (t, s) => { $('#s-title').textContent = t; $('#s-sub').textContent = s; };
  const steps = document.querySelectorAll('#track li');
  const facts = [];
  if (!o) {
    set('Pay on delivery, without cash.', 'The buyer pays at checkout, but the money stays sealed in the Fiber Network. It reaches the shop and the courier only when the courier scans the buyer\'s code at the door.');
    steps.forEach((li) => (li.className = ''));
    $('#facts').innerHTML = '';
    return;
  }
  const total = o.price + o.fee;
  const story = states[o.stage] || {
    awaiting_payment: ['Efua ordered. Now she pays.', `${o.item}, ${fmt(total)} CKB. The shop has issued two sealed invoices: ${fmt(o.price)} CKB for itself, ${fmt(o.fee)} CKB for the courier.`],
    paying: ['Sealing the payment…', `${fmt(total)} CKB is moving through the Fiber channel.`],
    locked: ['The money is sealed. The parcel is on its way.', `${fmt(total)} CKB has left Efua's wallet, but nobody can spend it. Only her handover code, scanned at the door, releases it.`],
    settled: ['Handed over. Both paid with one scan.', `Kofi scanned Efua's code at the door. ${fmt(o.price)} CKB went to the shop and ${fmt(o.fee)} CKB to Kofi. No cash changed hands.`],
    refunded: ['Refused at the door. Efua has her money back.', `The shop cancelled both sealed invoices, so the ${fmt(total)} CKB never left the network and returned to Efua.`],
    split: ['Release blocked.', 'The two invoices disagree, so SealPay refuses to release either until they match. A second scan finishes a release that stopped halfway.'],
  }[o.stage];
  set(story[0], story[1]);
  const idx = { awaiting_payment: 0, paying: 1, locked: 1, split: 1, settled: 2, refunded: 1 }[o.stage];
  steps.forEach((li, i) => {
    li.className = i < idx ? 'done' : i === idx ? (o.stage === 'settled' ? 'paid' : o.stage === 'refunded' ? 'back' : o.stage === 'awaiting_payment' ? 'done' : 'now') : '';
  });
  if (o.metrics?.lockMs != null) facts.push(`Sealed in <b>${ms(o.metrics.lockMs)}</b>`);
  if (o.metrics?.paidMs != null) facts.push(`released in <b>${ms(o.metrics.paidMs)}</b> after the scan`);
  if (o.stage === 'locked' && o.refundBy) facts.push(`estimated hold deadline <b>${when(o.refundBy)}</b>`);
  if (o.feeNode === 'courier') facts.push('fee route: buyer → shop → courier');
  if (o.routeFees?.fee) facts.push('routing fee quoted: ' + (o.routeFees.fee / 1e8) + ' CKB');
  if (o.invoices?.price) facts.push(`invoice states: ${esc(o.invoices.price)} / ${esc(o.invoices.fee)}`);
  $('#facts').innerHTML = facts.map((f) => `<span>${f}</span>`).join('');
}

// ---------- the buyer ----------
function renderBuyer(o) {
  const box = $('#buyer');
  box.replaceChildren();
  const fresh = !o || finished(o);
  if (o?.stage === 'settled') box.append(el(`<p class="lead">Parcel received. You paid ${fmt(o.price + o.fee)} CKB the moment it reached your hands.</p>`));
  if (o?.stage === 'refunded') box.append(el(`<p class="lead">Order cancelled. Your ${fmt(o.price + o.fee)} CKB is back.</p>`));
  if (fresh) {
    const goods = el('<div class="goods" role="group" aria-label="Choose an item"></div>');
    GOODS.forEach((g, i) => {
      const b = el(`<button class="good" type="button" aria-pressed="${i === pick}"><i style="background:${g.swatch}"></i><span>${esc(g.item)}<small>${g.price} CKB + ${g.fee} CKB delivery</small></span></button>`);
      b.onclick = () => { pick = i; render(); };
      goods.append(b);
    });
    box.append(goods);
    const addr = el(`<label>Deliver to<input value="${esc(address)}" /></label>`);
    addr.querySelector('input').oninput = (e) => (address = e.target.value);
    box.append(addr);
    const b = el(`<button class="act push">Order, pay on delivery</button>`);
    b.onclick = () => placeOrder(b);
    box.append(b);
    return;
  }
  const total = o.price + o.fee;
  if (o.stage === 'awaiting_payment' || o.stage === 'paying') {
    box.append(el(`<p class="lead">${esc(o.item)}</p>`));
    box.append(el(`<p class="big">${fmt(total)}<small>CKB</small></p>`));
    box.append(el(`<p class="note">Your money is sealed in the Fiber Network, not sent to the shop. It is released only when you hand your code to the courier. If the parcel never comes, it returns to you.</p>`));
    const b = el(`<button class="act push">${o.stage === 'paying' ? 'Sealing…' : `Pay ${fmt(total)} CKB`}</button>`);
    b.disabled = o.stage === 'paying';
    b.onclick = () => pay(o.id, b);
    box.append(b);
    return;
  }
  if (canScan(o)) {
    box.append(el(`<p class="big sealed">${fmt(total)}<small>CKB sealed</small></p>`));
    const mine = handover(o);
    if (mine) {
      const code = `sealpay:${o.id}:${mine}`;
      box.append(el(`<p class="note">When Kofi arrives, check the parcel, then show him this code.</p>`));
      box.append(el(`<img class="qr" src="${qrData(code)}" alt="Handover code for ${esc(o.item)}" />`));
      const c = el(`<button class="plain" type="button">Copy the code instead</button>`);
      c.onclick = () => { navigator.clipboard.writeText(code); toast('Handover code copied.'); };
      box.append(c);
    } else box.append(el(`<p class="note">The handover code is on the phone that placed this order.</p>`));
  }
}

// ---------- the shop ----------
function renderShop() {
  const box = $('#shop');
  box.replaceChildren();
  const sum = (st, f) => orders.filter((o) => o.stage === st).reduce((a, o) => a + f(o), 0);
  box.append(el(`<div class="totals">
    <div class="sealed"><span>Sealed, on the road</span><strong>${fmt(sum('locked', (o) => o.price))}</strong></div>
    <div class="paid"><span>Paid out on handover</span><strong>${fmt(sum('settled', (o) => o.price))}</strong></div>
    <div><span>Returned to buyers</span><strong>${fmt(sum('refunded', (o) => o.price))}</strong></div>
  </div>`));
  if (!orders.length) { box.append(el('<p class="note">No orders yet. When Efua orders, her order appears here with its two sealed invoices.</p>')); return; }
  const words = { awaiting_payment: 'Waiting for payment', paying: 'Payment arriving', locked: 'Sealed, on the road', settled: 'Paid on handover', refunded: 'Returned to buyer', split: 'Release blocked' };
  const list = el('<ul class="orders"></ul>');
  for (const o of orders) {
    const li = el(`<li class="${o.id === flashId ? 'flash' : ''}">
      <span class="what">${esc(o.item)}</span>
      <span class="amt">${fmt(o.price)} CKB</span>
      <span class="meta"><span class="state ${o.stage}">${states[o.stage]?.[0] || words[o.stage]}</span> · to ${esc(o.address || o.buyerName)}</span>
      <span class="side"></span></li>`);
    if (canCancel(o)) {
      const b = el('<button class="warn">Refused at the door</button>');
      b.onclick = () => refuse(o.id, b);
      li.querySelector('.side').append(b);
    }
    li.onclick = (e) => { if (e.target.tagName !== 'BUTTON') { focus = o.id; render(); } };
    list.append(li);
  }
  box.append(list);
}

// ---------- the courier ----------
function renderCourier(o) {
  const box = $('#courier');
  box.replaceChildren();
  const earned = orders.filter((x) => x.stage === 'settled').reduce((a, x) => a + x.fee, 0);
  if (o && canScan(o)) {
    box.append(el(`<div class="job"><span class="note">${o.stage === 'locked' ? 'Deliver to' : 'Confirm payment for'}</span><b>${esc(o.address || o.buyerName)}</b><span class="note">${esc(o.item)} · your fee ${fmt(o.fee)} CKB, sealed</span></div>`));
    box.append(el(`<p class="note">Scan the code and wait for both payments before leaving. That one scan pays the shop and you. You carry no cash.</p>`));
    const b = el(`<button class="act go push">Scan the handover code</button>`);
    b.onclick = () => openScanner(o.id);
    box.append(b);
  } else if (o?.stage === 'settled') {
    box.append(el(`<p class="lead">Delivered. Your ${fmt(o.fee)} CKB fee arrived with the scan.</p>`));
  } else {
    box.append(el(`<p class="note">No parcel to deliver yet. A job appears once the buyer's money is sealed, so you never carry an unpaid parcel.</p>`));
  }
  box.append(el(`<p class="note push">Earned so far: <b>${fmt(earned)} CKB</b>. Cash carried: none.</p>`));
}

// ---------- network and log ----------
function renderNetwork(n) {
  const ok = n.ready;
  $('#pip').classList.toggle('on', !!ok);
  const ch = (n.buyer?.channels || []).find((c) => c.peer === n.merchant?.pubkey) || (n.buyer?.channels || [])[0];
  const ready = ch && /ready/i.test(ch.state);
  $('#net-text').textContent = !ok ? 'Fiber route unavailable' : ready ? (n.courier ? 'Fiber testnet · two channels ready' : 'Fiber testnet, channel open') : ch ? 'Fiber testnet, channel opening' : 'Fiber testnet, no channel yet';
  $('#chan').textContent = ch
    ? `Channel: buyer ${fmt(ch.local)} CKB, shop ${fmt(ch.remote)} CKB${ch.offeredLocked ? `, ${fmt(ch.offeredLocked)} CKB sealed in flight` : ''}${ready ? '' : ` (${ch.state})`}`
    : 'Channel between buyer and shop: not open yet';
}
const whoName = { buyer: 'Efua', merchant: 'Shop', courier: 'Kofi' };
function renderFeed(ev) {
  $('#feed').innerHTML = ev.length
    ? ev.slice().reverse().map((e) => `<li><time>${new Date(e.t).toLocaleTimeString('en-GB')}</time><span class="who">${whoName[e.who] || esc(e.who)}</span><span>${esc(e.text)}</span></li>`).join('')
    : '<li class="empty">Nothing yet. Every Fiber call appears here as it happens.</li>';
}

let flashId = null;
let lastStages = {};
function render() {
  const o = orders.find((x) => x.id === focus) || null;
  renderStory(o);
  renderBuyer(o);
  renderShop();
  renderCourier(o);
  flashId = null;
}
async function refresh() {
  try {
    const [list, net, ev] = await Promise.all([api('/api/orders'), api('/api/network'), api('/api/events')]);
    orders = list; orders.forEach(handover);
    for (const x of orders) {
      if (lastStages[x.id] && lastStages[x.id] !== x.stage) { flashId = x.id; focus = x.id; }
      lastStages[x.id] = x.stage;
    }
    if (!focus && orders[0]) focus = orders[0].id;
    if (document.activeElement?.closest('#buyer input')) { renderNetwork(net); renderFeed(ev); return; } // do not steal typing focus
    render();
    renderNetwork(net);
    renderFeed(ev);
  } catch (e) { console.warn(e); }
}
refresh();
setInterval(refresh, 2000);
