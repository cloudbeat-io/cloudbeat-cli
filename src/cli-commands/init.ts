import fs from 'fs';
import path from 'path';
import * as out from '../lib/output';

/*
 * Installs CloudBeat's agent files into a test project:
 *   - agents/skills/**  the cb-* skills (cb-design, cb-generate, cb-run-manual, cb-run-auto, cb-fix), for every agent, into <agent dir>/skills/
 *   - agents/claude/**  the setup wizard (/cloudbeat commands + cloudbeat-setup skill), Claude Code only
 * A skill is one SKILL.md for all agents; only Claude Code reads its "allowed-tools" line, so it is left out for
 * the others.
 */

interface IAgentTarget {
    dir: string;            // directory inside the project
    wizard: boolean;        // also install agents/claude (commands + setup wizard)
    keepAllowedTools: boolean;
    nextStep: string;
}

const AGENTS: { [agent: string]: IAgentTarget } = {
    claude: {
        dir: '.claude', wizard: true, keepAllowedTools: true,
        nextStep: 'Open Claude Code in this directory: /cloudbeat starts the setup wizard, /cloudbeat-fix (or /cb-fix) fixes a failing CloudBeat test; /cb-design designs Xray test cases from a story, /cb-generate, /cb-run-manual and /cb-run-auto generate, run manual and run automated tests.',
    },
    copilot: {
        dir: '.github', wizard: false, keepAllowedTools: false,
        nextStep: 'GitHub Copilot (VS Code agent mode, Copilot CLI) picks up the skills in .github/skills: invoke /cb-design, /cb-generate, /cb-run-manual, /cb-run-auto or /cb-fix, or describe the task.',
    },
    kiro: {
        dir: '.kiro', wizard: false, keepAllowedTools: false,
        nextStep: 'Kiro picks up the skills in .kiro/skills: ask it to design test cases from a story, generate a test, run a manual test case, run the tests or fix a failing test.',
    },
};

const listFiles = (dir: string, relDir = ''): string[] => {
    const result: string[] = [];
    if (!fs.existsSync(path.join(dir, relDir))) {
        return result;
    }
    for (const entry of fs.readdirSync(path.join(dir, relDir), { withFileTypes: true })) {
        const relPath = path.join(relDir, entry.name);
        if (entry.isDirectory()) {
            result.push(...listFiles(dir, relPath));
        }
        else if (entry.isFile() && entry.name !== '.DS_Store') {
            result.push(relPath);
        }
    }
    return result;
};

/** SKILL.md for an agent other than Claude Code: the frontmatter without its "allowed-tools" line. */
export const withoutAllowedTools = (content: Buffer): Buffer => {
    const text = content.toString('utf8');
    const frontmatter = /^---\n[\s\S]*?\n---\n/.exec(text);
    if (!frontmatter) {
        return content;
    }
    const cleaned = frontmatter[0].replace(/^allowed-tools:.*\n/m, '');
    return Buffer.from(cleaned + text.slice(frontmatter[0].length), 'utf8');
};

export default function(dir: string | undefined, { agent = 'claude', force = false }: { agent?: string; force?: boolean }) {
    const agentNames = Array.from(new Set(agent.split(',').map(a => a.trim().toLowerCase()).filter(Boolean)));
    const unknown = agentNames.filter(a => !AGENTS[a]);
    if (agentNames.length === 0 || unknown.length > 0) {
        return out.fail(`Unsupported agent: ${unknown.join(', ') || agent}. Supported agents: ${Object.keys(AGENTS).join(', ')} (several separated by commas)`, 'invalid_args');
    }

    const projectDir = path.resolve(dir || process.cwd());
    if (!fs.existsSync(projectDir) || !fs.statSync(projectDir).isDirectory()) {
        return out.fail(`Directory not found: ${projectDir}`, 'invalid_args');
    }

    // agent files are shipped with the package, next to the "build" directory
    const agentsDir = path.join(__dirname, '..', '..', 'agents');
    const skillsDir = path.join(agentsDir, 'skills');
    if (!fs.existsSync(skillsDir)) {
        return out.fail(`Agent files not found at ${agentsDir} - the CLI installation is incomplete.`);
    }

    const created: string[] = [];
    const updated: string[] = [];
    const unchanged: string[] = [];
    const skipped: string[] = [];

    const install = (content: Buffer, displayPath: string) => {
        const targetPath = path.join(projectDir, displayPath);
        if (!fs.existsSync(targetPath)) {
            fs.mkdirSync(path.dirname(targetPath), { recursive: true });
            fs.writeFileSync(targetPath, content);
            created.push(displayPath);
        }
        else if (fs.readFileSync(targetPath).equals(content)) {
            unchanged.push(displayPath);
        }
        // the file differs: either modified by the user, or installed by another CLI version
        else if (force) {
            fs.writeFileSync(targetPath, content);
            updated.push(displayPath);
        }
        else {
            skipped.push(displayPath);
        }
    };

    try {
        for (const name of agentNames) {
            const target = AGENTS[name];
            if (target.wizard) {
                const wizardDir = path.join(agentsDir, name);
                for (const relPath of listFiles(wizardDir)) {
                    install(fs.readFileSync(path.join(wizardDir, relPath)), path.join(target.dir, relPath));
                }
            }
            for (const relPath of listFiles(skillsDir)) {
                let content: Buffer = fs.readFileSync(path.join(skillsDir, relPath));
                if (!target.keepAllowedTools && path.basename(relPath) === 'SKILL.md') {
                    content = withoutAllowedTools(content);
                }
                install(content, path.join(target.dir, 'skills', relPath));
            }
        }
    }
    catch (e: any) {
        return out.fail(`Failed to install the agent files: ${out.errorMessage(e)}`);
    }

    const targetDirs = agentNames.map(a => path.join(projectDir, AGENTS[a].dir));
    const nextSteps = agentNames.map(a => AGENTS[a].nextStep);
    const lines = [
        `CloudBeat agent files for ${agentNames.join(', ')} installed into ${targetDirs.join(', ')}`,
        `  ${created.length} file(s) created, ${updated.length} updated, ${unchanged.length} unchanged`,
    ];
    if (skipped.length > 0) {
        lines.push(`  ${skipped.length} file(s) differ from this CLI version and were left untouched (use --force to overwrite):`);
        skipped.forEach(f => lines.push(`    ${f}`));
    }
    lines.push('', ...nextSteps);

    return out.success({
        agent: agentNames[0], agents: agentNames, targetDir: targetDirs[0], targetDirs,
        created, updated, unchanged, skipped, nextStep: nextSteps.join(' '),
    }, lines.join('\n'));
}
