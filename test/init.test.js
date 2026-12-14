import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { init as run } from '../src/init.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const snippet = fs.readFileSync(new URL('../snippet.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n').trim();
const block = `<!-- errata:start -->\n${snippet}\n<!-- errata:end -->`;
const launch = { type: 'stdio', command: 'npx', args: ['-y', 'errata-mcp'] };
const claudeProjectServer = { ...launch, env: { ERRATA_LIBRARY: '.errata/library' } };
const cursorProjectServer = { ...launch, env: { ERRATA_LIBRARY: '${workspaceFolder}/.errata/library' } };

// `dir` plays the project in --project tests and the home folder in global ones.
let dir;
let registered;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'errata-init-'));
  registered = 0;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');
const json = (name) => JSON.parse(read(name));
const write = (name, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  fs.writeFileSync(path.join(dir, name), text);
};
const tree = () =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((item) => item.isFile())
    .map((item) => path.relative(dir, path.join(item.parentPath, item.name)).replaceAll('\\', '/'))
    .sort();
const snapshot = () => Object.fromEntries(tree().map((name) => [name, read(name)]));
const neverAsk = () => assert.fail('should not ask');
const command = (args, env = {}) =>
  spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, ...env } });

const initProject = (options) =>
  run({ project: true, dir, claudeDir: '', register: () => assert.fail('should not register globally'), ...options });

/** Stands in for `claude mcp add --scope user`, which writes ~/.claude.json. */
const register = () => {
  registered++;
  const config = fs.existsSync(path.join(dir, '.claude.json')) ? json('.claude.json') : {};
  write('.claude.json', JSON.stringify({ ...config, mcpServers: { ...config.mcpServers, errata: launch } }));
};
const initGlobal = (options) =>
  run({ dir: path.join(dir, 'never-used'), home: dir, claudeDir: '', ask: neverAsk, register, ...options });

describe('init for all projects (the default)', () => {
  test('fresh Claude Code setup', async () => {
    fs.mkdirSync(path.join(dir, '.claude'));
    const report = await initGlobal();
    assert.equal(registered, 1);
    assert.deepEqual(tree(), ['.claude.json', '.claude/CLAUDE.md']);
    assert.equal(read('.claude/CLAUDE.md'), `${block}\n`);
    assert.match(report, /\+ claude mcp add --scope user errata -- npx -y errata-mcp/);
    assert.match(report, /Created ~\/\.claude\/CLAUDE\.md\n {2}\+ /);
    assert.doesNotMatch(report, /User Rules/);
  });

  test('fresh Cursor setup prints the rules to paste', async () => {
    fs.mkdirSync(path.join(dir, '.cursor'));
    const report = await initGlobal();
    assert.equal(registered, 0);
    assert.deepEqual(tree(), ['.cursor/mcp.json']);
    assert.deepEqual(json('.cursor/mcp.json'), { mcpServers: { errata: launch } });
    assert.match(report, /paste everything between the lines into User Rules/);
    assert.ok(report.includes(`\n${snippet}\n`), 'the snippet is printed without prefixes, ready to copy');
  });

  test('existing instructions and servers are kept', async () => {
    const rules = '## My rules\r\n\r\nUse tabs.';
    const config = '{\n  "mcpServers": {\n    "db": { "command": "npx", "args": ["-y", "db-mcp"] }\n  }\n}\n';
    write('.claude/CLAUDE.md', rules);
    write('.claude.json', '{"theme":"dark","mcpServers":{"db":{"command":"db"}}}');
    write('.cursor/mcp.json', config);
    await initGlobal();
    assert.equal(read('.claude/CLAUDE.md'), `${rules}\r\n\r\n${block.replaceAll('\n', '\r\n')}\r\n`);
    assert.deepEqual(json('.claude.json').mcpServers.db, { command: 'db' });
    assert.ok(read('.cursor/mcp.json').includes('"db": { "command": "npx", "args": ["-y", "db-mcp"] }'));
    assert.deepEqual(json('.cursor/mcp.json').mcpServers.errata, launch);
  });

  test('running it twice changes nothing the second time', async () => {
    await initGlobal({ editors: ['claude', 'cursor'] });
    const first = snapshot();
    const report = await initGlobal();
    assert.equal(registered, 1);
    assert.deepEqual(snapshot(), first);
    assert.match(report, /Nothing was changed/);
  });

  test('if registering fails, or a file cannot be edited, nothing is written', async () => {
    write('.claude/CLAUDE.md', 'Rules.\n');
    const before = snapshot();
    const failing = () => {
      throw new Error('no claude command');
    };
    await assert.rejects(initGlobal({ register: failing }), /no claude command/);
    assert.deepEqual(snapshot(), before);

    write('.cursor/mcp.json', '{ // comment\n}');
    await assert.rejects(initGlobal(), /~\/\.cursor\/mcp\.json is not plain JSON/);
    assert.equal(registered, 0);
    assert.equal(read('.claude/CLAUDE.md'), 'Rules.\n');
  });

  test('CLAUDE_CONFIG_DIR is respected', async () => {
    await initGlobal({ editors: ['claude'], claudeDir: path.join(dir, 'custom') });
    assert.ok(tree().includes('custom/CLAUDE.md'));
    assert.ok(!tree().includes('.claude/CLAUDE.md'));
  });

  test('the command itself uses the home folder, from any folder', () => {
    const home = path.join(dir, 'home');
    fs.mkdirSync(home);
    const done = command(['init', '--cursor'], { HOME: home, USERPROFILE: home });
    assert.equal(done.status, 0, done.stderr);
    assert.deepEqual(tree(), ['home/.cursor/mcp.json']);
  });
});

describe('init --project in a fresh project', () => {
  test('Claude Code, found by its .claude folder', async () => {
    fs.mkdirSync(path.join(dir, '.claude'));
    const report = await initProject({ ask: neverAsk });
    assert.deepEqual(tree(), ['.mcp.json', 'CLAUDE.md']);
    assert.deepEqual(json('.mcp.json'), { mcpServers: { errata: claudeProjectServer } });
    assert.equal(read('CLAUDE.md'), `${block}\n`);
    assert.match(report, /Created \.mcp\.json\n {2}\+ /);
    assert.match(report, /Next steps:[^]*\/mcp/);
  });

  test('Cursor, found by its .cursor folder', async () => {
    fs.mkdirSync(path.join(dir, '.cursor'));
    const report = await initProject({ ask: neverAsk });
    assert.deepEqual(tree(), ['.cursor/mcp.json', 'AGENTS.md']);
    assert.deepEqual(json('.cursor/mcp.json'), { mcpServers: { errata: cursorProjectServer } });
    assert.equal(read('AGENTS.md'), `${block}\n`);
    assert.match(report, /Cursor: restart it/);
  });

  test('asks when neither is found, and a flag skips the question', async () => {
    await initProject({ ask: async () => '2' });
    assert.deepEqual(tree(), ['.cursor/mcp.json', 'AGENTS.md']);
    await initProject({ editors: ['claude'], ask: neverAsk });
    assert.ok(tree().includes('.mcp.json'));
  });

  test('the command itself works, and stops cleanly when it cannot ask', () => {
    const unclear = command(['init', '--project']);
    assert.equal(unclear.status, 1);
    assert.match(unclear.stderr, /--claude or --cursor/);
    assert.deepEqual(tree(), []);

    const done = command(['init', '--project', '--claude']);
    assert.equal(done.status, 0, done.stderr);
    assert.match(done.stdout, /Errata is set up/);
    assert.equal(command(['nonsense']).status, 1);
  });
});

describe('init --project with existing config', () => {
  test('other servers, settings and formatting are kept exactly', async () => {
    const config = '{\r\n\t"mcpServers": {\r\n\t\t"db": { "command": "npx", "args": ["-y", "db-mcp"] }\r\n\t},\r\n\t"other": [1, 2]\r\n}\r\n';
    write('.mcp.json', config);
    write('CLAUDE.md', '# My rules\r\n\r\nUse tabs.');
    await initProject({ ask: neverAsk });

    const merged = json('.mcp.json');
    assert.deepEqual(merged.mcpServers.errata, claudeProjectServer);
    delete merged.mcpServers.errata;
    assert.deepEqual(merged, JSON.parse(config));
    assert.ok(read('.mcp.json').includes('"db": { "command": "npx", "args": ["-y", "db-mcp"] }\r\n\t},\r\n\t"other": [1, 2]'));
    assert.ok(read('CLAUDE.md').startsWith('# My rules\r\n\r\nUse tabs.\r\n\r\n<!-- errata:start -->\r\n## Errata'));
    for (const name of ['.mcp.json', 'CLAUDE.md']) assert.doesNotMatch(read(name), /[^\r]\n/);
  });

  test('configs without servers are filled in', async () => {
    for (const text of ['', '{}', '{"mcpServers":{}}', '{"note":"\\"mcpServers\\": {","mcpServers":{"a":{"command":"a"}}}']) {
      write('.cursor/mcp.json', text);
      await initProject({ ask: neverAsk });
      const { mcpServers, ...rest } = json('.cursor/mcp.json');
      const { mcpServers: oldServers, ...oldRest } = JSON.parse(text || '{}');
      assert.deepEqual(mcpServers, { errata: cursorProjectServer, ...oldServers }, text);
      assert.deepEqual(rest, oldRest);
    }
  });

  test('an existing errata server is left alone', async () => {
    write('.mcp.json', '{"mcpServers":{"errata":{"command":"node","args":["mine.js"]}}}');
    write('CLAUDE.md', 'Rules.\n');
    const report = await initProject({ ask: neverAsk });
    assert.equal(read('.mcp.json'), '{"mcpServers":{"errata":{"command":"node","args":["mine.js"]}}}');
    assert.match(report, /Unchanged \.mcp\.json/);
  });

  test('if a file cannot be edited safely, nothing at all is written', async () => {
    write('CLAUDE.md', 'Rules.\n');
    for (const bad of ['{ // comment\n "mcpServers": {} }', '[]', '{"mcpServers": []}']) {
      write('.cursor/mcp.json', bad);
      const before = snapshot();
      await assert.rejects(initProject({ ask: neverAsk }), /\.cursor\/mcp\.json[^]*"errata"/);
      assert.deepEqual(snapshot(), before);
    }
    write('.cursor/mcp.json', '{}');
    fs.writeFileSync(path.join(dir, 'CLAUDE.md'), 'Rules.\n', 'utf16le');
    await assert.rejects(initProject({ ask: neverAsk }), /UTF-8/);
    assert.deepEqual(tree(), ['.cursor/mcp.json', 'CLAUDE.md']);
  });

  test('instructions in AGENTS.md stay visible to Claude Code', async () => {
    fs.mkdirSync(path.join(dir, '.claude'));
    write('AGENTS.md', 'Team rules.\n');
    await initProject({ ask: neverAsk });
    assert.equal(read('AGENTS.md'), 'Team rules.\n');
    assert.equal(read('CLAUDE.md'), `@AGENTS.md\n\n${block}\n`);
  });

  test('with both editors, the section is not loaded twice', async () => {
    fs.mkdirSync(path.join(dir, '.cursor'));
    write('CLAUDE.md', '@AGENTS.md\n');
    write('AGENTS.md', 'Team rules.\n');
    await initProject({ ask: neverAsk });
    assert.equal(read('AGENTS.md'), `Team rules.\n\n${block}\n`);
    assert.equal(read('CLAUDE.md'), '@AGENTS.md\n');
    assert.deepEqual(tree(), ['.cursor/mcp.json', '.mcp.json', 'AGENTS.md', 'CLAUDE.md']);
  });
});

test('--project refuses to run in the home folder', async () => {
  await assert.rejects(initProject({ home: dir, editors: ['claude'] }), /home folder/);
  assert.deepEqual(tree(), []);
});

test('running init --project twice changes nothing the second time', async () => {
  await initProject({ editors: ['claude', 'cursor'], ask: neverAsk });
  const first = snapshot();
  const report = await initProject({ ask: neverAsk });
  assert.deepEqual(snapshot(), first);
  assert.match(report, /Nothing was changed/);
});
