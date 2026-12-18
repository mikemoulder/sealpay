'use strict';
// Explicit live testnet runs only. No raw RPC responses, preimages or cookies in receipts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { blake2b } = require('@noble/hashes/blake2b');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const chain = '0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606';
const ports = { buyer: 8227, merchant: 8237, courier: 8247 };
const iso = () => new Date().toISOString();
let base = 'http://127.0.0.1:' + Number(process.env.PORT || 3000);
const dir = path.join(__dirname, '../../evidence');
let cookie = '';
async function rpc(role, method, params = {}) {
  const r = await fetch('http://127.0.0.1:' + ports[role], {
    method: 'POST', headers: {'content-type':'application/json'}, signal: AbortSignal.timeout(7000),
    body: JSON.stringify({id:1,jsonrpc:'2.0',method,params:[params]}),
  });
  const body = await r.json();
  if (!r.ok || body.error) throw Error(role + ' ' + method + ' unavailable');
  return body.result;
}
async function api(route, data, expected = [200,202]) {
  const r = await fetch(base + '/api/' + route, {
    method: data ? 'POST':'GET', headers: {'content-type':'application/json',cookie},
    body: JSON.stringify(data), redirect:'error', signal:AbortSignal.timeout(60000),
  });
  cookie ||= r.headers.get('set-cookie')?.split(';')[0] || '';
  const result = await r.json();
  if (!expected.includes(r.status)) throw Error('HTTP ' + r.status + ' on ' + route + ': ' + result.error);
  return result;
}
async function topology(roles) {
  const nodes = {};
  for (const role of roles) {
    const info = await rpc(role,'node_info');
    assert.equal(info.chain_hash,chain);
    nodes[role] = {pubkey:info.pubkey, version:info.version};
  }
  assert.equal(new Set(Object.values(nodes).map(n=>n.pubkey)).size,roles.length);
  return nodes;
}
async function channels(nodes) {
  const result = {};
  for (const [role, peer] of [['buyer','merchant'],['merchant','buyer'],['merchant','courier'],['courier','merchant']]) {
    if (!nodes[peer] || !nodes[role]) continue;
    const matches = (await rpc(role,'list_channels')).channels.filter(c =>
      c.pubkey === nodes[peer].pubkey && c.state.state_name === 'ChannelReady' && !c.funding_udt_type_script);
    assert.equal(matches.length,1,role + ' to ' + peer + ' requires one ready native channel');
    const c = matches[0];
    result[role+'_'+peer] = {
      id:c.channel_id, fundingOutpoint:c.channel_outpoint,
      local:Number(BigInt(c.local_balance)), offered:Number(BigInt(c.offered_tlc_balance)),
      received:Number(BigInt(c.received_tlc_balance)), pending:c.pending_tlcs.filter(t=>!Object.values(t.status).includes('RemoveAckConfirmed')).length,
      activeHashes:c.pending_tlcs.filter(t=>!Object.values(t.status).includes('RemoveAckConfirmed')).map(t=>t.payment_hash),
    };
  }
  return result;
}
async function status(e) {
  const legs = {};
  let revealed;
  for (const leg of ['price','fee']) {
    const issuer = leg === 'price' ? 'merchant':e.feeNode;
    const params = {payment_hash:e[leg+'Hash']};
    const inv = await rpc(issuer,'get_invoice',params);
    const pay = await rpc('buyer','get_payment',params);
    assert.equal(inv.invoice.currency,'Fibt');
    assert.equal(pay.payment_hash,params.payment_hash);
    // Compare in memory. Never pass a preimage to assertion messages or output.
    if (pay.status==='Success') {
      const secret = pay.payment_preimage;
      assert(/^0x[0-9a-f]{64}$/i.test(secret),'Missing payment preimage');
      if (revealed) assert(revealed===secret,'Payment preimages differ');
      revealed=secret;
      const bytes=Buffer.from(secret.slice(2),'hex');
      assert('0x'+crypto.createHash('sha256').update(bytes).digest('hex')===e.feeHash,'Fee hash mismatch');
      assert('0x'+Buffer.from(blake2b(bytes,{dkLen:32,personalization:Buffer.from('ckb-default-hash')})).toString('hex')===e.priceHash,'Price hash mismatch');
    }
    assert.equal(Number(BigInt(inv.invoice.amount)),e[leg]*1e8);
    legs[leg] = {issuer,invoice:inv.status,payment:pay.status,routeFee:Number(BigInt(pay.fee || 0)),
      created:pay.created_at,updated:pay.last_updated_at};
  }
  return legs;
}
async function capture(e, key, inv, pay) {
  for (let i=0;i<40;i++) {
    const legs = await status(e);
    const balances = await channels(e.nodes);
    if (Object.values(legs).every(l=>l.invoice===inv && l.payment===pay) &&
        (key!=='final' || Object.values(balances).every(c=>!c.offered && !c.received && !c.pending))) {
      e[key] = {at:iso(),legs,balances};
      return;
    }
    await sleep(500);
  }
  console.log(await status(e),await channels(e.nodes));
  throw Error('Timed out checking ' + key);
}
function validate(e) {
  assert.equal(e.chain,chain);
  assert(['deliver','refuse'].includes(e.action));
  const keys=['buyer_merchant','merchant_buyer'];
  if (e.nodes.courier) keys.push('merchant_courier','courier_merchant');
  assert.deepEqual(Object.keys(e.before).sort(),keys.sort());
  assert.equal(new Set(Object.values(e.nodes).map(n=>n.pubkey)).size,e.nodes.courier?3:2);
  assert.notEqual(e.priceHash,e.feeHash);
  assert.equal(e.wrongCodeRejected,true);
  const delivered = e.action === 'deliver';
  assert.equal(e.feeNode,e.nodes.courier ? 'courier':'merchant');
  for (const leg of ['price','fee']) {
    const held = e.held.legs[leg], final = e.final.legs[leg];
    assert.equal(held.invoice,'Received');
    assert.equal(held.payment,'Inflight');
    assert.equal(final.invoice,delivered?'Paid':'Cancelled');
    assert.equal(final.payment,delivered?'Success':'Failed');
    assert.equal(final.issuer,leg==='fee'?e.feeNode:'merchant');
  }
  if (e.reopened) {
    assert.deepEqual(e.held.balances,e.reopened.balances);
    assert.deepEqual(e.held.legs,e.reopened.legs);
  }
  const fee = e.final.legs.fee.routeFee;
  const total = (e.price+e.fee)*1e8 + fee;
  const delta = {buyer_merchant:-total,merchant_buyer:total,merchant_courier:-e.fee*1e8,courier_merchant:e.fee*1e8};
  for (const [key,c] of Object.entries(e.before)) {
    const after = e.final.balances[key];
    const held = e.held.balances[key];
    const opposite=key.split('_').reverse().join('_');
    assert.equal(c.id,e.before[opposite].id);
    assert.equal(c.fundingOutpoint,e.before[opposite].fundingOutpoint);
    assert.equal(c.offered+c.received+c.pending,0);
    assert.equal(held.id,c.id);
    assert.equal(held.local,c.local);
    assert.equal(held.offered,e.held.balances[opposite].received);
    assert.equal(held.offered+held.received,key.includes('courier')?e.fee*1e8:
      (e.price+e.fee)*1e8+e.held.legs.fee.routeFee);
    assert.equal(after.fundingOutpoint,c.fundingOutpoint);
    assert.equal(after.id,c.id);
    assert.equal(after.local-c.local,delivered ? delta[key] : 0, key+' balance mismatch');
    assert.equal(after.pending,0);
    assert.equal(after.offered+after.received,0);
    assert.deepEqual([...e.held.balances[key].activeHashes].sort(),
      (key.includes('courier')?[e.feeHash]:[e.priceHash,e.feeHash]).sort());
    assert.equal(e.held.balances[key].pending,key.includes('courier') ? 1:2);
  }
  assert.equal(e.stage,delivered ? 'settled':'refunded');
}
// Exercise a cold reopen of the real app ledger without interrupting the demo.
async function recoveryRun(count) {
  const {createApp} = require('../server');
  const file = path.join(__dirname, '../orders.sqlite.rehearsal-' + crypto.randomUUID());
  const nodes = Object.fromEntries(Object.entries(ports).slice(0,count).map(([role,port]) =>
    [role, 'http://127.0.0.1:' + port]));
  let server, app;
  async function close() {
    if (!server) return;
    await new Promise(resolve=>server.close(resolve));
    app.locals.store.close();
    server=null;
  }
  async function reopen() {
    await close();
    app=createApp({file,nodes});
    await app.locals.store.sweep();
    server=app.listen(0,'127.0.0.1');
    await require('node:events').once(server,'listening');
    base='http://127.0.0.1:'+server.address().port;
  }
  try {
    await reopen();
    await run('deliver',count,reopen);
  } finally { await close(); }
}
async function run(action, count, reopen) {
  const nodes = await topology(Object.keys(ports).slice(0,count));
  const net = await api('network');
  assert(net.ready && Boolean(net.courier)===(count===3), 'Unexpected route');
  for (const role in nodes) assert.equal(nodes[role].pubkey,net[role].pubkey);
  const before = await channels(nodes);
  assert(Object.values(before).every(c=>c.pending===0),'Wait for other transfers');
  const bytes = crypto.randomBytes(32);
  const priceHash = '0x'+Buffer.from(blake2b(bytes,{dkLen:32,personalization:Buffer.from('ckb-default-hash')})).toString('hex');
  const feeHash = '0x'+crypto.createHash('sha256').update(bytes).digest('hex');
  const shop = count===3 && !reopen;
  const cart = shop ? {items:[{slug:'organic-cotton-shop-tee',size:'XS',qty:1}]} : {demo:2};
  const e = {action,chain,nodes,before,priceHash,feeHash,price:shop?13:8,fee:shop?3:2,started:iso()};
  fs.mkdirSync(dir,{recursive:true});
  const o = await api('orders',{...cart,price:e.price,fee:e.fee,priceHash,feeHash,buyerName:'Demo',address:'Testnet only'});
  const route = 'orders/'+o.id;
  e.id=o.id;
  e.feeNode=o.feeNode;
  console.log(o.id,action,o.stage,o.feeNode);
  assert.equal(o.stage,'awaiting_payment');
  assert.equal(o.feeNode,count===3?'courier':'merchant');
  let releaseStarted = false;
  try {
    let current = await api(route+'/pay',{});
    for (let i=0; i<30 && current.stage==='paying';i++) {
      await sleep(500);
      current=await api(route);
    }
    console.log(current.stage,current.invoices,current.payments);
    assert.equal(current.stage,'locked');
    await api(route+'/settle',{secret:'0x'+'00'.repeat(32)},[400]);
    e.wrongCodeRejected=true;
    await capture(e,'held','Received','Inflight');
    if (reopen) {
      await reopen();
      const restored = await api(route);
      assert.equal(restored.stage,'locked');
      assert.equal(restored.priceHash,priceHash);
      assert.equal(restored.feeHash,feeHash);
      await capture(e,'reopened','Received','Inflight');
      assert.deepEqual(e.held.balances,e.reopened.balances);
    }
    releaseStarted = action==='deliver';
    if (releaseStarted) await api(route+'/settle',{secret:'sealpay:'+o.id+':0x'+bytes.toString('hex')});
    else await api(route+'/cancel',{});
    await capture(e,'final',releaseStarted?'Paid':'Cancelled',releaseStarted?'Success':'Failed');
    current=await api(route);
    e.stage=current.stage;
    e.metrics=current.metrics;
    e.signed=await signedInvoices(e);
    const target=path.join(dir,o.id+'.json');
    fs.writeFileSync(target,JSON.stringify(e,null,2)+'\n',{flag:'wx'});
    validate(e);
    console.log('Verified', e.stage,e.metrics,e.final.legs.fee.routeFee,'shannons routing fee');
  } catch (err) {
    if (!releaseStarted) {
      const after=await api(route+'/cancel',{});
      console.log('Cleanup',after.stage,after.invoices,after.payments);
    }
    throw err;
  }
}
async function signedInvoices(e) {
  const signed = {};
  for (const leg of ['price','fee']) {
    const issuer = leg === 'price' ? 'merchant':e.feeNode;
    const inv = await rpc(issuer,'get_invoice',{payment_hash:e[leg+'Hash']});
    assert(['Paid','Cancelled'].includes(inv.status));
    signed[leg] = inv.invoice_address;
  }
  return signed;
}
async function checkInvoices(e) {
  for (const leg of ['price','fee']) {
    const {invoice} = await rpc('buyer','parse_invoice',{invoice:e.signed[leg]});
    const attrs = Object.assign({},...invoice.data.attrs);
    assert(invoice.signature && invoice.currency==='Fibt');
    assert.equal(invoice.data.payment_hash,e[leg+'Hash']);
    assert.equal(attrs.description,'SealPay '+e.id+' '+leg);
    assert.equal(attrs.hash_algorithm,leg==='price'?'ckb_hash':'sha256');
    assert.equal(attrs.payee_public_key,e.nodes[leg==='price'?'merchant':e.feeNode].pubkey);
    assert.equal(Number(BigInt(invoice.amount)),e[leg]*1e8);
  }
}
const checked = new Set();
async function funding(outpoint) {
  if (checked.has(outpoint)) return;
  assert(/^0x[0-9a-f]{72}$/.test(outpoint));
  const hash=outpoint.slice(0,66);
  const index=Buffer.from(outpoint.slice(66),'hex').readUInt32LE();
  const response=await fetch('https://testnet.ckbapp.dev',{
    method:'POST',headers:{'content-type':'application/json'},signal:AbortSignal.timeout(15000),
    body:JSON.stringify({id:1,jsonrpc:'2.0',method:'get_transaction',params:[hash]}),
  });
  const {result}=await response.json();
  assert.equal(result.tx_status.status,'committed');
  assert.equal(result.transaction.hash,hash);
  const output=result.transaction.outputs[index];
  assert.equal(output.lock.code_hash,'0x6c67887fe201ee0c7853f1682c0b77c0e6214044c156c7558269390a8afa6d7c');
  console.log(hash,'committed at block',Number(result.tx_status.block_number),Number(output.capacity)/1e8,'CKB');
  checked.add(outpoint);
}
async function main([cmd,arg]) {
  if (['verify','invoices','funding','offline'].includes(cmd)) {
    const files=fs.readdirSync(dir).filter(f=>/^SP-.*\.json$/.test(f));
    assert(files.length,'No receipts found');
    for (const filename of files) {
      const e=JSON.parse(fs.readFileSync(path.join(dir,filename)));
      validate(e);
      assert.equal(filename,e.id+'.json');
      if (cmd==='offline') { console.log(filename,'internally consistent'); continue; }
      if (cmd==='funding') {
        for (const c of Object.values(e.before)) await funding(c.fundingOutpoint);
        continue;
      }
      await checkInvoices(e);
      if (cmd==='invoices') {
        console.log(filename,'signed invoice fields match');
        continue;
      }
      assert.deepEqual(await topology(Object.keys(e.nodes)),e.nodes);
      assert.deepEqual(await status(e),e.final.legs);
      console.log(filename,'matches live nodes');
    }
    return;
  }
  assert(['deliver','refuse','recover'].includes(cmd) && ['--testnet-2','--testnet-3'].includes(arg),
    'Choose verify or deliver/refuse/recover --testnet-2/--testnet-3');
  if (cmd==='recover') return recoveryRun(Number(arg.at(-1)));
  await run(cmd,Number(arg.at(-1)));
}
main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
