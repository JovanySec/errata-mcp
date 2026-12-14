// Ten mistakes as an AI might file them. Samples sharing a `group` are the same subject in
// different words and should end up in one file.
export const samples = [
  {
    group: 'effect',
    topic_hint: 'React useEffect',
    mistake: 'Passed an inline options object to useEffect deps, which re-created it each render and caused an infinite fetch loop.',
    fix: 'Wrap the object in useMemo, or list the individual primitive values as dependencies.',
  },
  {
    group: 'flex',
    topic_hint: 'CSS flexbox',
    mistake: 'A long file name pushed the sidebar wider than its flex container instead of being truncated.',
    fix: 'Give the flex child min-width: 0 along with overflow: hidden and text-overflow: ellipsis.',
  },
  {
    group: 'sql',
    topic_hint: 'SQL injection',
    mistake: 'Built a search query by putting the user input directly into the SQL string.',
    fix: 'Use placeholders and pass the input as a parameter: db.query("... WHERE name = $1", [name]).',
  },
  {
    group: 'effect',
    topic_hint: 'React hooks',
    mistake: 'useEffect kept firing on every render because a dependency was a fresh array each time.',
    fix: 'Keep the array reference stable with useMemo before putting it in the dependency list.',
  },
  {
    group: 'docker',
    topic_hint: 'Docker builds',
    mistake: 'Copied the entire repo before installing packages, so every code edit reinstalled all node_modules in the image.',
    fix: 'COPY package*.json first, run npm ci, then COPY the rest so the install layer stays cached.',
  },
  {
    group: 'flex',
    topic_hint: 'CSS layout',
    mistake: 'Flex child would not shrink below its content width and the text overflowed the card.',
    fix: 'Set min-width: 0 on the flex child.',
  },
  {
    group: 'dates',
    topic_hint: 'JavaScript dates',
    mistake: 'new Date("2026-03-01") was read as UTC midnight, so users in New York saw February 28.',
    fix: 'Split the string and call new Date(year, month - 1, day) to get local midnight.',
  },
  {
    group: 'effect',
    topic_hint: 'React useEffect',
    mistake: 'Left a setInterval running after the component unmounted because the effect had no cleanup.',
    fix: 'Return a cleanup function from useEffect that calls clearInterval.',
  },
  {
    group: 'sql',
    topic_hint: 'Database queries',
    mistake: 'Used a template literal to insert the order id into a SQL query, leaving it open to injection.',
    fix: 'Pass the id as a query parameter with a placeholder, never through string interpolation.',
  },
  {
    group: 'git',
    topic_hint: 'Git secrets',
    mistake: 'Ran git add . and committed the .env file with the Stripe key in it.',
    fix: 'List .env in .gitignore, stage files by name, and rotate any key that was pushed.',
  },
];
