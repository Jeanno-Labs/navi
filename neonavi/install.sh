#!/bin/sh
# neonavi/ is navi/ now; this runs navi/install.sh, for installers that
# still fetch this path (neosh 0.4.x) and checkouts used to it.
set -eu
here=$(cd "$(dirname "$0")" 2>/dev/null && pwd) || here=
if [ -n "$here" ] && [ -f "$here/../navi/install.sh" ]; then
  exec sh "$here/../navi/install.sh" "$@"
fi
work=$(mktemp -d "${TMPDIR:-/tmp}/navi-install.XXXXXX")
trap 'rm -rf "$work"' EXIT
# Fetched whole first: piped, a failed download would run as an empty script and pass.
curl -fsSL https://raw.githubusercontent.com/Jeanno-Labs/navi/main/navi/install.sh -o "$work/install.sh" \
  || { echo "install.sh: could not download navi/install.sh" >&2; exit 1; }
sh "$work/install.sh" "$@"
