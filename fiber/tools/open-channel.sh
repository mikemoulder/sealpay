#!/usr/bin/env bash
# Connect buyer -> merchant and open a public channel funded by the buyer.
# Usage: tools/open-channel.sh [CKB amount, default 1000]
AMT=${1:-1000}
call() { curl -s -X POST "http://127.0.0.1:$1" -H 'content-type: application/json' -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"$2\",\"params\":[$3]}"; echo; }
MPK=$(call 8237 node_info '{}' | grep -o '"pubkey":"[0-9a-f]*"' | head -1 | cut -d'"' -f4)
echo "merchant pubkey $MPK"
call 8227 connect_peer '{"address":"/ip4/127.0.0.1/tcp/8238/p2p/QmTVBZ5peS5gqGoX6khiXF2ScZpypDxP48u15Q8dhLTZ3H"}'
sleep 3
SH=$(printf '0x%x' $((AMT * 100000000)))
call 8227 open_channel "{\"pubkey\":\"$MPK\",\"funding_amount\":\"$SH\",\"public\":true}"
