#!/bin/sh
set -eu
source_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
temporary=$(mktemp -d)
trap 'rm -rf "$temporary"' EXIT
# Validate as the SSH user on an unprivileged port. The installer checks the
# real port-80 configuration with nginx -t before reloading the system service.
sed -e 's/listen 80;/listen 18090;/' -e 's/listen \[::\]:80;/listen [::]:18090;/' \
    "$source_dir/bingo.nginx.conf" > "$temporary/site.conf"
cat > "$temporary/nginx.conf" <<EOF
error_log stderr;
pid $temporary/nginx.pid;
events {}
http {
    access_log off;
    include $temporary/site.conf;
}
EOF
/usr/sbin/nginx -t -e stderr -p "$temporary/" -c "$temporary/nginx.conf"
