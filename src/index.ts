#! /usr/bin/env node

// import program from 'commander';
import colors from 'colors';
import { Command } from 'commander';
const program = new Command();
import { fixFrom } from './cli-commands/fix-from';
import * as folderExportCmd from './cli-commands/folder-export';
import gitInfoCmd from './cli-commands/git-info';
import initCmd from './cli-commands/init';
import { login, logout, whoami } from './cli-commands/login';
import packCmd from './cli-commands/pack';
import * as projectCmd from './cli-commands/project';
import * as resultsCmd from './cli-commands/results';
import runResultCmd from './cli-commands/run-result';
import runStatusCmd from './cli-commands/run-status';
import startCmd from './cli-commands/start';
import syncCmd from './cli-commands/sync';
import * as testsCmd from './cli-commands/tests';
import * as xrayCmd from './cli-commands/xray';
import { IAuth, resolveAuth } from './lib/config';
import * as out from './lib/output';

const { version } = require('../package.json');

let noCommandExecuted = true;

// general
program
.description(`CloudBeat CLI service v${version}`)
.name('cloudbeat-cli')
.version(version, '-v, --version', 'print CLI version')
.usage('<command> [options]')
.option('--apiKey <apiKey>', 'your CloudBeat API key. if not specified, CB_API_KEY environment variable or the key stored by "login" command is used')
.option('--apiBaseUrl <apiUrl>', 'API URL for a privately hosted CloudBeat instance (i.e. your local alternative to https://api.cloudbeat.io)')
.option('-f, --failOnErrors <true|false>', 'controls whether to return non-successful exit code on errors or not')
.option('--json', 'print command result as JSON (supported by: login, logout, whoami, init, git-info, pack, project, results, tests, xray)');

// resolves credentials from command line flags, environment variables, or the config stored by "login" command
const getAuth = (): IAuth => {
    out.setJsonMode(program.opts().json);
    const auth = resolveAuth({ apiKey: program.opts().apiKey, apiBaseUrl: program.opts().apiBaseUrl });
    if (!auth) {
        return out.fail('API key is not specified. Run "cloudbeat-cli login", or use "--apiKey" option or CB_API_KEY environment variable.', 'not_logged_in');
    }
    return auth;
};

// login command
program
.command('login', { isDefault: false })
.option('--stdin', 'read API key from the standard input instead of prompting for it')
.description('store CloudBeat API key, so it does not have to be specified for each command')
.action((opts) => {
    noCommandExecuted = false;
    out.setJsonMode(program.opts().json);
    login({ apiKey: program.opts().apiKey, apiBaseUrl: program.opts().apiBaseUrl, stdin: opts.stdin });
});

// logout command
program
.command('logout', { isDefault: false })
.description('remove stored CloudBeat API key')
.action(() => {
    noCommandExecuted = false;
    out.setJsonMode(program.opts().json);
    logout();
});

// whoami command
program
.command('whoami', { isDefault: false })
.description('show and verify the credentials currently in use')
.action(() => {
    noCommandExecuted = false;
    out.setJsonMode(program.opts().json);
    whoami({ apiKey: program.opts().apiKey, apiBaseUrl: program.opts().apiBaseUrl });
});

// git-info command
program
.command('git-info [dir]', { isDefault: false })
.description('detect Git repository URL and branch of the specified (or current) directory')
.action((dir) => {
    noCommandExecuted = false;
    out.setJsonMode(program.opts().json);
    gitInfoCmd(dir);
});

// pack command
program
.command('pack [dir]', { isDefault: false })
.option('-o, --output <zipPath>', 'path of the zip archive to create. "<dir name>.zip" in the current directory by default')
.option('--list', 'only list files which would be packed, without creating the archive')
.option('--all', 'include git-ignored files as well, e.g. when uploading build output (.cbignore still applies)')
.description('pack project directory into a zip archive, honoring .gitignore and .cbignore')
.action((dir, opts) => {
    noCommandExecuted = false;
    out.setJsonMode(program.opts().json);
    packCmd(dir, opts);
});

// init command
program
.command('init [dir]', { isDefault: false })
.option('--agent <agents>', 'AI coding agent(s) to install for, separated by commas: claude, copilot, kiro', 'claude')
.option('--force', 'overwrite installed files which were modified locally')
.description('install CloudBeat\'s AI agent skills (cb-design, cb-generate, cb-run-manual, cb-run-auto, cb-fix) and, for Claude Code, the setup wizard into the specified (or current) test project directory')
.action((dir, opts) => {
    noCommandExecuted = false;
    out.setJsonMode(program.opts().json);
    initCmd(dir, opts);
});

// project commands
const projectCommands = program
.command('project', { isDefault: false })
.description('manage CloudBeat projects: list, create, sync, status, export');

projectCommands
.command('list')
.description('list projects accessible to the current user')
.action(() => {
    noCommandExecuted = false;
    projectCmd.list(getAuth());
});

projectCommands
.command('create')
.requiredOption('--name <name>', 'project name')
.requiredOption('--type <type>', `project type: ${projectCmd.PROJECT_TYPES.join(', ')}`)
.requiredOption('--sync <git|manual|none>', 'how project files are delivered to CloudBeat')
.option('--git-url <url>', 'Git repository HTTPS URL. detected from the current directory by default')
.option('--git-branch <branch>', 'Git branch. detected from the current directory by default')
.option('--git-auth', 'provide Git credentials now: asked interactively, or taken from CB_GIT_TOKEN and CB_GIT_USERNAME environment variables')
.option('--dir <dir>', 'manual sync: directory to pack and upload. Git sync: directory to detect the repository from')
.option('--file <zipPath>', 'manual sync: zip archive to upload')
.option('--all', 'include git-ignored files as well, e.g. when uploading build output (.cbignore still applies)')
.option('--exec-command <command>', 'test execution command. project type default is used if not specified')
.option('--exec-options <options>', 'test execution options (TestNG, JUnit, Cucumber)')
.option('--assembly-names <names>', 'test assembly names (MSTestBinary, NUnit3Binary)')
.option('--notes <notes>', 'project notes')
.option('--wait', 'wait for the initial synchronization to finish')
.description('create a new project')
.action((opts) => {
    noCommandExecuted = false;
    projectCmd.create(getAuth(), opts);
});

projectCommands
.command('sync <project>')
.option('--dir <dir>', 'directory to pack and upload (manual sync projects)')
.option('--file <zipPath>', 'zip archive to upload (manual sync projects)')
.option('--all', 'include git-ignored files as well, e.g. when uploading build output (.cbignore still applies)')
.option('--wait', 'wait for the synchronization to finish')
.description('synchronize project by name or id: triggers Git synchronization, or uploads files if --dir or --file is specified')
.action((projectNameOrId, opts) => {
    noCommandExecuted = false;
    projectCmd.sync(getAuth(), projectNameOrId, opts);
});

projectCommands
.command('export [project]')
.option('--failures <on|off>', 'write failed runs to the export folder (*.cb-failures.zip)')
.option('--suites <ids>', 'only runs of these suites: ids separated by commas, or "all"')
.option('--case-runs <on|off>', 'also runs of single test cases')
.option('--new-only <on|off>', 'only runs with failures that are new since the previous run')
.option('--include <kinds>', 'files to put into a zip: trace, screenshots, logs, video, har, attachments, environment (comma separated), or "all"')
.option('--monitors <on|off>', 'write monitor runs to the export folder (*.cb-monitor.jsonl)')
.option('--monitor-ids <ids>', 'only these monitors: ids separated by commas, or "all"')
.description('show or change what a project writes to the export folder of an on-premises CloudBeat (project by name or id; defaults to CB_PROJECT or .cloudbeat/setup.md)')
.action((project, opts) => {
    noCommandExecuted = false;
    folderExportCmd.projectExport(getAuth(), project, opts);
});

projectCommands
.command('status <project>')
.description('get synchronization status of a project specified by name or id')
.action((projectNameOrId) => {
    noCommandExecuted = false;
    projectCmd.status(getAuth(), projectNameOrId);
});

// results commands
const resultsCommands = program
.command('results', { isDefault: false })
.description('analyze failed tests: recent failures, failure breakdown of a run or result, all steps and logs of an iteration, case history');

resultsCommands
.command('failures')
.option('--project <projectName>', 'only tests of this project')
.option('--hours <hours>', 'how far back to look, in hours (default: 168 = 7 days)')
.description('list recently failed cases and suites, with the time of their last failure')
.action((opts) => {
    noCommandExecuted = false;
    resultsCmd.failures(getAuth(), opts);
});

resultsCommands
.command('last-failure <name>')
.option('--suite', '<name> is a suite name (a case name by default)')
.option('--snapshots <dir>', 'save the failure and baseline snapshots (if any) to this directory')
.description('show why a test case or suite failed last time: error, location and stack trace')
.action((name, opts) => {
    noCommandExecuted = false;
    resultsCmd.lastFailure(getAuth(), name, opts);
});

resultsCommands
.command('run <runId>')
.option('--logs <lines>', 'number of last log lines to show per failed iteration (default: 20, 0 = none)')
.option('--all', 'include passed iterations as well')
.description('failure breakdown of a run: failed cases and iterations, failed steps, errors, stack traces and logs')
.action((runId, opts) => {
    noCommandExecuted = false;
    resultsCmd.run(getAuth(), runId, opts);
});

resultsCommands
.command('show <resultId>')
.option('--logs <lines>', 'number of last log lines to show per failed iteration (default: 20, 0 = none)')
.option('--all', 'include passed iterations as well')
.description('failure breakdown of a result (ids are listed by "results failures"), same as "results run" but by result id')
.action((resultId, opts) => {
    noCommandExecuted = false;
    resultsCmd.show(getAuth(), resultId, opts);
});

resultsCommands
.command('iteration <iterationId>')
.option('--screenshots <dir>', 'save screenshots of failed steps to this directory')
.description('everything about one case iteration: parameters, every step with its failure, the full log, attachments')
.action((iterationId, opts) => {
    noCommandExecuted = false;
    resultsCmd.iteration(getAuth(), iterationId, opts);
});

resultsCommands
.command('history <caseName>')
.option('--project <projectName>', 'only runs of this project')
.option('--limit <count>', 'number of runs to show (default: 20, max: 100)')
.option('--days <days>', 'how far back to look, in days (default: 30, max: 365)')
.description('recent runs of a test case, newest first: when it last passed and how it failed since')
.action((caseName, opts) => {
    noCommandExecuted = false;
    resultsCmd.history(getAuth(), caseName, opts);
});

resultsCommands
.command('ai-data <resultId>')
.description('compact text digest of a result\'s failures, the same one CloudBeat\'s "AI summarize" uses')
.action((resultId) => {
    noCommandExecuted = false;
    resultsCmd.aiData(getAuth(), resultId);
});

// tests commands (Test Health)
const testsCommands = program
.command('tests', { isDefault: false })
.description('Test Health: list broken/regressed/flaky tests, prepare a fix for your local AI agent, quarantine/unquarantine/mute tests, find wasted run time, analyze past runs');

testsCommands
.command('broken')
.option('--project <name>', 'CloudBeat project name or id. defaults to CB_PROJECT, or the project recorded in .cloudbeat/setup.md')
.option('--flaky', 'include flaky tests')
.option('--environment', 'include tests failing because of the environment')
.option('--all', 'include broken, flaky and environment tests')
.description('list broken and regressed tests with their status, confidence, handling (quarantined, verifying...), duration and since when')
.action((opts) => {
    noCommandExecuted = false;
    testsCmd.broken(getAuth(), opts);
});

testsCommands
.command('fix [test]')
.option('--project <name>', 'CloudBeat project name or id (not needed when <test> is a case id). with --from: filters the exports of a folder by project')
.option('--from <path>', 'read the failure from an export CloudBeat wrote to a folder, without connecting to CloudBeat: the export folder (lists the exports, or uses the newest one with <test>), a *.cb-failures.zip, or a folder extracted from one (lists its failed tests)')
.option('--out <dir>', `folder to write the fix bundle into. default: ${testsCmd.DEFAULT_FIX_DIR}`)
.option('--agent <agent>', `start a local AI coding agent with the prepared prompt: ${testsCmd.AGENTS.join(', ')}`)
.description('download everything needed to fix a test (failure, steps, screenshots, trace, logs, history) and a PROMPT.md for your AI agent. <test> is a test name or case id; with --from, a test name or its folder in the export')
.action((test, opts) => {
    noCommandExecuted = false;
    if (opts.from) {
        out.setJsonMode(program.opts().json);
        fixFrom(test, opts);
        return;
    }
    if (!test) {
        out.setJsonMode(program.opts().json);
        out.fail('Missing <test>: a test name or case id (or --from <path> to read a failure export).', 'invalid_args');
    }
    testsCmd.fix(getAuth(), test, opts);
});

testsCommands
.command('optimize')
.option('--project <name>', 'CloudBeat project name or id. defaults to CB_PROJECT, or the project recorded in .cloudbeat/setup.md')
.option('--days <days>', 'days of run history to analyze (max 90). default: 30')
.description('list run time the tests waste - explicit sleeps, too long timeouts, timeout failures, slow tests - with the time each fix saves per run')
.action((opts) => {
    noCommandExecuted = false;
    testsCmd.optimize(getAuth(), opts);
});

testsCommands
.command('analyze-history')
.option('--project <name>', 'CloudBeat project name or id. defaults to CB_PROJECT, or the project recorded in .cloudbeat/setup.md')
.option('--days <days>', 'days of past results to replay (max 180). default: 60')
.option('--no-reset', 'keep the existing Test Health data and the handling set by users (by default it is recomputed from scratch)')
.option('--wait', 'wait for the analysis to finish, printing its progress (default in a terminal)')
.option('--no-wait', 'start the analysis and return')
.description('compute Test Health (statuses, events, optimizations) from the project\'s past results. Requires a failure policy on the project')
.action((opts) => {
    noCommandExecuted = false;
    testsCmd.analyzeHistory(getAuth(), opts);
});

const ACTION_DESCRIPTIONS: { [action: string]: string } = {
    'quarantine': 'skip the test in suite and monitor runs until it is unquarantined (it can still be run by itself)',
    'unquarantine': 'run the test in suites again; it is confirmed fixed after it passes enough times in a row',
    'ignore': 'keep running the test, but send no alerts for its failures (the run still shows as failed). "ignore" is the older name',
    'stop-ignoring': 'send alerts for the test\'s failures again. "stop-ignoring" is the older name',
};
for (const { name, alias, action: testAction } of testsCmd.ACTION_COMMANDS) {
    const actionCommand = testsCommands.command(`${name} <test>`);
    if (alias) {
        actionCommand.alias(alias);
    }
    actionCommand
    .option('--project <name>', 'CloudBeat project name or id (not needed when <test> is a case id)')
    .option('--note <note>', 'note recorded with the change, e.g. what was fixed')
    .description(ACTION_DESCRIPTIONS[testAction])
    .action((test, opts) => {
        noCommandExecuted = false;
        testsCmd.runAction(getAuth(), testAction, test, opts);
    });
}
// xray commands
const xrayCommands = program
.command('xray', { isDefault: false })
.description('Xray test cases through CloudBeat (no Xray credentials needed on this machine): check the connection, get a test, set your Jira user');

xrayCommands
.command('whoami')
.option('--project <name>', 'CloudBeat project name or id. defaults to CB_PROJECT, or the project recorded in .cloudbeat/setup.md')
.description('check step by step that this CloudBeat project can read Xray: integration, project mapping, credentials, Jira projects')
.action((opts) => {
    noCommandExecuted = false;
    xrayCmd.whoami(getAuth(), opts);
});

const xrayTestCommands = xrayCommands
.command('test')
.usage('<key> [options] | get <key> | list --requirement <key> | create [options]')
.description('get an Xray test (xray test <key>, or xray test get <key>), list the tests of a story (xray test list --requirement <key>), or create one (xray test create)');

// "xray test <key>": the default subcommand, so the key follows "test" directly
xrayTestCommands
.command('get <key>', { isDefault: true, hidden: true })
.option('--project <name>', 'CloudBeat project name or id. defaults to CB_PROJECT, or the project recorded in .cloudbeat/setup.md')
.option('--attachments-dir <dir>', `folder to save step attachments (screenshots) into. default: ${xrayCmd.DEFAULT_ATTACHMENTS_DIR}/<key>`)
.option('--raw', 'also print Xray\'s unprocessed responses (account admins only), to diagnose a wrong conversion')
.description('get an Xray test: steps (with data and expected results), Gherkin, preconditions, parameters; downloads step attachments')
.action((key, opts) => {
    noCommandExecuted = false;
    xrayCmd.test(getAuth(), key, opts);
});

xrayTestCommands
.command('list')
.requiredOption('--requirement <key>', 'the story or requirement, e.g. SHOP-87: lists the Xray tests linked to it')
.option('--project <name>', 'CloudBeat project name or id. defaults to CB_PROJECT, or the project recorded in .cloudbeat/setup.md')
.description('list the Xray tests that cover a story or requirement, so it is not given tests it already has')
.action((opts) => {
    noCommandExecuted = false;
    xrayCmd.listTests(getAuth(), opts);
});

xrayTestCommands
.command('create')
.option('--file <file>', 'the test as JSON: { summary, description, labels, requirement, jiraProject, steps: [ { action, data, expected } ] }; - reads it from stdin')
.option('--summary <text>', 'the test\'s summary (overrides the file)')
.option('--requirement <key>', 'the story or requirement the test covers, e.g. SHOP-87 (overrides the file)')
.option('--jira-project <key>', 'the Jira project to create the test in. default: the requirement\'s project, else the only Jira project mapped to the CloudBeat project')
.option('--label <labels>', 'Jira labels, separated by commas (added to the file\'s)')
.option('--project <name>', 'CloudBeat project name or id. defaults to CB_PROJECT, or the project recorded in .cloudbeat/setup.md')
.option('--dry-run', 'check the test and print what would be created, without creating it')
.description('create a manual Xray test with its steps, linked to the story it covers; needs Edit on the CloudBeat project')
.action((opts) => {
    noCommandExecuted = false;
    xrayCmd.createTest(getAuth(), opts);
});

const xrayUserCommands = xrayCommands
.command('user')
.description('your Jira user, used when CloudBeat acts in Xray on your behalf: set, show, clear');

xrayUserCommands
.command('set <jiraUser>')
.description('set your Jira user name (email on Jira Cloud); verified when its email matches your CloudBeat email, otherwise an account admin approves it')
.action((jiraUser) => {
    noCommandExecuted = false;
    xrayCmd.userSet(getAuth(), jiraUser);
});

xrayUserCommands
.command('show')
.description('show your Jira user and whether it is verified')
.action(() => {
    noCommandExecuted = false;
    xrayCmd.userShow(getAuth());
});

xrayUserCommands
.command('clear')
.description('remove your Jira user')
.action(() => {
    noCommandExecuted = false;
    xrayCmd.userClear(getAuth());
});

// sync command
program
.command('sync <project> <filePath>', { isDefault: false })
.description('upload and synchronize ZIP-based project artifacts')
.action(
    (
        project,
        filePath,
    ) => {
        noCommandExecuted = false;
        const auth = getAuth();
        syncCmd(project, filePath, auth.apiKey, auth.apiBaseUrl, program.opts().failOnErrors);
    },
);

// start command
program
.command('start <testType> <testId>', { isDefault: true })
.option('--project <projectName>', 'if project name is specified, then \'testId\' should specify case/suite name instead of an id (a number is still taken as an id)')
.option('--tags <tags>', 'list of comma separated Suite tags to execute', tagsOptionParser)
.option('-a, --attr <attributes>', 'list of comma separated name-value pairs to be passed to the test script', attrOptionParser)
.option('-e, --env <environmentName>', 'name of the environment to be associated with the test')
.option('--envId <environmentId>', 'ID of the environment to be associated with the test')
.option('--build <buildName>', 'name of the build to be associated with the test result')
.option('--release <releaseName>', 'name of the release or version to be associated with the test result')
// .option('--pipeline <pipelineName>', 'name of the current pipeline to be associated with the test result')
// .option('--sprint <sprintName>', 'name of the current sprint to be associated with the test result')
.option('--suffix <time|id>', 'report file name suffix type - must be either "time" or "id"')
.option('--format <junit>', 'test result report format - currently only "junit" is supported')
.option('--folder <folder>', 'path to a directory where test results will be saved. current working directory is used by default.')
.option('--silent', 'do not print test progress details.')
.option('--include-quarantined', 'run quarantined tests as well (Test Health skips them in suite runs by default)')
.description('launch the specified type of test (case or suite) in CloudBeat')
.action((testType, testId,
    {
        attr={},
        tags=undefined,
        suffix=undefined,
        format,
        project: projectName,
        env: environmentName,
        envId: environmentId,
        build: buildName,
        release: releaseName,
        pipeline: pipelineName,
        sprint: sprintName,
        folder: folder,
        silent: silent,
        includeQuarantined,
    },
 ) => {
    noCommandExecuted = false;
    const auth = getAuth();
    startCmd(testId, testType, auth.apiKey, {
        attr,
        tags,
        host: auth.apiBaseUrl,
        cwd: folder,
        reportFormat: format,
        reportFileSuffix: suffix,
        folder: folder,
        silent: silent,
        includeQuarantined: !!includeQuarantined,
        failOnErrors: program.opts().failOnErrors,
        environmentName,
        environmentId: !isNaN(environmentId) ? parseInt(environmentId, 10) : environmentId,
        buildName,
        pipelineName,
        releaseName,
        sprintName,
        projectName,
    });
});

// run-status command
program
.command('run-status <runId>', { isDefault: false })
.description('get specified run status')
.action((runId) => {
    noCommandExecuted = false;
    const auth = getAuth();
    runStatusCmd(runId, auth.apiKey, {
        host: auth.apiBaseUrl,
        failOnErrors: program.opts().failOnErrors,
    });
});

// run-result command
program
.command('run-result <runId>', { isDefault: false })
.description('get test result for the specified test run')
.action((runId) => {
    noCommandExecuted = false;
    const auth = getAuth();
    runResultCmd(runId, auth.apiKey, auth.apiBaseUrl, {
        failOnErrors: program.opts().failOnErrors,
    });
});

program.parse(process.argv);

const makeRed = (txt: string) => {
    return colors.red(txt); // display the help text in red on the console
};

if (noCommandExecuted) {
    program.outputHelp(makeRed);
}

process.on('unhandledRejection', (error: any) => {
    console.log('UnhandledRejection error: ', error.message);
});

process.on('uncaughtException', (err, origin) => {
    console.log('Caught exception: ', err);
    console.log('Exception origin: ', origin);
});

process.on('warning', (warning) => {
    console.warn(warning.name);
    console.warn(warning.message);
    console.warn(warning.stack);
});

function attrOptionParser(optionValue: string) {
    const attrsListNameValueAsString = optionValue.split(',');
    const attrsHash: {[key: string]: string | string[]} = {};
    attrsListNameValueAsString.forEach((attrNameValueStr: string) => {
        if (attrNameValueStr.indexOf('=')) {
            const [ attrName, attrValue ] = attrNameValueStr.split('=');
            // if attr with this name already exists, add different values to the same attrs in form of Array
            if (attrsHash[attrName]) {
                if (Array.isArray(attrsHash[attrName])) {
                    (attrsHash[attrName]).push(attrValue);
                }
                else {
                    attrsHash[attrName] = [attrsHash[attrName], attrValue];
                }
            }
            else {
                attrsHash[attrName] = attrValue;
            }
        }
    });
    return attrsHash;
}

function tagsOptionParser(optionValue: string) {
    let tags = optionValue.split(',');
    // trim any whitespace
    tags = tags.map(tag => tag.trim());
    // return only distinct
    const distinctTags = [...new Set(tags)];
    return distinctTags;
}
