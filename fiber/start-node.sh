#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
role=${1:-}
case "$role" in
  buyer) rpc=8227 ;;
  merchant) rpc=8237 ;;
  courier) rpc=8247 ;;
  *) echo 'Usage: bash start-node.sh buyer|merchant|courier' >&2; exit 2 ;;
esac
export FIBER_SECRET_KEY_PASSWORD="${FIBER_SECRET_KEY_PASSWORD:?Set the node keystore password}"
export RUST_LOG="${RUST_LOG:-info}"
dir="nodes/$role"
mkdir -p "$dir"
if [[ ! -e "$dir/config.yml" ]]; then
  sed -e "s/@RPC@/$rpc/g" -e "s/@P2P@/$((rpc+1))/g" -e "s/@ROLE@/$role/g" testnet.yml.in > "$dir/config.yml"
fi
exec "${FNN_BIN:-./bin/fnn.exe}" -c "$dir/config.yml" -d "$dir"
