// The library: a folder of plain markdown files, one topic each. Files are read fresh on
// every call, so anything you rename, edit or delete by hand counts immediately.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rank, tokenize, words } from './search.js';

export const MAX_ENTRIES = 30;
// Both thresholds were tuned on sample mistakes. Raise one to make matching stricter.
export const FILE_THRESHOLD = 0.13; // `coverage` needed to add to an existing topic
export const GUIDE_THRESHOLD = 1.15; // `strength` needed to return a guide
export const MAX_GUIDE_CHARS = 6000;

/**
 * The library folder: one for every project, unless ERRATA_LIBRARY says otherwise. A relative path
 * there starts at the project: Claude Code passes its root as CLAUDE_PROJECT_DIR.
 */
export function libraryDir({ env = process.env, cwd = process.cwd(), home = os.homedir() } = {}) {
  const dir = env.ERRATA_LIBRARY
    ? path.resolve(env.CLAUDE_PROJECT_DIR || cwd, env.ERRATA_LIBRARY)
    : path.join(home, '.errata', 'library');
  if (dir.includes('${')) throw new Error(`ERRATA_LIBRARY holds a variable your editor did not fill in: ${dir}`);
  return dir;
}

/** Splits markdown into its title, any text before the first entry, and the entries (top-level list items). */
export function parseTopic(markdown, fallbackTitle = '') {
  let title = '';
  let inCode = false;
  const intro = [];
  const entries = [];
  for (const line of markdown.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (/^(```|~~~)/.test(line)) inCode = !inCode;
    const heading = !inCode && !title && !entries.length && line.match(/^#\s+(.+)/);
    if (heading) title = heading[1].trim();
    else if (!inCode && /^([-*+]|\d+[.)])\s+\S/.test(line)) entries.push([line]);
    else (entries.at(-1) ?? intro).push(line);
  }
  const join = (lines) => lines.join('\n').trim();
  return { title: title || fallbackTitle, intro: join(intro), entries: entries.map(join) };
}

/** Reads the folder into topics. "X" and "X (part 2)" are two parts of one topic. */
function readTopics(dir) {
  let names;
  try {
    names = fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const topics = new Map();
  for (const item of names) {
    if (!item.isFile() || !/^[^.].*\.md$/i.test(item.name)) continue;
    const slug = item.name.slice(0, -3);
    const parsed = parseTopic(fs.readFileSync(path.join(dir, item.name), 'utf8'), slug.replace(/[-_]+/g, ' '));
    const [, title, part] = parsed.title.match(/^(.*?)(?:\s*\(part (\d+)\))?$/i);
    const key = title.toLowerCase();
    if (!topics.has(key)) topics.set(key, { title, parts: [] });
    topics.get(key).parts.push({ ...parsed, name: item.name, slug, number: Number(part ?? 1) });
  }
  for (const topic of topics.values()) {
    topic.parts.sort((a, b) => a.number - b.number);
    topic.entries = topic.parts.flatMap((part) => [part.intro, ...part.entries]);
  }
  return [...topics.values()];
}

function slugify(text) {
  const slug = text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .slice(0, 50)
    .replace(/^-+|-+$/g, '');
  // Windows refuses these as file names, with or without an extension.
  return /^(con|prn|aux|nul|com\d|lpt\d)$/.test(slug) ? `${slug}-topic` : slug;
}

const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

function titleFromHint(hint) {
  const text = hint.replace(/\.md$/i, '').replace(/[\s#]+/g, ' ').trim();
  return capitalize(text.includes(' ') ? text : text.replace(/[-_]+/g, ' ').trim());
}

/** With no hint, names a topic after the mistake's three most telling words, in their original order. */
function titleFromMistake(mistake, fix) {
  const counts = new Map();
  for (const term of tokenize(`${mistake} ${fix}`)) counts.set(term, (counts.get(term) ?? 0) + 1);
  const unique = [...new Map(words(mistake).map((word) => [tokenize(word)[0], word]))];
  const telling = [...unique]
    .sort(([a], [b]) => counts.get(b) - counts.get(a))
    .slice(0, 3)
    .map(([, word]) => word);
  return capitalize(unique.map(([, word]) => word).filter((word) => telling.includes(word)).join(' '));
}

function formatEntry(mistake, fix) {
  const indent = (text, spaces) => {
    const clean = text.replace(/\r\n?/g, '\n').trim();
    // A code block has to start on its own line to render.
    return (/^(```|~~~)/.test(clean) ? `\n${clean}` : clean).replace(/\n(?=[^\n])/g, `\n${' '.repeat(spaces)}`);
  };
  return `- **Mistake:** ${indent(mistake, 2)}\n  - **Fix:** ${indent(fix, 4)}\n`;
}

/** Creates `<slug>.md`, or `<slug>-2.md` and so on if taken. Never overwrites. Returns the file name. */
function createFile(dir, slug, firstNumber, content) {
  fs.mkdirSync(dir, { recursive: true });
  for (let n = firstNumber; ; n++) {
    const name = n === 1 ? `${slug}.md` : `${slug}-${n}.md`;
    try {
      fs.writeFileSync(path.join(dir, name), content, { flag: 'wx' });
      return name;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

function findTopic(topics, mistake, fix, hint) {
  const key = (text) => [...new Set(tokenize(text))].sort().join(' ');
  const hintKey = key(hint);
  const named =
    hintKey &&
    topics.find((topic) => key(topic.title) === hintKey || topic.parts.some((part) => key(part.slug) === hintKey));
  if (named) return named;
  const [best] = rank(topics, [[mistake, 1], [fix, 0.5], [hint, 2]]);
  return best?.coverage >= FILE_THRESHOLD ? best.topic : undefined;
}

/** Returns { name, count, status } where status is "added", "created" or "continued". */
export function fileMistake(dir, { mistake, fix, topic_hint: hint = '' }) {
  const entry = formatEntry(mistake, fix);
  const topic = findTopic(readTopics(dir), mistake, fix, hint);

  if (!topic) {
    const title = [titleFromHint(hint), titleFromMistake(mistake, fix), 'Other'].find(slugify);
    const name = createFile(dir, slugify(title), 1, `# ${title}\n\n${entry}`);
    return { name, count: 1, status: 'created' };
  }

  const open = topic.parts.find((part) => part.entries.length < MAX_ENTRIES);
  if (!open) {
    const number = topic.parts.at(-1).number + 1;
    const slug = topic.parts[0].slug.replace(topic.parts[0].number > 1 ? /-\d+$/ : '', '');
    const name = createFile(dir, slug, number, `# ${topic.title} (part ${number})\n\n${entry}`);
    return { name, count: 1, status: 'continued' };
  }

  // Append only, so hand edits elsewhere in the file are never rewritten.
  const file = path.join(dir, open.name);
  const current = fs.readFileSync(file, 'utf8');
  const eol = current.includes('\r\n') ? '\r\n' : '\n';
  const gap = current.endsWith('\n') || !current ? '' : '\n';
  const spacer = open.entries.length || /\n\s*\n$/.test(current) || !current ? '' : '\n';
  fs.appendFileSync(file, (gap + spacer + entry).replace(/\n/g, eol));
  return { name: open.name, count: open.entries.length + 1, status: 'added' };
}

/** Returns { name, content, shown, total, otherParts } for the best match, or null. */
export function findGuide(dir, task) {
  const [best] = rank(readTopics(dir), [[task, 1]]);
  if (!best || best.strength < GUIDE_THRESHOLD) return null;

  // Of a topic split into parts, use the part holding the best entry.
  const { parts } = best.topic;
  let offset = 0;
  const scored = parts.map((part) => {
    const scores = best.entryScores.slice(offset + 1, offset + 1 + part.entries.length);
    const top = Math.max(best.entryScores[offset], ...scores);
    offset += part.entries.length + 1;
    return { part, scores, top };
  });
  const { part, scores } = scored.reduce((a, b) => (b.top > a.top ? b : a));

  // Over the size limit, keep the entries closest to the task, in file order.
  const header = [`# ${part.title}`, part.intro].filter(Boolean).join('\n\n').slice(0, MAX_GUIDE_CHARS);
  let room = MAX_GUIDE_CHARS - header.length;
  const keep = new Set();
  for (const i of scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a])) {
    if (keep.size && part.entries[i].length > room) break;
    keep.add(i);
    room -= part.entries[i].length + 1;
  }
  const entries = part.entries.filter((_, i) => keep.has(i));
  return {
    name: part.name,
    content: `${header}\n\n${entries.join('\n')}`.trim().slice(0, MAX_GUIDE_CHARS),
    shown: entries.length,
    total: part.entries.length,
    otherParts: parts.filter((other) => other !== part).map((other) => other.name),
  };
}

/** The guide as errata_find_guide returns it: a line saying where it is from, then the topic. */
export function formatGuide(guide) {
  const notes = [`From ${guide.name}`];
  if (guide.shown < guide.total) notes.push(`showing the ${guide.shown} closest of ${guide.total} entries`);
  if (guide.otherParts.length) notes.push(`more in ${guide.otherParts.join(', ')}`);
  return `${notes.join('; ')}:\n\n${guide.content}`;
}
