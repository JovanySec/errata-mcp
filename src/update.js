// `errata-mcp update`: refreshes the Errata section in the files `init` wrote, and nothing else.
// It only reads the text bundled in this package. Getting a newer package is up to npx.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cursorRules, refreshSection } from './section.js';

function read(file, name) {
  if (!fs.existsSync(file)) return null;
  const bytes = fs.readFileSync(file);
  const text = bytes.toString('utf8');
  // Anything that does not survive the round trip would be damaged by writing the file back.
  if (text.includes('\0') || !Buffer.from(text).equals(bytes)) {
    throw new Error(`${name} is not saved as UTF-8, so nothing was changed. Save it as UTF-8 and run update again.`);
  }
  return text;
}

/** `file.bak`, or `file.bak.1` and so on if taken. */
export function backupPath(file) {
  let backup = `${file}.bak`;
  for (let i = 1; fs.existsSync(backup); i++) backup = `${file}.bak.${i}`;
  return backup;
}

/** The lines that differ, in the same style as init's report. */
function describe(change) {
  const before = change.old.split(/\r?\n/);
  const after = change.new.split(/\r?\n/);
  const lines = [
    ...before.filter((line) => !after.includes(line)).map((line) => `  - ${line}`),
    ...after.filter((line) => !before.includes(line)).map((line) => `  + ${line}`),
  ];
  return lines.length ? lines.join('\n') : '  (only the order of lines or blank lines)';
}

/** Updates the section and returns a report. The options after `dryRun` exist for tests. */
export function update({
  project = false,
  dryRun = false,
  dir = process.cwd(),
  home = os.homedir(),
  claudeDir = process.env.CLAUDE_CONFIG_DIR,
}) {
  if (project && path.resolve(dir) === path.resolve(home)) {
    throw new Error('this is your home folder. Run update --project inside a project folder.');
  }
  const init = `npx -y errata-mcp@latest init${project ? ' --project' : ''}`;
  // init --project uses whichever of these the project has.
  const targets = project
    ? ['CLAUDE.md', '.claude/CLAUDE.md', 'AGENTS.md'].map((name) => ({ name, file: path.join(dir, name) }))
    : [
        claudeDir
          ? { name: path.join(claudeDir, 'CLAUDE.md'), file: path.join(claudeDir, 'CLAUDE.md') }
          : { name: '~/.claude/CLAUDE.md', file: path.join(home, '.claude', 'CLAUDE.md') },
      ];

  // Check every file before writing any.
  const found = [];
  for (const target of targets) {
    const change = refreshSection(read(target.file, target.name) ?? '');
    if (change?.problem) {
      throw new Error(
        `nothing was changed, because in ${target.name} ${change.problem}. ` +
          `Fix it by hand, or delete the section and any errata markers and run: ${init}`,
      );
    }
    if (change) found.push({ ...target, ...change });
  }

  const report = [];
  if (!found.length) {
    const names = targets.map(({ name }) => name).join(', ').replace(/, ([^,]*)$/, ' or $1');
    report.push(`No Errata section found in ${names}. Nothing was changed. To add it, run: ${init}`);
  }
  for (const { name, before, after } of found) {
    if (before === after) report.push(`Already up to date: ${name}`);
  }

  const changes = found.filter(({ before, after }) => before !== after);
  for (const change of changes) {
    const backup = backupPath(change.file);
    change.backup = path.join(path.dirname(change.name), path.basename(backup)).replaceAll('\\', '/');
    if (dryRun) continue;
    try {
      fs.copyFileSync(change.file, backup, fs.constants.COPYFILE_EXCL);
    } catch (error) {
      throw new Error(`could not back up ${change.name}, so nothing was changed (${error.message}).`);
    }
  }
  const written = [];
  for (const change of changes) {
    if (!dryRun) {
      try {
        fs.writeFileSync(change.file, change.after);
      } catch (error) {
        const done = written.length ? ` Already updated: ${written.join(', ')}.` : '';
        throw new Error(`could not write ${change.name} (${error.message}). Its backup is ${change.backup}.${done}`);
      }
      written.push(change.name);
    }
    report.push(
      `${dryRun ? 'Would update' : 'Updated'} the Errata section in ${change.name}\n${describe(change)}\n` +
        `${dryRun ? 'Would back up to' : 'Backup:'} ${change.backup}`,
    );
  }

  if (changes.length) {
    report.push(
      dryRun ? 'Dry run: nothing was written.' : 'Start a new session in your editor so it reads the new section.',
    );
  }
  if (!project && fs.existsSync(path.join(home, '.cursor'))) {
    report.push(cursorRules('replace the old Errata rules there by hand'));
  }
  return report.join('\n\n');
}
