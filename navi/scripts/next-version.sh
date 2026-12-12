#!/bin/sh
# The version a release from main gets (BIN-7): the newest navi-v* tag read
# from stdin, a line each, with its last number one higher, or the base
# (package.json's) when that is higher.
#
#   git tag -l 'navi-v*' | scripts/next-version.sh <base>
set -eu
base=$1
# Only navi-v<major>.<minor>.<patch>: a pre-release or a stray tag is not counted.
last=$(sed -n 's/^navi-v\([0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)$/\1/p' | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1)
if [ -z "$last" ]; then
  printf '%s\n' "$base"
  exit 0
fi
next=${last%.*}.$((${last##*.} + 1))
printf '%s\n%s\n' "$base" "$next" | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1
