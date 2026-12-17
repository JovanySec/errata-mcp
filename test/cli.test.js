import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const root = fileURLToPath(new URL('..', import.meta.url));
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const { version } = JSON.parse(read('package.json'));

// The server refuses to start when ERRATA_LIBRARY still holds an unfilled "${...}" variable. That makes
// it a tripwire: a command that wrongly started the server would exit 1 with an error instead of succeeding.
const TRIPWIRE = { ERRATA_LIBRARY: '${tripwire}' };
const run = (args, { script = cli, env = {} } = {}) =>
  spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    input: '',
    timeout: 10000,
    env: { ...process.env, CLAUDE_PROJECT_DIR: '', ...TRIPWIRE, ...env },
  });

describe('--version and -v', () => {
  for (const flag of ['--version', '-v']) {
    test(`${flag} prints only the version, exits 0, and never starts the server`, () => {
      const result = run([flag]);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, `${version}\n`);
      assert.equal(result.stderr, '');
      assert.match(version, /^\d+\.\d+\.\d+$/);
    });
  }

  test('the version is read from package.json when the command runs', () => {
    const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'errata-cli-'));
    try {
      fs.mkdirSync(path.join(fake, 'src'));
      fs.copyFileSync(cli, path.join(fake, 'src', 'cli.js'));
      fs.writeFileSync(path.join(fake, 'package.json'), JSON.stringify({ version: '9.8.7' }));
      assert.equal(run(['--version'], { script: path.join(fake, 'src', 'cli.js') }).stdout, '9.8.7\n');
      assert.equal(run(['-v'], { script: path.join(fake, 'src', 'cli.js') }).stdout, '9.8.7\n');
    } finally {
      fs.rmSync(fake, { recursive: true, force: true });
    }
  });

  test('with no arguments the server still starts', () => {
    const result = run([]);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /ERRATA_LIBRARY holds a variable your editor did not fill in/);
  });

  test('the flag with anything after it is a usage error, not a version', () => {
    for (const args of [['--version', 'extra'], ['-v', '-v'], ['-v', '--project']]) {
      const result = run(args);
      assert.equal(result.status, 1, args.join(' '));
      assert.equal(result.stdout, '', args.join(' '));
      assert.match(result.stderr, /^Usage:/, args.join(' '));
    }
  });
});

describe('the usage text', () => {
  const usage = run(['--help']);
  const text = usage.stdout;

  // Plain words in the README, the snippet and the other source files. A word in the usage text that is
  // in none of them, such as "editordoes", is almost certainly two words run together. "usage" is the heading.
  const known = new Set(
    [read('README.md'), read('snippet.md'), ...fs.readdirSync(path.join(root, 'src')).filter((f) => f !== 'cli.js').map((f) => read(`src/${f}`))]
      .join('\n')
      .toLowerCase()
      .match(/[a-z]+/g),
  );
  known.add('usage');
  const unknownWords = (content) => [...new Set(content.match(/[A-Za-z]{4,}/g) ?? [])].filter((w) => !known.has(w.toLowerCase()));

  test('--help prints it on stdout and exits 0, and a wrong command prints it on stderr and exits 1', () => {
    assert.equal(usage.status, 0);
    assert.match(text, /^Usage:\n/);
    assert.equal(usage.stderr, '');
    const wrong = run(['nonsense']);
    assert.equal(wrong.status, 1);
    assert.equal(wrong.stderr.trimEnd(), text.trimEnd());
  });

  test('it lists --version and -v', () => {
    assert.match(text, /^ {2}npx -y errata-mcp --version {2,}.*\(also -v\)$/m);
  });

  test('it lists the hook commands and how to install for them', () => {
    assert.match(text, /^ {2}errata-mcp init --hook {2,}\S/m);
    assert.match(text, /^ {2}errata-mcp init --remove-hook {2,}\S/m);
    assert.match(text, /^ {2}errata-mcp hook {2,}\S/m);
    assert.match(text, /npm i -g errata-mcp/);
  });

  test('no two words are run together', () => {
    assert.deepEqual(unknownWords(text), []);
  });

  test('the check itself catches words run together', () => {
    assert.deepEqual(unknownWords('(your editordoes this) to onlyshow the changes'), ['editordoes', 'onlyshow']);
  });

  test('the command lines line up, with no tabs or trailing spaces', () => {
    const commands = text.split('\n').filter((line) => /^ {2}(npx|errata-mcp) /.test(line));
    assert.ok(commands.length >= 8);
    const columns = commands.map((line) => line.match(/^ {2}(npx|errata-mcp) .*? {2,}(?=\S)/)?.[0].length);
    assert.ok(columns.every((column) => column === columns[0]), `description columns differ: ${columns}`);
    assert.doesNotMatch(text, /[ \t]+$/m);
    assert.doesNotMatch(text, /\t/);
  });
});
