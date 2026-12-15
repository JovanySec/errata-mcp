#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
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

// `aliases` are names an AI tends to guess. They are accepted quietly, never advertised.
const TOOLS = {
  errata_file_mistake: {
    title: 'File a mistake',
    description:
      'Save a coding mistake and its fix so it is not repeated. Call it after the user corrects you, or after ' +
      'you fix a non-obvious mistake of your own. One mistake per call. Never include secrets or personal data. ' +
      'Parameters: mistake, fix, topic_hint.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    params: {
      mistake: {
        aliases: ['problem', 'error'],
        required: true,
        maxLength: 1000,
        description: 'What went wrong, in one or two plain sentences.',
      },
      fix: {
        aliases: ['solution', 'resolution'],
        required: true,
        maxLength: 2000,
        description: 'What to do instead. A short code example is fine.',
      },
      topic_hint: {
        aliases: ['topic', 'hint'],
        // Advertised as required so models send it, but a call without one still files (see `run`).
        expected: true,
        maxLength: 80,
        description:
          'Always give one. The general topic in 1 to 4 words, such as "CSS flexbox" or "React useEffect", ' +
          'not the specific bug. Helps find the right file and names a new one.',
      },
    },
    run(input) {
      const { name, count, status } = fileMistake(library, input);
      let reply;
      if (status === 'created') reply = `Created ${name} with this entry.`;
      else if (status === 'continued') reply = `Topic file was full. Started ${name} with this entry.`;
      else reply = `Added to ${name} (${count} ${count === 1 ? 'entry' : 'entries'}).`;
      return input.topic_hint ? reply : `${reply} No topic_hint was given. Pass a general one next time, such as "CSS flexbox".`;
    },
  },
  errata_find_guide: {
    title: 'Find a guide',
    description:
      'Look up past mistakes and fixes before starting a coding task. Returns the best matching topic file, ' +
      'or says there is no match. Parameter: task_description.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    params: {
      task_description: {
        aliases: ['task', 'query', 'description'],
        required: true,
        maxLength: 2000,
        description: 'The task in one or two sentences. Name the languages, libraries and features involved.',
      },
    },
    run({ task_description: task }) {
      const guide = findGuide(library, task);
      if (!guide) return 'No matching guide.';
      const notes = [`From ${guide.name}`];
      if (guide.shown < guide.total) notes.push(`showing the ${guide.shown} closest of ${guide.total} entries`);
      if (guide.otherParts.length) notes.push(`more in ${guide.otherParts.join(', ')}`);
      return `${notes.join('; ')}:\n\n${guide.content}`;
    },
  },
};

function inputSchema(params) {
  const entries = Object.entries(params);
  return {
    type: 'object',
    properties: Object.fromEntries(
      entries.map(([name, { maxLength, description }]) => [name, { type: 'string', maxLength, description }]),
    ),
    required: entries.filter(([, param]) => param.required || param.expected).map(([name]) => name),
  };
}

/** Returns the arguments under their real names, or throws an error the AI can act on. */
function readInput(toolName, params, args) {
  const input = {};
  const missing = [];
  for (const [name, { aliases, required, maxLength }] of Object.entries(params)) {
    const given = [name, ...aliases].find((key) => typeof args[key] === 'string' && args[key].trim());
    if (given) input[name] = args[given].trim();
    else if (required) missing.push(`"${name}"`);
    if (input[name]?.length > maxLength) {
      throw new Error(`"${name}" is too long: ${input[name].length} characters. The limit is ${maxLength}.`);
    }
  }
  if (missing.length === 1) throw new Error(`${toolName} needs the parameter ${missing[0]}, as non-empty text.`);
  if (missing.length) throw new Error(`${toolName} needs the parameters ${missing.join(' and ')}, as non-empty text.`);
  return input;
}

// The SDK's McpServer checks input against the schema it advertises, which would reject the
// aliases before we see them. The lower-level Server leaves that check to readInput.
const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const server = new Server({ name: 'errata', version }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, () => ({
  tools: Object.entries(TOOLS).map(([name, { title, description, annotations, params }]) => ({
    name,
    title,
    description,
    inputSchema: inputSchema(params),
    annotations,
  })),
}));

server.setRequestHandler(CallToolRequestSchema, ({ params: { name, arguments: args = {} } }) => {
  try {
    if (!Object.hasOwn(TOOLS, name)) throw new Error(`There is no tool called ${name}.`);
    const tool = TOOLS[name];
    return { content: [{ type: 'text', text: tool.run(readInput(name, tool.params, args)) }] };
  } catch (error) {
    return { content: [{ type: 'text', text: error.message }], isError: true };
  }
});

await server.connect(new StdioServerTransport());
