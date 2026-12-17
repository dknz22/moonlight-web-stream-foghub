#!/usr/bin/env bash
set -euo pipefail
[[ $EUID == 0 ]] || { echo "Run the extracted package installer as root" >&2; exit 1; }
cd "$(dirname "$0")/.."
test -s web-server
test -s static/index.html
test -s deploy/config.json
base=/opt/foghub-web
conf=/etc/foghub-web
if ! getent passwd foghub-web >/dev/null; then
    useradd --system --user-group --home-dir /var/lib/foghub-web --no-create-home --shell /usr/sbin/nologin foghub-web
fi
install -d -o root -g root -m 755 "$base/releases"
install -d -o root -g foghub-web -m 750 "$conf"
if [[ ! -e "$conf/config.json" ]]; then
    install -o root -g foghub-web -m 640 deploy/config.json "$conf/config.json"
fi
if [[ ! -e "$conf/foghub-web.env" ]]; then
    install -o root -g root -m 600 deploy/foghub-web.env.example "$conf/foghub-web.env"
fi
release=$(mktemp -d "$base/releases/$(date -u +%Y%m%dT%H%M%SZ).XXXXXX")
install -m 755 web-server "$release/web-server"
install -m 644 REVISION LICENSE "$release/"
cp -R static "$release/"
chown -R root:root "$release"
chmod -R u=rwX,go=rX "$release"
install -m 644 deploy/foghub-web.service /etc/systemd/system/foghub-web.service
if [[ -L $base/current ]]; then
    printf 'Previous release: %s\n' "$(readlink -f "$base/current")"
fi
ln -s "$release" "$release.next"
mv -Tf "$release.next" "$base/current"
systemctl daemon-reload
systemctl enable foghub-web.service
echo "Installed $release. Check configuration, then run systemctl restart foghub-web."
