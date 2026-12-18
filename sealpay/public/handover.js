// Keep one entry per hash. A second tab cannot overwrite another order's code.
export function remember(hash, secret) {
  localStorage.setItem('sp:' + hash, secret);
}
export function handover(o) {
  const key = 'sp:' + o.priceHash;
  if (finished(o)) {
    localStorage.removeItem(key);
    return null;
  }
  return localStorage.getItem(key);
}
export const finished = o => ['cancelled','expired','settled','refunded'].includes(o.stage);
export const canScan = o => ['locked','fee_pending','releasing'].includes(o.stage);
export const canCancel = o => ['locked','split','awaiting_payment'].includes(o.stage) &&
  !o.releaseAt && !o.cancelAt && !Object.values(o.invoices).includes('Paid');
export function qrData(code) {
  const qr = window.qrcode(0, 'M');
  qr.addData(code);
  qr.make();
  return qr.createDataURL(6, 24);
}
export const states = {
  creating: ['Creating invoices', 'Waiting for both invoice addresses.'],
  cancelled: ['Order closed', 'No payment was sent. You can start a new order.'],
  expired: ['Invoice expired', 'This order expired before payment.'],
  unavailable: ['Waiting for a node', 'Payment status is uncertain. Do not deliver until both holds are verified.'],
  split: ['Delivery blocked', 'The invoices disagree. Check both statuses before cancelling any remaining hold.'],
  releasing: ['Confirming handover', 'Both payments have not yet been verified. Check the invoice states and rescan if needed.'],
  fee_pending: ['Shop paid · fee pending', 'Scan the same code again to complete only the courier fee.'],
  returning: ['Checking the return', 'Waiting for closed invoices and confirmation from the buyer node.'],
  refunded: ['Payment returned', 'Both invoices are closed and the buyer node reports failed payments.'],
  settled: ['Delivery confirmed', 'Both invoices are Paid.'],
};
export function releaseMessage(o) {
  return o.stage === 'settled' ? 'Both invoices paid. Delivery confirmed.' :
    states[o.stage]?.[1] || 'Payment pending. Check before handing over.';
}
