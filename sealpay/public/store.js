import { remember, handover, finished, canScan, canCancel, qrData, states, releaseMessage } from '/handover.js';
// Osu Market: a normal shop whose only payment method is SealPay.
// Checkout creates a 32-byte secret in this browser, sends only its two hashes to the shop,
// pays both hold invoices over Fiber, and keeps the secret here as the handover code.
import { blake2b } from '/vendor/noble/blake2b.js';
import { sha256 } from '/vendor/noble/sha256.js';
import { PRODUCTS, DEPTS, NAV, DELIVERY_FEE, BRANDS, bySlug, art } from '/catalog.js';

const $ = (s, r = document) => r.querySelector(s);
const view = $('#view');
const fmt = (n) => (Math.round(n * 100) / 100).toLocaleString('en');
const ckb = (n) => `${fmt(n)} CKB`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ms = (n) => (n == null ? '' : n < 1000 ? `${n} ms` : `${(n / 1000).toFixed(1)} s`);
const clock = (t) => new Date(t).toLocaleTimeString('en-GB');
const day = (t) => new Date(t).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const short = (h) => (h ? `${h.slice(0, 10)}…${h.slice(-6)}` : '');
const toHex = (u8) => '0x' + Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
const PERSONAL = new TextEncoder().encode('ckb-default-hash');

// ---------- small helpers ----------
function toast(msg, err, linkHref, linkText) {
  const t = $('#toast');
  t.innerHTML = esc(msg) + (linkHref ? ` <a href="${linkHref}">${esc(linkText)}</a>` : '');
  t.className = 'toast show' + (err ? ' err' : '');
  clearTimeout(t._h);
  t._h = setTimeout(() => (t.className = 'toast'), 5000);
}
async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}

// The buyer's handover secrets stay in this browser. Shared with the how-it-works view.
const MY_ORDERS = 'osu-orders';
const myOrders = () => JSON.parse(localStorage.getItem(MY_ORDERS) || '[]');

// ---------- cart ----------
const CART_KEY = 'osu-cart';
const cart = () => JSON.parse(localStorage.getItem(CART_KEY) || '[]');
const saveCart = (c) => { localStorage.setItem(CART_KEY, JSON.stringify(c)); paintCartCount(); };
const lineName = (l) => bySlug(l.slug).name + (l.size ? `, size ${l.size}` : '');
function cartLines() {
  return cart().filter((l) => bySlug(l.slug)).map((l) => ({ ...l, p: bySlug(l.slug), total: bySlug(l.slug).price * l.qty }));
}
const subtotal = () => cartLines().reduce((a, l) => a + l.total, 0);
function addToCart(slug, size) {
  const c = cart();
  const hit = c.find((l) => l.slug === slug && l.size === size);
  if (hit) hit.qty += 1; else c.push({ slug, size, qty: 1 });
  saveCart(c);
}
function paintCartCount() { $('#cart-n').textContent = cart().reduce((a, l) => a + l.qty, 0); }

// ---------- router ----------
let poll = null, generation = 0;
function go(href) { history.pushState(null, '', href); route(); }
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href]');
  if (!a || a.target || e.metaKey || e.ctrlKey || e.shiftKey) return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin || url.pathname.startsWith('/how-it-works') || url.pathname.startsWith('/api')) return;
  e.preventDefault();
  go(url.pathname + url.search);
});
addEventListener('popstate', route);

function route() {
  generation++;
  clearInterval(poll); poll = null;
  closeScanner();
  const { pathname: p, searchParams: q } = new URL(location.href);
  let m;
  if (p === '/') home();
  else if (p === '/shop') shop(q.get('dept'), q.get('sort'), q.get('for'));
  else if ((m = p.match(/^\/p\/([\w-]+)$/))) product(m[1]);
  else if (p === '/cart') cartPage();
  else if (p === '/checkout') checkout();
  else if ((m = p.match(/^\/order\/([\w-]+)$/))) orderPage(m[1]);
  else if (p === '/courier') courier();
  else if (p === '/admin') admin();
  else view.innerHTML = '<div class="empty"><h1>Page not found</h1><a class="btn" href="/shop">Back to the shop</a></div>';
  const here = p === '/shop' ? p + (q.get('for') ? `?for=${q.get('for')}` : q.get('dept') ? `?dept=${q.get('dept')}` : '') : null;
  document.querySelectorAll('#cats a').forEach((a) => (a.getAttribute('href') === here ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  scrollTo(0, 0);
  view.focus({ preventScroll: true });
}

$('#cats').innerHTML = NAV.map((n) => `<a href="${n.href}">${n.label}</a>`).join('');

// ---------- catalogue pages ----------
const card = (p) => `<a class="card" href="/p/${p.slug}"><div class="art">${art(p)}</div><span class="maker">${esc(p.maker)}</span><span class="name">${esc(p.name)}</span>${p.colour ? `<span class="maker">${esc(p.colour)}</span>` : ''}<span class="price">${ckb(p.price)}</span></a>`;

function home() {
  document.title = 'Osu Market: pay when it is in your hands';
  const hero = PRODUCTS.find((p) => p.dept === 'jackets') || PRODUCTS[0];
  view.innerHTML = `
  <section class="hero">
    <div>
      <h1>Pay when it is in your hands.</h1>
      <p>${PRODUCTS.length} pieces from ${BRANDS.length} independent brands, Taylor Stitch, Ganni and Allbirds among them, at demo prices. You pay at checkout with SealPay, but the money stays sealed in the Fiber Network. It reaches the shop and the courier only when your parcel reaches you.</p>
      <a class="btn" href="/shop">Shop the market</a>
    </div>
    <a class="hero-art" href="/p/${hero.slug}" aria-label="${esc(hero.name)}">${art(hero, false)}</a>
  </section>
  <ol class="steps" aria-label="How paying works">
    <li><b>You pay at checkout</b><span>The money leaves your wallet but nobody can spend it yet.</span></li>
    <li><b>It stays sealed on the way</b><span>Not the shop, not the courier. If delivery fails, check the return status on your order.</span></li>
    <li><b>Released at your door</b><span>The courier scans your code. The shop and the courier are paid after confirmation.</span></li>
  </ol>
  <div class="section-head"><h2>New at the market</h2><a href="/shop">See everything</a></div>
  <div class="grid">${PRODUCTS.slice(0, 8).map(card).join('')}</div>
  <div class="section-head" style="margin-top:56px"><h2>Shop by department</h2></div>
  <section class="depts" aria-label="Departments">${DEPTS.map((d) => { const p = PRODUCTS.find((x) => x.dept === d.id); const n = PRODUCTS.filter((x) => x.dept === d.id).length; return `<a class="dept" href="/shop?dept=${d.id}"><div class="art">${art(p, false)}</div><b>${d.name}</b><span class="soft small">${n} pieces</span></a>`; }).join('')}</section>`;
}

function shop(dept, sort, who) {
  const d = DEPTS.find((x) => x.id === dept);
  const people = ['women', 'men'].includes(who) ? who : null;
  const title = d ? d.name : people ? people[0].toUpperCase() + people.slice(1) : 'Everything';
  document.title = `${title} | Osu Market`;
  let list = PRODUCTS.filter((p) => (!d || p.dept === d.id) && (!people || p.people.includes(people)));
  if (sort === 'low') list = [...list].sort((a, b) => a.price - b.price);
  if (sort === 'high') list = [...list].sort((a, b) => b.price - a.price);
  const qs = (x) => `/shop?${new URLSearchParams({ ...(people ? { for: people } : {}), ...(x ? { dept: x } : {}), ...(sort ? { sort } : {}) })}`;
  view.innerHTML = `
  <div class="page-title"><h1>${title}</h1><span class="soft">${list.length} pieces</span></div>
  <div class="filters">
    <a class="pill" href="${qs(null)}" ${!d ? 'aria-current="page"' : ''}>All</a>
    ${DEPTS.map((x) => `<a class="pill" href="${qs(x.id)}" ${d?.id === x.id ? 'aria-current="page"' : ''}>${x.name}</a>`).join('')}
    <select aria-label="Sort" id="sort"><option value="">Featured</option><option value="low">Price, low to high</option><option value="high">Price, high to low</option></select>
  </div>
  <div class="grid">${list.map(card).join('')}</div>`;
  $('#sort').value = sort || '';
  $('#sort').onchange = (e) => go(`/shop?${new URLSearchParams({ ...(people ? { for: people } : {}), ...(d ? { dept: d.id } : {}), ...(e.target.value ? { sort: e.target.value } : {}) })}`);
}

function product(slug) {
  const p = bySlug(slug);
  if (!p) { view.innerHTML = '<div class="empty"><h1>That piece is gone</h1><a class="btn" href="/shop">Back to the shop</a></div>'; return; }
  document.title = `${p.name} | Osu Market`;
  const dept = DEPTS.find((d) => d.id === p.dept);
  let size = null;
  const more = PRODUCTS.filter((x) => x.slug !== p.slug && x.dept === p.dept).concat(PRODUCTS.filter((x) => x.dept !== p.dept)).slice(0, 4);
  view.innerHTML = `
  <nav class="crumbs"><a href="/shop">Shop</a> / <a href="/shop?dept=${dept.id}">${dept.name}</a></nav>
  <div class="product">
    <div class="gallery">${p.img.map((_, i) => `<div class="art">${art(p, i === 0, i)}</div>`).join('')}</div>
    <div class="buy">
      <span class="maker">${esc(p.maker)}</span>
      <h1>${esc(p.name)}</h1>
      <span class="price">${ckb(p.price)}</span>
      ${p.sizes ? `<div><p class="small soft" style="margin-bottom:8px">Size</p><div class="variants" role="group" aria-label="Size">${p.sizes.map((s) => `<button type="button" class="pill" aria-pressed="false" data-s="${esc(s.size)}" ${s.stock ? '' : 'disabled title="Sold out"'}>${esc(s.size)}</button>`).join('')}</div></div>` : ''}
      <button class="btn wide" id="add">Add to cart</button>
      <div class="promise">
        <b>Pay on delivery with SealPay</b>
        <p>You pay at checkout, but the money is sealed in the Fiber Network until the courier scans your code at the door. The order page shows the estimated hold deadline.</p>
      </div>
      <p>${esc(p.about)} <span class="soft">Demo price. ${esc(p.maker)} sells the real one for $${p.realPrice.toFixed(2)}: <a href="${esc(p.url)}" target="_blank" rel="noopener">see it there</a>.</span></p>
      <ul class="facts-list">
        <li><span>Brand</span><span>${esc(p.maker)}</span></li>
        <li><span>Delivery</span><span>${ckb(DELIVERY_FEE)}, paid to the courier on handover</span></li>
        <li><span>Ships from</span><span>Osu, Accra (in this demo nothing ships)</span></li>
      </ul>
    </div>
  </div>
  <section class="more"><div class="section-head"><h2>More from the market</h2></div><div class="grid">${more.map(card).join('')}</div></section>`;
  view.querySelectorAll('.variants .pill').forEach((b) => (b.onclick = () => {
    size = b.dataset.s;
    view.querySelectorAll('.variants .pill').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  }));
  $('#add').onclick = () => {
    if (p.sizes && !size) return toast('Choose a size first.', true);
    addToCart(p.slug, size);
    toast(`${p.name} is in your cart.`, false, '/cart', 'View cart');
  };
}

// ---------- cart and checkout ----------
function summary(sub) {
  return `<div class="sum"><div><span>Items</span><span>${ckb(sub)}</span></div><div><span>Delivery by courier</span><span>${ckb(DELIVERY_FEE)}</span></div><div class="total"><span>Total</span><span>${ckb(sub + DELIVERY_FEE)}</span></div></div>`;
}
function cartPage() {
  document.title = 'Your cart | Osu Market';
  const lines = cartLines();
  if (!lines.length) {
    view.innerHTML = `<div class="empty"><h1>Your cart is empty</h1><p class="soft">Everything you add is paid on delivery, with SealPay.</p><a class="btn" href="/shop">Start shopping</a>${myOrders().length ? `<a href="/order/${myOrders()[0]}">See your last order</a>` : ''}</div>`;
    return;
  }
  view.innerHTML = `
  <div class="page-title"><h1>Your cart</h1></div>
  <div class="two">
    <ul class="lines">${lines.map((l, i) => `
      <li class="line">
        <a class="art" href="/p/${l.slug}">${art(l.p, false)}</a>
        <div><a class="name" href="/p/${l.slug}" style="text-decoration:none">${esc(l.p.name)}</a><div class="soft small">${esc(l.p.maker)}${l.size ? ` · size ${esc(l.size)}` : ''}</div>
          <div class="qty"><button aria-label="One fewer" data-i="${i}" data-d="-1">−</button><span>${l.qty}</span><button aria-label="One more" data-i="${i}" data-d="1">+</button></div></div>
        <div class="end"><b>${ckb(l.total)}</b><button class="link" data-rm="${i}">Remove</button></div>
      </li>`).join('')}</ul>
    <aside class="panel">
      <h2>Order summary</h2>
      ${summary(subtotal())}
      <a class="btn wide" href="/checkout">Checkout</a>
      <p class="small soft">You pay with SealPay at checkout. The money stays sealed until the parcel is in your hands.</p>
    </aside>
  </div>`;
  view.querySelectorAll('.qty button').forEach((b) => (b.onclick = () => {
    const c = cart(); const l = c[+b.dataset.i]; l.qty += +b.dataset.d;
    saveCart(l.qty > 0 ? c : c.filter((_, i) => i !== +b.dataset.i)); cartPage();
  }));
  view.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { saveCart(cart().filter((_, i) => i !== +b.dataset.rm)); cartPage(); }));
}

const buyer = { name: 'Efua Mensah', address: '14 Oxford Street, Osu, Accra', note: '' };
async function checkout() {
  document.title = 'Checkout | Osu Market';
  const lines = cartLines();
  if (!lines.length) return go('/cart');
  const sub = subtotal(), total = sub + DELIVERY_FEE;
  view.innerHTML = `
  <div class="page-title"><h1>Checkout</h1></div>
  <div class="two">
    <form class="fields" id="co" novalidate>
      <h2 class="step">Delivery</h2><p>Testnet demo. Use fictional details only.</p>
      <label>Full name<input name="name" autocomplete="name" required value="${esc(buyer.name)}"></label>
      <label>Delivery address<input name="address" autocomplete="street-address" required value="${esc(buyer.address)}"></label>
      <label>Note for the courier (optional)<textarea name="note" placeholder="Demo only · use fictional details">${esc(buyer.note)}</textarea></label>
      <h2 class="step">Payment</h2>
      <div class="paymethod">
        <div class="head">Pay on delivery with SealPay <span>Fiber Network</span></div>
        <ol>
          <li>${ckb(total)} leaves your Fiber wallet now and is sealed. Osu Market cannot touch it yet.</li>
          <li>When the parcel arrives, check it, then show the courier your handover code.</li>
          <li>The scan requests ${ckb(sub)} to the shop and ${ckb(DELIVERY_FEE)} for delivery. Wait for both confirmations.</li>
          <li>Delivery window <span id="window-hours">pending</span>. Check the order for return status.</li>
        </ol>
        <p class="wallet" id="wallet">Checking your Fiber wallet…</p>
      </div>
    </form>
    <aside class="panel">
      <h2>Your order</h2>
      <ul class="lines">${lines.map((l) => `<li class="line" style="grid-template-columns:56px minmax(0,1fr) auto"><div class="art">${art(l.p, false)}</div><div><b>${esc(l.p.name)}</b><div class="soft small">${l.qty} × ${ckb(l.p.price)}${l.size ? ` · size ${esc(l.size)}` : ''}</div></div><span>${ckb(l.total)}</span></li>`).join('')}</ul>
      ${summary(sub)}
      <button class="btn seal wide" id="place" form="co">Seal ${ckb(total)} and place order</button>
      <ol class="progress" id="progress" hidden></ol>
    </aside>
  </div>`;
  api('/api/network').then((n) => {
    if ($('#window-hours')) $('#window-hours').textContent = n.windowHours + ' hours';
    const ch = (n.buyer?.channels || []).find((c) => /ready/i.test(c.state));
    $('#wallet') && ($('#wallet').textContent = n.ready && ch
      ? `From Fiber wallet ${n.buyer.name || 'sealpay-buyer'}: ${ckb(ch.local)} in the buyer channel.${n.courier ? " Fiber routing fees apply in addition to the order total." : ""}`
      : 'The configured Fiber route is not ready.');
  }).catch(() => {});
  $('#co').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    Object.assign(buyer, { name: f.get('name').trim(), address: f.get('address').trim(), note: f.get('note').trim() });
    if (!buyer.name || !buyer.address) return toast('Add your name and a delivery address.', true);
    await placeOrder(lines, sub);
  };
}

async function placeOrder(lines, sub) {
  const btn = $('#place'), list = $('#progress');
  btn.disabled = true; list.hidden = false;
  const steps = ['Creating your handover code on this device', 'Osu Market issues two sealed invoices', `Sealing ${ckb(sub + DELIVERY_FEE)} over Fiber`];
  list.innerHTML = steps.map((s) => `<li>${s}</li>`).join('');
  const mark = (i, cls) => { list.children[i].className = cls; };
  let id = null, at = 0;
  try {
    mark(0, 'now');
    const secret = crypto.getRandomValues(new Uint8Array(32));
    const priceHash = toHex(blake2b(secret, { dkLen: 32, personalization: PERSONAL })); // ckb_hash
    const feeHash = toHex(sha256(secret));
    mark(0, 'ok'); mark(at = 1, 'now');
    const item = lines.length === 1 ? lineName(lines[0]) : `${lineName(lines[0])} and ${lines.length - 1} more`;
    remember(priceHash, toHex(secret));
    const o = await api('/api/orders', {
      item, price: sub, fee: DELIVERY_FEE, priceHash, feeHash, buyerName: buyer.name,
      address: buyer.address + (buyer.note ? ` (${buyer.note})` : ''),
      items: lines.map((l) => ({ name: lineName(l), qty: l.qty, size: l.size, slug: l.slug })),
    });
    id = o.id;
    if (o.stage !== "awaiting_payment") return go("/order/" + id);
    localStorage.setItem(MY_ORDERS, JSON.stringify([id, ...myOrders()].slice(0, 20)));

    mark(1, 'ok'); mark(at = 2, 'now');
    const paid = await api(`/api/orders/${id}/pay`, {});
    if (paid.stage === "locked") saveCart([]);
    mark(2, 'ok');
    go(`/order/${id}`);
  } catch (e) {
    mark(at, 'bad');
    toast(e.message, true);
    if (id) setTimeout(() => go(`/order/${id}`), 1200); else btn.disabled = false;
  }
}

// ---------- order page: status, handover code, proof ----------
const HEAD = {
  awaiting_payment: ['Waiting for your payment', 'Your order is placed and both invoices are ready. Pay to send the parcel on its way.'],
  paying: ['Sealing your payment…', 'Your CKB is moving through the Fiber channel to the invoice issuers, where it will be held.'],
  locked: ['Paid and sealed. Your parcel is on its way.', 'The money has left your wallet, but nobody can spend it. When Kofi arrives, check the parcel and show him the code below.'],
  settled: ['Delivered. Payment released.', 'The courier scanned your code at the door. The shop and the courier were paid after confirmation.'],
  refunded: ['Cancelled. Your money is back.', 'The delivery was refused, so the shop cancelled both sealed invoices and the payment returned to your wallet.'],
  split: ['Release paused', 'The two sealed invoices disagree, so SealPay refuses to release either. A second scan finishes a release that stopped halfway.'],
};
function trackHtml(o) {
  const at = (st) => o.history?.find((h) => h.stage === st)?.t;
  const sealedAt = o.lockedAt || at('locked');
  const endAt = at('settled') || at('refunded');
  const idx = { awaiting_payment: 0, paying: 1, locked: 1, split: 1, settled: 2, refunded: 2 }[o.stage];
  const cls = (i) => (i < idx ? 'done' : i > idx ? '' : o.stage === 'settled' ? 'paid' : o.stage === 'refunded' ? 'back' : i === 0 ? 'done' : 'now');
  const lbl = ['Order placed', 'Paid and sealed', o.stage === 'refunded' ? 'Refunded' : 'Handed over, paid'];
  const t = [o.createdAt, sealedAt, endAt];
  return `<ol class="track">${lbl.map((l, i) => `<li class="${cls(i)}"><b>${l}</b><small class="soft">${t[i] && (i <= idx) ? clock(t[i]) : ''}</small></li>`).join('')}</ol>`;
}
async function orderPage(id) {
  document.title = `Order ${id} | Osu Market`;
  view.innerHTML = '<div class="order-head"><span class="id">Loading order…</span></div>';
  const epoch = generation;
  const paint = async () => {
    if (epoch !== generation) return;
    let o;
    try { o = await api(`/api/orders/${id}`); if (epoch !== generation) return; }
    catch (e) { if (epoch !== generation) return; view.innerHTML = `<div class="empty"><h1>Order not found</h1><p class="soft">${esc(e.message)}</p><a class="btn" href="/shop">Back to the shop</a></div>`; clearInterval(poll); return; }
    if (document.activeElement?.closest('#view input')) return;
    const total = o.price + o.fee;
    const mine = handover(o);
    const head = states[o.stage] || HEAD[o.stage] || [o.stage, ''];
    const items = o.items || [{ name: o.item, qty: 1, price: o.price }];
    let main = '';
    if (canScan(o)) {
      const label = o.stage === "locked" ? ckb(total) + " sealed" : head[0];
      const code = mine && `sealpay:${o.id}:${mine}`;
      main = code
        ? `<section class="handover"><img class="qr" src="${qrData(code)}" alt="Handover code for order ${esc(o.id)}" /><div><span class="sealed-amt">${label}</span><h2>Your handover code</h2><p>Show this to the courier only after you have checked the parcel. This code is the payment: scanning it releases the money.</p><p class="small">Estimated hold deadline <b>${o.refundBy ? day(o.refundBy) : 'the end of the delivery window'}</b>. Check the proof below for confirmation.</p><p style="margin-top:12px"><button class="link" id="copy">Copy the code instead</button></p></div></section>`
        : `<section class="card-box"><h2>${label}</h2><p class="soft">The handover code lives on the device that placed this order.</p></section>`;
    } else if (o.stage === 'awaiting_payment') {
      main = `<section class="card-box"><h2>${ckb(total)} to pay</h2><p class="soft">Paying seals the money in the Fiber Network. Nobody can spend it until you hand over your code.</p><button class="btn seal" id="pay">Seal ${ckb(total)}</button></section>`;
    }
    if (o.stage === 'split' && canCancel(o)) {
      main = '<section class="card-box"><a class="btn warn" href="/admin">Review and cancel remaining holds</a></section>';
    }
    view.innerHTML = `
    <div class="order-head"><span class="id">Order ${esc(o.id)} · ${day(o.createdAt)}</span><h1>${head[0]}</h1><p>${head[1]}</p></div>
    ${HEAD[o.stage] && o.stage !== "split" ? trackHtml(o) : ""}
    <div class="two">
      <div style="display:grid;gap:18px">${main}
        <section class="card-box"><h2>Deliver to</h2><p>${esc(o.buyerName)}<br><span class="soft">${esc(o.address)}</span></p></section>
      </div>
      <aside class="panel"><h2>Items</h2>
        <ul class="lines">${items.map((l) => { const p = bySlug(l.slug); return `<li class="line" style="grid-template-columns:${p ? '56px ' : ''}minmax(0,1fr) auto">${p ? `<div class="art">${art(p, false)}</div>` : ''}<div><b>${esc(l.name)}</b><div class="soft small">${l.qty} × ${ckb(l.price)}</div></div><span>${ckb(l.qty * l.price)}</span></li>`; }).join('')}</ul>
        ${summaryFor(o)}
      </aside>
    </div>
    ${proofHtml(o, o)}`;
    $('#copy') && ($('#copy').onclick = () => { navigator.clipboard.writeText(`sealpay:${o.id}:${mine}`); toast('Handover code copied.'); });
    $('#pay') && ($('#pay').onclick = async (e) => {
      e.target.disabled = true; e.target.textContent = 'Sealing…';
      try { await api(`/api/orders/${o.id}/pay`, {}); } catch (err) { toast(err.message, true); }
      paint();
    });
    if (finished(o)) { clearInterval(poll); poll = null; return true; }
  };
  if (!await paint() && epoch === generation) poll = setInterval(paint, 2500);
}
const summaryFor = (o) => `<div class="sum"><div><span>Items, to the shop</span><span>${ckb(o.price)}</span></div><div><span>Delivery, to the courier</span><span>${ckb(o.fee)}</span></div><div class="total"><span>Total</span><span>${ckb(o.price + o.fee)}</span></div></div>`;

function proofHtml(o, st) {
  const inv = st?.invoices || o.invoices || {};
  const pay = st?.payments || {};
  const ev = (o.events || []).slice().reverse();
  const who = { buyer: 'You', merchant: 'Shop', courier: 'Courier' };
  return `<section class="proof" id="proof">
    <h2>Proof on the Fiber Network</h2>
    <p>Last verified testnet observations. The fee invoice is issued by the ${o.feeNode} node. Both invoices are locked to hashes of one secret made in your browser: the shop's with <code>ckb_hash</code>, the courier's with <code>sha256</code>. This device generates the QR locally.</p>
    <div class="scroll"><table class="ledger">
      <thead><tr><th>Sealed invoice</th><th>Amount</th><th>Payment hash</th><th>Invoice issuer</th><th>Your node</th></tr></thead>
      <tbody>
        <tr><td>Shop's share <span class="soft small">ckb_hash</span></td><td>${ckb(o.price)}</td><td><code title="${esc(o.priceHash)}">${short(o.priceHash)}</code></td><td><span class="state ${esc(inv.price)}">${esc(inv.price || '…')}</span></td><td><span class="state ${esc(pay.price)}">${esc(pay.price || 'not sent')}</span></td></tr>
        <tr><td>Courier's fee <span class="soft small">sha256</span></td><td>${ckb(o.fee)}</td><td><code title="${esc(o.feeHash)}">${short(o.feeHash)}</code></td><td><span class="state ${esc(inv.fee)}">${esc(inv.fee || '…')}</span></td><td><span class="state ${esc(pay.fee)}">${esc(pay.fee || 'not sent')}</span></td></tr>
      </tbody></table></div>
    <ul class="facts-list">
      ${o.feeNode === 'courier' ? '<li><span>Delivery fee route</span><span>Buyer → Shop → Courier</span></li>' : ''}
      ${o.routeFees?.fee > 0 ? `<li><span>Routing fee ${o.stage === 'settled' ? 'paid' : o.stage === 'refunded' ? 'returned' : 'quoted'}</span><span>${(o.routeFees.fee + (o.routeFees.price || 0)) / 1e8} CKB</span></li>` : ''}
      ${o.metrics?.lockMs != null ? `<li><span>Sealed after paying</span><span>${ms(o.metrics.lockMs)}</span></li>` : ''}
      ${o.metrics?.paidMs != null ? `<li><span>Both released after the scan</span><span>${ms(o.metrics.paidMs)}</span></li>` : ''}
      <li><span>Delivery window on both invoices</span><span>${o.windowHours || 48} hours, check return status after expiry</span></li>
      <li><span>Network</span><span>Fiber testnet (fnn v0.10.1), currency Fibt</span></li>
    </ul>
    ${ev.length ? `<ol class="timeline">${ev.map((e) => `<li><time>${clock(e.t)}</time><span class="who">${who[e.who] || esc(e.who)}</span><span>${esc(e.text)}</span></li>`).join('')}</ol>` : ''}
  </section>`;
}

// ---------- courier app ----------
let scan = { id: null, stream: null, raf: null };
function closeScanner() {
  cancelAnimationFrame(scan.raf);
  scan.stream?.getTracks().forEach((t) => t.stop());
  scan.stream = null;
  $('#scanner')?.remove();
}
async function openScanner(o, done) {
  closeScanner();
  scan.id = o.id;
  const box = document.createElement('div');
  box.className = 'scanner'; box.id = 'scanner';
  box.innerHTML = `<div class="box" role="dialog" aria-label="Scan handover code">
    <b>Scan a handover code</b>
    <video id="cam" playsinline muted></video><canvas id="camcanvas" hidden></canvas>
    <p class="small soft">No camera? Paste the code.</p>
    <div class="row"><input id="manual" placeholder="sealpay:${esc(o.id)}:0x…" aria-label="Handover code" /><button class="btn go" id="manual-go">Release</button></div>
    <button class="link" id="scan-close">Cancel</button></div>`;
  document.body.append(box);
  const release = async (code) => {
    if (!code.trim()) return toast('Scan or paste the handover code first.', true);
    closeScanner();
    const id = o.id || code.trim().match(/^sealpay:(SP-[a-f0-9-]+):/i)?.[1];
    if (!id) return toast('Use the full handover code.', true);
    try { toast(releaseMessage(await api(`/api/orders/${id}/settle`, { secret: code.trim() }))); }
    catch (e) { toast(e.message, true); }
    done();
  };
  $('#manual-go').onclick = () => release($('#manual').value);
  $('#manual').onkeydown = (e) => { if (e.key === 'Enter') release($('#manual').value); };
  $('#scan-close').onclick = closeScanner;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    if (!box.isConnected) { stream.getTracks().forEach(t => t.stop()); return; }
    scan.stream = stream;
    const v = $('#cam'); v.srcObject = scan.stream; await v.play();
    const c = $('#camcanvas'), ctx = c.getContext('2d', { willReadFrequently: true });
    const tick = () => {
      if (!$('#scanner')) return;
      if (v.readyState === v.HAVE_ENOUGH_DATA) {
        c.width = v.videoWidth; c.height = v.videoHeight; ctx.drawImage(v, 0, 0);
        const code = window.jsQR(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
        if (code?.data?.startsWith('sealpay:')) return release(code.data);
      }
      scan.raf = requestAnimationFrame(tick);
    };
    tick();
  } catch { $('#cam') && ($('#cam').hidden = true); $('#manual')?.focus(); }
}
async function courier() {
  document.title = 'Courier | Osu Market';
  const epoch = generation;
  const paint = async () => {
    if (epoch !== generation) return;
    if ($('#scanner')) return;
    let orders = [];
    try { orders = await api('/api/orders'); } catch (e) { toast(e.message, true); }
    if (epoch !== generation || $('#scanner')) return;
    orders.forEach(handover);
    const jobs = orders.filter((o) => canScan(o));
    const done = orders.filter((o) => o.stage === 'settled');
    const earned = done.reduce((a, o) => a + o.fee, 0);
    view.innerHTML = `<div class="phone-app">
      <div class="app-head"><div><span class="soft small">Osu Market courier</span><h1>Kofi</h1></div><span class="soft small">Cash carried: none</span></div>
      <div class="earn"><div><span>Earned on handover</span><br><strong>${ckb(earned)}</strong></div><span>${done.length} delivered</span></div>
      <button class="btn wide" id="other-scan">Scan a code from another device</button>
      <h2 class="step">Ready to deliver (${jobs.filter(o => o.stage === 'locked').length})</h2>
      ${jobs.length ? jobs.map((o) => `<article class="job"><b>${o.stage === "locked" ? "Ready" : "Payment recovery · rescan only"}</b><span class="meta">${esc(o.id)} · for ${esc(o.buyerName)}</span><span class="addr">${esc(o.address)}</span><span class="meta">${esc(o.item)} · your fee ${ckb(o.fee)}, sealed with the payment</span><button class="btn go wide" data-scan="${o.id}">Scan handover code</button></article>`).join('')
        : '<p class="soft">No parcels right now. A job appears here once the buyer\'s payment is sealed, so you never carry an unpaid parcel.</p>'}
      ${done.length ? `<h2 class="step">Delivered</h2>${done.slice(0, 6).map((o) => `<article class="job done"><span class="meta">${esc(o.id)} · ${esc(o.buyerName)}</span><span>${esc(o.address)}</span><span class="state Paid">${ckb(o.fee)} received</span></article>`).join('')}` : ''}
    </div>`;
    $('#other-scan').onclick = () => openScanner({ id: '' }, paint);
    view.querySelectorAll('[data-scan]').forEach((b) => (b.onclick = () => openScanner(jobs.find((o) => o.id === b.dataset.scan), paint)));
  };
  await paint();
  if (epoch === generation) poll = setInterval(paint, 3000);
}

// ---------- shop dashboard ----------
async function admin() {
  document.title = 'Shop dashboard | Osu Market';
  const words = { awaiting_payment: 'Waiting for payment', paying: 'Payment arriving', locked: 'Sealed, on the road', settled: 'Paid on handover', refunded: 'Returned to buyer', split: 'Release blocked' };
  const epoch = generation;
  const paint = async () => {
    if (epoch !== generation) return;
    let orders = [], net = {};
    try { [orders, net] = await Promise.all([api('/api/orders'), api('/api/network')]); } catch (e) { toast(e.message, true); }
    if (epoch !== generation) return;
    orders.forEach(handover);
    const sum = (st, f) => orders.filter((o) => o.stage === st).reduce((a, o) => a + f(o), 0);
    const ch = net.merchant?.channels?.find(c => c.peer === net.buyer?.pubkey);
    view.innerHTML = `
    <div class="page-title"><h1>Shop dashboard</h1><span class="soft">Osu Market</span></div>
    <p class="soft small" style="margin-bottom:12px">${ch ? `Fiber channel ${esc(ch.state)}: shop side ${ckb(ch.local)}, buyer side ${ckb(ch.remote)}${ch.receivedLocked ? `, ${ckb(ch.receivedLocked)} held in flight` : ''}` : 'Shop node not reachable'}</p>
    <div class="totals">
      <div class="s"><span>Sealed, on the road</span><strong>${ckb(sum('locked', (o) => o.price))}</strong></div>
      <div class="p"><span>Paid out on handover</span><strong>${ckb(sum('settled', (o) => o.price))}</strong></div>
      <div><span>Returned to buyers</span><strong>${ckb(sum('refunded', (o) => o.price))}</strong></div>
      <div><span>Cash handled</span><strong>0</strong></div>
    </div>
    ${orders.length ? `<div class="scroll"><table class="ledger">
      <thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>To shop</th><th>To courier</th><th>Status</th><th></th></tr></thead>
      <tbody>${orders.map((o) => `<tr><td><a href="/order/${o.id}">${esc(o.id)}</a></td><td>${esc(o.buyerName)}<div class="soft small">${esc(o.address)}</div></td><td>${esc(o.item)}</td><td>${ckb(o.price)}</td><td>${ckb(o.fee)}</td><td><span class="state ${o.stage}">${states[o.stage]?.[0] || words[o.stage] || o.stage}</span></td><td>${canCancel(o) ? `<button class="btn warn" data-refuse="${o.id}">${o.stage === 'locked' ? 'Refused at door' : 'Cancel order'}</button>` : ''}</td></tr>`).join('')}</tbody>
    </table></div>` : '<p class="soft">No orders yet.</p>'}`;
    view.querySelectorAll('[data-refuse]').forEach((b) => (b.onclick = async () => {
      b.disabled = true; b.textContent = 'Returning…';
      try { const result = await api(`/api/orders/${b.dataset.refuse}/cancel`, {}); toast(states[result.stage]?.[0] || 'Checking return'); }
      catch (e) { toast(e.message, true); }
      paint();
    }));
  };
  await paint();
  if (epoch === generation) poll = setInterval(paint, 3000);
}

// ---------- network pip ----------
async function pip() {
  try {
    const n = await api('/api/network');
    const ok = n.ready;
    $('#pip').classList.toggle('on', !!ok);
  } catch { $('#pip').classList.remove('on'); }
}

paintCartCount();
route();
pip();
setInterval(pip, 15000);
