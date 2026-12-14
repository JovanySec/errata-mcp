## Errata: learn from past mistakes

Errata keeps a library of past coding mistakes and their fixes, through two tools on the `errata` MCP server.

If the tools are not loaded yet, search for "errata" to load them before the first call. Use the exact parameter names below.

**Before a coding task, call `errata_find_guide`.** Do this before planning, writing code or searching the web.
- It takes one parameter, `task_description`: the task in one or two sentences. Name the languages, libraries and features involved.
- If a guide comes back, follow its fixes. If not, carry on.
- Skip it for questions and trivial edits. Call it again only when the work moves to a different subject.

**After a mistake is corrected, call `errata_file_mistake`.**
- Do this when the user corrects your code or approach, or when you fix a non-obvious mistake of your own.
- Wait until the fix is confirmed to work. File one mistake per call.
- It takes three parameters: `mistake`, `fix` and `topic_hint`.
- `mistake`: what went wrong, in general terms that will make sense in another file or project.
- `fix`: what to do instead. Add a short code example if it helps.
- `topic_hint`: always give one. Use the general subject in 1 to 4 words, such as "React useEffect" or "CSS flexbox", not the specific bug.
- Do not file typos, one-off facts, or anything already in the guide you were given.
- Never include secrets, keys or personal data.
