// `errata-mcp init --hook` and `init --remove-hook` (experimental): add or remove Errata's UserPromptSubmit
// hook in Claude Code's settings. Errata's entry is found by its command; nothing else in the file changes.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backupPath } from './update.js';

export const HOOK_COMMAND = 'errata-mcp hook';
const EVENT = 'UserPromptSubmit';
const ENTRY = { type: 'command', command: HOOK_COMMAND, timeout: 10 };
const SHOWN = `${EVENT} hook: ${HOOK_COMMAND} (timeout ${ENTRY.timeout} seconds)`;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isErrata = (hook) => isObject(hook) && typeof hook.command === 'string' && hook.command.trim() === HOOK_COMMAND;
const holdsErrata = (group) => isObject(group) && Array.isArray(group.hooks) && group.hooks.some(isErrata);

/** Whether a command is on the PATH, asked the way a shell would: `where` on Windows, `which` elsewhere. */
export function onPath(name, env = process.env) {
  const finder = process.platform === 'win32' ? 'where' : 'which';
  const { status } = spawnSync(finder, [name], { env, stdio: 'ignore', windowsHide: true });
  return status === 0;
}

function settingsFile({ project, dir, home, claudeDir }) {
  if (project) return { name: '.claude/settings.json', file: path.join(dir, '.claude', 'settings.json') };
  if (claudeDir) return { name: path.join(claudeDir, 'settings.json'), file: path.join(claudeDir, 'settings.json') };
  return { name: '~/.claude/settings.json', file: path.join(home, '.claude', 'settings.json') };
}

/** The settings with Errata's entry added, or with every Errata entry taken out. */
function changed(settings, remove) {
  const hooks = settings.hooks ?? {};
  const groups = hooks[EVENT] ?? [];
  if (!remove) return { ...settings, hooks: { ...hooks, [EVENT]: [...groups, { hooks: [ENTRY] }] } };

  // A group is dropped only when taking Errata's entry out leaves it empty.
  const kept = groups
    .map((group) => (holdsErrata(group) ? { ...group, hooks: group.hooks.filter((hook) => !isErrata(hook)) } : group))
    .filter((group, i) => !(holdsErrata(groups[i]) && group.hooks.length === 0));
  const { [EVENT]: _, ...otherEvents } = hooks;
  const nextHooks = kept.length ? { ...hooks, [EVENT]: kept } : otherEvents;
  const { hooks: __, ...rest } = settings;
  return Object.keys(nextHooks).length ? { ...settings, hooks: nextHooks } : rest;
}

/** Adds or removes the hook and returns a report. The options after `dryRun` exist for tests. */
export function setHook({
  remove = false,
  project = false,
  dryRun = false,
  dir = process.cwd(),
  home = os.homedir(),
  claudeDir = process.env.CLAUDE_CONFIG_DIR,
  installed = () => onPath('errata-mcp'),
}) {
  if (project && path.resolve(dir) === path.resolve(home)) {
    throw new Error('this is your home folder. Run this inside a project folder, or leave out --project.');
  }
  // Claude Code runs the hook as a plain command, so it must be installed, not fetched by npx on every prompt.
  if (!remove && !installed()) {
    throw new Error(
      'errata-mcp is not on your PATH, so Claude Code could not run the hook. Nothing was changed.\n' +
        'Install it globally first with npm i -g errata-mcp',
    );
  }

  const { name, file } = settingsFile({ project, dir, home, claudeDir: claudeDir || undefined });
  const exists = fs.existsSync(file);
  const raw = exists ? fs.readFileSync(file, 'utf8') : '';
  const bom = raw.startsWith('﻿') ? '﻿' : '';
  let settings;
  try {
    settings = raw.trim() ? JSON.parse(raw.slice(bom.length)) : {};
  } catch {
    throw new Error(`${name} is not valid JSON, so nothing was changed. Fix it and run this again.`);
  }
  if (
    !isObject(settings) ||
    (settings.hooks !== undefined && !isObject(settings.hooks)) ||
    (settings.hooks?.[EVENT] !== undefined && !Array.isArray(settings.hooks[EVENT]))
  ) {
    throw new Error(`${name} does not have the layout Claude Code uses for hooks, so nothing was changed.`);
  }

  const off = `npx -y errata-mcp init --remove-hook${project ? ' --project' : ''}`;
  const present = (settings.hooks?.[EVENT] ?? []).some(holdsErrata);
  if (!remove && present) return `Unchanged ${name} (already has the Errata hook)\n\nTo turn it off, run: ${off}`;
  if (remove && !present) return `No Errata hook found in ${name}. Nothing was changed.`;

  // Keep the file's own indent, line endings, BOM and final newline.
  const indent = raw.match(/\n([ \t]+)"/)?.[1] ?? '  ';
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const end = raw && !raw.endsWith('\n') ? '' : eol;
  const after = bom + JSON.stringify(changed(settings, remove), null, indent).replace(/\n/g, eol) + end;

  const backup = exists ? backupPath(file) : null;
  const shownBackup = backup && path.join(path.dirname(name), path.basename(backup)).replaceAll('\\', '/');
  if (!dryRun) {
    try {
      if (backup) fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
    } catch (error) {
      throw new Error(`could not back up ${name}, so nothing was changed (${error.message}).`);
    }
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, after);
    } catch (error) {
      throw new Error(`could not write ${name} (${error.message}).${backup ? ` Its backup is ${shownBackup}.` : ''}`);
    }
  }

  const verb = exists ? 'update' : 'create';
  const report = [
    `${dryRun ? `Would ${verb}` : `${verb[0].toUpperCase()}${verb.slice(1)}d`} ${name}\n  ${remove ? '-' : '+'} ${SHOWN}` +
      (backup ? `\n${dryRun ? 'Would back up to' : 'Backup:'} ${shownBackup}` : ''),
  ];
  if (dryRun) report.push('Dry run: nothing was written.');
  else if (remove) report.push('The Errata hook is off. Start a new Claude Code session for this to apply.');
  else {
    report.push(
      'The Errata hook is on (experimental). Start a new Claude Code session to use it. ' +
        `On each prompt it adds a matching guide, if there is one.\nTo turn it off, run: ${off}`,
    );
  }
  return report.join('\n\n');
}
