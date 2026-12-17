#!/usr/bin/env bash
set -euo pipefail
base=${1:-http://127.0.0.1:8080}
check() {
    local method=$1 path=$2 expected=$3 code
    shift 3
    code=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' -X "$method" "$@" "${base%/}$path")
    printf '%s %s %s\n' "$method" "$path" "$code"
    [[ $code == "$expected" ]]
}
for path in / /config.js /index.js /stream.html /stream.js; do
    check GET "$path" 200
done
for path in /api/hosts /api/foghub/me; do
    check GET "$path" 401
done
for prefix in /api /api/foghub/play/1; do
    check OPTIONS "$prefix/host/stream/webrtc" 401
    check GET "$prefix/host/stream/web_socket" 401 --http1.1 -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ=='
done
