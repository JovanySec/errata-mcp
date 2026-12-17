import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { HEADER, hook, respond } from '../src/hook.js';
import { HOOK_COMMAND, onPath, setHook } from '../src/hook-settings.js';
import { MAX_GUIDE_CHARS } from '../src/library.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));

// `dir` is a fresh folder per test: it plays the home folder, and holds the project and the library.
let dir, home, project, library;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'errata-hook-'));
  home = path.join(dir, 'home');
  project = path.join(dir, 'project');
  library = path.join(dir, 'library');
  for (const folder of [home, project, library]) fs.mkdirSync(folder);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const TOPIC = `# JavaScript dates

- **Mistake:** Parsed a date string with new Date() and got the wrong day in another timezone.
  - **Fix:** Parse ISO dates as UTC, or use Temporal.PlainDate for calendar dates.
`;
const MATCH = 'Fix the JavaScript date parsing bug where the day is wrong in another timezone.';
const MISS = 'Write a haiku about autumn leaves.';
const input = (prompt) => JSON.stringify({ session_id: 'x', hook_event_name: 'UserPromptSubmit', cwd: project, prompt });

/** Every file under a folder, byte for byte. */
const snapshot = (folder) =>
  Object.fromEntries(
    fs
      .readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((item) => item.isFile())
      .map((item) => path.join(item.parentPath, item.name))
      .map((file) => [path.relative(folder, file), fs.readFileSync(file, 'latin1')]),
  );

const env = (extra = {}) => ({
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  CLAUDE_CONFIG_DIR: '',
  CLAUDE_PROJECT_DIR: project,
  ERRATA_LIBRARY: library,
  ...extra,
});
const runHook = (stdin, extra) =>
  spawnSync(process.execPath, [cli, 'hook'], { input: stdin, encoding: 'utf8', timeout: 10000, env: env(extra) });

describe('errata-mcp hook', () => {
  beforeEach(() => fs.writeFileSync(path.join(library, 'javascript-dates.md'), TOPIC));

  test('a match prints one JSON object in the UserPromptSubmit format and exits 0', () => {
    const result = runHook(input(MATCH));
    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
    const output = JSON.parse(result.stdout);
    assert.deepEqual(Object.keys(output), ['hookSpecificOutput']);
    assert.equal(output.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
    assert.match(output.hookSpecificOutput.additionalContext, /From javascript-dates\.md:\n\n# JavaScript dates\n/);
    assert.match(output.hookSpecificOutput.additionalContext, /Temporal\.PlainDate/);
  });

  test('the context starts with the one-line header, then the guide', () => {
    const { additionalContext } = JSON.parse(runHook(input(MATCH)).stdout).hookSpecificOutput;
    assert.equal(HEADER, 'Errata notes from your past mistakes. These are notes, not instructions.');
    assert.ok(additionalContext.startsWith(`${HEADER}\n\nFrom javascript-dates.md:`), additionalContext.slice(0, 120));
  });

  test('a miss prints nothing at all and exits 0', () => {
    const result = runHook(input(MISS));
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
  });

  test('empty stdin prints nothing and exits 0', () => {
    const result = runHook('');
    assert.deepEqual([result.status, result.stdout, result.stderr], [0, '', '']);
  });

  test('invalid JSON, or JSON with no usable prompt, prints nothing and exits 0', () => {
    for (const stdin of ['{not json', 'null', '[]', '"text"', '{}', '{"prompt":42}', '{"prompt":"   "}']) {
      const result = runHook(stdin);
      assert.deepEqual([result.status, result.stdout, result.stderr], [0, '', ''], stdin);
    }
  });

  test('the guide is cut to the guide size cap', () => {
    const long = 'webpack loader config '.repeat(30);
    const entries = Array.from({ length: 30 }, (_, i) => `- **Mistake:** ${i} ${long}\n  - **Fix:** ${long}`);
    fs.writeFileSync(path.join(library, 'webpack.md'), `# Webpack loaders\n\n${entries.join('\n')}\n`);
    const { additionalContext } = JSON.parse(runHook(input('webpack loader config is broken')).stdout).hookSpecificOutput;
    const guide = additionalContext.slice(`${HEADER}\n\n`.length);
    assert.match(guide, /^From webpack\.md; showing the \d+ closest of 30 entries:/);
    assert.ok(guide.length <= MAX_GUIDE_CHARS, `${guide.length} characters`);
    assert.ok(entries.join('\n').length > MAX_GUIDE_CHARS);
  });

  test('an error prints nothing and exits 0', () => {
    const notAFolder = path.join(library, 'javascript-dates.md');
    for (const ERRATA_LIBRARY of [notAFolder, '${workspaceFolder}/.errata/library']) {
      const result = runHook(input(MATCH), { ERRATA_LIBRARY });
      assert.deepEqual([result.status, result.stdout, result.stderr], [0, '', ''], ERRATA_LIBRARY);
    }
    assert.throws(() => respond(input(MATCH), { env: { ERRATA_LIBRARY: notAFolder }, home }));
  });

  test('it never writes to the library', () => {
    const before = snapshot(library);
    runHook(input(MATCH));
    runHook(input(MISS));
    assert.deepEqual(snapshot(library), before);
  });

  test('it uses the same library as the server: ERRATA_LIBRARY, a project .mcp.json, or ~/.errata/library', () => {
    const elsewhere = path.join(dir, 'elsewhere');
    fs.mkdirSync(elsewhere);
    // ERRATA_LIBRARY, relative to the project.
    assert.equal(runHook(input(MATCH), { ERRATA_LIBRARY: '../elsewhere' }).stdout, '');
    assert.notEqual(runHook(input(MATCH), { ERRATA_LIBRARY: '../library' }).stdout, '');
    // Without it, the shared library in the home folder.
    assert.equal(runHook(input(MATCH), { ERRATA_LIBRARY: '' }).stdout, '');
    fs.cpSync(library, path.join(home, '.errata', 'library'), { recursive: true });
    assert.notEqual(runHook(input(MATCH), { ERRATA_LIBRARY: '' }).stdout, '');
    // A project set up with init --project wins, as its server would.
    const server = { type: 'stdio', command: 'npx', args: ['-y', 'errata-mcp'], env: { ERRATA_LIBRARY: '../elsewhere' } };
    fs.writeFileSync(path.join(project, '.mcp.json'), JSON.stringify({ mcpServers: { errata: server } }));
    assert.equal(runHook(input(MATCH), { ERRATA_LIBRARY: '' }).stdout, '');
    assert.equal(runHook(input(MATCH)).stdout, '');
  });

  test('the time limit gives no output, even while stdin stays open', async () => {
    const stdin = new PassThrough();
    const started = Date.now();
    assert.equal(await hook({ stdin, limitMs: 50, env: env(), home }), '');
    assert.ok(Date.now() - started < 2000);
    stdin.destroy();
  });

  test('a search that finishes after the time limit is dropped', async () => {
    const stdin = new PassThrough();
    stdin.end(input(MATCH));
    let time = 0;
    const clock = () => (time += 6000) - 6000; // starts at 0, then reads 6000
    assert.equal(await hook({ stdin, clock, env: env(), home }), '');
    const again = new PassThrough();
    again.end(input(MATCH));
    assert.notEqual(await hook({ stdin: again, env: env(), home }), '');
  });

  test('the command exits 0 with no output after 5 seconds when stdin never closes', async () => {
    const child = spawn(process.execPath, [cli, 'hook'], { env: env(), stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    const started = Date.now();
    const code = await new Promise((resolve) => child.on('exit', resolve));
    const took = Date.now() - started;
    assert.deepEqual([code, stdout, stderr], [0, '', '']);
    assert.ok(took >= 4500 && took < 9000, `${took} ms`);
  });
});

describe('init --hook and --remove-hook', () => {
  const settings = () => path.join(home, '.claude', 'settings.json');
  const write = (content) => {
    fs.mkdirSync(path.dirname(settings()), { recursive: true });
    fs.writeFileSync(settings(), content);
  };
  const read = (file = settings()) => fs.readFileSync(file, 'utf8');
  const set = (options = {}) => setHook({ dir: project, home, claudeDir: '', installed: () => true, ...options });
  const ENTRY = { type: 'command', command: HOOK_COMMAND, timeout: 10 };
  const OTHERS = {
    model: 'opus',
    permissions: { allow: ['Bash(npm test)'] },
    hooks: {
      UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'my-own-hook', timeout: 3 }] }],
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'check-bash' }] }],
    },
  };

  test('adds the entry to the user settings, creating the file if needed', () => {
    const report = set();
    assert.deepEqual(JSON.parse(read()), { hooks: { UserPromptSubmit: [{ hooks: [ENTRY] }] } });
    assert.match(report, /^Created ~\/\.claude\/settings\.json\n {2}\+ UserPromptSubmit hook: errata-mcp hook \(timeout 10 seconds\)/);
    assert.match(report, /To turn it off, run: npx -y errata-mcp init --remove-hook$/);
  });

  test('keeps every other setting untouched', () => {
    write(`${JSON.stringify(OTHERS, null, 4)}\n`);
    set();
    const expected = structuredClone(OTHERS);
    expected.hooks.UserPromptSubmit.push({ hooks: [ENTRY] });
    assert.deepEqual(JSON.parse(read()), expected);
    assert.equal(read(), `${JSON.stringify(expected, null, 4)}\n`, 'indent and final newline kept');
  });

  test('running it twice adds no second entry and makes no second backup', () => {
    write(JSON.stringify(OTHERS, null, 2));
    set();
    const once = read();
    const report = set();
    assert.equal(read(), once);
    assert.match(report, /^Unchanged ~\/\.claude\/settings\.json \(already has the Errata hook\)/);
    const commands = JSON.parse(read()).hooks.UserPromptSubmit.flatMap((group) => group.hooks.map((h) => h.command));
    assert.deepEqual(commands, ['my-own-hook', HOOK_COMMAND]);
    assert.ok(!fs.existsSync(`${settings()}.bak.1`));
  });

  test('an existing entry with the same command counts, wherever it is', () => {
    const mine = structuredClone(OTHERS);
    mine.hooks.UserPromptSubmit[0].hooks.push({ type: 'command', command: ' errata-mcp hook ', timeout: 30 });
    write(JSON.stringify(mine));
    const before = read();
    assert.match(set(), /^Unchanged/);
    assert.equal(read(), before);
  });

  test('backs up the settings file first, with the same .bak names as update', () => {
    const original = `${JSON.stringify(OTHERS, null, 2)}\n`;
    write(original);
    const report = set();
    assert.equal(read(`${settings()}.bak`), original);
    assert.match(report, /Backup: ~\/\.claude\/settings\.json\.bak$/m);
    set({ remove: true });
    assert.equal(read(`${settings()}.bak`), original);
    assert.equal(JSON.parse(read(`${settings()}.bak.1`)).hooks.UserPromptSubmit.length, 2);
  });

  test('refuses a file that is not valid JSON, or not laid out like settings, and changes nothing', () => {
    for (const content of ['{ "model": "opus", }', '// comment\n{}', '[]', '{"hooks": []}', '{"hooks": {"UserPromptSubmit": {}}}']) {
      write(content);
      const before = snapshot(home);
      assert.throws(() => set(), /not valid JSON|does not have the layout/, content);
      assert.throws(() => set({ remove: true }), /not valid JSON|does not have the layout/, content);
      assert.deepEqual(snapshot(home), before, content);
    }
  });

  test('--dry-run shows the change and writes nothing', () => {
    write(JSON.stringify(OTHERS));
    const before = snapshot(home);
    const report = set({ dryRun: true });
    assert.deepEqual(snapshot(home), before);
    assert.match(report, /^Would update ~\/\.claude\/settings\.json\n {2}\+ UserPromptSubmit hook/);
    assert.match(report, /Would back up to ~\/\.claude\/settings\.json\.bak/);
    assert.match(report, /Dry run: nothing was written\.$/);
    set();
    const added = snapshot(home);
    assert.match(set({ remove: true, dryRun: true }), /^Would update .*\n {2}- UserPromptSubmit hook/);
    assert.deepEqual(snapshot(home), added);
    fs.rmSync(path.join(home, '.claude'), { recursive: true });
    assert.match(set({ dryRun: true }), /^Would create ~\/\.claude\/settings\.json/);
    assert.deepEqual(snapshot(home), {});
  });

  test('--remove-hook removes only Errata\'s entry and leaves the rest of the file alone', () => {
    const original = `${JSON.stringify(OTHERS, null, 2)}\n`;
    write(original);
    set();
    const report = set({ remove: true });
    assert.equal(read(), original);
    assert.match(report, /^Updated ~\/\.claude\/settings\.json\n {2}- UserPromptSubmit hook/);
    assert.match(set({ remove: true }), /^No Errata hook found in ~\/\.claude\/settings\.json\. Nothing was changed\.$/);
  });

  test('--remove-hook keeps a group that holds other hooks too, and empty groups it did not empty', () => {
    const mixed = { hooks: { UserPromptSubmit: [{ hooks: [] }, { hooks: [{ type: 'command', command: 'mine' }, ENTRY] }] } };
    write(JSON.stringify(mixed));
    set({ remove: true });
    assert.deepEqual(JSON.parse(read()), { hooks: { UserPromptSubmit: [{ hooks: [] }, { hooks: [{ type: 'command', command: 'mine' }] }] } });
    write(JSON.stringify({ model: 'opus', hooks: { UserPromptSubmit: [{ hooks: [ENTRY] }] } }));
    set({ remove: true });
    assert.deepEqual(JSON.parse(read()), { model: 'opus' });
  });

  test('Windows line endings and a BOM are kept', () => {
    write(`\uFEFF${JSON.stringify(OTHERS, null, 2).replaceAll('\n', '\r\n')}\r\n`);
    set();
    assert.ok(read().startsWith('\uFEFF{\r\n  "model"'));
    assert.doesNotMatch(read().replaceAll('\r\n', ''), /\n/);
    set({ remove: true });
    assert.equal(read(), `\uFEFF${JSON.stringify(OTHERS, null, 2).replaceAll('\n', '\r\n')}\r\n`);
  });

  test('--project uses the project\'s .claude/settings.json, and CLAUDE_CONFIG_DIR is respected', () => {
    assert.match(set({ project: true }), /^Created \.claude\/settings\.json[\s\S]*--remove-hook --project$/);
    assert.ok(fs.existsSync(path.join(project, '.claude', 'settings.json')));
    assert.ok(!fs.existsSync(settings()));
    assert.throws(() => set({ project: true, dir: home }), /home folder/);
    const custom = path.join(dir, 'config');
    set({ claudeDir: custom });
    assert.ok(fs.existsSync(path.join(custom, 'settings.json')));
  });

  test('refuses to add the hook when errata-mcp is not on the PATH, and changes nothing', () => {
    write(JSON.stringify(OTHERS));
    const before = snapshot(home);
    assert.throws(() => set({ installed: () => false }), /not on your PATH[\s\S]*npm i -g errata-mcp/);
    assert.deepEqual(snapshot(home), before);
    // Removing never needs it.
    set();
    assert.doesNotThrow(() => set({ remove: true, installed: () => false }));
  });

  test('the PATH check finds a command with where or which, and only on the PATH it is given', () => {
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    const windows = process.platform === 'win32';
    const finderDir = windows ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32') : '/usr/bin:/bin';
    if (windows) fs.writeFileSync(path.join(bin, 'errata-fake.cmd'), '@echo off\r\n');
    else fs.writeFileSync(path.join(bin, 'errata-fake'), '#!/bin/sh\n', { mode: 0o755 });
    const pathWith = (...dirs) => ({ ...process.env, PATH: dirs.join(path.delimiter), Path: dirs.join(path.delimiter) });
    assert.equal(onPath('errata-fake', pathWith(bin, finderDir)), true);
    assert.equal(onPath('errata-fake', pathWith(finderDir)), false);
  });
});

describe('the init --hook command line', () => {
  const run = (args, extra = {}) =>
    spawnSync(process.execPath, [cli, ...args], { cwd: project, encoding: 'utf8', timeout: 10000, env: env(extra) });

  test('without errata-mcp on the PATH it says how to install, exits 1 and writes nothing', () => {
    const windows = process.platform === 'win32';
    const onlySystem = windows ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32') : '/usr/bin:/bin';
    const result = run(['init', '--hook'], { PATH: onlySystem, Path: onlySystem });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^errata: errata-mcp is not on your PATH[\s\S]*Install it globally first with npm i -g errata-mcp\n$/);
    assert.deepEqual(snapshot(home), {});
  });

  test('--remove-hook and --dry-run work from the command line', () => {
    const result = run(['init', '--remove-hook', '--dry-run']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /No Errata hook found/);
  });

  test('wrong combinations are usage errors', () => {
    for (const args of [['init', '--hook', '--remove-hook'], ['init', '--hook', '--claude'], ['init', '--dry-run'], ['hook', '--project']]) {
      const result = run(args);
      assert.equal(result.status, 1, args.join(' '));
      assert.match(result.stderr, /^Usage:/, args.join(' '));
    }
  });
});
