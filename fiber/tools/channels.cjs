'use strict';
const ports = {buyer: 8227, merchant: 8237, courier: 8247};
async function call(url, method, ...params) {
  const r = await fetch(url, {
    method: 'POST', headers: {'content-type':'application/json'},
    body: JSON.stringify({id:1,jsonrpc:'2.0',method,params}),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw Error(method + ' HTTP ' + r.status);
  const body = await r.json();
  if (body.error) throw Error(method + ': ' + body.error.message);
  return body.result;
}
function node(role, method, params = {}) {
  if (!Object.hasOwn(ports,role)) throw Error('Unknown role');
  return call('http://127.0.0.1:' + ports[role],method,params);
}
async function main([action,...args]) {
  if (action === 'balance') {
    for (const role of args.length ? args : ['buyer','merchant']) {
      const info = await node(role,'node_info');
      const result = await call(process.env.CKB_RPC || 'https://testnet.ckbapp.dev',
        'get_cells_capacity',{script:info.default_funding_lock_script,script_type:'lock'});
      console.log(role, Number(BigInt(result.capacity))/1e8, 'CKB');
    }
    return;
  }
  if (action === 'status') {
    for (const role of args.length ? args : ['buyer','merchant']) {
      const {channels} = await node(role,'list_channels');
      console.log(role, channels.map(c => c.state.state_name || c.state));
    }
    return;
  }
  const [amount,to] = args;
  const peer = process.env.PEER_ID;
  if (action !== 'open' || !['merchant','courier'].includes(to) ||
      !/^[1-9][0-9]{0,8}$/.test(amount) || !/^[A-Za-z0-9]{32,100}$/.test(peer || ''))
    throw Error('Expected a whole CKB amount, merchant or courier, and a valid PEER_ID.');
  const from = to === 'merchant' ? 'buyer' : 'merchant';
  const {pubkey} = await node(to,'node_info');
  const {channels} = await node(from,'list_channels');
  if (channels.some(c => c.pubkey === pubkey)) throw Error('Channel already exists or is pending. Check status first.');
  const address = '/ip4/127.0.0.1/tcp/' + (ports[to]+1) + '/p2p/' + peer;
  await node(from,'connect_peer',{address});
  await new Promise(resolve=>setTimeout(resolve,3000));
  const funding_amount = '0x' + (BigInt(amount)*100000000n).toString(16);
  console.log(await node(from,'open_channel',{pubkey,funding_amount,public:true}));
}
main(process.argv.slice(2)).catch(e=>{console.error(e.message); process.exitCode=1;});
