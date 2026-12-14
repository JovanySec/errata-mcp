#!/usr/bin/env node
// No arguments starts the MCP server, which is what editors run. `init` sets Errata up.
import { createInterface } from 'node:readline/promises';

const USAGE = `Usage:
  npx -y errata-mcp init             Set up Errata for all your projects
  npx -y errata-mcp init --project   Set up Errata in this project folder only
  npx -y errata-mcp                  Start the MCP server (your editor does this)

init finds your editor by itself. Add --claude, --cursor or both to choose.`;
const INIT_FLAGS = ['--project', '--claude', '--cursor'];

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
} else if (command === 'init' && flags.every((flag) => INIT_FLAGS.includes(flag))) {
  const { init } = await import('./init.js');
  try {
    const editors = ['claude', 'cursor'].filter((editor) => flags.includes(`--${editor}`));
    console.log(await init({ project: flags.includes('--project'), editors, ask }));
  } catch (error) {
    console.error(`errata: ${error.message}${error.written ? '' : '\nNothing was changed.'}`);
    process.exitCode = 1;
  }
} else {
  const help = command === '--help' || command === '-h';
  console[help ? 'log' : 'error'](USAGE);
  process.exitCode = help ? 0 : 1;
}
