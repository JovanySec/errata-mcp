#!/usr/bin/env node
// No arguments starts the MCP server, which is what editors run. `init` sets Errata up, `update` refreshes it,
// and `--version` (or `-v`) prints the version and exits.
import fs from 'node:fs';
import { createInterface } from 'node:readline/promises';

const USAGE = `Usage:
  npx -y errata-mcp init             Set up Errata for all your projects
  npx -y errata-mcp init --project   Set up Errata in this project folder only
  npx -y errata-mcp@latest update    Refresh the Errata section in your CLAUDE.md
  npx -y errata-mcp --version        Show the version number (also -v)
  npx -y errata-mcp                  Start the MCP server (your editor does this)

init finds your editor by itself. Add --claude, --cursor or both to choose.
update takes --project for this project's files, and --dry-run to only show the changes.`;
const INIT_FLAGS = ['--project', '--claude', '--cursor'];
const UPDATE_FLAGS = ['--project', '--dry-run'];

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
if (!command) {
  await import('./server.js');
} else if ((command === '--version' || command === '-v') && !flags.length) {
  console.log(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
} else if (command === 'init' && flags.every((flag) => INIT_FLAGS.includes(flag))) {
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
