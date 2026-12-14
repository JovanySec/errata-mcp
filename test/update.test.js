import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { init } from '../src/init.js';
import { isPublished } from '../src/section.js';
import { update as run } from '../src/update.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const load = (name) => fs.readFileSync(new URL(name, import.meta.url), 'utf8').replaceAll('\r\n', '\n').trim();
const snippet = load('../snippet.md');
// Copied from the published npm packages.
const published = { '0.1.0': load('snippets/0.1.0.md'), '0.1.1': load('snippets/0.1.1.md') };
const old = published['0.1.0'];
const START = '<!-- errata:start -->';
const END = '<!-- errata:end -->';
const marked = (text) => `${START}\n${text}\n${END}`;
const block = marked(snippet);
const FILE = '.claude/CLAUDE.md';

// `dir` plays the home folder in global tests and the project in --project ones.
let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'errata-update-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const write = (name, content) => {
  fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  fs.writeFileSync(path.join(dir, name), content);
};
const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');
/** Every file in `dir`, byte for byte. */
const snapshot = () =>
  Object.fromEntries(
    fs
      .readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((item) => item.isFile())
      .map((item) => path.join(item.parentPath, item.name))
      .map((file) => [path.relative(dir, file).replaceAll('\\', '/'), fs.readFileSync(file, 'latin1')]),
  );
const update = (options) => run({ dir: path.join(dir, 'never-used'), home: dir, claudeDir: '', ...options });
const updateProject = (options) => run({ project: true, dir, home: path.join(dir, 'never-used'), claudeDir: '', ...options });
const command = (...args) =>
  spawnSync(process.execPath, [cli, ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, HOME: dir, USERPROFILE: dir, CLAUDE_CONFIG_DIR: '' },
  });

describe('sections with markers', () => {
  test('only the text between the markers is replaced', () => {
    const above = '# Mine  \n\n\n- tabs\t\n\n';
    const below = '\n\n\n## More\ncafé ✓  \nno final newline';
    write(FILE, above + marked(old) + below);
    const report = update();
    assert.equal(read(FILE), above + block + below);
    assert.match(report, /Updated the Errata section in ~\/\.claude\/CLAUDE\.md\n {2}- /);
    assert.match(report, /Backup: ~\/\.claude\/CLAUDE\.md\.bak/);
  });

  test('Windows line endings, mixed endings and a BOM are kept', () => {
    const above = '\uFEFF# Mine\n\r\n';
    const below = '\nunix\r\nwindows\r\n';
    write(FILE, above + marked(old).replaceAll('\n', '\r\n') + below);
    update();
    assert.equal(read(FILE), above + block.replaceAll('\n', '\r\n') + below);
  });

  test('a marker on the first line after a BOM is found', () => {
    write(FILE, `\uFEFF${marked(old)}\n`);
    update();
    assert.equal(read(FILE), `\uFEFF${block}\n`);
  });

  test('edits between the markers are replaced, shown in the report and kept in the backup', () => {
    const edited = `Mine.\n\n${marked(`${snippet}\n- My own rule.`)}\n`;
    write(FILE, edited);
    assert.match(update(), /^ {2}- - My own rule\.$/m);
    assert.equal(read(FILE), `Mine.\n\n${block}\n`);
    assert.equal(read(`${FILE}.bak`), edited);
  });
});

describe('sections from before there were markers', () => {
  for (const [version, text] of Object.entries(published)) {
    test(`${version} is replaced, at the end of the file and before another heading`, () => {
      const above = '## Mine\n\nUse tabs.\n\n';
      for (const eol of ['\n', '\r\n']) {
        for (const below of ['', '\n', '\n\n\n# Other\n\n- keep  \n', '\n## Next\n### Sub\nend']) {
          const withEol = (value) => value.replaceAll('\n', eol);
          write(FILE, withEol(above + text + below));
          update();
          assert.equal(read(FILE), withEol(above + block + below));
        }
      }
    });
  }

  test('the 0.1.0 section is the one this test means', () => {
    assert.match(old, /^Errata keeps a library of past coding mistakes and their fixes, through two tools on the `errata` MCP server\./m);
    assert.doesNotMatch(old, /Use the exact parameter names below/);
    assert.notEqual(old, snippet);
  });

  test('it is found on the first line after a BOM', () => {
    write(FILE, `\uFEFF${old}\r\n`);
    update();
    assert.ok(read(FILE).startsWith(`\uFEFF${START}`));
  });

  test('the bundled snippet is in the list of published versions', () => {
    assert.ok(isPublished(snippet), 'snippet.md changed: add its hash to PUBLISHED in src/section.js and keep the old ones');
  });
});

describe('unclear cases change nothing', () => {
  const cases = {
    'heading twice': [`${old}\n\n${old}\n`, /more than once \(lines 1 and \d+\)/],
    'heading twice, one with markers': [`${marked(old)}\n\n${old}\n`, /more than once/],
    'edited section': [old.replace('File one mistake per call.', 'File them all.'), /does not match any published version/],
    'text right after the section': [`${old}\n\nAlways use tabs.\n`, /other text right after it/],
    'start marker only': [`${START}\n${old}\n`, /markers are broken/],
    'end marker only': [`${old}\n${END}\n`, /markers are broken/],
    'markers in the wrong order': [`${END}\n${old}\n${START}\n`, /markers are broken/],
    'two start markers': [`${START}\n${marked(old)}\n`, /markers are broken/],
    'two marked sections': [`${marked(old)}\n${marked('')}\n`, /markers are broken/],
    'changed marker': [marked(old).replace(END, '<!--errata:end-->'), /markers are broken/],
    'marker inside a line': [`See ${marked(old)}\n`, /markers are broken/],
    'heading outside the markers': [`${marked('')}\n\n${old}\n`, /outside the Errata markers/],
    'another section between the markers': [marked(`${old}\n\n## Mine\n\nKeep.`), /another section between/],
    'heading removed': [old.split('\n').slice(2).join('\n'), /heading is missing/],
  };
  for (const [name, [text, reason]] of Object.entries(cases)) {
    test(name, () => {
      write(FILE, text);
      const before = snapshot();
      assert.throws(() => update(), (error) => {
        assert.match(error.message, reason);
        assert.match(error.message, /Fix it by hand, or delete the section .* npx -y errata-mcp@latest init$/);
        assert.doesNotMatch(error.message, /\n/);
        return true;
      });
      assert.deepEqual(snapshot(), before);
    });
  }

  test('a file that is not UTF-8', () => {
    for (const bytes of [Buffer.from(old, 'utf16le'), Buffer.from(`caf\xe9\n\n${old}\n`, 'latin1')]) {
      write(FILE, bytes);
      const before = snapshot();
      assert.throws(() => update(), /not saved as UTF-8/);
      assert.deepEqual(snapshot(), before);
    }
  });
});

describe('backups', () => {
  test('the original is copied first, and existing backups are never overwritten', () => {
    write(`${FILE}.bak`, 'older backup');
    const originals = [`One.\n\n${old}\n`, `Two.\r\n\r\n${marked(old)}\n`];
    originals.forEach((original, i) => {
      write(FILE, original);
      assert.match(update(), new RegExp(`Backup: .*CLAUDE\\.md\\.bak\\.${i + 1}$`, 'm'));
    });
    assert.equal(read(`${FILE}.bak`), 'older backup');
    assert.equal(read(`${FILE}.bak.1`), originals[0]);
    assert.equal(read(`${FILE}.bak.2`), originals[1]);
  });

  test('if the backup fails, the file is not changed', (t) => {
    write(FILE, old);
    const before = snapshot();
    t.mock.method(fs, 'copyFileSync', () => {
      throw new Error('disk full');
    });
    assert.throws(() => update(), /could not back up .*nothing was changed \(disk full\)/);
    assert.deepEqual(snapshot(), before);
  });

  test('if the write fails, the error names the backup', (t) => {
    write(FILE, old);
    t.mock.method(fs, 'writeFileSync', () => {
      throw new Error('locked');
    });
    assert.throws(() => update(), /could not write .*\(locked\)\. Its backup is ~\/\.claude\/CLAUDE\.md\.bak/);
    assert.equal(read(`${FILE}.bak`), old);
  });
});

describe('nothing to do', () => {
  test('already up to date', () => {
    for (const text of [`Mine.\n\n${block}\n`, `Mine.\n\n${block}\n`.replaceAll('\n', '\r\n')]) {
      write(FILE, text);
      const before = snapshot();
      assert.match(update(), /^Already up to date: /);
      assert.deepEqual(snapshot(), before);
    }
  });

  test('updating twice changes nothing the second time', () => {
    write(FILE, `Mine.\n\n${published['0.1.1']}\n`);
    update();
    const first = snapshot();
    assert.match(update(), /^Already up to date: /);
    assert.deepEqual(snapshot(), first);
  });

  test('no section, or no file, points to init and creates nothing', () => {
    assert.match(update(), /No Errata section found .*npx -y errata-mcp@latest init$/);
    assert.deepEqual(snapshot(), {});
    write(FILE, 'My rules.\n');
    const before = snapshot();
    assert.match(update(), /No Errata section found/);
    assert.deepEqual(snapshot(), before);
  });

  test('--dry-run shows the changes and writes nothing', () => {
    write(FILE, `Mine.\n\n${old}\n`);
    const before = snapshot();
    const report = update({ dryRun: true });
    assert.match(report, /Would update the Errata section in ~\/\.claude\/CLAUDE\.md/);
    assert.match(report, /^ {2}- - Describe the task/m);
    assert.match(report, /^ {2}\+ - It takes one parameter/m);
    assert.match(report, /Would back up to ~\/\.claude\/CLAUDE\.md\.bak/);
    assert.match(report, /nothing was written/);
    assert.deepEqual(snapshot(), before);
  });
});

describe('--project', () => {
  test('updates the project files that init --project may have written', () => {
    write('CLAUDE.md', `Team.\n\n${old}\n`);
    write('AGENTS.md', `${published['0.1.1']}\n`);
    const report = updateProject();
    assert.equal(read('CLAUDE.md'), `Team.\n\n${block}\n`);
    assert.equal(read('AGENTS.md'), `${block}\n`);
    assert.match(report, /Backup: CLAUDE\.md\.bak/);
    assert.match(report, /Backup: AGENTS\.md\.bak/);
  });

  test('.claude/CLAUDE.md is found, and a file without the section is left alone', () => {
    write('.claude/CLAUDE.md', old);
    write('AGENTS.md', 'Team.\n');
    updateProject();
    assert.equal(read('.claude/CLAUDE.md'), block);
    assert.deepEqual(Object.keys(snapshot()).sort(), ['.claude/CLAUDE.md', '.claude/CLAUDE.md.bak', 'AGENTS.md']);
  });

  test('if one file is unclear, none are changed', () => {
    write('CLAUDE.md', old);
    write('AGENTS.md', `${old}\nEdited.\n`);
    const before = snapshot();
    assert.throws(() => updateProject(), /AGENTS\.md .* init --project$/);
    assert.deepEqual(snapshot(), before);
  });

  test('no section, and the home folder', () => {
    assert.match(updateProject(), /No Errata section found in CLAUDE\.md, .*AGENTS\.md\. .*init --project$/);
    write(FILE, old);
    const before = snapshot();
    assert.throws(() => updateProject({ home: dir }), /home folder/);
    assert.deepEqual(snapshot(), before);
  });
});

test('Cursor users get the rules to paste, without markers, and no config is touched', () => {
  write('.cursor/mcp.json', '{"mcpServers":{}}');
  write('.claude.json', '{}');
  write(FILE, old);
  const report = update();
  assert.ok(report.includes(`${'-'.repeat(60)}\n${snippet}\n${'-'.repeat(60)}`));
  assert.equal(read('.cursor/mcp.json'), '{"mcpServers":{}}');
  assert.equal(read('.claude.json'), '{}');
  assert.ok(!fs.existsSync(path.join(dir, '.cursor/mcp.json.bak')));
});

test('CLAUDE_CONFIG_DIR is respected', () => {
  write('custom/CLAUDE.md', old);
  write(FILE, old);
  update({ claudeDir: path.join(dir, 'custom') });
  assert.equal(read('custom/CLAUDE.md'), block);
  assert.equal(read(FILE), old);
});

test('what init writes is up to date', async () => {
  write(FILE, 'Mine.\r\n');
  await init({ editors: ['claude'], home: dir, claudeDir: '', register: () => {} });
  const before = snapshot();
  assert.match(update(), /^Already up to date: /);
  assert.deepEqual(snapshot(), before);
});

test('the command itself: flags, output and exit codes', () => {
  write(FILE, `${old}\n`);
  const dry = command('update', '--dry-run');
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Would update/);
  assert.equal(read(FILE), `${old}\n`);

  const done = command('update');
  assert.equal(done.status, 0, done.stderr);
  assert.equal(read(FILE), `${block}\n`);

  write(FILE, `${old}\nEdited.\n`);
  const unclear = command('update');
  assert.equal(unclear.status, 1);
  assert.equal(unclear.stdout, '');
  assert.match(unclear.stderr, /^errata: nothing was changed, because [^\n]*\n$/);

  assert.equal(command('update', '--project').status, 1); // the home folder is not a project
  assert.equal(command('update', '--nonsense').status, 1);
});
