// The Errata section of a CLAUDE.md or AGENTS.md: its text, its markers, and finding it again later.

import { createHash } from 'node:crypto';
import fs from 'node:fs';

const normalize = (text) => text.replace(/\r\n/g, '\n').trim();

export const SNIPPET = normalize(fs.readFileSync(new URL('../snippet.md', import.meta.url), 'utf8'));
export const BLOCK = `<!-- errata:start -->\n${SNIPPET}\n<!-- errata:end -->`;

/** Shows Cursor users the rules to paste, since Cursor has no global rules file to write to. */
export const cursorRules = (action) =>
  `Cursor has no global rules file, so ${action}. Open Cursor's ` +
  'Settings > Rules\n     (Customize > Rules in some versions) and paste everything between the lines into User Rules:' +
  `\n\n${'-'.repeat(60)}\n${SNIPPET}\n${'-'.repeat(60)}`;

// SHA-256 of every snippet.md ever published. Sections without markers are only replaced if they match one.
// When snippet.md changes, add its new hash and keep the old ones.
const PUBLISHED = [
  '23ef6e9167b81c91ab7d37769e8c28e243a49069ec996b8990d1aa042bd7f478', // 0.1.0
  'ca13d7853b6803d5df3991cb433a7c70fe5d1c55e4023b5713e5fd591c3cb513', // 0.1.1, 0.1.2, 0.1.3, 0.1.4, 0.2.0
];
export const isPublished = (text) =>
  PUBLISHED.includes(createHash('sha256').update(normalize(text)).digest('hex'));

export const hasSection = (text) => text?.includes('errata_find_guide') ?? false;
export const eolOf = (text) => (text.includes('\r\n') ? '\r\n' : '\n');

const HEADING = /(?<=^\uFEFF?)## Errata: learn from past mistakes[ \t]*$/gm;
const ANY_HEADING = /(?<=^\uFEFF?)#{1,2}[ \t]/gm; // same level as the section's own heading, or higher
const ANY_MARKER = /<!--\s*errata:(?:start|end)\s*-->/gi;
const MARKER_LINE = /(?<=^\uFEFF?)<!-- errata:(start|end) -->[ \t]*$/gm;

/**
 * Works out what `text` looks like with the current section.
 * Returns null if there is no section, { problem } if it is not safe to edit, or { before, after, old, new },
 * where `old` and `new` are the replaced part and its replacement. `after` equals `before` if it is up to date.
 */
export function refreshSection(text) {
  const lineOf = (match) => text.slice(0, match.index).split('\n').length;
  const lines = (matches) => matches.map(lineOf).join(' and ');
  const headings = [...text.matchAll(HEADING)];
  const markers = [...text.matchAll(ANY_MARKER)];
  const replace = (start, end, block) => {
    const old = text.slice(start, end);
    const fresh = block.replaceAll('\n', eolOf(old));
    return { before: text, after: text.slice(0, start) + fresh + text.slice(end), old, new: fresh };
  };

  if (headings.length > 1) return { problem: `the Errata heading appears more than once (lines ${lines(headings)})` };

  if (markers.length) {
    const [open, close, ...rest] = text.matchAll(MARKER_LINE);
    if (markers.length !== 2 || rest.length || open?.[1] !== 'start' || close?.[1] !== 'end') {
      return {
        problem: `its Errata markers are broken (found on line ${lines(markers)}; expected one start marker and one end marker after it, each alone on its line)`,
      };
    }
    const start = open.index + open[0].length;
    const end = close.index;
    if (headings.some(({ index }) => index < start || index > end)) {
      return { problem: `there is an Errata heading outside the Errata markers (line ${lines(headings)})` };
    }
    const inside = text.slice(start, end);
    if ([...inside.matchAll(ANY_HEADING)].length > 1) {
      return { problem: `there is another section between the Errata markers (lines ${lineOf(open)} to ${lineOf(close)})` };
    }
    if (normalize(inside) === SNIPPET) return { before: text, after: text };
    return replace(start, end, `\n${SNIPPET}\n`);
  }

  if (!headings.length) {
    return hasSection(text) ? { problem: 'it mentions errata_find_guide but the Errata heading is missing' } : null;
  }

  // Installed before there were markers. It ends at the next heading or the end of the file.
  const [{ index: start }] = headings;
  const next = [...text.matchAll(ANY_HEADING)].find(({ index }) => index > start);
  const section = text.slice(start, next?.index).trimEnd();
  if (!isPublished(section)) {
    return {
      problem: `the Errata section on line ${lines(headings)} has no markers and does not match any published version, so it was edited or has other text right after it`,
    };
  }
  return replace(start, start + section.length, BLOCK);
}
