#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ $(uname -s) == Linux ]] || { echo "Run on Linux" >&2; exit 1; }
rustup target add wasm32-unknown-unknown
if [[ $(wasm-bindgen --version 2>/dev/null || true) != "wasm-bindgen 0.2.128" ]]; then
    cargo install --locked wasm-bindgen-cli --version 0.2.128
fi
npm ci
npm run build
node_modules/.bin/tsc --noEmit
cargo test --locked --workspace
cargo build --locked --release
bash deploy/linux/package.sh
bash deploy/linux/test-package.sh
