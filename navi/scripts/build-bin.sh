#!/bin/sh
# Builds the single-file navi (BIN-1) with Bun: for this computer into
# dist/navi, or for each target given (darwin-arm64, darwin-x64, linux-x64,
# linux-arm64) into dist/navi-<target>, with its SHA-256 beside it (BIN-4).
# NAVI_VERSION is the version built in (BIN-8).
set -eu
cd "$(dirname "$0")/.."
build() { bun build --compile --minify --external 'chromium-bidi/*' --define "NAVI_BUILD_VERSION=\"${NAVI_VERSION:-}\"" ${1:+--target=bun-$1} src/bin.ts --outfile "$2"; }
if [ $# -eq 0 ]; then
  build "" dist/navi
  exit 0
fi
for target; do
  build "$target" "dist/navi-$target"
  (cd dist && { shasum -a 256 "navi-$target" 2>/dev/null || sha256sum "navi-$target"; } > "navi-$target.sha256")
done
