# Sessions

- SES-1: History lives in `~/.navi/sessions/<hash>.json`, where the hash is
  the first 16 hex chars of sha256 of the working directory path.
- SES-2: One history per directory. A follow-up in the same directory continues
  it; another directory never sees it.
- SES-3: `navi -p <prompt>` continues this directory's history; bare `navi`
  starts a new one. `--resume` (or `-r`) makes the bare form continue too. When
  continuing with N > 0 messages, "· continuing (N messages)" is printed on
  stderr. Saving overwrites.
- ~~SES-4: Only the last 20 messages are kept.~~ Replaced by SES-7 to SES-10.
- SES-5: A missing or malformed file is treated as empty, never as an error.
- SES-12: A file holds `{ "cwd": <directory>, "messages": [...] }`, so a
  listing can name the directory. A file that is a bare array, as written
  before, still loads, as a history whose directory is unknown.
- SES-6: The sessions directory is created 0700 and files are written 0600.

## Compaction

History is unbounded until it no longer fits the model; then the older part is
summarised, in place, by the session's model.

- SES-7: Tokens are estimated as characters of the serialised messages divided
  by four. No tokenizer is required.
- SES-8: Before each turn, if the estimated tokens of the system prompt plus
  history exceed 70% of the resolved context window, the history is compacted.
  Otherwise it is sent as is.
- SES-9: Compaction keeps a tail of the most recent messages, up to a third of
  that budget, cut so the tail begins at a user message and a tool call is never
  separated from its result. Everything before the tail is replaced by one user
  message holding a model-written summary, followed by an assistant
  acknowledgement.
- SES-10: If the summary call fails, the head is dropped without a summary
  rather than the turn failing. When no tail fits, the whole history is
  summarised.
- SES-11: The compacted history is what gets saved, so the file stays bounded.
  "· compacted N messages" is printed on stderr when it happens.
- SES-23: Within a turn, before each step after the first, the same limit
  holds. Over it, the turn's earlier steps are summarised in a note of navi's
  above the turn's prompt, which stays as it was written, and the model goes
  on from its latest steps: up to a third of the budget, and always the last
  one. The conversation before the turn is summarised on its own (SES-9),
  unless it is under a tenth of the budget, so the prompt can still be asked
  again from what came before it (HAR-13, RAY-19, JOB-42). A call is never
  separated from its result. That is what is saved, too. Nothing is summarised
  when it would free less than a fifth of the budget, or once the turn is
  stopped; a summary that fails leaves the steps out and says so.
- SES-24: Within a turn the size is the larger of the estimate (SES-7) and
  what the backend counted for the step before plus that step's results; when
  the backend counts more than the estimate, what is kept shrinks to match.

## Managing them

- SES-13: `navi sessions` lists every saved history, most recently used
  first: its directory (or that it is unknown), how many messages, and how
  long ago it was used. This directory's is marked. Nothing is changed.
  Running ones come first (SES-21).
- SES-14: `navi sessions clear` deletes this directory's history;
  `navi sessions clear <directory>` that directory's; `navi sessions clear
  --all` every one. Each says what it deleted, or that there was nothing.
  Only files in the sessions directory are touched.
- SES-15: `navi sessions show [<directory>]` prints that directory's saved
  conversation (this one's unless given) as Markdown on stdout, plain so it
  can be kept in a file: a heading naming the directory, each prompt under
  `## You` with the names of files sent with it, then under one `## navi`
  what navi said and the tools it used, in the order they came, a tool a
  line (the command, path or address, cut short; never its output).
  Nothing is changed.
- SES-16: A summary left by compaction (SES-9) shows as `## Earlier,
  summarised`; what navi itself told the model at the start of a turn (an
  undo, a redo, an escalation) shows as a quote beginning `navi:`, apart
  from what the user typed. Reasoning is not shown.
- SES-17: With no conversation saved for the directory it says so on stderr
  and exits 1.
- SES-18: A conversation kept under `--session <name>` (CLI-39) keeps the
  name in its file. `navi sessions --json` prints, most recently used first,
  a line of JSON for each saved conversation: `name` (when it has one),
  `cwd` (when known), `messages`, `used` (ISO time), `ago` (as SES-13 says
  it) and `last`, the last thing the user asked (navi's notes left out), so
  a program such as neosh can offer one to resume (NSH-55).

## Running ones

- SES-19: While navi holds a conversation (on a terminal, from a pipe, or
  asked from a shell such as neosh), it keeps `~/.navi/live/<pid>.json`
  (directory 0700, file 0600): its pid, directory, saved conversation (none
  with `--new`), `--session` name, model, state, since when, the last prompt
  (cut at 80 characters), and its tmux pane and server (`$TMUX_PANE`,
  `$TMUX`). The state is `idle` at the `navi>` prompt, `thinking` while a turn
  runs, `waiting` while a question waits on the user. The file is written
  whole (aside, then renamed) and removed when navi exits.
- SES-20: A file whose process is gone is not listed, and the reader deletes
  it.
- SES-21: `navi sessions` lists the running ones first, under `Running`:
  waiting on the user first, then thinking, then idle, longest in that state
  first; each with its state, how long in it, its directory (or `--session`
  name), its last prompt and its tmux pane. The saved ones follow under
  `Saved` as SES-13 says, without those running. Every line is numbered,
  running and saved in one count. `--json` (SES-18) adds `live` (`pid`,
  `state`, `since`, `pane` when in tmux) to a saved one that is running.
- SES-22: `navi sessions <n>` goes to that one. A running one in tmux is
  switched to (`tmux switch-client -t <pane>`, or `attach-session` from
  outside tmux); one outside tmux is named by its terminal and pid, exit 1.
  For a saved one it prints the command that continues it (`cd <dir> && navi
  -r`, or `navi --session <name> -r`). A number not listed is an error, exit
  1.
