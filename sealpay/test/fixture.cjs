const { blake2b } = require('@noble/hashes/blake2b');
const crypto = require('node:crypto');
function sample() {
  const b = crypto.randomBytes(32);
  const secret = '0x' + b.toString('hex');
  const priceHash = '0x' + Buffer.from(blake2b(b, { dkLen: 32, personalization: Buffer.from('ckb-default-hash') })).toString('hex');
  const feeHash = '0x' + crypto.createHash('sha256').update(b).digest('hex');
  return { secret, body: { demo: 0, price: 12, fee: 2, priceHash, feeHash, buyerName: 'Demo', address: 'Test' } };
}
function fixture() {
  const invoices = {}, payments = {}, calls = [];
  const nodes = { buyer: 'buyer', merchant: 'merchant', courier: 'courier' };
  const options = { file: ':memory:', nodes, hours: 48, waitMs: 0, rpc: async (url, method, p) => {
    const h = p.payment_hash || p.invoice;
    calls.push([url, method, h]);
    if (options.fail?.(url, method, h)) throw Error('Offline');
    switch (method) {
      case 'node_info': return { pubkey: url, peers_count: '0x1', node_name: url };
      case 'list_channels': return {channels: [{pubkey: url === 'buyer' ? 'merchant' : 'courier', state: 'ChannelReady', local_balance: '0x174876e800'}]};
      case 'new_invoice': invoices[h] = 'Open'; return {invoice_address: h};
      case 'get_invoice': return {status: invoices[h]};
      case 'get_payment': return {status: payments[h]};
      case 'send_payment': invoices[h] = 'Received'; payments[h] = 'Inflight'; break;
      case 'settle_invoice': if (!options.lag) { invoices[h] = 'Paid'; payments[h] = 'Success'; } break;
      case 'cancel_invoice': if (!options.lag) { invoices[h] = 'Cancelled'; payments[h] = 'Failed'; } break;
      default: throw Error(method);
    }
    return {status: payments[h]};
  }};
  return {options, invoices, payments, calls};
}
module.exports = {fixture, sample};
