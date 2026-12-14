// `errata-mcp init`: registers the server and adds the instructions, for all projects or just one.
// Every change is worked out first and written last, so a problem leaves everything untouched.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const SNIPPET = fs.readFileSync(new URL('../snippet.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n').trim();
const SERVER = { type: 'stdio', command: 'npx', args: ['-y', 'errata-mcp'] };
const inLibrary = (library) => ({ ...SERVER, env: { ERRATA_LIBRARY: library } });
const CLAUDE_ADD = 'claude mcp add --scope user errata -- npx -y errata-mcp';

const hasSection = (text) => text?.includes('errata_find_guide') ?? false;
const eolOf = (text) => (text.includes('\r\n') ? '\r\n' : '\n');

/** Runs CLAUDE_ADD. Claude Code rewrites its own user config all the time, so only it should edit that file. */
function registerWithClaude(home) {
  // A shell is needed to find claude.cmd on Windows. The command is a constant.
  const { status, stdout, stderr } = spawnSync(CLAUDE_ADD, { shell: true, cwd: home, encoding: 'utf8' });
  if (status !== 0) {
    throw new Error(
      `this command failed:\n  ${CLAUDE_ADD}\n${(stderr || stdout || '').trim()}\n` +
        'If Claude Code\'s "claude" command is not installed, install it, or use init --project, which does not need it.',
    );
  }
}

async function chooseEditors(found, ask) {
  const detected = ['claude', 'cursor'].filter((editor) => found[editor]);
  if (detected.length) return detected;

  const answer = (await ask('Which editor do you use?\n  1) Claude Code\n  2) Cursor\n  3) Both\n> ')).trim();
  const chosen = { 1: ['claude'], 2: ['cursor'], 3: ['claude', 'cursor'] }[answer];
  if (!chosen) throw new Error('could not tell which editor you use. Run init again with --claude or --cursor.');
  return chosen;
}

/** Adds the errata server to an MCP config, keeping the rest of the text as it is. */
function addServer(text, file, server) {
  const manual = `Add this under "mcpServers" yourself:\n"errata": ${JSON.stringify(server, null, 2)}`;
  let config;
  try {
    config = text.trim() ? JSON.parse(text.replace(/^\uFEFF/, '')) : {};
  } catch {
    throw new Error(`${file} is not plain JSON, so it can't be edited safely. ${manual}`);
  }
  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!isObject(config) || !isObject(config.mcpServers ?? {})) {
    throw new Error(`${file} does not have the expected layout. ${manual}`);
  }
  if (config.mcpServers && 'errata' in config.mcpServers) return null;

  const merged = { ...config, mcpServers: { errata: server, ...config.mcpServers } };
  const unit = text.match(/\n([ \t]+)"/)?.[1] ?? '  ';
  const entry = `"errata": ${JSON.stringify(server, null, unit)}`.replace(/^/gm, unit.repeat(2));
  const inserted = text.replace(/("mcpServers"\s*:\s*\{)(\s*)/, (_, open, space) =>
    Object.keys(config.mcpServers ?? {}).length ? `${open}\n${entry},${space}` : `${open}\n${entry}\n${unit}`,
  );
  let after = `${JSON.stringify(merged, null, unit)}\n`;
  try {
    if (isDeepStrictEqual(JSON.parse(inserted.replace(/^\uFEFF/, '')), merged)) after = inserted;
  } catch {
    // Inserting as text did not work out, so keep the version written from the parsed data.
  }
  return { after, added: entry };
}

/** The planned file changes, plus the report lines for what is already in place. */
class Plan {
  changes = new Map(); // full path -> { before, after, added }
  report = [];

  constructor(root, prefix) {
    this.root = root;
    this.prefix = prefix;
  }

  show(file) {
    const relative = path.relative(this.root, file);
    return relative.startsWith('..') ? file : this.prefix + relative.replaceAll('\\', '/');
  }

  read(file) {
    if (this.changes.has(file)) return this.changes.get(file).after;
    if (!fs.existsSync(file)) return null;
    const text = fs.readFileSync(file, 'utf8');
    if (text.includes('\0')) {
      throw new Error(`${this.show(file)} is not saved as UTF-8. Save it as UTF-8 and run init again.`);
    }
    return text;
  }

  change(file, after, added) {
    const before = this.read(file);
    this.changes.set(file, { before, after: after.replace(/\r?\n/g, eolOf(before ?? '')), added });
  }

  unchanged(name, reason) {
    this.report.push(`Unchanged ${name} (${reason})`);
  }

  addServer(file, server) {
    const result = addServer(this.read(file) ?? '', this.show(file), server);
    if (result) this.change(file, result.after, result.added);
    else this.unchanged(this.show(file), 'already has an errata server');
  }

  addSnippet(file) {
    const before = this.read(file);
    if (hasSection(before)) return this.unchanged(this.show(file), 'already has the Errata section');
    const gap = !before ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    this.change(file, `${before ?? ''}${gap}${SNIPPET}\n`, SNIPPET);
  }

  write() {
    for (const [file, { before, after, added }] of this.changes) {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, after);
      } catch (error) {
        const message = `could not write ${this.show(file)} (${error.message}). Fix that and run init again.`;
        const written = this.report.some((line) => !line.startsWith('Unchanged'));
        throw Object.assign(new Error([...this.report, message].join('\n\n')), { written });
      }
      this.report.push(`${before === null ? 'Created' : 'Updated'} ${this.show(file)}\n${added.replace(/^/gm, '  + ')}`);
    }
  }
}

function finish(plan, changed, steps) {
  const heading = changed ? 'Errata is set up.' : 'Errata was already set up. Nothing was changed.';
  const list = steps.map((step, i) => `  ${i + 1}. ${step}`).join('\n');
  return `${plan.report.join('\n\n')}\n\n${heading} Next steps:\n${list}`;
}

/** For all projects: user-level config in the home folder, and one shared library. */
async function initGlobal({ home, claudeDir, editors, ask, register }) {
  const exists = (file) => fs.existsSync(file);
  const found = { claude: exists(claudeDir ?? path.join(home, '.claude')), cursor: exists(path.join(home, '.cursor')) };
  const chosen = editors.length ? editors : await chooseEditors(found, ask);
  const plan = new Plan(home, '~/');
  const steps = [];

  let registers = false;
  if (chosen.includes('claude')) {
    const config = plan.read(path.join(claudeDir ?? home, '.claude.json'));
    registers = !(config && JSON.parse(config).mcpServers?.errata);
    if (!registers) plan.unchanged("Claude Code's user config", 'already has an errata server');
    plan.addSnippet(path.join(claudeDir ?? path.join(home, '.claude'), 'CLAUDE.md'));
    steps.push('Claude Code: start a new session in any project and run /mcp. "errata" should be listed as connected.');
  }
  if (chosen.includes('cursor')) {
    plan.addServer(path.join(home, '.cursor', 'mcp.json'), SERVER);
    steps.push(
      'Cursor: restart it, open its MCP settings and check that "errata" is on and lists two tools.',
      'Cursor has no global rules file, so add the rules by hand, unless you already have. Open Cursor\'s ' +
        'Settings > Rules\n     (Customize > Rules in some versions) and paste everything between the lines into User Rules:' +
        `\n\n${'-'.repeat(60)}\n${SNIPPET}\n${'-'.repeat(60)}`,
    );
  }

  if (registers) {
    register(home);
    plan.report.push(`Registered errata with Claude Code for all projects\n  + ${CLAUDE_ADD}`);
  }
  plan.write();
  return finish(plan, registers || plan.changes.size > 0, steps);
}

/** For one project: config, instructions and library all live in the project folder. */
async function initProject({ dir, home, editors, ask }) {
  if (path.resolve(dir) === path.resolve(home)) {
    throw new Error('this is your home folder. Run init --project inside a project folder.');
  }
  const at = (name) => path.join(dir, name);
  const exists = (name) => fs.existsSync(at(name));
  const found = { claude: exists('CLAUDE.md') || exists('.claude'), cursor: exists('.cursor') };
  const chosen = editors.length ? editors : await chooseEditors(found, ask);
  const plan = new Plan(dir, '');
  const steps = [];

  if (chosen.includes('claude')) {
    plan.addServer(at('.mcp.json'), inLibrary('.errata/library'));
    steps.push(
      'Claude Code: start a new session in this folder and approve the "errata" server when asked.',
      'Then run /mcp. "errata" should be listed as connected.',
    );
  }
  if (chosen.includes('cursor')) {
    // Cursor does not tell the server where the project is, so the path spells it out.
    plan.addServer(at('.cursor/mcp.json'), inLibrary('${workspaceFolder}/.errata/library'));
    plan.addSnippet(at('AGENTS.md'));
    steps.push('Cursor: restart it, open its MCP settings and check that "errata" is on and lists two tools.');
  }
  if (chosen.includes('claude')) {
    const file = ['CLAUDE.md', '.claude/CLAUDE.md'].find(exists) ?? 'CLAUDE.md';
    const agents = plan.read(at('AGENTS.md'));
    if (!exists(file) && agents !== null) {
      // Claude Code stops reading AGENTS.md once a project CLAUDE.md exists, so import it.
      const text = hasSection(agents) ? '@AGENTS.md' : `@AGENTS.md\n\n${SNIPPET}`;
      plan.change(at(file), `${text}\n`, text);
    } else if (hasSection(agents) && /^@(\.\.?\/)?AGENTS\.md\s*$/m.test(plan.read(at(file)) ?? '')) {
      plan.unchanged(file, 'imports AGENTS.md, which has the Errata section');
    } else {
      plan.addSnippet(at(file));
    }
  }

  plan.write();
  return finish(plan, plan.changes.size > 0, steps);
}

/** Sets Errata up and returns a report of what changed. The options after `ask` exist for tests. */
export function init({
  project = false,
  editors = [],
  ask,
  dir = process.cwd(),
  home = os.homedir(),
  claudeDir = process.env.CLAUDE_CONFIG_DIR,
  register = registerWithClaude,
}) {
  const options = { editors, ask, dir, home, claudeDir: claudeDir || undefined, register };
  return project ? initProject(options) : initGlobal(options);
}
