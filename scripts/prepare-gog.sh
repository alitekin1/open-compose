#!/bin/sh
set -eu

if [ "${VERCEL:-}" != "1" ]; then
  exit 0
fi

release=0.48.3
checksum=b39bcf79392def0f6df58d317c78b971dfbc7a3afae2a228b9fb1f675e0419e2
build_temp=$(mktemp -d)
trap 'rm -rf "$build_temp"' EXIT
curl -fsSL "https://github.com/openclaw/gogcli/releases/download/v$release/gogcli_${release}_linux_amd64.tar.gz" -o "$build_temp/gog.tar.gz"
printf '%s  %s\n' "$checksum" "$build_temp/gog.tar.gz" | sha256sum -c
tar -xzf "$build_temp/gog.tar.gz" -C "$build_temp" gog
mkdir -p vendor
install -m 755 "$build_temp/gog" vendor/gog
