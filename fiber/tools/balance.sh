#!/usr/bin/env bash
# On-chain testnet CKB balance of both node funding addresses
for a in 0x9289334ee17e956a1892d18df5d9d9c2e393ff55:buyer 0x2561065570aa05ff6c06f958694606fe78b44bc4:merchant; do
  args=${a%%:*}; name=${a##*:}
  r=$(curl -s -X POST https://testnet.ckbapp.dev/ -H 'content-type: application/json' -d "{\"id\":1,\"jsonrpc\":\"2.0\",\"method\":\"get_cells_capacity\",\"params\":[{\"script\":{\"code_hash\":\"0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8\",\"hash_type\":\"type\",\"args\":\"$args\"},\"script_type\":\"lock\"}]}")
  cap=$(echo "$r" | grep -o '"capacity":"0x[0-9a-f]*"' | cut -d'"' -f4)
  echo "$name: $(( ${cap:-0} / 100000000 )) CKB"
done
