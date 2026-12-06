# CloudBeat API CLI

## Installation:
```npm install -g @cloudbeat/cli```

Or per project, as a development dependency - recommended for closed networks where only `npm i` from an internal registry is possible, since nothing is downloaded at run time:
```console
npm install -D @cloudbeat/cli
npx --no -- cloudbeat-cli whoami
```
The setup wizard (see below) uses the project's CLI first, then a global one, and downloads it with `npx -y @cloudbeat/cli` only as the last resort.

## Usage

### AI agent skills and project setup
The CLI ships skills for AI coding agents. Run the following in the root of your test automation project:
```console
npx @cloudbeat/cli init                          # Claude Code (default)
npx @cloudbeat/cli init --agent claude,copilot,kiro
```

| Skill | What it does |
|---|---|
| `cb-generate` | Generates an automated test in your project's framework and conventions, from a Playwright codegen recording, a flow described in chat, an **Xray test case** (read through CloudBeat) or you clicking through the app; then runs it. Framework guides: Playwright + Cucumber, Oxygen (more to come); other frameworks follow the project's own conventions. |
| `cb-run-manual` | Runs a manual test case (Xray, file, Jira, pasted text) step by step in a visible browser, asks when something is unclear, and writes a Markdown/HTML/JUnit report. |
| `cb-run-auto` | Runs automated tests locally or on CloudBeat and explains run results and failures. |
| `cb-fix` | Fixes a failing CloudBeat test from the evidence CloudBeat collected (error, steps, screenshots, Playwright trace, logs, history) and verifies it locally: from CloudBeat directly, or from the failure exports CloudBeat writes to a shared folder when this machine can't reach it (`tests fix --from`). |
| `cb-design` | Designs the manual test cases a Jira story is still missing: maps what its Xray tests and the project's automated tests already cover, checks the drafts against the app in a browser, and creates them in **Xray**, linked to the story (`xray test create`, through CloudBeat). |

The skills drive the browser with [playwright-cli](https://www.npmjs.com/package/@playwright/cli) (`npm i -D @playwright/cli`; it needs Node.js). In Oxygen projects `cb-generate` uses Oxygen's own CLI instead (sessions, recorder and its `oxygen-*` skills, Oxygen 2.0+), and `cb-run-manual` can drive the run with Oxygen too (it asks which tool when both are possible), so Playwright isn't needed there. In an empty folder `cb-generate` asks whether to start a Playwright + Cucumber or an Oxygen project. Skills go into `.claude/skills/`, `.github/skills/` (GitHub Copilot) or `.kiro/skills/` (Kiro).

For Claude Code, `init` also installs the setup wizard: the `/cloudbeat`, `/cloudbeat-kit`, `/cloudbeat-sync` and `/cloudbeat-fix` (the `cb-fix` skill) commands and the `cloudbeat-setup` skill. Open Claude Code in the same directory and run `/cloudbeat`: the wizard detects your test framework, installs and configures the matching CloudBeat Kit, creates a project in CloudBeat, and delivers your code using Git integration or file upload.

Files you modified locally are not overwritten, unless `--force` is specified; run `init` again after updating the CLI to get the new versions.

### Authentication
Instead of passing `--apiKey` and `--apiBaseUrl` to each command, the credentials can be stored once:
```console
cloudbeat-cli login [--apiBaseUrl <apiUrl>]
```
The API key is asked interactively (without being echoed) and saved to `~/.cloudbeat/config.json`. Use `login --stdin` to pipe the key in non-interactive environments.

Credentials are resolved in the following order: `--apiKey`/`--apiBaseUrl` options, `CB_API_KEY`/`CB_API_URL` environment variables, stored configuration.

**Self-hosted CloudBeat:** pass the API URL of your installation once - it is stored with the key and used by all later commands:
```console
cloudbeat-cli login --apiBaseUrl https://cloudbeat.company.local
```
If the server uses a certificate issued by your company's own certificate authority, point Node.js to it with `NODE_EXTRA_CA_CERTS=/path/to/company-ca.pem`; a required proxy is taken from `HTTPS_PROXY` / `HTTP_PROXY` (and `NO_PROXY`).

* `cloudbeat-cli whoami` - shows and verifies the credentials in use.
* `cloudbeat-cli logout` - removes the stored credentials.

### JSON output
`login`, `logout`, `whoami`, `git-info`, `pack`, `project`, `tests` and `xray` commands support the global `--json` option. A single JSON document with `"ok": true|false` is printed to stdout, which makes the commands suitable for scripts and AI agents. Failures carry a `code`: `not_logged_in`, `invalid_api_key`, `connection_failed` (the API URL could not be reached - DNS, port, firewall/proxy or TLS certificate), `no_api_key`, `invalid_args`, `not_found`, `agent_not_found`, `no_policy` (`tests analyze-history` on a project without a failure policy) or `error`. `whoami` and `login` failures also include the `apiBaseUrl` that was used.

### Manage projects
```console
cloudbeat-cli project list
cloudbeat-cli project create --name <name> --type <type> --sync <git|manual|none> [options]
cloudbeat-cli project sync <projectNameOrId> [--dir <dir> | --file <zip>] [--wait]
cloudbeat-cli project status <projectNameOrId>
cloudbeat-cli project export [projectNameOrId] [--failures on|off] [--suites <ids|all>] [--case-runs on|off] [--new-only on|off] [--include <kinds|all>] [--monitors on|off] [--monitor-ids <ids|all>]
```

**`project create` options**:

* `--type <type>` - Oxygen, CucumberOxygen, CucumberJava, TestNG, JUnit, KotlinTestNG, KotlinJUnit5, MSTestBinary, NUnit3Binary, Playwright, CucumberJs, BellatrixJs, Cypress, Postman or Pytest.
* `--sync git` - CloudBeat pulls the code from a Git repository. `--git-url` and `--git-branch` are detected from the current directory if not specified (SSH remotes are converted to HTTPS).
* `--git-auth` - provide Git credentials now. They are asked interactively, or taken from `CB_GIT_TOKEN` (and optionally `CB_GIT_USERNAME`) environment variables. Without this option the credentials can be added later in the CloudBeat UI.
* `--sync manual` - files are uploaded as a zip archive. Use `--dir <dir>` to pack and upload a directory, or `--file <zip>` to upload an existing archive.
* `--exec-command`, `--exec-options`, `--assembly-names`, `--notes` - optional project settings.
* `--wait` - wait for the initial synchronization to finish.

`project sync` without `--dir`/`--file` triggers Git synchronization.

`project export` shows or changes what a project writes to the export folder of an on-premises CloudBeat that has one (failed runs as `*.cb-failures.zip`, monitor runs as `*.cb-monitor.jsonl`; see `tests fix --from` below). Only the options given change; `--include` takes `trace`, `screenshots`, `logs`, `video`, `har`, `attachments`.

### Test Health: fix broken tests with your own AI agent
CloudBeat Test Health classifies failing tests as broken, flaky or environment related, and can quarantine or mute them. These commands bring that into your IDE. CloudBeat does not fix the tests itself - the failure context is downloaded for the AI coding agent you already use locally (Claude Code, Codex, Gemini CLI, GitHub Copilot).
```console
cloudbeat-cli tests broken [--project <name>] [--flaky] [--environment] [--all]
cloudbeat-cli tests fix <test> [--project <name>] [--out <dir>] [--agent claude|codex|gemini|copilot]
cloudbeat-cli tests quarantine|unquarantine|mute|unmute <test> [--project <name>] [--note <text>]
cloudbeat-cli tests optimize [--project <name>] [--days 30]
cloudbeat-cli tests analyze-history [--project <name>] [--days 60] [--no-reset] [--wait|--no-wait]
```
* `<test>` - the test name as shown in CloudBeat (e.g. `"Checkout › Apply promo code"`), or its numeric case id.
* `--project` - project name or id. Defaults to the `CB_PROJECT` environment variable, then to the project recorded by the setup wizard in `.cloudbeat/setup.md`. Not needed with a case id.
* `tests broken` lists broken and regressed tests (regressed: passed before, now fails with the same product defect run after run) with their confidence (or the source of the classification), handling (`Quarantined`, `Muted`, `Verifying (2/3)`), the median duration of its recent passes when known (with `↑`/`↓` when it changed by 20% or more) and since when. `--flaky` and `--environment` add those tests, `--all` adds both.
* `tests fix` writes `.cloudbeat/fix/<test>/` (git-ignored): `context.md` (summary, failure, steps, history, environment), `failure.json`, `history.json`, `screenshots/error.png` and `screenshots/baseline.png` (last passing run), `trace.zip` (Playwright), `logs/console.txt`, `logs/network.har`, other attachments, and `PROMPT.md` - instructions for an AI agent: find the cause, make the minimal fix to the test (or stop if it is a product defect), run it locally, then unquarantine it. When CloudBeat found wasted run time in the test, both documents get an *Optimization* section, and the agent replaces explicit sleeps with waits and lowers over-long timeouts to the suggested values in the same fix. Failed downloads are reported as warnings. `--agent` starts the agent's CLI with that prompt right away (`claude`, `codex`, `gemini`; for `copilot` it prints what to send in Copilot Chat).
* `tests unquarantine` puts the test into *Verifying*: it runs in suites again and its failures alert as usual, and it is back to normal after it passes the configured number of times in a row.
* `tests mute` keeps running the test but sends no alerts for its failures (the run still shows as failed); `tests unmute` sends them again. `ignore` and `stop-ignoring` are the older names of `mute` and `unmute` and still work. `--json` keeps the API values (`action: "ignore"`, `handling: "ignored"`).
* `tests optimize` lists run time the tests waste, computed from the last `--days` (max 90) of run history: explicit sleeps (replace with a wait), timeouts much longer than the waits need (with a suggested value), failures that wait out the full timeout, slow tests and tests slower than usual - with the estimated time each saves per run, and the total. `--json` prints the report.
* `tests analyze-history` computes Test Health from the project's past results (`--days`, default 60, max 180): statuses, events and optimizations, as if the results had been processed with Test Health on. It recomputes from scratch; `--no-reset` keeps existing data and the handling users set. It runs in the background on the server; `--wait` (the default in a terminal) prints the progress until it finishes, and attaches to an analysis that is already running. The project needs a failure policy first (Test Health › Policies).
* `start ... --include-quarantined` runs quarantined tests as well.

**Without a connection to CloudBeat** (e.g. CloudBeat in a closed network, the tests developed in another one): an installation can have CloudBeat write a `*.cb-failures.zip` per failed run to a shared folder, with everything `tests fix` downloads. `tests fix --from` reads it, with no API key or connection:
```console
cloudbeat-cli tests fix --from <export folder> [--project <name>]    # lists the exports, newest first
cloudbeat-cli tests fix --from <file.cb-failures.zip>                 # lists its failed tests
cloudbeat-cli tests fix --from <file.cb-failures.zip|folder> <test>   # writes .cloudbeat/fix/<test>/
```
* `<test>` is the test name (or a unique part of it), its folder in the export (`02_checkout-apply-promo-code` or `2`) or its case id. With the export folder, the newest export in which the test failed is used. A folder extracted from a zip works too. An export with one failed test needs no `<test>`.
* The bundle has the same files, and `PROMPT.md` is written for a machine that can't reach CloudBeat: no unquarantine command; the fixed project goes back the way the team delivers code (copied to the shared folder and uploaded, or pushed). It names the code that ran (uploaded file and time, or Git branch and commit) and compares the local files with the list of files that ran (`code.json`), so it says whether the local copy is the code that ran or which files changed - run it in the project's root folder. Files CloudBeat left out of the export (size limit, failed downloads) are listed as warnings.

The `cb-fix` skill (`/cb-fix`; `/cloudbeat-fix` with the Claude Code wizard) does all of it: picks the test, gets its evidence from CloudBeat or from an export, fixes and verifies the test, and puts it back into the runs.
### Xray test cases
```console
cloudbeat-cli xray whoami [--project <name>]
cloudbeat-cli xray test <KEY> [--project <name>] [--attachments-dir <dir>] [--raw]
cloudbeat-cli xray test list --requirement <KEY> [--project <name>]
cloudbeat-cli xray test create --file <test.json|-> [--summary <text>] [--requirement <KEY>] [--jira-project <KEY>] [--label <a,b>] [--project <name>] [--dry-run]
cloudbeat-cli xray user set <jira user> | show | clear
```

Reads and creates Xray test cases **through CloudBeat**: the CloudBeat server uses the account's Xray integration (Xray Cloud or Xray Server/Data Center), so only CloudBeat has to be reachable and no Xray or Jira credentials are needed on this machine.

* Every command names a CloudBeat project (`--project`, `CB_PROJECT`, or the project recorded by the setup wizard in `.cloudbeat/setup.md`). You need access to it, and an account admin maps the Jira projects it may read on the Xray integration screen.
* `xray whoami` checks step by step: integration, project mapping, Xray credentials, each mapped Jira project. On failure the `code` says which step failed (`xray_not_configured`, `xray_project_not_mapped`, `xray_auth_failed`, `xray_project_not_readable`, `xray_unreachable`) and `hint` says what to ask for.
* `xray test <KEY>` prints the test: summary, description, steps (action, data, expected result, `calledFrom` for steps of called tests), Gherkin, preconditions, and `parameters` (dataset values on Xray Cloud; on Server/DC the `${name}` placeholders without values). Step attachments (screenshots) are downloaded to `test-results/xray/<KEY>` (or `--attachments-dir`), and each attachment's `path` points to its file. Other errors: `not_a_test`, `not_found`, `xray_project_not_allowed`, `xray_error`.
* `--raw` (account admins) adds Xray's unprocessed responses, to diagnose a wrong conversion.
* `xray test list --requirement <KEY>` lists the Xray tests linked to a story or requirement (key, summary, status, labels), so it is not given tests it already has. Tests in Jira projects the CloudBeat project may not read are left out, with a warning. `xray test get <KEY>` is the same as `xray test <KEY>`.
* `xray test create` creates a manual Xray test with its steps, linked to the story or requirement it covers (`requirement`, Xray's "tests" link). The file is JSON: `{ "summary", "description", "labels": [], "requirement", "jiraProject", "steps": [ { "action", "data", "expected" } ] }`; `--file -` reads it from stdin, and the flags override it. The Jira project defaults to the requirement's, else the only Jira project mapped to the CloudBeat project. It needs Edit on the CloudBeat project. The answer has the new `key`, `url`, the number of `steps` Xray kept, the linked `requirement` and `warnings` (a refused link or step: the test exists, the warning says what is missing). The description ends with "Created through CloudBeat by <your email>". `--dry-run` checks the file and prints the test without creating it. A create is never retried: after a network error, check Jira before trying again. Codes: `invalid_args`, `forbidden`, `xray_project_not_allowed`, `not_found` (e.g. the requirement does not exist), `xray_error`.
* `xray user set <jira user>` stores your Jira user in CloudBeat, for later features that act on your behalf. It is verified when the Jira user's email matches your CloudBeat email; otherwise an account admin approves it.

Tag a scenario generated from an Xray test with `@xray=<KEY>`: CloudBeat then reports its results to the same Xray test. Other forms of the tag:

* `@xray:case=<KEY>` or `@xray:test=<KEY>`: the same as `@xray=<KEY>`.
* `@TEST_<KEY>`: the tag Xray writes when it exports Cucumber features, so exported features link without edits.
* `@xray:plan=<KEY>`: add the Test Execution to this Test Plan. `@xray:exec=<KEY>`: report into this existing Test Execution instead of creating one. Put these on the `Feature:` line to cover every scenario; a run whose scenarios name different plans or executions uses none of them. For keys that change every cycle, prefer the run variables `XRAY-PLAN` and `XRAY-EXEC`.

### Helpers
* `cloudbeat-cli git-info [dir]` - detects the Git repository URL, branch, and conditions which would prevent CloudBeat from seeing the latest code (unpushed commits, missing upstream, uncommitted changes).
* `cloudbeat-cli pack [dir] [-o <zip>] [--list] [--all]` - packs a directory into a zip archive. `--all` includes git-ignored files as well (e.g. build output); it is also supported by `project create` and `project sync`. `.gitignore` is honored, additional exclusions can be listed in `.cbignore`. `node_modules`, `.git`, `.env*` and key files are never included.

### Execute a test case or suite:
Following command will execute the specified Case or Suite, wait for the tests to finish, and will produce XML report in JUnit format: 
```console
cloudbeat-cli start <testType> <testId> --apiKey <apiKey> --apiBaseUrl <apiUrl> [options]
```  
If test execution succeeds exit code will be 0. Otherwise exit code will be 1.

**Arguments**:

* `testId` - Test id.
* `testType` - Either `case` or `suite`.
* `apiKey` - API key. Can be retrieved from the user profile in CloudBeat.
* `apiBaseUrl` - CloudBeat API address. For SaaS it should be https://api.cloudbeat.io. For on-premises installations consult your system administrator.

**Options**:

* `--project <projectName>` - Project name. If specified, then `<testId>` should specify case/suite name instead of an id.
* `--tags <tags>` - Specifies tags by which the tests will be executed. Will work only with Suite.
* `-e, --env <name>` - Specifies environment to use for test execution. Environment should be already defined in CloudBeat for the project whose test is being executed. 
* `-a, --attr <attributes>` - Allows passing name-value pairs to test execution scripts. The passed data can be accessed via `attributes` property. E.g. `log.info(attributes)`.
* `--release <releaseName>` - Name of the release or version to be associated with the test result.
* `--build <buildName>` - Name of the build to be associated with the test result. Requires specifying `--release` as well.
* `--suffix <time|id>` - Report filename suffix to use. Must be either "time" or "id".
* `--folder <folder>` - Path to a directory where test results will be saved. If not specified, results will be saved in the current working directory.
* `--silent` - Do not print test progress details.  
* `--include-quarantined` - Run tests quarantined by Test Health as well (they are skipped in suite runs by default).

**Usage examples**:

Execute Case by its id and pass environment id and test attributes:

```console
cloudbeat-cli start case 70224 --apiKey AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEE --apiBaseUrl https://api.cloudbeat.io --env MyEnviroment --attr foo=bar,baz=qux
```

Execute Case by its name. Note that when executing tests by name, project name should be specified as well:

```console
cloudbeat-cli start case "My Case" --project "My Project" --apiKey AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEE --apiBaseUrl https://api.cloudbeat.io
```

Execute tests marked with the specified tags in the specified suite. This will override any tags selected via CloudBeat UI:

```console
cloudbeat-cli start suite 34984 --tags foo,bar,qaz --apiKey AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEE --apiBaseUrl https://api.cloudbeat.io
```

### Get current test run status:
`run-status` can be used for retrieving the status of a currently executing test:  
```console
cloudbeat-cli run-status <runId> --apiKey <apiKey> --apiBaseUrl <apiUrl>
```

### Get test result for specified test run:
`run-result` can be used for retrieving the result data for a finished test:  
```console
cloudbeat-cli run-result <runId> --apiKey <apiKey> --apiBaseUrl <apiUrl>
```

### Update project artifacts:
`sync` can be used for updating artifacts for the specified project using a zip archive.
```console
cloudbeat-cli sync <projectId> <artifactArchive> --apiKey <apiKey> --apiBaseUrl <apiUrl>
```  

**Arguments**:

* `projectId` - Project id. Project type must support uploading artifacts as zip archives.
* `artifactArchive` - Path to a zip archive containing the artifacts.
* `apiKey` - API key. Can be retrieved from the user profile in CloudBeat.
* `apiBaseUrl` - CloudBeat API address. For SaaS it should be https://api.cloudbeat.io. For on-premises installations consult your system administrator.

**Usage examples**:

```console
cloudbeat-cli sync 53574 "C:\foo\bar.zip" --apiKey AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEE --apiBaseUrl https://api.cloudbeat.io
```

### Additional general options (work with all commands):

* `-f, --failOnErrors <true|false>` - Controls whether to return non-successful exit code on errors or not.
