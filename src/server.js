#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { fileMistake, findGuide } from './library.js';

// One library for every project, unless ERRATA_LIBRARY says otherwise. A relative path there
// starts at the project: Claude Code passes its root as CLAUDE_PROJECT_DIR.
const library = process.env.ERRATA_LIBRARY
  ? path.resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd(), process.env.ERRATA_LIBRARY)
  : path.join(os.homedir(), '.errata', 'library');
if (library.includes('${')) {
  console.error(`errata: ERRATA_LIBRARY holds a variable your editor did not fill in: ${library}`);
  process.exit(1);
}

const reply = (text) => ({ content: [{ type: 'text', text }] });
const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const server = new McpServer({ name: 'errata', version });

server.registerTool(
  'errata_file_mistake',
  {
    title: 'File a mistake',
    description:
      'Save a coding mistake and its fix to the Errata library so it is not repeated. Call it after the user ' +
      'corrects you, or after you fix a non-obvious mistake of your own. One mistake per call. Never include ' +
      'secrets or personal data.',
    inputSchema: {
      mistake: z.string().trim().min(1).max(1000).describe('What went wrong, in one or two plain sentences.'),
      fix: z.string().trim().min(1).max(2000).describe('What to do instead. A short code example is fine.'),
      topic_hint: z
        .string()
        .max(80)
        .optional()
        .describe(
          'Recommended. The general topic in 1 to 4 words, such as "CSS flexbox" or "React useEffect". ' +
            'Helps find the right file and names a new one.',
        ),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  async (input) => {
    const { name, count, status } = fileMistake(library, input);
    if (status === 'created') return reply(`Created ${name} with this entry.`);
    if (status === 'continued') return reply(`Topic file was full. Started ${name} with this entry.`);
    return reply(`Added to ${name} (${count} ${count === 1 ? 'entry' : 'entries'}).`);
  },
);

server.registerTool(
  'errata_find_guide',
  {
    title: 'Find a guide',
    description:
      'Look up past mistakes and fixes before starting a coding task. Returns the best matching topic file ' +
      'from the Errata library, or says there is no match.',
    inputSchema: {
      task_description: z
        .string()
        .trim()
        .min(1)
        .max(2000)
        .describe('The task in one or two sentences. Name the languages, libraries and features involved.'),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ task_description: task }) => {
    const guide = findGuide(library, task);
    if (!guide) return reply('No matching guide.');
    const notes = [`From ${guide.name}`];
    if (guide.shown < guide.total) notes.push(`showing the ${guide.shown} closest of ${guide.total} entries`);
    if (guide.otherParts.length) notes.push(`more in ${guide.otherParts.join(', ')}`);
    return reply(`${notes.join('; ')}:\n\n${guide.content}`);
  },
);

await server.connect(new StdioServerTransport());
