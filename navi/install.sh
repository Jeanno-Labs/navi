#!/bin/sh
# Puts `navi` on your PATH.
#
#   curl -fsSL https://raw.githubusercontent.com/Jeanno-Labs/navi/main/navi/install.sh | sh
#   ./install.sh               from a checkout you already have
#
# Piped from curl it installs the newest released single-file navi for this
# computer (macOS or Linux, arm64 or x64), checked against its SHA-256; that
# needs no Node (BIN-5). From a checkout, with NAVI_FROM_SOURCE=1, or with no
# binary released for this computer, it installs from source, which needs
# Node 22+ (and git when run through curl).
#
# Run it again, or `navi update`, to update. To remove navi:
#
#   curl -fsSL https://raw.githubusercontent.com/Jeanno-Labs/navi/main/navi/install.sh | sh -s -- --uninstall
#   ./install.sh --uninstall
#
# The command is a small launcher in ~/.local/bin (override with NAVI_BIN_DIR)
# that runs the binary, kept in ~/.local/share/navi-bin (NAVI_BINARY_DIR), or
# navi from source through the checkout's own tsx. Piped from curl, a source
# install clones the checkout to ~/.local/share/navi (NAVI_SRC). Installing
# one kind removes the other.
set -eu

repo_url=${NAVI_REPO:-https://github.com/Jeanno-Labs/navi.git}
src_dir=${NAVI_SRC:-"$HOME/.local/share/navi"}
bin_dir=${NAVI_BIN_DIR:-"$HOME/.local/bin"}
bin_home=${NAVI_BINARY_DIR:-"$HOME/.local/share/navi-bin"}
releases=${NAVI_RELEASES:-https://api.github.com/repos/Jeanno-Labs/navi/releases}
target="$bin_dir/navi"
# Written into the launcher and the clone, so we only replace or remove our own.
marker="# installed by navi's install.sh"
# Launchers from before the folder was renamed (neonavi/ is navi/ now).
old_marker="# installed by navi/neonavi/install.sh"
clone_marker="$src_dir/.git/navi-install"
binary_marker="$bin_home/.navi-install"

say() { printf '%s\n' "$*"; }
fail() { printf 'install.sh: %s\n' "$*" >&2; exit 1; }
ours() { [ -f "$target" ] && grep -qF -e "$marker" -e "$old_marker" "$target"; }

if [ "${1:-}" = "--uninstall" ]; then
  if ours; then
    rm "$target"
    say "Removed $target"
  elif [ -e "$target" ]; then
    fail "$target was not installed by this script; leaving it alone"
  else
    say "navi is not installed in $bin_dir"
  fi
  # Only a clone or binary this script made; a checkout you cloned yourself is yours.
  if [ -f "$clone_marker" ]; then
    rm -rf "$src_dir"
    say "Removed $src_dir"
  fi
  if [ -f "$binary_marker" ]; then
    rm -rf "$bin_home"
    say "Removed $bin_home"
  fi
  exit 0
fi
[ $# -eq 0 ] || fail "unknown option: $1 (try --uninstall)"

if [ -e "$target" ] && ! ours; then
  fail "$target already exists and was not installed by this script. Remove it, or set NAVI_BIN_DIR to install elsewhere."
fi

# With no prompt and no terminal, navi prints its usage line: proof it starts.
check() {
  "$target" </dev/null 2>&1 | grep -q '^usage: navi' || fail "installed $target, but it did not start; try running it directly"
}

finish() {
  say "Installed navi → $target"
  # Tells someone with no model yet what to do next, rather than leaving it to
  # their first question to fail. Only reports; never asks (SET-2).
  say ""
  "$target" setup --check </dev/null || true
  say ""
  case ":$PATH:" in
    *":$bin_dir:"*) say "Try it: navi -p \"what is in this directory\"" ;;
    *)
      say ""
      say "$bin_dir is not on your PATH yet. Add this line to ~/.zshrc (or your shell's startup file),"
      say "then open a new terminal:"
      say ""
      say "  export PATH=\"$bin_dir:\$PATH\""
      ;;
  esac
}

sha() { { shasum -a 256 "$1" 2>/dev/null || sha256sum "$1"; } | cut -d' ' -f1; }

# BIN-5: the address of the newest released binary for this computer, or
# nothing. navi's releases are tagged navi-v<major>.<minor>.<patch>; the
# highest version, not the latest made, is the newest.
binary_url() {
  case $(uname -s) in Darwin) os=darwin ;; Linux) os=linux ;; *) return 0 ;; esac
  case $(uname -m) in arm64 | aarch64) arch=arm64 ;; x86_64 | amd64) arch=x64 ;; *) return 0 ;; esac
  command -v curl >/dev/null 2>&1 || return 0
  curl -fsSL "$releases" 2>/dev/null |
    grep -o "\"browser_download_url\": *\"[^\"]*/download/navi-v[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*/navi-$os-$arch\"" |
    sed 's/.*"\([^"]*\)"$/\1/; s|.*/download/navi-v\([^/]*\)/.*|\1 &|' |
    sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1 | cut -d' ' -f2 || true
}

here=$(cd "$(dirname "$0")" 2>/dev/null && pwd) || here=
checkout=
if [ -n "$here" ] && [ -f "$here/src/cli.ts" ] && [ -f "$here/../package.json" ]; then checkout=1; fi
url=
if [ -z "$checkout" ] && [ "${NAVI_FROM_SOURCE:-}" != 1 ]; then
  url=$(binary_url)
  # BIN-9: a single-file navi is not swapped for a source one because GitHub did not answer.
  if [ -z "$url" ] && [ -f "$bin_home/navi" ] && ours && grep -qF "$bin_home/navi" "$target"; then
    fail "could not find navi's newest release (GitHub may be busy, or limiting this address); navi was left as it is. Try again later, or set NAVI_FROM_SOURCE=1 to install from source."
  fi
fi

if [ -n "$url" ]; then
  if [ -e "$bin_home" ] && [ ! -f "$binary_marker" ]; then
    fail "$bin_home already exists and was not made by this script. Remove it, or set NAVI_BINARY_DIR."
  fi
  # BIN-9: the marker holds the version installed; empty before versions were recorded.
  version=${url%/*}
  version=${version##*/navi-v}
  old= had=
  if [ -f "$bin_home/navi" ] && ours && grep -qF "$bin_home/navi" "$target"; then
    had=1
    old=$(cat "$binary_marker")
    if [ "$old" = "$version" ]; then
      say "navi $version is the newest."
      exit 0
    fi
  fi
  say "Downloading ${url##*/} from ${url%/*}…"
  mkdir -p "$bin_home"
  touch "$binary_marker"
  curl -fsSL "$url" -o "$bin_home/navi.new" || fail "could not download $url"
  want=$(curl -fsSL "$url.sha256" | cut -d' ' -f1) || fail "could not download $url.sha256"
  got=$(sha "$bin_home/navi.new")
  if [ -z "$want" ] || [ "$got" != "$want" ]; then
    rm -f "$bin_home/navi.new"
    fail "the download's SHA-256 is $got, not ${want:-the one released}; nothing was installed"
  fi
  chmod +x "$bin_home/navi.new"
  mv "$bin_home/navi.new" "$bin_home/navi"
  printf '%s\n' "$version" >"$binary_marker"
  mkdir -p "$bin_dir"
  cat >"$target" <<EOF
#!/bin/sh
$marker
exec "$bin_home/navi" "\$@"
EOF
  chmod +x "$target"
  check
  # One install at a time: a source one this replaces goes.
  if [ -f "$clone_marker" ]; then
    rm -rf "$src_dir"
    say "Removed the source install in $src_dir"
  fi
  if [ -n "$old" ]; then
    say "Updated navi $old → $version."
    exit 0
  fi
  if [ -f "$bin_home/navi" ] && [ -n "$had" ]; then
    say "Updated navi to $version."
    exit 0
  fi
  finish
  exit 0
fi

command -v node >/dev/null 2>&1 || fail "Node.js is not installed. Get it from https://nodejs.org or run: brew install node"
major=$(node -p 'process.versions.node.split(".")[0]')
[ "$major" -ge 22 ] || fail "navi needs Node 22 or newer; this is $(node -v). Update from https://nodejs.org or run: brew upgrade node"
# The launcher runs this Node, not whichever node comes first on PATH later
# (a Pi's apt Node 18 can sit before a user-local Node 22). Not its real
# path: brew upgrade removes the versioned folder, the link stays.
node_bin=$(command -v node)

# Run from a checkout, use it. Piped from curl there is no checkout beside us,
# so fetch one (or update the one fetched last time).
if [ -n "$checkout" ]; then
  root=$(cd "$here/.." && pwd)
else
  command -v git >/dev/null 2>&1 || fail "git is not installed. On a Mac, run: xcode-select --install"
  if [ -f "$clone_marker" ]; then
    say "Updating ${src_dir}…"
    git -C "$src_dir" pull --ff-only --quiet || fail "could not update $src_dir"
  elif [ -e "$src_dir" ]; then
    fail "$src_dir already exists and was not cloned by this script. Remove it, or set NAVI_SRC."
  else
    say "Downloading navi to ${src_dir}…"
    mkdir -p "$(dirname "$src_dir")"
    git clone --depth 1 --quiet "$repo_url" "$src_dir" || fail "could not clone $repo_url"
    touch "$clone_marker"
  fi
  root=$src_dir
  here="$src_dir/navi"
fi

say "Installing dependencies…"
(cd "$root" && npm install --no-audit --no-fund --loglevel=error >/dev/null) || fail "npm install failed in $root"

tsx="$root/node_modules/tsx/dist/cli.mjs"
[ -f "$tsx" ] || fail "tsx is missing from $root/node_modules after npm install"

mkdir -p "$bin_dir"
# --tsconfig pins navi's own settings; otherwise tsx would read the tsconfig of
# whatever project you happen to run navi in.
cat >"$target" <<EOF
#!/bin/sh
$marker
# Node's folder first, so what navi runs (npx, jack-ins) gets the same Node.
PATH="$(dirname "$node_bin"):\$PATH"; export PATH
exec "$node_bin" "$tsx" --tsconfig "$here/tsconfig.json" "$here/src/cli.ts" "\$@"
EOF
chmod +x "$target"
check
# One install at a time: a single-file one this replaces goes.
if [ -f "$binary_marker" ]; then
  rm -rf "$bin_home"
  say "Removed the single-file install in $bin_home"
fi
finish
