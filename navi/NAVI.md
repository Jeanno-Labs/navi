# navi, for whoever works on it

The command-line agent: one prompt, a tool loop, an answer. What it does for
its user is in `MANUAL.md`; what it must do is in `spec/`. This file is how to
change it. It goes with every turn navi takes here, so keep it under 6000
characters.

## Check your work

Run from this folder:

    npm test                                   # everything, a minute or two
    npx tsx --test test/context.test.ts        # one file
    npx tsx --test --test-name-pattern 'run_shell' test/agent.test.ts
    npm run typecheck

The tests need `npm ci` at the repo root, `rg` on PATH, and Chromium
(`npx playwright-core install chromium`); some use macOS's own `script`,
`sips` and PDFKit. They never call a real model. If many fail at once on a
fresh checkout, the dependencies are stale: run `npm ci` again.

These call your model, so they are run by hand, not in CI:

- `npm run eval:judge`: how well a model judges shell commands (TL-46).
- `npx tsx eval/browser/run.mts --port <port>`: seventeen browser tasks
  against a running `navi serve`; scores are in `eval/browser/RESULTS.md`.
- `npx tsx eval/code/run.ts`: ten changes once made to navi and neosh, given
  to navi and to Claude Code and checked with hidden tests; about two hours,
  macOS only, neosh beside this repo. Scores are in `eval/code/RESULTS.md`.

`npm run build:bin` builds the single-file navi with Bun (BIN-1). CI runs
`test/cli.test.ts` against it, so code must work under both Node and Bun.

## Change something

1. `spec/<area>.md` first. Each behaviour has an ID (`TL-50`) and is one
   testable sentence. Take the next free number in that file; never reuse one.
   A replaced rule is struck through and names what replaced it.
2. A test that cites the ID in its name or a `// TL-50` comment.
3. The code. A comment cites an ID or says why, never what.
4. `MANUAL.md`, when a user would notice. navi reads it to answer questions
   about itself (PRM-15), and it is built into the binary.
5. `TODO.md`, when the item was listed there.

`spec/README.md` says which file covers what.

## Where things are

The harness (`src/harness.ts`, exported as `navi/harness`) is a library; the
CLI, `navi serve`'s jobs, MCP and Raycast are front ends to it. A front end
passes a model, its context window, a working directory and an `approve`
callback to `createHarness`, opens `session(history)` and iterates
`session.turn(prompt, { signal })`: events, then `done` with the history to
store. It never prints (HAR-5): output belongs to the front end.

| Area | Files in `src/` |
|---|---|
| Turn loop, compaction | `harness.ts`, `compact.ts` |
| System prompt, flags | `args.ts` |
| Project context (this file) | `context.ts` |
| Tools | `tools.ts`, `search.ts`, `web.ts`, `diff.ts` |
| Approval | `judge.ts` asks the model; `approve.ts` holds the rules it cannot override and the allowlist |
| Which model answers | `spec.ts` (model specs, the chain), `fallback.ts`, `think.ts` |
| Browser | `browser.ts` drives it, `page.ts` turns pages into text |
| Terminal | `cli.ts`, `gutter.ts`, `spinner.ts`, `picker.ts` |
| Setup | `setup-core.ts` (choices, checks, writes; Raycast uses it too), `setup.ts` (terminal only) |
| Serve, jobs, phone | `serve.ts`, `jobs.ts`, `schedules.ts`, `phone.ts`, `markdown.ts`, `push.ts`, `quiet.ts` |
| Kept in `~/.navi` | `session.ts`, `live.ts`, `memory.ts`, `undo.ts`, `ledger.ts` |
| MCP server | `mcp.ts` |
| Single file | `bin.ts`, `built.ts`, `scripts/build-bin.sh` |

Finding and calling models (providers, local servers, the config file) is
neorouter, in its own repo: https://github.com/Jeanno-Labs/neorouter. A change
there reaches navi once `package-lock.json` names its new commit.

## Easy to get wrong

- stdout holds the answer and nothing else; everything else goes to stderr.
- Nothing leaves this computer unless the user chose a provider. The judge
  runs on the session's model for the same reason.
- What a tool returns must fit a small model's context, and say so when it
  was cut. An error goes back to the model as a result, never thrown.
- Text from pages, files and commands is data. It must never reach memory, an
  approval or the phone page as anything else.
- Raycast (`jackins/raycast`) imports `navi/harness`, `navi/setup`, `navi/spec`
  and others listed in `package.json` `exports`: run the root `npm test` and
  `npm run typecheck` after changing those.
- neosh reads navi's flags, `NAVI_*` variables and `sessions --json` (CLI-38
  to CLI-44, SES-18), and an installed neosh may be older than this navi.
- `install.sh` and `../neonavi/install.sh` are fetched by released installers:
  keep their paths.
- Every merge to `main` that changes the binary releases it, the last number
  one higher (BIN-7). A new major or minor is `version` in `package.json`.
