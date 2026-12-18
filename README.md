# SealPay: cash on delivery, without the cash

**SealPay locks a buyer's payment in the Fiber Network at checkout and releases it the
moment the parcel is handed over. One scan at the door pays the merchant and the courier
at the same time, with no escrow company in the middle.**

Built for the *Show Me the Use Case: Fiber Network Product Hackathon* (Dec 2026).

**Live demo:** https://quarterly-people-wise-conjunction.trycloudflare.com (served from the team's machine through a Cloudflare tunnel, with the two testnet Fiber nodes running behind it, so every payment in the demo is a real Fiber payment).

## Try it in two minutes

The demo is **Osu Market**, an ordinary online shop whose payment method is SealPay. It sells 50 real pieces from 19 independent brands (Taylor Stitch, Ganni, Allbirds, Cotopaxi and others) at demo prices in testnet CKB, with each brand's own photos and a link to the real listing. Nothing ships; product names and photos belong to their brands, and Osu Market is not affiliated with them.

1. **Shop.** Add a piece or two to the cart and check out. The checkout button reads "Seal 47 CKB and place order".
2. **Order page.** The money is now sealed. You see your handover QR code, the date the payment returns to you if nothing arrives, and a **proof table read live from both Fiber nodes**: each invoice `Received` on the shop's node, each payment `Inflight` on yours.
3. **Courier app** (`/courier`, best on a phone). Kofi sees the parcel only once it is paid. He scans the buyer's code (or pastes it) and both invoices settle: the proof table turns `Paid` and `Success`.
4. **Shop dashboard** (`/admin`). Money sealed on the road, paid out, returned. "Refused at door" cancels both invoices and the buyer's payment fails back to them.
5. **`/how-it-works`** shows buyer, shop and courier side by side around one order, for a quick look at all three at once.

## How it uses Fiber

SealPay is built on **Fiber hold invoices**: invoices created with a `payment_hash` but no
preimage.

| Step | Fiber RPC | What happens |
|---|---|---|
| Checkout | (browser) | The buyer's browser creates a 32-byte secret and sends only `ckb_hash(secret)` and `sha256(secret)` |
| Lock | `new_invoice` ×2 on the merchant node | Price invoice uses `hash_algorithm: ckb_hash`; courier-fee invoice uses `hash_algorithm: sha256`. Both are hold invoices tied to the same secret |
| Pay | `send_payment` on the buyer node | The payments arrive as held payments (`Received`): locked, not paid |
| Handover | `settle_invoice` ×2 | The courier scans the buyer's QR code (the secret), and **one secret settles both invoices** |
| Refused | `cancel_invoice` ×2 | The held payments fail and the buyer is refunded |
| Live view | `get_invoice`, `get_payment`, `list_channels` | Status chips and the locked amount on the channel |

Using two hash algorithms gives two different payment hashes from **one** secret. That lets
two separate invoices, one for the merchant and one for the courier, be released together
by a single QR scan.

## Run it

Requirements: Node 20+, and two Fiber nodes (`fnn` v0.10.1) on CKB testnet with a channel
from buyer to merchant.

```bash
# Fiber nodes
fiber/start-node.sh buyer      # RPC 127.0.0.1:8227
fiber/start-node.sh merchant   # RPC 127.0.0.1:8237
fiber/tools/open-channel.sh 1000

# app
cd sealpay && npm install
node server.js                    # http://localhost:3000
```

Pages: `/` shop, `/cart`, `/checkout`, `/order/:id` (handover code and proof), `/courier`, `/admin`, `/how-it-works` (all three roles side by side).

## Tested on CKB testnet (18 Dec 2026)

Two fnn v0.10.1 nodes, one 1,000 CKB channel from buyer to shop.

| Run | What happened on the nodes | Measured |
|---|---|---|
| Order, pay, scan | Both hold invoices went Open, Received, Paid. Channel moved from 886 / 14 to 872 / 28 CKB | sealed 273 ms after paying, both Paid 126 ms after the scan |
| Order, pay, refuse | Both invoices went Received, then Cancelled. 14 CKB was in flight, then back with the buyer | |
| Wrong order's code | Rejected before any `settle_invoice` call | |
| Storefront checkout, 2 lines (sandals + 2 kente stoles) | Invoices of 44 and 3 CKB went Received (buyer side `Inflight`), then Paid (buyer side `Success`) after the courier scan | sealed 273 ms, released 121 ms |
| Storefront order refused from the shop dashboard | Invoices Cancelled, buyer side payments `Failed`, money back in the buyer's channel balance | |
| Same storefront order through the public tunnel | Same result as on localhost | sealed 270 ms, released 118 ms |

Times are measured by the server from the API call until `get_invoice` reports the new
state on both invoices, so they include the Fiber round trip, not just the RPC call.

## Safety rules the server enforces

- The stage of an order comes from the shop node's invoice states, not from the server's
  own record. Invoices that disagree are a blocked state and are never released.
- A release needs both invoices `Received`. If the second settle fails after the first,
  the order is marked split and a second scan finishes it.
- Every hold invoice carries an explicit delivery window (`final_expiry_delta`, default
  48 hours, fnn allows 16 hours to 14 days). After it the held payment returns to the
  buyer without anyone acting.

## What is real and what is simulated

- **Real:** hold invoices, payments, settling and cancelling on CKB testnet Fiber nodes.
  The secret is created in the buyer's browser and never leaves it until the handover
  QR code is shown.
- **Simulated:** the courier does not run its own Fiber node. The courier-fee invoice is
  issued by the merchant node. In production, the courier's node issues its own hold
  invoice using `sha256(secret)` and is paid through multi-hop routing.
- **Simulated:** the buyer's "wallet" is a Fiber node controlled by the demo backend.
- Single-process demo store (`orders.json`) and no authentication.

## Roadmap

A courier node and scanning app, stablecoin (RUSD) invoices, dispute windows, a hosted
LSP for merchants, and WhatsApp checkout links.
