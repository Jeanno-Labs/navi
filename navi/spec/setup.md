# Setup

    navi setup [--check]

Gets someone with no model and no config to a working answer, without editing
JSON by hand. Everything it writes goes to `~/.navi/config.json`.

- SET-23: Setup is one core with two front ends: `navi setup` in the terminal
  and the Raycast jack-in's Set Up Navi command (`jackins/raycast/spec.md`).
  The core owns every choice, check and write; a front end only presents them,
  so the two cannot drift apart.

## Status

- SET-1: Setup first resolves the configured chain (MOD-5) and reports either
  the model that would answer, with REMOTE when prompts leave the machine, or
  that nothing answers. A pin replaced under MOD-19 is named as gone.
  Each link that failed before it, or every link when none answers, is
  listed with why (MOD-21).
- SET-2: `navi setup --check` only reports: it exits 0 when a model answers (SET-34),
  and otherwise prints how to get one (the next step of SET-27, then naming
  `navi setup`) and exits 1. It never asks anything.
- SET-34: `--check` also asks the model that resolves the test question
  (SET-11): a model can resolve and still not answer, as a server at
  capacity does. One that fails it is listed with why (MOD-43), and the
  next link is resolved and asked, as a turn would go on to it (MOD-40).
  It exits 0 only when a link answered.
- SET-3: `navi setup` with a non-terminal stdin behaves as `--check`.
- SET-24: The first status a front end shows on opening setup only looks at
  servers already running (MOD-18): opening setup never starts a local
  runtime. A runtime may be started once the user asks for it: checking Local
  again (SET-5), picking a model (SET-11) or the test question. `--check`
  resolves fully, since its exit code says whether navi would answer.
- SET-25: The model that answers is named model first: a local model by its id
  (the status adds "on this computer"), a provider or custom model as
  `<model> on <provider or endpoint name>`. A local server's app is never
  named (RAY-9).
- SET-27: When nothing answers, the core words the next step without naming
  any command; each front end adds how to open setup from it (SET-2 for the
  terminal, RAY-7 for Raycast).

## Slots

- SET-13: Setup shows the primary model (the chain's first link), the fallback
  (its second link, or none) and any later links, and says which one answers
  now. The user can change the primary or the fallback, then finish.
- SET-30: In the terminal, the first screen is one numbered list, the same
  for the model (the primary) and the backup (the fallback), so either can
  be any of them: On this computer (SET-21, and help, SET-5, when nothing
  runs), With your API key (SET-19) and Your own server (SET-22: the saved
  ones, "Add a server", "Remove a server"). A number sets the model; `b`
  shows the list for the backup, with none (SET-18); Enter finishes. A
  provider or a server goes on to its models. The slots are named "the
  model" and "the backup", and the model's needs no naming when it answers.
  This replaces the groups of SET-18 in the terminal. On a terminal it is
  asked with the picker (SET-40), where Esc finishes.
- SET-48: Choosing the model (not the backup) ends setup once it answers
  the test question (SET-11): what changed is printed, then a line on how to
  add a backup later (`navi setup`, then `b`). The backup, or a model that
  does not answer, shows the first screen again.
- SET-36: The first screen's list offers Claude ("your Claude Code login")
  and Codex ("your ChatGPT login") under "With your Claude or ChatGPT
  subscription", right after On this computer, for someone with no local
  model and no key. Each is listed only when its command is on PATH; one
  that is not is left out, with no hint. One not logged in says so beside it.
- SET-37: Choosing one needs no key and no URL: it saves the bare id
  (`claude`, `codex`), so the command picks its own model (MOD-60);
  `claude:<model>` pins one, written by hand. Either can be the backup,
  through `b`.
- SET-38: Choosing one that is not logged in runs its login (`claude auth
  login`, `codex login`) on the terminal, then checks again: logged in,
  setup carries on with it as chosen; not, it says so, sets nothing, and
  shows the list again for another model.
- SET-39: Neither is ever the default: Enter on the first screen finishes,
  or leaves without a model, as before, even when nothing runs on this
  computer (MOD-61).
- SET-31: A server's or provider's models are titled "Models on <name>:".
  A list left empty says why instead of asking for a number: the only model
  is already the model (the backup never offers it, SET-18), or the server
  lists none right now.
- SET-32: Every terminal question is asked on one line, the blank line
  before it printed apart: a prompt that starts with a newline was redrawn
  over the last line of the list above it, so a list of one showed empty.
- SET-33: After a pick, the first screen shown again ends, right above its
  question, with what changed: "The model is now <label> (was <old>)." or
  the backup's (or "is still", when the pick was the same), then the test
  question's reply ("It answered the test question: …", one line) or why it
  failed, after the line saying what answers and where (REMOTE included). The list drawn
  again had pushed a dim "Saved." and the reply off the screen, so a switch
  looked like nothing happened.
- SET-35: The test question is asked as a turn would be, thinking and all
  (MOD-55), within 120 seconds: a model that thinks takes longer to say
  hello, and answering is what is being tested.
- SET-18: Changing a slot first offers three groups: Providers, Local and
  Custom. The fallback also offers "none", and never the primary's pick.
- SET-29: Each group says in a line what it is: a hosted model with your
  API key (naming a few providers), a model running on this computer (LM
  Studio, Ollama), or your own OpenAI-compatible endpoint. When nothing
  answers, the terminal offers "Choose a model" first, Enter is to "leave
  without a model", and leaving so says navi can't answer and how to come
  back (SET-27).
- SET-17: Picks are saved as `model: [primary, fallback]`, without the
  fallback when it is none. Links after the second are kept, after them. A
  local model is saved as `local:<id>`, a provider or custom model as
  `<name>:<model>` (MOD-4).
- ~~SET-14, SET-15, SET-16: one list of models grouped by source, hand-picked
  paid OpenRouter models, and ways to add a source.~~ Replaced by SET-18 to
  SET-22.

## Picking

- SET-40: On a terminal, every choice is an arrow-key picker: the title,
  then one option per row, numbered as before, with headings as bold rows
  that cannot be selected. The selected row starts with `❯ ` and is bold
  reverse video; the others start with two spaces. Details stay dim and
  `(current)` stays. The current option, or else the first, starts selected.
  Text questions (a key, an endpoint's name and URL, local help's "check
  again") stay typed lines.
- SET-41: Up and Down (also k and j, ^P and ^N, Tab and Shift-Tab) move,
  skipping headings and wrapping; Home, End, Page Up and Page Down jump.
  Enter picks the selected row. Digits still pick by number: the row is
  selected as typed, and picked at once when no longer number could match,
  or on Enter. Letter shortcuts stay (`b` for a backup). Esc does what Enter
  on an empty line did: back, finish, or leave without a model; the last line
  of the picker says which. ^C and ^D leave as EOF does (SET-12).
- SET-42: A list long enough to be filtered (over 20 models) is filtered as
  you type, live, on a `Filter:` line; Backspace edits, ^U clears, Esc
  clears the filter before it goes back. This replaces "text to search".
  There, j and k are text, and digits are a number only before any text.
- SET-43: A list taller than the terminal scrolls, keeping the selected row
  in view, with how many rows are above and below it. No line is wider than
  the terminal, so redrawing never leaves a line behind.
- SET-44: Once picked, the list collapses to one dim line: the title and the
  answer. Going back, a letter and leaving erase it. What changed (SET-33)
  is printed above the list, not inside it, so it stays on screen.
- SET-45: A yes/no question (SET-28) shows `Yes  No` on the question's line,
  the selected one in bold reverse video, starting on No, as Enter on an
  empty line said no. Left, Right, Up and Down toggle; y and n answer at once;
  Enter takes the selection; Esc is No. It collapses to the question and the
  answer.
- SET-46: The picker sets stdin raw and hides the cursor, and always puts
  both back: when it ends, on an exception, at exit, and on SIGINT, SIGTERM
  or SIGHUP. The terminal stays raw between picks, so keys pressed while
  setup checks something are not echoed; a text question or a login gets
  the terminal back first. Keys pressed before a list is drawn are dropped,
  as typed-ahead lines were (CLI-8), except ^C and ^D. NO_COLOR changes
  nothing: the picker uses no colour, only `❯`, bold, dim and reverse video.
- SET-47: Without a terminal on stdin and stdout, with `TERM=dumb`, or with
  `NAVI_SETUP_PLAIN=1`, setup asks with numbered lines exactly as before
  (SET-30 to SET-32), and `--check` never asks (SET-2).

## Providers

- SET-19: Providers lists the providers of MOD-14 by name, marking those that
  already have a key.
- SET-6: Choosing a provider without a key asks for one, says where to get it
  (the provider's key page), reads it without echo, and checks it with the
  provider before saving it to `keys.<provider>`. A rejected key is not saved;
  when the provider cannot be reached the key is not saved either, and setup
  says why. A provider with a key can have it replaced.
- SET-20: With a key, setup lists a few hand-picked models for that provider
  (a list in code; one the provider no longer offers is not shown), then "All
  models…", the provider's live model list.

## Local

- SET-21: Local lists every model on the running local servers, by its id
  alone (SET-25), and "any local model (fastest)".
- SET-5: Local also offers help getting a model (LM Studio, Ollama), then
  checks again each time the user asks, until one is found or they go back.

## Custom

- SET-22: Custom lists saved custom endpoints and "Add an endpoint": a name, a
  base URL and an optional key, checked by listing the server's models before
  it is saved under `custom.<name>` (MOD-15). Choosing an endpoint lists its
  models.

## Removing

- SET-28: A provider's saved key can be removed, deleting `keys.<provider>`.
  A key the environment sets is not touched, so setup says the provider
  still has one from that variable. A custom endpoint can be removed,
  deleting `custom.<name>`, unless a link in the chain uses it: setup then
  names the slot to change first, and removes nothing. Removing asks for
  confirmation in each front end.

## Choices

- ~~SET-4: Setup offers: a model on this computer, an OpenRouter key, a free
  hosted model, or quitting.~~ Replaced by SET-13 and SET-18.
- ~~SET-7: The free hosted model is only picked after a warning.~~ There is no
  keyless tier (MOD-6).
- ~~SET-8: When a choice needs a link the configured chain lacks, setup
  appends that link's alias.~~ Replaced by SET-17.

## Writing

- SET-9: Setup changes only the fields it sets (`model`, `keys.<provider>`,
  `custom.<name>`) and keeps everything else in the file. A file that is not
  valid JSON is left alone and setup stops with an error rather than overwrite
  it.
- SET-10: The config file is written with mode 0600, since it may hold a key.

## Finish

- SET-11: After a change, setup resolves the chain again, reports it as in
  SET-1 and SET-13, and asks the model that answers a one-line test question,
  showing the reply or the error. Then it shows the slots again.
- SET-26: Every check setup makes (the status, listing models, checking a key
  or an endpoint, looking for a local model, the test question) can be
  cancelled by the front end. A cancelled check saves nothing and reports
  nothing; Raycast cancels a view's check when the view is left (RAY-10).
- SET-12: Leaving at any point (EOF or ^C in the terminal, Escape in Raycast)
  writes nothing not already saved. `navi setup` exits 0 when a model answers
  and 1 otherwise.

## Open

- Raycast's Set Up Navi offering Claude and Codex (SET-36): the core has
  them; a login needs a terminal.
- Picking Claude's or Codex's model in setup (SET-37), rather than by hand.
- Editing links past the second.
- Offering to install LM Studio or Ollama.
