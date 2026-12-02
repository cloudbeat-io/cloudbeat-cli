# Oxygen

Oxygen has its own browser session, recorder and agent skills: **don't use playwright-cli or Playwright codegen
here, and don't install them.** This skill still covers what Oxygen's skills don't: the input (above all an Xray
test case read through CloudBeat), the gaps, the checks for an existing test, and the Xray link. Exploring the
app, writing the script and repairing it follow Oxygen's own workflow.

## Detect

`oxygen.conf.js` in the project, `oxygen-cli` in `package.json`, or `.js` scripts written against Oxygen's
modules (`web.init()`, `web.open(...)`, `po.<page>.<element>`, a `// oxygen-tags:` comment).

## Tooling

1. Find the CLI: `npx --no-install oxygen --version`, then `oxygen --version` (with only a global install the
   `npx` form fails with "could not determine executable": expected). Sessions and recording need Oxygen 2.0 or
   later; with an older one, ask the user to update `oxygen-cli`.
2. Oxygen's own skills: `oxygen-author` (manual test case → verified test), `oxygen-write` (script rules,
   locators, page objects, parameters, credentials), `oxygen-setup` (layout), `oxygen-triage` (failures). Check
   the agent's skills folder; when they're missing, `oxygen skills install` (add `--agent=claude`, `copilot` or
   `kiro` for one agent). They document the installed Oxygen version's own flags, so prefer them over this guide
   for anything about Oxygen itself.
3. `oxygen help` lists every command; `oxygen web <command> --help` shows one command's arguments.

## New project

`oxygen init .` scaffolds the layout (`oxygen.conf.js`, cases, page objects, suites), then `oxygen skills install`
for the agent guidance (`oxygen-setup` explains the layout). Needs Node.js 22.12+ and `npm i -g oxygen-cli`
(`oxygen init` writes no `package.json`; CloudBeat runs the project with its own Oxygen). After `init`:

- Set the application URL in `oxygen.env.js` (`baseUrl`) and use it in the script as `${baseUrl}`, never a
  hardcoded host.
- Remove the examples it created (`cases/example.js`, `po/examplePage.js`, the example in `suites/smoke.json`)
  once the first real test is written.
- Add `.cb-attachments/` (written by sessions) and the reports folder to `.gitignore`.
- Remove `autoStartWebDriver: true` from `oxygen.conf.js` and run locally with `--autowd=true` instead: CloudBeat's
  Oxygen runner reads the project's `oxygen.conf.js`, and current runners then start a local ChromeDriver instead
  of using CloudBeat's browsers, so every case fails in `web.init()` ("Cannot destructure property 'remoteUrl'").
- Oxygen 2.1.2 logs `"beforeCommand" hook failed: Hook does not exist` (and the other hooks) for the scaffolded
  `oxygen.conf.js`: harmless, the run's result is unaffected.

To run it on CloudBeat, connect it with the CloudBeat setup wizard (`/cloudbeat` in Claude Code).

## Input and browser (replaces sections 2 and 3 of the skill)

Sessions belong to the computer, not to the project, and every command goes to the **newest** session unless
it names one. So:

- `oxygen session start "<URL>"` prints `session <id>`: pass `--session=<id>` on every later command
  (`oxygen web snapshot --session=<id>`, `oxygen session save … --session=<id>`).
- Put the URL **before** any flag: `oxygen session start "<URL>" --headless` (in Oxygen 2.1.2 a flag before the
  URL swallows it, and the browser stays on a blank page).
- Close your own session by id: `oxygen session close <id>`. Never `--all`: it closes everyone's sessions.

For an Xray test case or a flow described in chat you drive the browser yourself; this replaces
`oxygen-author`'s "ask who drives". Start it visible when the user wants to watch, `--headless` otherwise. Ask
only when the user is to record (the user clicks through it, below): that needs a visible browser.

| Input | With Oxygen |
|---|---|
| A recording | There is no Playwright codegen here. The user records in an Oxygen session: `oxygen session start <URL>` (visible: no `--headless`), `oxygen session record start`, the user works in the browser and says when done, `oxygen session record stop`, `oxygen session save cases/<name>.js`. Read what `record stop` flags (passwords recorded as `TODO`, `no stable locator`, actions it can't capture) and fix it. |
| Described in chat, or an Xray test case | You drive: `oxygen session start <URL>`, then `oxygen web snapshot` (roles, names, a `ref` to act on now and a durable locator for the test), `oxygen web click`, `oxygen web type`, … one step at a time; `oxygen session save cases/<name>.js` writes the session out as a draft test. Refs are valid until the next snapshot and never go into a test file. |
| The user clicks through it | The recording row above. |

The snapshot lists actionable elements only. For text to assert (headings, prices, messages), or when it gives
no durable locator (`-`), read the page with `oxygen web getText "css=main"` or
`oxygen web getSource --out=<file>` and write the locator yourself. Close your session when done:
`oxygen session close <id>`.

## Writing the test (sections 4 and 5)

Follow `oxygen-author` and `oxygen-write`, and the project's own conventions. In short:

- One transaction per manual or Xray step, named with the step's wording: `web.transaction('1. Sign in')`.
- Locators in the project's page object file (`oxygen.po.js` or `po/<page>.js`), referenced as
  `po.page.element`; never inline and never a `ref=`. Reusable business actions where `oxygen-write` puts them
  (`lib/`), unless the project does it differently.
- Data from a parameters file or the environment as `${name}`; credentials encrypted (`utils.decrypt`), never a
  real password in the script.
- `assert*` when later steps make no sense without it, `verify*` for independent checks.
- A test is a draft until it passes from a clean browser.

## Xray link

The first line of the script: `// oxygen-tags: @xray=<KEY>` (other tags on the same line, separated by spaces).
Other forms CloudBeat understands: `@xray:case=<KEY>` / `@xray:test=<KEY>` (the same), `@xray:plan=<KEY>` (Test
Plan), `@xray:exec=<KEY>` (an existing Test Execution). CloudBeat reads the comment when it syncs the project and
when the script is saved in its UI.

Data-driven: an Xray dataset becomes a parameters file next to the script with the same name
(`cases/<name>.csv`, one column per parameter, one row per dataset row; the values are `${name}` in the script).

- **On CloudBeat** every row runs as an iteration (when no parameter file is attached to the case in CloudBeat,
  the runner uses the file next to the script), and CloudBeat reports the iterations to Xray.
- **Locally** Oxygen runs only the **first row** by default. To run every row, as CloudBeat does, set
  `parameters: { mode: 'all' }` in `oxygen.conf.js` (Oxygen 2.1.2: `--pm=all` alone is ignored, and `-p` is
  resolved against the script's folder, not the current one).
- Run the script itself, not a suite: a suite run (`oxygen .`) doesn't pick up a case's CSV, so leave a
  data-driven case out of `suites/*.json` (whatever `oxygen-author` says about adding it).
- All rows run in one browser: start each iteration from a known state (open the start page, clear cookies or
  sign out) so one row doesn't leak into the next.

## Verify

```bash
oxygen cases/<name>.js --rf=agent          # from a fresh browser, not the exploration session
```

`--rf=agent` writes `agent-report.json`: the verdict and, for each failure, the error, the script line and the
steps before it. Add `--headless` unless the user wants to watch. On failure follow `oxygen-triage`: never change
the test to accommodate a real application bug. `oxygen-author` asks for two passing runs in a row before calling
a test done. For a data-driven test, also check the report has one case per CSV row: one case means only the
first row ran (see Data-driven above).
