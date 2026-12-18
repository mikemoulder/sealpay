#!/usr/bin/env bash
# Usage: ./start-node.sh buyer|merchant   (testnet only)
cd "$(dirname "$0")"
export FIBER_SECRET_KEY_PASSWORD="${FIBER_SECRET_KEY_PASSWORD:?set FIBER_SECRET_KEY_PASSWORD (any password, it encrypts the node key store)}"
export RUST_LOG=info
exec ./bin/fnn.exe -c "nodes/$1/config.yml" -d "nodes/$1"
