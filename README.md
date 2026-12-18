# SealPay: cash on delivery, without the cash

**SealPay locks a buyer's payment in the Fiber Network at checkout and releases it when the buyer presents a handover code. One scan initiates two invoice settlements. The app checks both before confirming delivery.**

Built for the *Show Me the Use Case: Fiber Network Product Hackathon* (Dec 2026).

**Code:** https://github.com/MikeMoulder/sealpay

**Live demo:** https://sealpay.pages.dev (a Cloudflare Pages function, [deploy/pages](deploy/pages/functions/%5B%5Bpath%5D%5D.js), forwards to the app on the team's machine through a Cloudflare tunnel, with buyer, shop and courier Fiber nodes running on testnet, so every payment in the demo is a real Fiber payment).

## Verified three-node delivery

[Inspect the five testnet receipts and verification commands](evidence/README.md). In the storefront run, the buyer paid **16.003 CKB**. The shop received 13 CKB for the item plus 0.003 CKB for forwarding the fee. The courier received 3 CKB in a separate channel. Both holds were observed in **247 ms**, and both invoices reached Paid **228 ms** after the release request. The refusal run restored all four channel balances.

The shop invoice travels directly from buyer to shop. The courier invoice travels from buyer through the shop to the courier. Both use the same handover secret. The [two funding transactions](evidence/README.md#what-can-be-verified) are public. Payment status is verified through Fiber RPC.

## Try it in two minutes

The demo is **Osu Market**, an ordinary online shop whose payment method is SealPay. It sells 50 real pieces from 19 independent brands (Taylor Stitch, Ganni, Allbirds, Cotopaxi and others) at demo prices in testnet CKB, with each brand's own photos and a link to the real listing. Nothing ships; product names and photos belong to their brands, and Osu Market is not affiliated with them.

1. **Shop.** Add a piece or two to the cart and check out. The checkout button shows the order total including delivery. Fiber may add a small routing fee.
2. **Order page.** The money is now sealed. You see your handover QR code, an estimated hold deadline, and a **proof table showing the last node observations**: each invoice `Received` on its issuer's node, each payment `Inflight` on yours.
3. **Courier app** (`/courier`, best on a phone). In the same browser, Kofi sees verified holds. On another device choose **Scan a code from another device**. Scan or paste the buyer's code and wait for confirmation. The proof table turns `Paid` and `Success`.
4. **Shop dashboard** (`/admin`). Money sealed on the road, paid out, returned. "Refused at door" cancels both invoices and the buyer's payment fails back to them.
5. **`/how-it-works`** shows buyer, shop and courier side by side around one order, for a quick look at all three at once.

Use fictional contact details. Each browser has a private demo workspace shared by its buyer, shop and courier screens. A different browser cannot browse your orders. For a one-screen demonstration, open **/how-it-works**.

## What to look for

| Watch the proof table | What the application does |
|---|---|
| Received / Received | Enables handover. The browser renders a local QR, without sending its contents to an image service. |
| Paid / Received | Shows a fee recovery prompt. The same code releases only the remaining fee. |
| Paid / Paid | Confirms delivery and records the observed settlement time. |
| Cancelled / Cancelled | Waits for the buyer node to report failure of attempted payments before showing a return. |
| Unreachable node or mixed states | Blocks new delivery. A missing courier configuration cannot redirect an existing fee to the shop. |

## How it uses Fiber

SealPay is built on **Fiber hold invoices**: invoices created with a `payment_hash` but no
preimage.

| Step | Fiber RPC | What happens |
|---|---|---|
| Checkout | (browser) | The buyer's browser creates a 32-byte secret and sends only `ckb_hash(secret)` and `sha256(secret)` |
| Lock | `new_invoice` on shop and courier nodes | Price invoice uses `hash_algorithm: ckb_hash`; courier-fee invoice uses `hash_algorithm: sha256`. Both are hold invoices tied to the same secret |
| Pay | `send_payment` on the buyer node | The payments arrive as held payments (`Received`): locked, not paid |
| Handover | `settle_invoice` ×2 | The courier scans the buyer's QR code (the secret), and **one secret settles both invoices** |
| Refused | `cancel_invoice` ×2 | The held payments fail and the buyer is refunded |
| Live view | `get_invoice`, `get_payment`, `list_channels` | Status chips and the locked amount on the channel |

Using two hash algorithms gives two different payment hashes from **one** secret. That lets
two separate invoices, one for the merchant and one for the courier, be released together
by a single QR scan. The two RPCs are sequential. A failed second settlement requires the same code again.

## Run it

Use Node 22.13+ with built-in SQLite, npm, Bash and fnn v0.10.1 on CKB **testnet**. The app binds to loopback. Keep Fiber RPC ports private.

### Run the tests without funds

```bash
cd sealpay
npm ci
npm test
npm run test:browser   # installed Chrome, or set BROWSER_CHANNEL=msedge
```

The tests inject simulated Fiber responses, isolate SQLite and never submit a testnet transfer. The browser check decodes the actual QR pixels with jsQR, checks outbound requests before handover, and exercises the storefront, a second mobile-sized browser session, the walkthrough and refusal. The restart test reopens a real temporary database.

### Run on testnet

From the repository root, put the fnn executable at `fiber/bin/fnn.exe` or export an absolute `FNN_BIN`. Each role needs its own data directory. On first launch the script renders `fiber/testnet.yml.in` only if no config exists. Export a strong private `FIBER_SECRET_KEY_PASSWORD` in each node shell. Keep it and the node directories out of Git.

```bash
bash fiber/start-node.sh buyer      # separate terminal, RPC 8227
bash fiber/start-node.sh merchant   # separate terminal, RPC 8237
node fiber/tools/channels.cjs status
```

Fund both nodes' default funding addresses with testnet CKB, including acceptor capacity. Check balances with `bash fiber/tools/balance.sh`. For a **new** channel only, set `PEER_ID` to the merchant peer ID from its fnn startup log and run `bash fiber/tools/open-channel.sh 1000`. This commits testnet channel funding. Complete acceptance in fnn if needed. Wait for ChannelReady, then start the app.

```bash
cd sealpay
npm ci
npm start                         # http://127.0.0.1:3000
# Or use a private env file with the keys from .env.example
# node --env-file=../.env server.js
```

For an independent fee recipient, start `bash fiber/start-node.sh courier`, fund it, and check `node fiber/tools/channels.cjs status buyer merchant courier`. If no merchant–courier channel exists or is pending, set PEER_ID to the courier peer ID and use `bash fiber/tools/open-channel.sh 1000 courier`. Enable `COURIER_RPC=http://127.0.0.1:8247` only after the route is ready. The readiness indicator checks direct peer identities and channel states, not available route liquidity.

## Earlier two-node CKB testnet runs (18 Dec 2026)

These measurements predate the SQLite and session changes. Two fnn v0.10.1 nodes, one 1,000 CKB channel from buyer to shop.

| Run | What happened on the nodes | Measured |
|---|---|---|
| Order, pay, scan | Both hold invoices went Open, Received, Paid. Channel moved from 886 / 14 to 872 / 28 CKB | sealed 273 ms after paying, both Paid 126 ms after the scan |
| Order, pay, refuse | Both invoices went Received, then Cancelled. 14 CKB was in flight, then back with the buyer | |
| Wrong order's code | Rejected before any `settle_invoice` call | |
| Storefront checkout, 2 lines (earlier drawn catalogue) | Invoices of 44 and 3 CKB went Received (buyer side `Inflight`), then Paid (buyer side `Success`) after the courier scan | sealed 273 ms, released 121 ms |
| Storefront order refused from the shop dashboard | Invoices Cancelled, buyer side payments `Failed`, money back in the buyer's channel balance | |
| Same storefront order through the public tunnel | Same result as on localhost | sealed 270 ms, released 118 ms |
| Three nodes, storefront order in the browser through the public link (22:55 UTC) | Price invoice Paid on the shop's node, fee invoice Paid on the courier's own node, buyer payments `Success`. Courier's channel side went from 5 to 8 CKB | sealed 246 ms, released 222 ms, routing fee 0.003 CKB |

Times are measured by the server from the API call until `get_invoice` reports the new
state on both invoices, so they include the Fiber round trip, not just the RPC call.

## Recovery and trust boundaries

- **Single server process.** SQLite WAL and full synchronization persist order intent before each payment attempt. Order IDs are UUIDs. Payment hashes are unique. Repeated requests for the same checkout reuse the order. Reads coalesce and competing writes are serialized per order. Run one instance per database.
- **Ambiguous outcomes.** A 6-second RPC deadline bounds individual calls. A recovery loop checks active orders after startup and between passes. After 30 seconds a one-sided payment stops showing as paying. Inspect the proof and cancel remaining holds from the dashboard. A missing buyer observation stays unconfirmed. The server never blindly resends a transfer. Check the nodes manually if evidence remains unavailable.
- **Buyer secret.** Browser-generated, stored per hash in local storage, removed when a terminal state is viewed. A scan transmits the preimage to the backend for verification and settlement. No preimage is persisted in the application ledger. Losing the device or clearing storage can prevent handover. The backend serves the browser code and remains trusted.
- **Test wallet.** This demonstration shares a server-controlled buyer node. Server-side catalogue quotes, a 200 CKB cart ceiling, five active orders per session, 20 new orders per minute globally and a rolling 500 CKB payment-attempt budget limit exposure. The demo cookie isolates visitors for 30 days. It does not provide independent wallet signatures or production role authentication.
- **Timing.** The requested final expiry delta defaults to 48 hours, configurable from 16 to 336. The displayed estimate uses the payment attempt time. Invoice expiry, network timing and buyer-side return confirmation are separate.
- **Storage.** Back up the database using a SQLite-consistent snapshot. Keep SQLite files and historical orders.json private. Legacy records lack session ownership and are left untouched outside the new demo.
- **Deployment status.** The hosted demo uses three independently keyed nodes running on the same machine. With COURIER_RPC unset, a local installation pays both invoices to the merchant node. The merchant forwards the delivery fee only in three-node mode. No mainnet or real customer data.

## Next milestones

Move buyer approval to an independent wallet, add authenticated merchant and courier assignments, and validate failure recovery during live testnet interruptions.
