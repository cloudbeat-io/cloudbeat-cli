---
description: Fix a failing CloudBeat test - one Test Health flagged as broken or flaky, or one from a failure export CloudBeat wrote to a shared folder - fix it locally, verify it, and put it back into the runs.
argument-hint: "[test name, case id, export folder or *.cb-failures.zip]"
---

# /cloudbeat-fix - fix a failing CloudBeat test

Follow the `cb-fix` skill: `.claude/skills/cb-fix/SKILL.md`.

In this project the setup wizard is installed too: when `cb --json whoami` fails with `not_logged_in`,
`invalid_api_key` or `connection_failed` and the user wants to connect to CloudBeat (rather than work from a failure
export), follow `.claude/skills/cloudbeat-setup/questions/01-connect.md`, then continue with the skill. For upload
projects, `/cloudbeat-sync` delivers the fixed code to a CloudBeat this machine can reach.

Request: $ARGUMENTS
