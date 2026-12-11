# Code eval

2026-12-11, navi at 8450602. Run with `npx tsx eval/code/run.ts`; what each setup is, and how a task is checked, is there.

| Setup | Passed | Median time | Median steps | Tokens in (cached) | Tokens out |
|---|---|---|---|---|---|
| Claude Code, Sonnet | 10 of 10 | 63 s | 10 | 3185k (2936k) | 56k |
| navi, Sonnet | 3 of 10 | 40 s | 2 | 514k (122k) | 51k |
| navi, Muse Ember | 4 of 10 | 306 s | 32 | 16391k (15133k) | 424k |

| Task | Setup | | Time | Steps | Tools | Why it failed |
|---|---|---|---|---|---|---|
| neosh-vi-prompt | claude-code | ✓ | 54 s | 9 | 8 |  |
| neosh-vi-prompt | navi-sonnet | ✗ | 6 s | 1 | 0 | changed nothing |
| neosh-vi-prompt | navi-muse | ✗ | 297 s | 32 | 42 | ran out of steps; changed nothing |
| navi-shell-output | claude-code | ✓ | 71 s | 7 | 6 |  |
| navi-shell-output | navi-sonnet | ✗ | 65 s | 1 | 0 | changed nothing |
| navi-shell-output | navi-muse | ✗ | 406 s | 32 | 60 | ran out of steps; not fixed: hidden: a failed command; hidden: both streams; hidden: long output; hidden: more than 1 MB; broke: run_shell output is cut at 8000 characters, says when there is none, an |
| neosh-login-rc | claude-code | ✓ | 54 s | 10 | 10 |  |
| neosh-login-rc | navi-sonnet | ✓ | 63 s | 12 | 15 |  |
| neosh-login-rc | navi-muse | ✗ | 337 s | 32 | 43 | ran out of steps; broke: a_login_shell_named_dash_neosh_reads_the_profile_then_the_rc; an_interactive_login_neosh_reads_the_profile_then_the_rc; an_interactive_login_neosh_with_norc_reads_no_rc |
| neosh-italics | claude-code | ✓ | 311 s | 15 | 14 |  |
| neosh-italics | navi-sonnet | ✗ | 52 s | 1 | 0 | changed nothing |
| neosh-italics | navi-muse | ✗ | 1219 s | 64 | 101 | ran out of steps; does not build |
| neosh-whole-prompt | claude-code | ✓ | 341 s | 21 | 19 |  |
| neosh-whole-prompt | navi-sonnet | ✗ | 6 s | 1 | 0 | changed nothing |
| neosh-whole-prompt | navi-muse | ✗ | 205 s | 32 | 64 | ran out of steps; changed nothing |
| neosh-plugins-once | claude-code | ✓ | 256 s | 11 | 11 |  |
| neosh-plugins-once | navi-sonnet | ✓ | 80 s | 9 | 17 |  |
| neosh-plugins-once | navi-muse | ✓ | 644 s | 64 | 101 |  |
| navi-setup-ends | claude-code | ✓ | 30 s | 9 | 8 |  |
| navi-setup-ends | navi-sonnet | ✗ | 78 s | 9 | 8 | not fixed: choosing a model that answers ends setup; one that does not shows the list again |
| navi-setup-ends | navi-muse | ✓ | 314 s | 32 | 42 |  |
| navi-sessions | claude-code | ✓ | 398 s | 18 | 20 |  |
| navi-sessions | navi-sonnet | ✗ | 5 s | 1 | 0 | changed nothing |
| navi-sessions | navi-muse | ✗ | 171 s | 32 | 59 | ran out of steps; changed nothing |
| navi-median | claude-code | ✓ | 22 s | 8 | 8 |  |
| navi-median | navi-sonnet | ✗ | 9 s | 2 | 1 | changed nothing |
| navi-median | navi-muse | ✓ | 105 s | 11 | 11 |  |
| navi-retries | claude-code | ✓ | 14 s | 4 | 3 |  |
| navi-retries | navi-sonnet | ✓ | 28 s | 5 | 6 |  |
| navi-retries | navi-muse | ✓ | 24 s | 9 | 14 |  |
