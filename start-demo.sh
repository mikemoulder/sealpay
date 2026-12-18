#!/usr/bin/env bash
# Bring the whole SealPay demo back after the machine restarts: the three Fiber testnet nodes,
# the app, a new Cloudflare quick tunnel, then point sealpay.pages.dev at the tunnel's address.
#   FIBER_SECRET_KEY_PASSWORD=... bash start-demo.sh
# Keep this terminal open: closing it stops the nodes, the app and the tunnel.
set -euo pipefail
cd "$(dirname "$0")"
: "${FIBER_SECRET_KEY_PASSWORD:?Set FIBER_SECRET_KEY_PASSWORD to the node keystore password}"
export FIBER_SECRET_KEY_PASSWORD

rpc_up() {
  curl -s -m 3 -o /dev/null -X POST -H 'content-type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"node_info","params":[]}' "http://127.0.0.1:$1"
}

for role in buyer merchant courier; do
  (cd fiber && nohup ./start-node.sh "$role" > "nodes/$role.log" 2>&1 &)
done
for port in 8227 8237 8247; do
  for _ in $(seq 90); do rpc_up "$port" && break; sleep 2; done
  rpc_up "$port" || { echo "node on RPC $port did not start, see fiber/nodes/*.log"; exit 1; }
done
echo "three Fiber nodes up"

(cd sealpay && COURIER_RPC=http://127.0.0.1:8247 nohup node server.js > server.log 2>&1 &)
for _ in $(seq 30); do curl -s -m 3 -o /dev/null http://localhost:3000/ && break; sleep 1; done
echo "app up on http://localhost:3000"

: > tools-bin/tunnel.log
(cd tools-bin && nohup ./cloudflared.exe tunnel --no-autoupdate --url http://localhost:3000 > tunnel.log 2>&1 &)
url=''
for _ in $(seq 60); do
  url=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' tools-bin/tunnel.log | head -1 || true)
  [ -n "$url" ] && break; sleep 2
done
[ -n "$url" ] || { echo "no tunnel address, see tools-bin/tunnel.log"; exit 1; }
echo "tunnel $url"

sed -i "s|^const APP_ORIGIN = .*|const APP_ORIGIN = '$url';|" "deploy/pages/functions/[[path]].js"
(cd deploy/pages && npx --yes wrangler@4 pages deploy public --project-name sealpay --branch main --commit-dirty=true)
echo "sealpay.pages.dev now forwards to $url"
