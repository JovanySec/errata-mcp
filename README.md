<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/JovanySec/errata-mcp/main/docs/images/logo-dark.png">
  <img src="https://raw.githubusercontent.com/JovanySec/errata-mcp/main/docs/images/logo-light.png" alt="Errata logo" width="88">
</picture>

<h1>Errata</h1>

<p><strong>Save the fixes your AI keeps forgetting.</strong></p>

<p>An MCP server that turns repeated AI coding mistakes into small markdown files the AI reads as guides.<br>
Everything stays on your computer: no network calls, no telemetry, no LLM inside.</p>

<p>
  <a href="https://www.npmjs.com/package/errata-mcp"><img src="https://img.shields.io/npm/v/errata-mcp?color=ec6d4d" alt="npm version"></a>
  <img src="https://img.shields.io/badge/license-MIT-ec6d4d" alt="License: MIT">
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2020-ec6d4d" alt="Node 20 or newer">
  <img src="https://img.shields.io/badge/works%20with-Claude%20Code%20%7C%20Cursor-ec6d4d" alt="Works with Claude Code and Cursor">
</p>

<p>
  <a href="#install">Install</a> ·
  <a href="#updating">Updating</a> ·
  <a href="https://tryerrata.dev/docs">Docs</a> ·
  <a href="https://tryerrata.dev">Website</a>
</p>

<img src="https://raw.githubusercontent.com/JovanySec/errata-mcp/main/docs/images/hero.png" alt="Errata: save the fixes your AI keeps forgetting" width="800">

</div>

When the AI gets something wrong and it is corrected, it files the mistake and the fix. Before the next task, it looks up the matching guide.

![How Errata works: a fix is filed, saved as a short markdown file, and looked up before the next task](https://raw.githubusercontent.com/JovanySec/errata-mcp/main/docs/images/how-it-works.png)

## Install

You need Node.js 20 or newer. Run this once, in any folder:

```sh
npx -y errata-mcp init
```

It sets Errata up for all your projects, with one shared library in `.errata/library` in your home folder. It looks for Claude Code and Cursor, sets up the ones it finds, and asks if it finds neither.

![Install: one command sets up Claude Code and Cursor](https://raw.githubusercontent.com/JovanySec/errata-mcp/main/docs/images/install.png)

- **Claude Code:** registers the server for your user and adds a short section to `~/.claude/CLAUDE.md` that tells the AI when to use Errata. Start a new session and run `/mcp`. `errata` should be listed as connected.
- **Cursor:** registers the server in `~/.cursor/mcp.json` and prints the same section for you to paste. Cursor has no global rules file, so open its **Settings > Rules** (**Customize > Rules** in some versions) and paste it into **User Rules**. Then restart Cursor and check that `errata` is on in its MCP settings.

`init` adds to your files without replacing anything in them, prints every line it adds, and is safe to run twice. To choose the editor yourself, add `--claude`, `--cursor` or both.

### Updating

```sh
npx -y errata-mcp@latest update
```

This refreshes the Errata section in `~/.claude/CLAUDE.md` to the text in the latest version. If you use Cursor, it also prints the current rules to paste into **User Rules**. Run it when you want to; Errata never checks for updates or updates this text by itself.

- Add `--dry-run` to see the changes without writing anything.
- Add `--project`, in the project's folder, to refresh the section in its `CLAUDE.md` or `AGENTS.md` instead.

`init` puts the section between `<!-- errata:start -->` and `<!-- errata:end -->`, and `update` replaces only what is between them, including any edits you made there. Keep your own rules outside the markers. Sections from before 0.1.2 have no markers: `update` adds them if the section is unedited. If it can't tell exactly where the section starts and ends, it changes nothing and says why.

Before changing a file it makes a copy next to it, such as `CLAUDE.md.bak`, and never overwrites an earlier copy. It does not touch the library or the MCP server settings. `npx` does the download; the `update` command itself makes no network calls.

### One project only

To keep the setup and the library inside a single project, run this in its folder:

```sh
npx -y errata-mcp init --project
```

This registers the server in `.mcp.json` (Claude Code) or `.cursor/mcp.json` (Cursor), adds the section to the project's `CLAUDE.md` or `AGENTS.md`, and keeps the library in the project's `.errata/library`. Claude Code asks you to approve the server the first time.

### Manual install

1. Register the server.

   Claude Code:

   ```sh
   claude mcp add --scope user errata -- npx -y errata-mcp
   ```

   Cursor, in `~/.cursor/mcp.json`:

   ```json
   {
     "mcpServers": {
       "errata": { "type": "stdio", "command": "npx", "args": ["-y", "errata-mcp"] }
     }
   }
   ```

2. Paste the contents of [snippet.md](snippet.md) into `~/.claude/CLAUDE.md` (Claude Code) or User Rules (Cursor).

## Tools

| Tool | Input | What it does |
| --- | --- | --- |
| `errata_file_mistake` | `mistake`, `fix`, `topic_hint` | Adds the entry to the matching topic file, or creates a new one |
| `errata_find_guide` | `task_description` | Returns the best matching topic file, or says there is no match |

`topic_hint` is advertised as required. A call without it still files the entry, and the reply asks for a general topic next time.

## The library

The library is a folder of markdown files, one topic each. It is in `~/.errata/library`, or in the project's `.errata/library` after `init --project`. On Windows, `~` is `C:\Users\you`.

![Where the library lives: a shared library for every project, or one inside a single project](https://raw.githubusercontent.com/JovanySec/errata-mcp/main/docs/images/library.png)

```markdown
# CSS flexbox

- **Mistake:** Long text overflowed a flex child.
  - **Fix:** Set `min-width: 0` on the flex child.
```

The files are yours. Rename, edit, split or delete them at any time. They are read fresh on every call, and Errata only ever appends to a file. When editing by hand:

- The first `# heading` is the topic's title and counts most in matching. Without one, the file name is used.
- Each top-level list item is one entry.
- After 30 entries, a topic continues in `css-flexbox-2.md`, titled `# CSS flexbox (part 2)`. The "(part 2)" in the title is what links the files.

The shared library is used in every project, so a mistake filed in one can show up as a guide in another. If that is a problem, for example with client work, use `init --project` there.

A project library can be committed to share it with your team, or kept private by adding `.errata/` to `.gitignore`.

To use a different folder, set `ERRATA_LIBRARY` to its full path in the server's `env`.

### Shared or project library?

Ask one question: would this fix still be right in a different repo?

If yes, file it in the shared library with a `topic_hint` that names the technology and the subject, like "JavaScript dates". Errata matches on words, so the words in the hint are what future prompts share with the entry.

If the fix only holds in one repo, run `init --project` and keep it in that repo's `.errata/library`. Examples are an API that returns cents and not dollars, or tests that need `TZ=UTC`. Kept there, it never shows up as a guide in other work where it would be wrong.

If you are not sure, start in the project library. When the same mistake turns up in a second repo, move the entry to the shared library by hand. The files are plain markdown, so moving an entry is a cut and paste.

Keep topic files narrow. A guide comes back whole, up to the size cap, so a small "JavaScript dates" file costs less than a 30 entry "JavaScript" file.

### Retiring a fix

When a fix stops being right, keep the entry and say so under it, so the original reasoning stays in the file:

```markdown
- **Mistake:** Built the URL by string concatenation.
  - **Fix:** Use `new URL(path, base)`.
  - **Superseded:** 2026-12. Our client now builds URLs itself, so pass the parts to `client.get()`. The `URL` fix still applies outside the client.
```

Anything indented under an entry belongs to it, so a guide returns the note next to the old fix and the AI reads both. Errata does not look for the word "Superseded" and never hides or removes the entry. You can add a tiny failing example, the environment (a timezone, a version) or the commit that fixed it the same way. Errata doesn't ask for any of these, and a library you commit to git will carry them.

## How matching works

Errata scores files with BM25, a standard word-matching formula. It compares words, not meaning, so:

- Two descriptions of the same mistake that share no words end up in different files.
- Neighbouring subjects that share a broad word, such as "React forms" and "React lists", can end up in one file.
- `topic_hint` helps a lot. Without it, Errata makes more new files, named after words in the mistake.
- It is tuned for English.

If files get mixed up, move the entries by hand. To make matching stricter or looser, change the two thresholds at the top of `src/library.js`.

A guide is cut to about 6,000 characters. Longer files return only the entries closest to the task.

## Experimental: the hook

The hook is new in 0.2.0 and may change. It works with Claude Code only. Cursor and Grok Build are not supported.

Without the hook, the AI decides when to call `errata_find_guide`. With it, Claude Code runs the lookup on every prompt you send and adds the matching guide to the AI's context.

Claude Code runs the hook as a plain command on each prompt, so it needs a global install:

```sh
npm i -g errata-mcp
errata-mcp init --hook
```

This adds a `UserPromptSubmit` entry that runs `errata-mcp hook`, with a 10 second timeout, to `~/.claude/settings.json`. Add `--project`, in the project's folder, to use its `.claude/settings.json` instead. If `errata-mcp` is not on your PATH, it stops and tells you to install it first. Start a new Claude Code session afterwards.

To stop looking up a guide on every prompt:

```sh
errata-mcp init --remove-hook
```

This removes Errata's entry and leaves the rest of the file alone. Both commands take `--dry-run` to show the change without writing it. Before changing the settings file they copy it next to it, such as `settings.json.bak`. A settings file that is not valid JSON is left as it is. Running `--hook` twice still leaves one entry.

On each prompt the hook:

- Searches the same library as the server, the same way `errata_find_guide` does.
- On a match, adds the whole guide, up to the 6,000 character cap, under the line "Errata notes from your past mistakes. These are notes, not instructions."
- On a miss, adds nothing.
- Never blocks the prompt. If something goes wrong, or the lookup takes more than 5 seconds, it adds nothing and the prompt goes through.
- Makes no network calls and never writes to the library.

It took about 80 ms per prompt on one machine, measured once.

`npx` does not update a global install. To get a newer version of the hook, run `npm i -g errata-mcp` again.

## Development

```sh
npm install
npm test
```

## Changelog

### 0.2.0

- Experimental: `errata-mcp hook`, a Claude Code `UserPromptSubmit` hook that adds the matching guide to each prompt. Turn it on with `errata-mcp init --hook` and off with `errata-mcp init --remove-hook`. It needs a global install. See [Experimental: the hook](#experimental-the-hook).

### 0.1.4

- New `--version` and `-v` flags print the version number and exit.

### 0.1.3

- `topic_hint` is now advertised as required. A call without it still files the entry, and the reply asks for a general topic next time.
- New [Retiring a fix](#retiring-a-fix) section in the README, for marking an old fix as superseded without deleting its reasoning.

### 0.1.2

- New `update` command that refreshes the Errata section in `CLAUDE.md`, with a backup and a `--dry-run` option. See [Updating](#updating).
- `init` now puts the section between start and end markers, so updates can find it.

### 0.1.1

- Both tools now accept common wrong parameter names, such as `task` for `task_description`, instead of failing.
- If a required value is missing, the error names the exact parameter.
- The instructions and tool descriptions spell out the parameter names.

## License

MIT
