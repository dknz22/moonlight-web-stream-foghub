#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
(cd target && sha256sum -c foghub-web-linux.tar.gz.sha256)
tmp=$(mktemp -d)
pid=
cleanup() {
    if [[ -n $pid ]]; then
        kill "$pid" 2>/dev/null || true
        wait "$pid" || true
    fi
    rm -rf -- "$tmp"
}
trap cleanup EXIT
tar -xzf target/foghub-web-linux.tar.gz -C "$tmp"
cd "$tmp"
sed 's|/var/lib/foghub-web/data.json|./data.json|' deploy/config.json > test.json
set -a
source deploy/foghub-web.env.example
set +a
export BIND_ADDRESS=127.0.0.1:18080
./web-server --config-path test.json &
pid=$!
for i in {1..60}; do
    kill -0 "$pid"
    if curl -fsS "http://$BIND_ADDRESS/config.js" >/dev/null 2>&1; then break; fi
    sleep .25
done
kill -0 "$pid"
bash deploy/smoke.sh "http://$BIND_ADDRESS"
kill -0 "$pid"
