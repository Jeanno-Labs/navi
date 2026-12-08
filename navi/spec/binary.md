# Single-file navi

navi as one executable, so it runs, and installs, without Node.

- BIN-1: `npm run build:bin` builds navi with Bun into one executable,
  `dist/navi`, that needs neither Node nor a checkout to run;
  `scripts/build-bin.sh <target>...` builds `dist/navi-<target>` for each of
  `darwin-arm64`, `darwin-x64`, `linux-x64`, `linux-arm64` named, from any
  of them. What the
  source finds beside itself, its manual (PRM-15), is built in.
- BIN-2: The binary does what navi from its source does: every command,
  tool and front end. The tests run against the source; CI also builds the
  binary and runs the command-line tests (`test/cli.test.ts`) against it,
  with `NAVI_BIN` naming it.
- BIN-3: `navi browser --install` works in the binary: Playwright's own
  command line is built in, reached by running the binary itself.
- BIN-4: A `navi-v*` tag builds the binary for macOS and Linux, on arm64 and
  x64, and publishes them as a GitHub release, `navi-<os>-<arch>`, each with
  its SHA-256 in `navi-<os>-<arch>.sha256`.
- BIN-5: `install.sh`, piped from curl, installs the newest released binary
  for this computer when there is one, after checking its SHA-256, and then
  needs no Node; run from a checkout, or with `NAVI_FROM_SOURCE=1`, or with
  no binary released for this computer, it installs from source as before.
  The binary is kept in `~/.local/share/navi-bin` (`NAVI_BINARY_DIR`) behind
  the same launcher in `~/.local/bin`; a download whose SHA-256 is not the
  released one is not installed. An install of either kind replaces the
  other, and `--uninstall` removes either.
- BIN-6: Playwright deletes browsers no install of it is recorded as using,
  and the binary's own record names a folder on the machine it was built
  on. Before it installs or starts Chromium, the binary records itself
  (`.links/navi` in Playwright's browsers folder, naming
  `~/.navi/playwright`, which holds the `browsers.json` it was built with),
  so another project's Playwright keeps navi's Chromium.
