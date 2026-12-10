#!/bin/sh
# Run with sudo after check-nginx.sh succeeds. No application data is changed.
set -eu
if [ "$(id -u)" != 0 ]; then
    echo 'Run this installer with sudo.' >&2
    exit 1
fi
source_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
site=/etc/nginx/sites-available/local-bingo
enabled=/etc/nginx/sites-enabled/local-bingo
if [ -e "$enabled" ] || [ -L "$enabled" ]; then
    if [ "$(readlink "$enabled")" != "$site" ]; then
        echo 'A different local-bingo site is already enabled; leaving it untouched.' >&2
        exit 1
    fi
fi
backup=$(mktemp -d /var/tmp/local-bingo-nginx.XXXXXX)
had_site=false
had_link=false
if [ -e "$site" ]; then cp -a "$site" "$backup/site"; had_site=true; fi
if [ -L "$enabled" ]; then had_link=true; fi
rollback() {
    code=$?
    if [ "$code" -ne 0 ]; then
        if [ "$had_site" = true ]; then cp -a "$backup/site" "$site"; else rm -f "$site"; fi
        if [ "$had_link" = false ]; then rm -f "$enabled"; fi
        echo "Installation failed. Previous configuration restored; backup: $backup" >&2
    fi
}
trap rollback EXIT
install -m 0644 "$source_dir/bingo.nginx.conf" "$site"
if [ "$had_link" = false ]; then ln -s "$site" "$enabled"; fi
/usr/sbin/nginx -t
systemctl reload nginx
printf 'Nginx site installed. Configuration backup: %s\n' "$backup"
