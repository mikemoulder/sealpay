# SealPay testnet receipts

18 December 2026 · CKB Pudge · Fiber v0.10.1 · 21:53–21:57 UTC

**One code, two recipients.** The buyer paid 16.003 testnet CKB. The shop retained 13 CKB for the shirt and earned 0.003 CKB for routing. The courier received 3 CKB on a separate node. The matching refusal ended with zero net change on both channels.

## Five recorded runs

Each link opens a JSON receipt. Times measure when the server first observed both invoices in the requested state, including polling. They are individual runs, not benchmark averages. The driver submitted the handover string through the HTTP API. These runs did not use a camera.

| Test | Order amount | Lock | Both Paid after release request | Result |
|---|---:|---:|---:|---|
| [Three-node shirt delivery](SP-cf66dd42-c578-4949-8cf7-4caca31b8ed6.json) | 13 + 3 | 247 ms | 228 ms | Both Paid / Success |
| [Three-node shirt refusal](SP-a0b1409d-23ef-4b51-a3ae-9b54d0a487c2.json) | 13 + 3 | 245 ms | n/a | Both Cancelled / Failed |
| [Three-node ledger recovery](SP-cbeaaacf-3803-49bf-b494-214fb2b1fcac.json) | 8 + 2 | 239 ms | 221 ms | Both holds survived reopening, then settled |
| [Two-node delivery](SP-df7726cd-9413-4db5-bbfb-8f3e24b51222.json) | 8 + 2 | 240 ms | 222 ms | Merchant received both legs |
| [Two-node refusal](SP-5f220284-1408-434a-bf9e-3279fc4ea14d.json) | 8 + 2 | 251 ms | n/a | Original balances restored |

Amounts above exclude routing. In every run, a wrong code returned HTTP 400 and both holds were then observed intact. The recovery run closed an isolated HTTP server and SQLite connection, rebuilt the app against the same file, ran reconciliation, checked the same hashes and balances, and released both invoices. The Fiber nodes stayed online. The app calls settlement sequentially. A single code does not guarantee atomic settlement.

## Follow the shirt payment

| Local balance in CKB | Before | After | Change |
|---|---:|---:|---:|
| Buyer on buyer–shop | 774.998 | 758.995 | −16.003 |
| Shop on buyer–shop | 125.002 | 141.005 | +16.003 |
| Shop on shop–courier | 98 | 95 | −3 |
| Courier on shop–courier | 2 | 5 | +3 |

In the delivery receipt, compare `held.balances.buyer_merchant.activeHashes` with `held.balances.merchant_courier.activeHashes`. Only the fee hash appears on both channels. The buyer offered 1,600,300,000 shannons, and the shop forwarded 300,000,000. The shop's net change was +13.003 CKB. During refusal the same routing fee was quoted, but the final fee was zero. One CKB equals 100,000,000 shannons.

## What can be verified

**Public chain.** The [buyer–shop funding transaction](https://pudge.explorer.nervos.org/transaction/0x4416136975e54837d088b08c63e80ba8bad6b9fd2f07157d3e218b7a92a71321) committed at block 23,431,275 with 1,100 CKB in output 0. The [shop–courier funding transaction](https://pudge.explorer.nervos.org/transaction/0x3dc45160dddaf0dad451ce3517c74fffffe9461c821010f067c34ecb67e4ab3d) committed at block 23,431,813 with 300 CKB in output 0. Funding capacities include reserves. Individual Fiber payments happen off-chain and have no separate explorer transaction.

**Signed invoices.** Each receipt includes both encoded invoices. A separate fnn instance can parse them and check the payment hashes, identities, amounts, algorithms and order descriptions. A signed invoice establishes the payment request. It does not prove payment completion.

**Original node observations.** Historical balance snapshots and timings are recorded observations. Only the original nodes can recheck the private invoice and payment records. On successful payments, the verifier checks that both preimages match and recomputes the two hashes in memory. Receipts omit preimages, cookies, QR codes and customer details. No public record independently establishes the entire history.

From the repository root after installing dependencies in sealpay, run the following read-only checks.

```bash
node sealpay/tools/testnet.cjs offline   # consistency of recorded snapshots
node sealpay/tools/testnet.cjs funding   # public CKB testnet RPC, no local nodes
node sealpay/tools/testnet.cjs invoices  # fnn parse_invoice on localhost:8227
node sealpay/tools/testnet.cjs verify    # original nodes on 8227, 8237, 8247
```

## Reproduce on a separate testnet setup

These commands **initiate real testnet transfers** and write new receipts. Use the testnet setup in the [main README](../README.md), one ready native channel per pair, no unrelated transfers on those channels and the default ports. Run from the repository root. The recovery command starts its own loopback app and retains a private rehearsal database under sealpay. Delivery and refusal use the running web server.

```bash
node sealpay/tools/testnet.cjs refuse --testnet-3
node sealpay/tools/testnet.cjs deliver --testnet-3
node sealpay/tools/testnet.cjs recover --testnet-3
```

The three-node storefront order is 16 CKB plus any routing fee. Recovery uses a 10 CKB walkthrough order plus routing. With the two-node server, use `--testnet-2` for the 10 CKB walkthrough order. The verifier expects the original node identities for each receipt. Keep separate installations' records in separate directories.
