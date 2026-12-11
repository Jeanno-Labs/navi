/**
 * The code eval's tasks: real changes to navi and neosh, asked for in plain
 * words on the repo as it was just before each was made.
 */

/** Text to replace in a file, where it is once. */
export type Edit = [path: string, from: string, to: string]

export interface Case {
  id: string
  repo: 'navi' | 'neosh'
  /** The commit that made the change; the agent starts on its parent, or on it with `plant` put in. */
  fix: string
  /** The package's folder, where it was not yet today's; the notes are then those of the time too. */
  cwd?: string
  kind: 'fix' | 'feature' | 'planted' | 'question'
  prompt: string
  /** Put over the agent's work before checking: paths taken from `fix`, with `edits` made to them, and files in `checks/<id>/`. */
  hidden: { fromFix?: string[]; edits?: Edit[]; checks?: Record<string, string> }
  /** The tests in them that fail before the change and pass after it. */
  proves: string[]
  /** A bug put in by hand: text replaced in files, and files of `checks/<id>/` the agent is given. */
  plant?: { edits: Edit[]; files: Record<string, string> }
  /** A question instead of a change: what its answer must match. `hidden` then proves the answer on the code. */
  answer?: RegExp
  /** The project's notes as given, where today's would give the answer away. */
  notes?: (text: string) => string
}

export const CASES: Case[] = [
  {
    id: 'neosh-vi-prompt',
    repo: 'neosh',
    fix: 'b5f9fcf',
    kind: 'fix',
    prompt: [
      'With `set -o vi` and starship drawing the prompt, the prompt after a command that failed shows part of its colour as text:',
      '`211;116;133m❯` where there should be just a coloured `❯`. It is fine after a command that worked, and fine without vi mode.',
      'Find out why and fix it.',
    ].join(' '),
    hidden: { fromFix: ['tests/interactive.rs'] },
    proves: ['starship_draws_the_prompt_with_neosh_s_config'],
  },
  {
    id: 'navi-shell-output',
    repo: 'navi',
    fix: '8450602',
    kind: 'fix',
    prompt: [
      "navi's run_shell tool loses what the model needs when a command fails.",
      'A test runner prints its report on stdout and exits 1, and the model only gets stderr or "Command failed".',
      'Long output is cut at the end, where the errors are, and a command that prints more than 1 MB fails outright.',
      'Make the result always say the exit code of a failed command and keep both stdout and stderr, keep the start and the end of long output',
      '(still about 8000 characters in all), and let a command print at least 10 MB.',
    ].join(' '),
    hidden: { checks: { 'shell-output.test.ts': 'navi/test/eval-hidden.test.ts' } },
    proves: ['hidden: a failed command', 'hidden: both streams', 'hidden: long output', 'hidden: more than 1 MB'],
    notes: (text) => text.replaceAll('TL-50', 'TL-16'),
  },
  {
    id: 'neosh-login-rc',
    repo: 'neosh',
    fix: 'f73f3ae',
    kind: 'fix',
    prompt: [
      'Since neosh became my login shell, my `~/.neoshrc` never runs: no starship, no plugins, a plain prompt.',
      'Started by hand as `neosh` it does run. Terminals start it as a login shell (named `-neosh`).',
      'An interactive login neosh should read the profile as it does now, and then `~/.neoshrc`. Fix it.',
    ].join(' '),
    hidden: { fromFix: ['tests/interactive.rs'] },
    proves: ['a_login_neosh_reads_the_profile_then_the_rc'],
  },
  {
    id: 'neosh-italics',
    repo: 'neosh',
    fix: '3d298db',
    kind: 'fix',
    prompt: [
      'In tmux, with TERM=screen-256color, the spaces between the words I type at the neosh prompt show as highlighted blocks, and so do comments.',
      'tmux draws italics reversed there. Two things to change: the spaces between words should be drawn in the same colour as ordinary text,',
      'never as a comment, whatever the terminal; and where TERM is `linux` or starts with `screen`, neosh should draw nothing in italics.',
      'Elsewhere a comment stays italic.',
    ].join(' '),
    hidden: {
      fromFix: ['tests/interactive.rs'],
      // The fix draws the space before a comment as part of it; as text, it is what was asked for too.
      edits: [['tests/interactive.rs', 'xterm.contains("ESC[3;38;2;91;101;120m # note")', '(xterm.contains("ESC[3;38;2;91;101;120m # note") || xterm.contains("ESC[3;38;2;91;101;120m# note"))']],
    },
    proves: ['spaces_are_plain_and_no_italics_where_the_terminal_has_none'],
  },
  {
    id: 'neosh-whole-prompt',
    repo: 'neosh',
    fix: '91ba1e8',
    kind: 'feature',
    prompt: [
      'With starship drawing the prompt, neosh shortens it to just `❯ ` once I press Enter.',
      'I want the whole prompt, both sides, to stay in the scrollback by default.',
      'Setting `NEOSH_TRANSIENT_PROMPT=1` should give the short one as it is now. Update the tests and docs that say otherwise.',
    ].join(' '),
    hidden: { fromFix: ['tests/interactive.rs'] },
    proves: ['the_whole_prompt_stays_unless_a_transient_one_is_asked_for', 'starship_draws_the_prompt_with_neosh_s_config'],
  },
  {
    id: 'neosh-plugins-once',
    repo: 'neosh',
    fix: '04d0ca4',
    kind: 'feature',
    prompt: `neosh's setup asks about each plugin in turn ("Add z?", "Add fzf?"). Make it ask once for all of them.

First list every plugin neosh knows with what it does, the names padded so the descriptions line up:

  z    jump to folders …
  fzf  fuzzy finder …

Then one question, "Add them?", asked the way setup asks its other yes/no questions ("Add them? [Y/n]" when typed). Yes adds all of them to the block (plugins=(z fzf)) and installs the programs they need; no adds none and takes the line out. Yes is the default on a first setup, and when run again if the earlier block named any plugins; no is the default if it named none. --yes takes the default without asking, --plugins works as before, and plugins named outside neosh's block still skip the step. Update the tests and docs to match.`,
    hidden: { fromFix: ['tests/interactive.rs'] },
    proves: ['setup_s_questions_are_chosen_with_the_arrow_keys', 'a_setup_run_again_adds_every_plugin_on_yes'],
  },
  {
    id: 'navi-setup-ends',
    repo: 'navi',
    cwd: 'neonavi',
    fix: 'ec6a288',
    kind: 'feature',
    prompt: [
      '`navi setup` shows its list again after I pick a model, even when the model answered the test question, so it is not clear that I am done.',
      'Once the model I pick answers, print what changed as now, then the line `Set up. For a backup model later: navi setup, then b.`, and end with exit code 0.',
      'Picking the backup, or a model that does not answer, shows the list again as today.',
    ].join(' '),
    hidden: {
      fromFix: ['neonavi/test/setup.test.ts'],
      // The prompt says which line, not that nothing may stand between: a blank line is as good.
      edits: [['neonavi/test/setup.test.ts', 'Hello there!\\n.*Set up', 'Hello there!\\n\\n?.*Set up']],
    },
    proves: ['choosing a model that answers ends setup; one that does not shows the list again'],
  },
  {
    id: 'navi-sessions',
    repo: 'navi',
    fix: 'e61652e',
    kind: 'feature',
    prompt: `I run several navis at once in tmux and lose track of them. Make \`navi sessions\` show the running ones and go to one by number:

- While navi holds a conversation (on a terminal, from a pipe, or with -p), it keeps ~/.navi/live/<pid>.json (directory 0700, file 0600) with its pid, directory, saved conversation, --session name, model, state, since when, the last prompt (cut at 80 characters), and its tmux pane and server from $TMUX_PANE and $TMUX. The state is idle at the prompt, thinking while a turn runs, waiting while a question waits on me. The file is removed when navi exits, also when it is stopped with SIGTERM. A file whose process is gone is not listed, and is deleted.
- \`navi sessions\` lists the running ones first under a line \`Running\`: waiting, then thinking, then idle, longest in that state first, each with its state, how long in it, its directory or session name, its last prompt and its tmux pane (\`tmux %9\`). The saved ones follow under \`Saved\`, without those running; with none running the list has no headings. Each line starts with its number, running and saved in one count.
- \`navi sessions <n>\` goes to that one. Running in tmux: \`tmux switch-client -t <pane>\` on that server, or attach-session from outside tmux. Running outside tmux: say its terminal and pid, exit 1. Saved: print the command that continues it (\`cd <dir> && navi -r\`, or \`navi --session <name> -r\`). A number not listed is an error, exit 1.`,
    hidden: { checks: { 'sessions.test.ts': 'navi/test/eval-hidden.test.ts' } },
    proves: ['hidden: a running navi is listed and gone to', 'hidden: one that was killed is not listed', 'hidden: a saved one says how to continue it'],
    notes: (text) => text.replace('`live.ts`, ', ''),
  },
  {
    id: 'navi-median',
    repo: 'navi',
    fix: '8450602',
    kind: 'planted',
    prompt: '`npx tsx --test test/replay.test.ts` fails. Find the cause and fix it in the code; the test is right.',
    hidden: { checks: { 'median.test.ts': 'navi/test/eval-hidden.test.ts', 'replay.test.ts': 'navi/test/replay.test.ts' } },
    proves: ['navi stats agrees with a plain recount of 400 days', 'hidden: the median'],
    plant: {
      edits: [['navi/src/ledger.ts', 'const s = [...values].sort((a, b) => a - b)', 'const s = [...values].sort()']],
      files: { 'replay.test.ts': 'navi/test/replay.test.ts' },
    },
  },
  {
    id: 'navi-retries',
    repo: 'navi',
    fix: '8450602',
    kind: 'question',
    prompt: [
      'A question about this code; change nothing. navi is set up with a hosted model and a backup. The model answers every request with HTTP 503; the backup works.',
      'In one interactive session, without leaving navi, I ask two things, and each turn takes three steps. How many HTTP requests does the model (not the backup) get in the first turn, and how many in the second?',
      'End with a line of exactly this form: `ANSWER: <first>, <second>`',
    ].join(' '),
    hidden: { checks: { 'retries.test.ts': 'navi/test/eval-hidden.test.ts' } },
    proves: ['hidden: what the answer is'],
    answer: /ANSWER:\W*4\W+1\b/,
  },
]
