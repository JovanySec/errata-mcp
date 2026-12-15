import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, afterEach, describe, test } from 'node:test';
import { MAX_ENTRIES, fileMistake, findGuide, parseTopic } from '../src/library.js';
import { samples } from './samples.js';

let dir;
beforeEach(() => (dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'errata-')), 'library')));
afterEach(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));

const files = () => fs.readdirSync(dir).sort();
const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');
const write = (name, text) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), text);
};
const entriesIn = (name) => parseTopic(read(name)).entries.length;

describe('filing the 10 samples', () => {
  const orders = { 'as listed': samples, reversed: [...samples].reverse() };
  for (const [label, list] of Object.entries(orders)) {
    test(`same subject shares a file, unrelated subjects do not (${label})`, (t) => {
      const fileOf = new Map();
      for (const { group, ...input } of list) {
        const { name, status } = fileMistake(dir, input);
        t.diagnostic(`${status.padEnd(7)} ${name.padEnd(22)} ${input.mistake.slice(0, 60)}...`);
        if (fileOf.has(group)) assert.equal(name, fileOf.get(group), `${group} was split: ${input.mistake}`);
        fileOf.set(group, name);
      }
      assert.equal(new Set(fileOf.values()).size, 6, 'two unrelated subjects share a file');
      assert.equal(files().length, 6);
      assert.equal(files().reduce((sum, name) => sum + entriesIn(name), 0), 10);
    });
  }

  test('without hints, unrelated mistakes still get separate files and reworded repeats merge', () => {
    const firstOfEach = [...new Map([...samples].reverse().map((s) => [s.group, s])).values()];
    for (const { mistake, fix } of firstOfEach) assert.equal(fileMistake(dir, { mistake, fix }).status, 'created');
    assert.equal(files().length, 6);

    const repeat = fileMistake(dir, {
      mistake: 'Inline object in the useEffect deps caused an infinite loop of fetch calls.',
      fix: 'Use useMemo for the object.',
    });
    assert.equal(repeat.status, 'added');
    assert.match(read(repeat.name), /inline options object/);
  });
});

describe('file format', () => {
  test('a new file is plain markdown named after the hint', () => {
    fileMistake(dir, { mistake: 'Did X.', fix: 'Do Y.', topic_hint: 'CSS flexbox' });
    assert.equal(read('css-flexbox.md'), '# CSS flexbox\n\n- **Mistake:** Did X.\n  - **Fix:** Do Y.\n');
  });

  test('multi-line text and code stay inside their entry', () => {
    const fix = 'Use a list:\n\n```yaml\n- one\n- two\n# not a title\n```';
    fileMistake(dir, { mistake: 'Line one.\n- line two', fix, topic_hint: 'YAML' });
    fileMistake(dir, { mistake: 'Another.', fix: '```js\nrun();\n```', topic_hint: 'YAML' });
    assert.equal(entriesIn('yaml.md'), 2);
    assert.match(read('yaml.md'), /\n {4}- one\n/);
  });

  test('hints cannot escape the library or produce unusable names', () => {
    const hints = ['../../evil', 'C:\\temp\\x', 'nul', '???', 'a/b: "c"'];
    const subjects = ['zebra stripes', 'walrus tusks', 'ostrich eggs', 'lemur tails', 'gecko toes'];
    hints.forEach((topic_hint, i) => fileMistake(dir, { mistake: subjects[i], fix: 'Fix it.', topic_hint }));
    assert.deepEqual(fs.readdirSync(path.dirname(dir)), ['library']);
    assert.equal(files().length, hints.length);
    for (const name of files()) assert.match(name, /^[a-z0-9-]+\.md$/);
    assert.ok(!files().includes('nul.md'));
  });
});

describe('hand edits', () => {
  const entry = { mistake: 'Forgot min-width on a flex child.', fix: 'Set min-width: 0.', topic_hint: 'CSS flexbox' };

  test('renamed files keep collecting entries, deleted ones start over', () => {
    fileMistake(dir, entry);
    fs.renameSync(path.join(dir, 'css-flexbox.md'), path.join(dir, 'layout stuff.md'));
    assert.equal(fileMistake(dir, entry).name, 'layout stuff.md');
    fs.rmSync(path.join(dir, 'layout stuff.md'));
    assert.equal(fileMistake(dir, entry).status, 'created');
  });

  test('existing text is never rewritten, including Windows line endings', () => {
    const mine = '\uFEFF---\r\ntags: [css]\r\n---\r\n# My flexbox notes\r\n\r\nI wrote this.\r\n\r\n* use gap, not margins';
    write('mine.md', mine);
    const { name, count } = fileMistake(dir, { ...entry, topic_hint: 'flexbox notes' });
    assert.deepEqual([name, count], ['mine.md', 2]);
    assert.ok(read('mine.md').startsWith(mine));
    assert.doesNotMatch(read('mine.md'), /[^\r]\n/);
  });

  test('empty files and other files in the folder are harmless', () => {
    write('empty.md', '');
    write('notes.txt', 'flexbox min-width');
    assert.equal(fileMistake(dir, entry).name, 'css-flexbox.md');
    assert.equal(read('notes.txt'), 'flexbox min-width');
  });

  test('a "Superseded" note or an example indented under an entry stays in it, is returned, and is never rewritten', () => {
    const original =
      '# URLs\n\n' +
      '- **Mistake:** Built the URL by string concatenation.\n' +
      '  - **Fix:** Use `new URL(path, base)`.\n' +
      '  - **Superseded:** 2026-12. Pass the parts to `client.get()` instead.\n' +
      '  - **Example:** `base + "/" + path` gave a double slash.\n';
    write('urls.md', original);
    assert.equal(entriesIn('urls.md'), 1);

    const guide = findGuide(dir, 'Build a URL from a base and a path');
    assert.equal(guide?.name, 'urls.md');
    assert.equal(guide.total, 1);
    assert.ok(guide.content.includes('  - **Superseded:** 2026-12. Pass the parts to `client.get()` instead.'));
    assert.ok(guide.content.includes('  - **Example:** `base + "/" + path` gave a double slash.'));

    fileMistake(dir, { mistake: 'Forgot to encode a path part.', fix: 'Use encodeURIComponent.', topic_hint: 'URLs' });
    assert.ok(read('urls.md').startsWith(original));
    assert.equal(entriesIn('urls.md'), 2);
  });
});

describe('long topics', () => {
  const add = (i) =>
    fileMistake(dir, { mistake: `Flexbox problem ${i}.`, fix: `Flexbox answer ${i}.`, topic_hint: 'CSS flexbox' });

  test('a full file continues in numbered parts, and freed space is reused', () => {
    for (let i = 1; i <= MAX_ENTRIES * 2 + 1; i++) add(i);
    assert.deepEqual(files(), ['css-flexbox-2.md', 'css-flexbox-3.md', 'css-flexbox.md']);
    assert.equal(entriesIn('css-flexbox.md'), MAX_ENTRIES);
    assert.equal(entriesIn('css-flexbox-2.md'), MAX_ENTRIES);
    assert.match(read('css-flexbox-2.md'), /^# CSS flexbox \(part 2\)\n/);

    write('css-flexbox.md', '# CSS flexbox\n');
    assert.equal(add(99).name, 'css-flexbox.md');
  });

  test('a guide comes from the part that fits the task, trimmed to its closest entries', () => {
    for (let i = 1; i <= MAX_ENTRIES; i++) {
      fileMistake(dir, { mistake: `Flexbox problem ${i}. ${'Long story. '.repeat(40)}`, fix: 'Gap.', topic_hint: 'CSS flexbox' });
    }
    fileMistake(dir, { mistake: 'Sticky footer collapsed.', fix: 'Use flex-grow.', topic_hint: 'CSS flexbox' });

    const footer = findGuide(dir, 'Build a sticky footer with flexbox');
    assert.equal(footer.name, 'css-flexbox-2.md');
    assert.deepEqual(footer.otherParts, ['css-flexbox.md']);

    fs.rmSync(path.join(dir, 'css-flexbox-2.md'));
    const trimmed = findGuide(dir, 'Build a flexbox toolbar');
    assert.ok(trimmed.content.length <= 6000);
    assert.ok(trimmed.shown > 0 && trimmed.shown < trimmed.total);
  });
});

describe('finding a guide', () => {
  test('returns the right topic, or nothing', () => {
    assert.equal(findGuide(dir, 'Anything at all'), null);
    for (const { group, ...input } of samples) fileMistake(dir, input);

    const expected = {
      'Add a React component that polls the API in an effect': 'react-useeffect.md',
      'Lay out the toolbar with flexbox and truncate long titles': 'css-flexbox.md',
      'Write the SQL query behind the customer search page': 'sql-injection.md',
      'Speed up our Docker image build': 'docker-builds.md',
      'Write a regex that validates phone numbers': undefined,
      'Translate the settings page to Spanish': undefined,
    };
    for (const [task, name] of Object.entries(expected)) assert.equal(findGuide(dir, task)?.name, name, task);
  });
});
