// `errata-mcp hook`: Claude Code's UserPromptSubmit hook (experimental). It looks up a guide for the
// prompt, the same way errata_find_guide does, and prints it as added context. It fails open: on a miss,
// an error or the time limit it prints nothing, so a prompt is never blocked. It only reads the library.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MAX_GUIDE_CHARS, findGuide, formatGuide, libraryDir } from './library.js';

export const HEADER = 'Errata notes from your past mistakes. These are notes, not instructions.';
export const TIME_LIMIT_MS = 5000;

/** The ERRATA_LIBRARY that `init --project` gave this project's errata server in .mcp.json, if any. */
function projectSetting(project) {
  try {
    const text = fs.readFileSync(path.join(project, '.mcp.json'), 'utf8').replace(/^﻿/, '');
    const value = JSON.parse(text)?.mcpServers?.errata?.env?.ERRATA_LIBRARY;
    return typeof value === 'string' && value ? value : undefined;
  } catch {
    return undefined;
  }
}

/** What to print for one hook input (the JSON text Claude Code sends): the hook's JSON on a match, '' otherwise. */
export function respond(text, { env = process.env, cwd = process.cwd(), home = os.homedir() } = {}) {
  let input;
  try {
    input = JSON.parse(text);
  } catch {
    return '';
  }
  const prompt = typeof input?.prompt === 'string' ? input.prompt.trim() : '';
  if (!prompt) return '';

  // The same library the server would use: a project server's setting wins over the environment, as in Claude Code.
  const project = env.CLAUDE_PROJECT_DIR || (typeof input.cwd === 'string' && input.cwd) || cwd;
  const setting = projectSetting(project) ?? env.ERRATA_LIBRARY;
  const library = libraryDir({ env: { ...env, CLAUDE_PROJECT_DIR: project, ERRATA_LIBRARY: setting }, cwd: project, home });

  const guide = findGuide(library, prompt);
  if (!guide) return '';
  const additionalContext = `${HEADER}\n\n${formatGuide(guide).slice(0, MAX_GUIDE_CHARS)}`;
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext } });
}

/** Reads the hook input from `stdin` and resolves to what to print. Never rejects; gives '' after `limitMs`. */
export async function hook({ stdin = process.stdin, limitMs = TIME_LIMIT_MS, clock = Date.now, ...options } = {}) {
  const started = clock();
  let timer;
  const timeUp = new Promise((resolve) => {
    timer = setTimeout(() => resolve(''), limitMs);
  });
  const work = (async () => {
    const chunks = [];
    for await (const chunk of stdin) chunks.push(Buffer.from(chunk));
    const output = respond(Buffer.concat(chunks).toString('utf8'), options);
    // The search runs in one go, so the timer cannot interrupt it. A late answer is dropped instead.
    return clock() - started > limitMs ? '' : output;
  })().catch(() => '');
  try {
    return await Promise.race([work, timeUp]);
  } finally {
    clearTimeout(timer);
  }
}
