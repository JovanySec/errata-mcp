import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const serverFile = fileURLToPath(new URL('../src/cli.js', import.meta.url));

async function withServer(env, run) {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'errata-server-'));
  const client = new Client({ name: 'test', version: '1.0.0' });
  const home = path.join(project, 'home');
  const cleanEnv = { ...process.env, CLAUDE_PROJECT_DIR: '', ERRATA_LIBRARY: '', HOME: home, USERPROFILE: home };
  Object.assign(cleanEnv, env(project));
  try {
    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: [serverFile], cwd: project, env: cleanEnv }),
    );
    const call = async (name, args) => {
      const result = await client.callTool({ name, arguments: args });
      return { text: result.content[0].text, isError: Boolean(result.isError) };
    };
    await run({ client, call, project });
  } finally {
    await client.close();
    fs.rmSync(project, { recursive: true, force: true });
  }
}

const entry = { mistake: 'Forgot to await fetch.', fix: 'Await it.', topic_hint: 'Async JavaScript' };

test('both tools work over stdio with short replies', () =>
  withServer(() => ({}), async ({ client, call, project }) => {
    const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    assert.equal(client.getServerVersion().version, version);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name).sort(), ['errata_file_mistake', 'errata_find_guide']);

    const task = { task_description: 'Write an async fetch helper' };
    assert.equal((await call('errata_find_guide', task)).text, 'No matching guide.');
    assert.equal((await call('errata_file_mistake', entry)).text, 'Created async-javascript.md with this entry.');
    assert.equal((await call('errata_file_mistake', entry)).text, 'Added to async-javascript.md (2 entries).');
    assert.match((await call('errata_find_guide', task)).text, /^From async-javascript\.md:\n\n# Async JavaScript\n/);
    assert.ok(fs.existsSync(path.join(project, 'home/.errata/library/async-javascript.md')));

  }));

test('the advertised schema lists only the real parameter names', () =>
  withServer(() => ({}), async ({ client }) => {
    const { tools } = await client.listTools();
    const shape = Object.fromEntries(
      tools.map(({ name, inputSchema }) => [name, [Object.keys(inputSchema.properties), inputSchema.required]]),
    );
    assert.deepEqual(shape, {
      errata_file_mistake: [['mistake', 'fix', 'topic_hint'], ['mistake', 'fix', 'topic_hint']],
      errata_find_guide: [['task_description'], ['task_description']],
    });
    for (const { name, description } of tools) {
      for (const param of shape[name][0]) assert.ok(description.includes(param), `${name} does not mention ${param}`);
    }
  }));

test('topic_hint is advertised as required, but a call without one still files, with a note', () =>
  withServer(() => ({}), async ({ call, project }) => {
    const library = path.join(project, 'home/.errata/library');
    const note = / No topic_hint was given\. Pass a general one next time, such as "CSS flexbox"\.$/;

    const bare = { mistake: 'Forgot to await fetch.', fix: 'Await it.' };
    const first = await call('errata_file_mistake', bare);
    assert.ok(!first.isError, first.text);
    assert.match(first.text, /^Created [a-z0-9-]+\.md with this entry\./);
    assert.match(first.text, note);
    assert.equal(fs.readdirSync(library).length, 1);

    // A blank hint counts as missing. Adding to the same file still gets the note.
    const again = await call('errata_file_mistake', { ...bare, topic_hint: '   ' });
    assert.match(again.text, /^Added to [a-z0-9-]+\.md \(2 entries\)\./);
    assert.match(again.text, note);

    // With a hint, the reply has no note.
    assert.equal(
      (await call('errata_file_mistake', { ...bare, topic_hint: 'Async JavaScript' })).text,
      'Created async-javascript.md with this entry.',
    );
  }));

test('every alias works, and the real name wins over an alias', () =>
  withServer(() => ({}), async ({ call, project }) => {
    const read = (name) => fs.readFileSync(path.join(project, 'home/.errata/library', name), 'utf8');

    let n = 0;
    for (const mistake of ['mistake', 'problem', 'error']) {
      for (const fix of ['fix', 'solution', 'resolution']) {
        for (const hint of ['topic_hint', 'topic', 'hint']) {
          n++;
          const args = { [mistake]: `Wrong thing ${n}.`, [fix]: `Right thing ${n}.`, [hint]: 'Async JavaScript' };
          const { text, isError } = await call('errata_file_mistake', args);
          assert.ok(!isError, `${mistake}/${fix}/${hint}: ${text}`);
          assert.match(text, /async-javascript\.md/);
          assert.ok(read('async-javascript.md').includes(`Wrong thing ${n}.\n  - **Fix:** Right thing ${n}.`));
        }
      }
    }
    for (const name of ['task_description', 'task', 'query', 'description']) {
      const { text } = await call('errata_find_guide', { [name]: 'Write an async helper in JavaScript' });
      assert.match(text, /^From async-javascript\.md/, name);
    }

    await call('errata_file_mistake', {
      error: 'alias two', problem: 'alias one', mistake: 'Real mistake.',
      resolution: 'alias two', solution: 'alias one', fix: 'Real fix.',
      hint: 'alias two', topic: 'alias one', topic_hint: 'Zebra care',
    });
    assert.equal(read('zebra-care.md'), '# Zebra care\n\n- **Mistake:** Real mistake.\n  - **Fix:** Real fix.\n');
    const both = { task: 'Feed the zebra', task_description: 'Write an async helper in JavaScript' };
    assert.match((await call('errata_find_guide', both)).text, /^From async-javascript\.md/);
  }));

test('missing or unusable values give a short error naming the parameter', () =>
  withServer(() => ({}), async ({ call, project }) => {
    const cases = [
      ['errata_find_guide', {}, 'errata_find_guide needs the parameter "task_description", as non-empty text.'],
      ['errata_find_guide', undefined, 'errata_find_guide needs the parameter "task_description", as non-empty text.'],
      ['errata_find_guide', { task: 7 }, 'errata_find_guide needs the parameter "task_description", as non-empty text.'],
      ['errata_file_mistake', { mistake: 'x' }, 'errata_file_mistake needs the parameter "fix", as non-empty text.'],
      ['errata_file_mistake', { mistake: ' ', fix: 'x' }, 'errata_file_mistake needs the parameter "mistake", as non-empty text.'],
      ['errata_file_mistake', {}, 'errata_file_mistake needs the parameters "mistake" and "fix", as non-empty text.'],
      ['errata_file_mistake', { problem: 'x'.repeat(1001), fix: 'x' }, '"mistake" is too long: 1001 characters. The limit is 1000.'],
    ];
    for (const [name, args, text] of cases) assert.deepEqual(await call(name, args), { text, isError: true });
    assert.ok(!fs.existsSync(path.join(project, 'home')), 'nothing was filed');
  }));

test('ERRATA_LIBRARY overrides the home folder', async () => {
  // What `init --project` writes: a relative path, starting at the project Claude Code reports.
  const relative = (dir) => ({ CLAUDE_PROJECT_DIR: path.join(dir, 'app'), ERRATA_LIBRARY: '.errata/library' });
  await withServer(relative, async ({ call, project }) => {
    await call('errata_file_mistake', entry);
    assert.ok(fs.existsSync(path.join(project, 'app/.errata/library/async-javascript.md')));
    assert.ok(!fs.existsSync(path.join(project, 'home')));
  });
  await withServer((dir) => ({ ERRATA_LIBRARY: path.join(dir, 'shared') }), async ({ call, project }) => {
    await call('errata_file_mistake', entry);
    assert.ok(fs.existsSync(path.join(project, 'shared/async-javascript.md')));
  });
});

test('every project shares the home library by default', () =>
  withServer((dir) => ({ CLAUDE_PROJECT_DIR: path.join(dir, 'app') }), async ({ call, project }) => {
    await call('errata_file_mistake', entry);
    assert.ok(fs.existsSync(path.join(project, 'home/.errata/library/async-javascript.md')));
    assert.ok(!fs.existsSync(path.join(project, 'app')));
  }));
