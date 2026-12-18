const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ledger, quote } = require('../orders');
const { createApp } = require('../server');
const { fixture, sample } = require('./fixture.cjs');
const owner = 'demo';

async function setup(t, custom = {}) {
  const f = fixture();
  Object.assign(f.options, custom);
  const { body, secret } = sample();
  const db = ledger(f.options);
  t.after(() => db.close());
  const {id} = await db.create(owner, body);
  const act = action => db.act(id, owner, action, secret);
  return {...f, body, secret, id, db, act, read: () => db.refresh(id,owner)};
}

test('catalogue resolves variant, rejects invalid quantities, sizes, duplicates and oversized carts', () => {
  const item = {slug:'organic-cotton-shop-tee', qty:2, size:'XS', price:1};
  assert.equal(quote({items:[item]}).price,26);
  for (const qty of [0,-1,1.2,11,'2']) assert.throws(() => quote({items:[{...item,qty}]}));
  assert.throws(() => quote({items:[{...item,size:'invalid'}]}));
  assert.throws(() => quote({items:[item,item]}));
  assert.throws(() => quote({items:Array(21).fill(item)}));
});
test('duplicate checkout and payment are idempotent, wrong secrets cannot settle', async t => {
  const {db,id,body,act,calls} = await setup(t);
  assert.equal((await db.create(owner,body)).id,id);
  await assert.rejects(db.create(owner,{...body,price:1}));
  assert.equal((await act('pay')).stage,'locked');
  await act('pay');
  assert.throws(()=>db.act(id,owner,'settle',sample().secret));
  assert.equal(calls.filter(c => c[1]==='settle_invoice').length,0);
  assert.equal((await act('settle')).stage,'settled');
  await act('settle');
  for (const method of ['new_invoice','send_payment','settle_invoice'])
    assert.equal(calls.filter(c => c[1]===method).length,2);
  assert.deepEqual(calls.filter(c => c[1]==='settle_invoice').map(c => c[0]),['merchant','courier']);
});
test('two-node fallback issues both on merchant', async t => {
  const f = await setup(t,{nodes:{merchant:'merchant',buyer:'buyer'}});
  assert.deepEqual(f.calls.map(c => c[0]),['merchant','merchant']);
  await f.act('pay');
  assert.equal((await f.act('settle')).stage,'settled');
});
test('ambiguous second send survives database restart without replay', async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(),'sp-test-'));

  let time = Date.now();
  const f = fixture();
  Object.assign(f.options,{file:path.join(folder,'test.db'),now:()=>time});
  const {body} = sample();
  let db = ledger(f.options);
  const {id} = await db.create(owner,body);
  f.options.fail = (_,m,h) => m==='send_payment' && h===body.feeHash;
  await db.act(id,owner,'pay');
  db.close();
  time += 31000;
  db = ledger(f.options);
  t.after(()=>{ db.close(); fs.rmSync(folder,{recursive:true,force:true}); });
  await db.sweep();
  assert.equal(db.get(id,owner).stage,'split');
  await db.act(id,owner,'pay');
  assert.equal(f.calls.filter(c=>c[1]==='send_payment').length,2);
  assert.equal((await db.act(id,owner,'cancel')).stage,'refunded');
});
test('fee retry never releases the price twice and cancellation cannot race', async t => {
  const f = await setup(t);
  await f.act('pay');
  f.options.fail = (url,m) => url==='courier' && m==='settle_invoice';
  const releasing = f.act('settle');
  assert.throws(()=>f.act('cancel'),/progress/);
  assert.equal((await releasing).stage,'fee_pending');
  await assert.rejects(f.act('cancel'));
  f.options.fail = null;
  assert.equal((await f.act('settle')).stage,'settled');
  assert.equal(f.calls.filter(([url,m])=>url==='merchant' && m==='settle_invoice').length,1);
});
test('delayed settlement is pending without a completion timestamp', async t => {
  const f = await setup(t);
  await f.act('pay');
  f.options.lag = true;
  const result = await f.act('settle');
  assert.equal(result.stage,'releasing');
  assert.equal(result.settledAt,undefined);
  for (const h of Object.keys(f.invoices)) f.invoices[h]='Paid';
  assert.equal((await f.read()).stage,'settled');
});
test('partial cancellation retries only outstanding holds and waits for buyer confirmation', async t => {
  const f = await setup(t);
  await f.act('pay');
  f.options.fail = (u,m)=>u==='courier' && m==='cancel_invoice';
  assert.equal((await f.act('cancel')).stage,'returning');
  f.options.fail = (_,m)=>m==='get_payment';
  assert.equal((await f.act('cancel')).stage,'returning');
  assert.equal(f.calls.filter(([u,m])=>u==='merchant' && m==='cancel_invoice').length,1);
  f.options.fail = null;
  assert.equal((await f.read()).stage,'refunded');
});
test('acknowledged cancellation alone does not prove a refund', async t => {
  const f = await setup(t);
  await f.act('pay');
  f.options.lag = true;
  assert.equal((await f.act('cancel')).stage,'returning');
  assert.equal((await f.read()).stage,'returning');
});
test('expired unpaid invoices do not count as returns', async t => {
  const f = await setup(t);
  for (const h of Object.keys(f.invoices)) f.invoices[h]='Expired';
  assert.equal((await f.read()).stage,'expired');
});
test('unreachable issuer blocks release and restores on reconnection', async t => {
  const f = await setup(t);
  await f.act('pay');
  f.options.fail = u=>u==='courier';
  assert.equal((await f.read()).stage,'unavailable');
  await assert.rejects(f.act('settle'));
  f.options.fail = null;
  assert.equal((await f.read()).stage,'locked');
});
test('creation failure closes the known invoice and never pays', async t => {
  const f = fixture();
  f.options.fail = (u,m)=>u==='courier' && m==='new_invoice';
  const db = ledger(f.options);
  t.after(()=>db.close());
  const {body} = sample();
  const o = await db.create(owner,body);
  assert.equal(o.stage,'cancelled');
  assert.equal(f.invoices[body.priceHash],'Cancelled');
  await assert.rejects(db.act(o.id,owner,'pay'));
});
test('HTTP sessions isolate lists, events and mutations. A valid scan reveals no address', async t => {
  const {options} = fixture();
  const app = createApp(options);
  const server = app.listen(0,'127.0.0.1');
  await require('node:events').once(server,'listening');
  t.after(()=>{server.close(); app.locals.store.close();});
  const request = (route, cookie='', data) => fetch('http://127.0.0.1:'+server.address().port+'/api/'+route,{
    headers: {cookie,'Content-Type':'application/json'}, method:data?'POST':'GET', body:JSON.stringify(data)
  });
  const {body,secret}=sample();
  const created = await request('orders','',body);
  const cookie = created.headers.get('set-cookie').split(';')[0];
  const route = 'orders/'+(await created.json()).id;
  for (const name of ['orders','events']) assert.deepEqual(await (await request(name)).json(),[]);
  for (const name of [route,route+'/status']) assert.equal((await request(name)).status,404);
  for (const action of ['pay','cancel']) assert.equal((await request(route+'/'+action,'',{})).status,404);
  assert.equal((await request(route+'/pay',cookie,{})).status,200);
  options.lag = true;
  assert.equal((await request(route+'/settle','',{secret})).status,202);
  options.lag = false;
  const result = await (await request(route+'/settle','',{secret})).json();
  assert.equal(result.stage,'settled');
  assert.equal(result.address,undefined);
  assert.equal((await request('qr')).status,404);
});

test('wallet budget is shared across sessions and expires after an hour', async t => {
  let now = Date.now();
  const f = await setup(t,{hourlyLimit:14, now:()=>now});
  await f.act('pay');
  const other = await f.db.create('other', sample().body);
  await assert.rejects(f.db.act(other.id,'other','pay'), /limit/);
  now += 3600001;
  assert.equal((await f.db.act(other.id,'other','pay')).stage,'locked');
});

test('concurrent readers coalesce and a scan waits for reconciliation', async t => {
  const f = await setup(t);
  await f.act('pay');
  f.calls.length = 0;
  await Promise.all([f.read(),f.read(),f.read()]);
  assert.equal(f.calls.filter(c=>c[1]==='get_invoice').length,2);
  const [,result] = await Promise.all([f.read(),f.act('settle')]);
  assert.equal(result.stage,'settled');
});

test('missing courier configuration never redirects its invoice to the shop', async t => {
  const f = await setup(t);
  await f.act('pay');
  delete f.options.nodes.courier;
  f.calls.length = 0;
  assert.equal((await f.read()).stage,'unavailable');
  assert(!f.calls.some(([url,method,h])=>url==='merchant' && h===f.body.feeHash));
});
