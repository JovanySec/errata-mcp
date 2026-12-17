#!/usr/bin/env node
// No arguments starts the MCP server, which is what editors run. `init` sets Errata up, `update` refreshes it,
// and `--version` (or `-v`) prints the version and exits. `hook` and `init --hook` are experimental.
import fs from 'node:fs';
import { createInterface } from 'node:readline/promises';

const USAGE = `Usage:
  npx -y errata-mcp init             Set up Errata for all your projects
  npx -y errata-mcp init --project   Set up Errata in this project folder only
  npx -y errata-mcp@latest update    Refresh the Errata section in your CLAUDE.md
  npx -y errata-mcp --version        Show the version number (also -v)
  npx -y errata-mcp                  Start the MCP server (your editor does this)

Experimental, for Claude Code only. Needs a global install: npm i -g errata-mcp
  errata-mcp init --hook             Look up a guide on every prompt
  errata-mcp init --remove-hook      Stop looking up a guide on every prompt
  errata-mcp hook                    Run the lookup once (Claude Code does this)

init finds your editor by itself. Add --claude, --cursor or both to choose.
update takes --project for this project's files, and --dry-run to only show the changes.
init --hook and --remove-hook take --project for this project's settings, and --dry-run.`;
const INIT_FLAGS = ['--project', '--claude', '--cursor'];
const UPDATE_FLAGS = ['--project', '--dry-run'];
const HOOK_FLAGS = ['--project', '--dry-run'];

async function ask(question) {
  if (!process.stdin.isTTY) return '';
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await prompt.question(question);
  } finally {
    prompt.close();
  }
}

const [command, ...flags] = process.argv.slice(2);
const hookFlag = command === 'init' && ['--hook', '--remove-hook'].find((flag) => flags.includes(flag));
if (!command) {
  await import('./server.js');
} else if (command === 'hook' && !flags.length) {
  // Fails open: print the hook's JSON or nothing, and always exit 0, so a prompt is never blocked.
  // Exiting outright also ends a wait on a stdin that never closes.
  process.stdout.on('error', () => process.exit(0));
  let output = '';
  try {
    const { hook } = await import('./hook.js');
    output = await hook();
  } catch {
    output = '';
  }
  process.stdout.write(output, () => process.exit(0));
} else if (hookFlag && flags.every((flag) => [hookFlag, ...HOOK_FLAGS].includes(flag))) {
  const { setHook } = await import('./hook-settings.js');
  try {
    const options = { remove: hookFlag === '--remove-hook', project: flags.includes('--project') };
    console.log(setHook({ ...options, dryRun: flags.includes('--dry-run') }));
  } catch (error) {
    console.error(`errata: ${error.message}`);
    process.exitCode = 1;
  }
} else if ((command === '--version' || command === '-v') && !flags.length) {
  console.log(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
} else if (command === 'init' && !hookFlag && flags.every((flag) => INIT_FLAGS.includes(flag))) {
  const { init } = await import('./init.js');
  try {
    const editors = ['claude', 'cursor'].filter((editor) => flags.includes(`--${editor}`));
    console.log(await init({ project: flags.includes('--project'), editors, ask }));
  } catch (error) {
    console.error(`errata: ${error.message}${error.written ? '' : '\nNothing was changed.'}`);
    process.exitCode = 1;
  }
} else if (command === 'update' && flags.every((flag) => UPDATE_FLAGS.includes(flag))) {
  const { update } = await import('./update.js');
  try {
    console.log(update({ project: flags.includes('--project'), dryRun: flags.includes('--dry-run') }));
  } catch (error) {
    console.error(`errata: ${error.message}`);
    process.exitCode = 1;
  }
} else {
  const help = command === '--help' || command === '-h';
  console[help ? 'log' : 'error'](USAGE);
  process.exitCode = help ? 0 : 1;
}
