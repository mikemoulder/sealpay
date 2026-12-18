#!/usr/bin/env bash
set -euo pipefail
# Explicit opt-in to funding. Never reuse another installation's peer ID.
: "${PEER_ID:?Set PEER_ID to the receiving fnn peer ID from its startup log}"
node "$(dirname "$0")/channels.cjs" open "${1:-1000}" "${2:-merchant}"
