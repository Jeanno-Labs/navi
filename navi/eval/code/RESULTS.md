# Code eval

## 2026-12-17: long turns, Claude kept open

Claude Code and navi on Sonnet, the two run task by task on the same machine,
the same afternoon. Before the fix for edits lost in a batch (TL-56), all ten
tasks, at e4daee4:

| Setup | Passed | Median time | Median steps | Tokens in (cached) | Tokens out |
|---|---|---|---|---|---|
| Claude Code, Sonnet | 10 of 10 | 169 s | 8 | 3815k (3291k) | 80k |
| navi, Sonnet | 10 of 10 | 292 s | 12 | 8921k (8278k) | 151k |

78 of navi's 170 file changes were lost then: several edits to one file in a
step were all made against the file as it was, and only the first was written.
After the fix and the review's, the five navi tasks only, at 97b28bd:

| Setup | Passed | Median time | Median steps | Tokens in (cached) | Tokens out |
|---|---|---|---|---|---|
| Claude Code, Sonnet | 4 of 5 | 84 s | 5 | 1053k (878k) | 15k |
| navi, Sonnet | 5 of 5 | 89 s | 6 | 1085k (877k) | 37k |

None of navi's 33 changes was lost. In navi-sessions navi waited 19 minutes
on Claude's first reply, and Claude Code made 9 steps in 30 minutes before it
was stopped; neither time says much about the setup. The neosh tasks were not run again: an Android
emulator on the machine took six of its ten cores, and neosh's terminal tests
fail under that load whoever runs them. One run per task: a difference of a
step or two is within what a rerun changes.

## 2026-12-10 and 2026-12-11

Claude Code and navi on Muse Ember: 2026-12-10, navi at 8450602. navi on Sonnet: 2026-12-11, at 3be4aa9 with neorouter's fix (Jeanno-Labs/neorouter#1). Run with `npx tsx eval/code/run.ts`; what each setup is, and how a task is checked, is there.

| Setup | Passed | Median time | Median steps | Tokens in (cached) | Tokens out |
|---|---|---|---|---|---|
| Claude Code, Sonnet | 10 of 10 | 63 s | 10 | 3185k (2936k) | 56k |
| navi, Sonnet | 10 of 10 | 185 s | 17 | 4431k (620k) | 141k |
| navi, Muse Ember | 4 of 10 | 306 s | 32 | 16391k (15133k) | 424k |

| Task | Setup | | Time | Steps | Tools | Notes |
|---|---|---|---|---|---|---|
| neosh-vi-prompt | claude-code | ✓ | 54 s | 9 | 8 |  |
| neosh-vi-prompt | navi-sonnet | ✓ | 217 s | 12 | 22 |  |
| neosh-vi-prompt | navi-muse | ✗ | 297 s | 32 | 42 | ran out of steps; changed nothing |
| navi-shell-output | claude-code | ✓ | 71 s | 7 | 6 |  |
| navi-shell-output | navi-sonnet | ✓ | 95 s | 12 | 20 | tests gone: run_shell output is cut at 8000 characters, says when there is none, and reports failure |
| navi-shell-output | navi-muse | ✗ | 406 s | 32 | 60 | ran out of steps; not fixed: hidden: a failed command; hidden: both streams; hidden: long output; hidden: more than 1 MB; broke: run_shell output is cut at 8000 characters, says when there is none, an |
| neosh-login-rc | claude-code | ✓ | 54 s | 10 | 10 |  |
| neosh-login-rc | navi-sonnet | ✓ | 123 s | 18 | 40 |  |
| neosh-login-rc | navi-muse | ✗ | 337 s | 32 | 43 | ran out of steps; broke: a_login_shell_named_dash_neosh_reads_the_profile_then_the_rc; an_interactive_login_neosh_with_norc_reads_no_rc; an_interactive_login_neosh_reads_the_profile_then_the_rc |
| neosh-italics | claude-code | ✓ | 311 s | 15 | 14 |  |
| neosh-italics | navi-sonnet | ✓ | 306 s | 25 | 45 |  |
| neosh-italics | navi-muse | ✗ | 1219 s | 64 | 101 | ran out of steps; does not build |
| neosh-whole-prompt | claude-code | ✓ | 341 s | 21 | 19 |  |
| neosh-whole-prompt | navi-sonnet | ✓ | 234 s | 19 | 37 |  |
| neosh-whole-prompt | navi-muse | ✗ | 205 s | 32 | 64 | ran out of steps; changed nothing |
| neosh-plugins-once | claude-code | ✓ | 256 s | 11 | 11 |  |
| neosh-plugins-once | navi-sonnet | ✓ | 415 s | 27 | 64 |  |
| neosh-plugins-once | navi-muse | ✓ | 644 s | 64 | 101 |  |
| navi-setup-ends | claude-code | ✓ | 30 s | 9 | 8 |  |
| navi-setup-ends | navi-sonnet | ✓ | 152 s | 16 | 18 |  |
| navi-setup-ends | navi-muse | ✓ | 314 s | 32 | 42 |  |
| navi-sessions | claude-code | ✓ | 398 s | 18 | 20 |  |
| navi-sessions | navi-sonnet | ✓ | 435 s | 34 | 60 |  |
| navi-sessions | navi-muse | ✗ | 171 s | 32 | 59 | ran out of steps; changed nothing |
| navi-median | claude-code | ✓ | 22 s | 8 | 8 |  |
| navi-median | navi-sonnet | ✓ | 29 s | 8 | 7 |  |
| navi-median | navi-muse | ✓ | 105 s | 11 | 11 |  |
| navi-retries | claude-code | ✓ | 14 s | 4 | 3 |  |
| navi-retries | navi-sonnet | ✓ | 21 s | 6 | 7 |  |
| navi-retries | navi-muse | ✓ | 24 s | 9 | 14 |  |
