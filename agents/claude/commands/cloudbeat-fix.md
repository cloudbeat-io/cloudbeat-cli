---
description: Fix a test that CloudBeat Test Health flagged as broken or flaky - download its failure context, fix the test locally, verify it, and put it back into the suite runs.
argument-hint: "[test name or case id]"
---

# /cloudbeat-fix - fix a broken CloudBeat test

You fix one test that CloudBeat Test Health flagged (broken, regressed, flaky or environment), using the failure context CloudBeat collected. CloudBeat itself does not use AI here: you do the analysis, on this machine.

Read `.claude/skills/cloudbeat-setup/reference/cli.md` for how to invoke the CLI and its JSON contract (`cb` below is the CLI, always with `--json` unless said otherwise). The ground rules of `.claude/skills/cloudbeat-setup/SKILL.md` apply: **no secrets in the chat**, and **no changes to application code**.

1. **Connection.** `cb --json whoami` - if it fails (`not_logged_in`, `invalid_api_key`, `connection_failed`), follow `.claude/skills/cloudbeat-setup/questions/01-connect.md`, then continue.
2. **Project.** The CLI takes the project from `--project`, the `CB_PROJECT` environment variable, or the "project id / name / type" line in `.cloudbeat/setup.md`. If a command fails with `invalid_args` asking for the project, ask the user for the project name (offer the names from `cb --json project list`) and pass `--project "<name>"` to every command below.
3. **Pick the test.**
   - An argument was given -> that is the test (a name like `Checkout › Apply promo code`, or a numeric case id).
   - Otherwise run `cb --json tests broken` (add `--all` if the user asked for flaky or environment ones too). No items -> say there is nothing to fix and stop. One item -> confirm it with the user. Several -> show them as a short table (name, status, handling, reason) and ask which one to fix.
4. **Download the context.** `cb --json tests fix "<test>"`. `not_found` -> the name must match the test name in CloudBeat exactly; show the names from `tests broken` and ask again. Mention any `warnings` (failed downloads) - the fix can go on without them.
5. **Read** the `prompt` file (`PROMPT.md`) from the result and follow it; read `context.md` next to it. It says what failed and why, where the test likely lives, which evidence is there (screenshots of the failure and of the last passing run, Playwright trace, logs), the run time the test wastes (*Optimization*: explicit sleeps, over-long timeouts, with the numbers behind them), and the follow-up command. Look at the screenshots - you can read images.
6. **Fix.** Show the user the root cause and the planned change (files and diff) and wait for approval before editing. Change only test code, and as little as needed. If PROMPT.md has an *Optimization* section, include it in the same change: replace each explicit sleep with a wait for the element or condition, and lower each listed timeout to the suggested value - show the user the evidence (e.g. "succeeds within 2.5 s in 7 runs, timeout 30 s → 5 s"). Do not change what the test checks. If the evidence points to a product defect, or to the environment only, do not change anything: explain the evidence and stop. A **regressed** test is a product defect by default (it passed before and now fails the same way every run): only change it if the evidence shows the application's behaviour changed on purpose.
7. **Verify locally.** Run just this test with the project's test command, until it passes (several times for a flaky test). If it cannot run locally (missing credentials, environment not reachable), say so - do not claim it passes.
8. **Back into the runs.** Once it passes, run the follow-up command from PROMPT.md with a one line note of what changed, e.g. `cb --json tests unquarantine "<test>" --note "locator updated"` (or `tests stop-ignoring` for an ignored test). Report the new handling from `item.handling`: `verifying` means CloudBeat confirms the fix after `item.passesToConfirm` passes in a row.
9. **Wrap up.** Summarize: root cause, files changed, optimizations applied and the time they save per run, local result, new handling in CloudBeat. Do not commit or push unless the user asks; remind them that CloudBeat runs the committed code (Git projects need a push, upload projects `/cloudbeat-sync`). The `.cloudbeat/fix/` folder is git-ignored and can be deleted.

Request: $ARGUMENTS
