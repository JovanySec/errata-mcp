// Plain-code text search: tokenizer plus BM25 over single entries. No LLM, no network.

// Ordinary English words, plus words nearly every bug report contains ("forgot",
// "error", "fix"). Neither says anything about the topic.
const STOPWORDS = new Set(
  `a about above across after again all almost already also always am an and another any anything are as at
  away back be because been before being below best better between both but by came can cannot come could
  did do does doing don done down during each either else even ever every everything few first for from full
  get gets getting give go goes going gone good got had has have having he her here him his how i if in
  inside into is isn it its itself just keep kept know last later least less let like ll long look lot made
  make makes making many may me might more most much must my need needed needs never new next no non not
  nothing now of off often old on once one only onto or other our out over own part per place put quite
  rather re really right s same say see seen set she should since so some someone something still such t
  take than that the their them then there these they thing things this those though three through time to
  together too took toward try two under until up upon us use used uses using ve very via want was way we
  well went were what when where whether which while who whole whose why will with within without won would
  yet you your
  add added adding ai app avoid break breaks broke broken bug cause caused causes change changed code
  correct correctly create created ensure error errors expected fail failed fails file files fix fixed
  forget forgetting forgot forgotten happen happened implement incorrect incorrectly instead issue issues
  miss missed missing mistake mistakenly problem project properly remember remove removed replace result
  run running runs show shows start task thought tried update updated work worked working write writing
  wrong wrongly wrote`.split(/\s+/),
);

const K1 = 1.2;
const B = 0.5;
// Rarity is smoothed as if this many other topics existed. Without it, scores in a
// library of one or two files would mean something different from scores in a big one.
const BACKGROUND_TOPICS = 20;

function stem(word) {
  if (word.length < 4 || /\d/.test(word)) return word;
  let w = word;
  if (w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (/(ss|sh|ch|x|z)es$/.test(w)) w = w.slice(0, -2);
  else if (/[^su]s$/.test(w)) w = w.slice(0, -1);
  const base = w.replace(/(ing|ed)$/, '');
  if (base !== w && base.length >= 3 && /[aeiouy]/.test(base)) {
    w = base.replace(/([^aeiouls])\1$/, '$1');
  }
  return w.length > 3 ? w.replace(/e$/, '') : w;
}

/** Lowercased words with stopwords removed, not stemmed. `useEffect` gives `useeffect` and `effect`. */
export function words(text) {
  const found = [];
  for (const raw of text.match(/[\p{L}\p{N}]+/gu) ?? []) {
    const parts = raw.split(/(?<=[\p{Ll}\p{N}])(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/u);
    for (const part of parts.length > 1 ? [raw, ...parts] : parts) {
      const word = part.toLowerCase();
      if (word.length > 1 && !STOPWORDS.has(word) && !/^\d+$/.test(word)) found.push(word);
    }
  }
  return found;
}

export const tokenize = (text) => words(text).map(stem);

function countTerms(...weightedTexts) {
  const counts = new Map();
  for (const [text, weight] of weightedTexts) {
    for (const term of tokenize(text)) counts.set(term, (counts.get(term) ?? 0) + weight);
  }
  return counts;
}

/**
 * Scores every topic against a query, best first. A topic scores as well as its single
 * best entry, so a 30-entry file neither drowns a good match nor attracts everything.
 *
 * topics: [{ title, entries: [text] }], with at least one entry each
 * queryParts: [[text, weight]]
 * Returns [{ topic, strength, coverage, entryScores }], two readings of the same BM25 score:
 *   coverage: share of the most this query could reach, 0 to 1. "Is this the same subject?"
 *   strength: in units of one rare word found once, whatever the library size, so extra
 *             words in a long query cost nothing. "Is anything in here relevant?"
 */
export function rank(topics, queryParts) {
  const query = new Map();
  for (const [text, weight] of queryParts) {
    for (const term of new Set(tokenize(text))) query.set(term, Math.max(query.get(term) ?? 0, weight));
  }

  const docs = topics.map((topic) => {
    return topic.entries.map((entry) => countTerms([topic.title, 2], [entry, 1]));
  });
  const length = (doc) => [...doc.values()].reduce((sum, n) => sum + n, 0);
  const all = docs.flat();
  const averageLength = all.reduce((sum, doc) => sum + length(doc), 0) / all.length || 1;

  const rarity = (n) => Math.log(1 + (topics.length + BACKGROUND_TOPICS - n + 0.5) / (n + 0.5));
  const idf = new Map();
  for (const term of query.keys()) {
    idf.set(term, rarity(docs.filter((passages) => passages.some((doc) => doc.has(term))).length));
  }
  let best = 0;
  for (const [term, weight] of query) best += weight * idf.get(term) * (K1 + 1);

  const scoreDoc = (doc) => {
    const norm = K1 * (1 - B + (B * length(doc)) / averageLength);
    let score = 0;
    for (const [term, weight] of query) {
      const tf = doc.get(term);
      if (tf) score += (weight * idf.get(term) * tf * (K1 + 1)) / (tf + norm);
    }
    return score;
  };

  return topics
    .map((topic, i) => {
      const entryScores = docs[i].map(scoreDoc);
      const score = Math.max(...entryScores);
      return { topic, strength: score / rarity(1), coverage: best ? score / best : 0, entryScores };
    })
    .sort((a, b) => b.strength - a.strength);
}
