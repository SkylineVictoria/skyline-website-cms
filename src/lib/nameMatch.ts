// Name matching shared by the application wizard (a visa or academic document against the passport) and the induction (the OSHC
// member against the student): the words of a name, without accents, capitals or punctuation, in any order.

/** The words of a name: accents removed, lower case, letters only. */
export function nameTokens(name: string): string[] {
  return name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter(Boolean);
}

/**
 * Whether two printed names are the same person's: the same words in any order. `allowMissingMiddle`: one name may leave out
 * middle names (a card printing "ASHA TESTPERSON" for Asha Rani Testperson), as long as both still share the first and last word.
 * Unknown (either name has no words) counts as a match: there is nothing to compare.
 */
export function sameName(a: string, b: string, options: { allowMissingMiddle?: boolean } = {}): boolean {
  const x = nameTokens(a), y = nameTokens(b);
  if (!x.length || !y.length) return true;
  if (x.length === y.length && x.every((token) => y.includes(token))) return true;
  if (!options.allowMissingMiddle) return false;
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return short.length >= 2 && short.every((token) => long.includes(token)) && long.includes(short[0]) && long.includes(short[short.length - 1]);
}
