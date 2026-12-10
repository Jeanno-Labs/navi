# Project context

- CTX-1: Starting at the working directory, every `NAVI.md` on the way up is
  collected, root-first, so a package inside a monorepo gets the repo's context
  before its own.
- CTX-6: A directory with no `NAVI.md` gives its `AGENTS.md`, or with neither
  its `CLAUDE.md`: one file a directory, so a project set up for another agent
  needs nothing new. An empty `NAVI.md` still counts, and keeps the others out.
- CTX-2: The walk stops at the first directory containing `.git`, at the home
  directory, or at the filesystem root, whichever comes first. That directory's
  file is included; nothing above it is.
- CTX-3: Each file is prefixed with a `# <absolute path>` heading and the files
  are joined with a blank line.
- ~~CTX-4: The joined text is cut at 8000 characters.~~ Replaced by CTX-7:
  root-first, that cut the file nearest the work.
- CTX-7: The files have 8000 characters between them, the nearest to the
  working directory served first. One that does not fit is cut and marked
  `…[context truncated: the rest is in <path>]`, so the model can read on.
- CTX-5: None of these files means no context section in the prompt at all.
