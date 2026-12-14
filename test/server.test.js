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

    assert.equal((await call('errata_file_mistake', { mistake: '  ', fix: 'x' })).isError, true);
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
