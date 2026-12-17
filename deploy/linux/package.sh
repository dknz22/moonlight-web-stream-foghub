#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
binary=${1:-target/release/web-server}
assets=${2:-dist}
test -s "$binary"
test -s "$assets/index.html"
test -s "$assets/stream.js"
test -s "$assets/admin.html"
if [[ $(od -An -tx1 -N4 "$binary" | tr -d ' ') != 7f454c46 ]]; then
    echo "Expected a Linux ELF executable" >&2
    exit 1
fi
mkdir -p target
stage=$(mktemp -d target/foghub-package.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
mkdir "$stage/static" "$stage/deploy"
install -m 755 "$binary" "$stage/web-server"
if [[ -n $(find "$assets" -type l -print -quit) ]]; then
    echo "Unexpected symlink in static assets" >&2
    exit 1
fi
if [[ -n $(find "$assets" -type f ! \( -name '*.js' -o -name '*.wasm' -o -name '*.html' -o -name '*.css' -o -name '*.png' -o -name '*.svg' -o -name 'manifest.json' \) -print -quit) ]]; then
    echo "Unexpected files in static assets" >&2
    exit 1
fi
cp -R "$assets/." "$stage/static/"
cp deploy/linux/{README.md,config.json,foghub-web.env.example,foghub-web.service,web.foghub.ru.conf,smoke.sh,install.sh} "$stage/deploy/"
cp LICENSE "$stage/"
git rev-parse HEAD > "$stage/REVISION"
if [[ -n $(git status --porcelain --untracked-files=normal -- src web deploy Cargo.toml Cargo.lock package.json package-lock.json .github) ]]; then
    echo "local changes" >> "$stage/REVISION"
fi
tar --owner=0 --group=0 --mode=0755 -cf "$stage/package.tar" -C "$stage" web-server
tar --owner=0 --group=0 --mode=u=rwX,go=rX -rf "$stage/package.tar" -C "$stage" static deploy LICENSE REVISION
gzip -c "$stage/package.tar" > target/foghub-web-linux.tar.gz
(cd target && sha256sum foghub-web-linux.tar.gz > foghub-web-linux.tar.gz.sha256)
