import names from './first-names.json';

/*
  Offline first-name -> gender lookup, used by /api/gender when Claude isn't
  available (no ANTHROPIC_API_KEY on the deployment, or the call failed).

  first-names.json is built from the gender-guesser name dictionary (~36k
  names): names labelled female/mostly_female go in "f", male/mostly_male in
  "m", and names that appear in both are dropped as ambiguous.
*/
const F = new Set<string>((names as { f: string[] }).f);
const M = new Set<string>((names as { m: string[] }).m);

const letters = (s: string) =>
  s.normalize('NFKD').toLowerCase().replace(/[^a-z]/g, '');

function lookup(token: string): 'male' | 'female' | null {
  if (F.has(token)) return 'female';
  if (M.has(token)) return 'male';
  return null;
}

export function genderFromNames(firstName: string, username: string): 'male' | 'female' | 'unknown' {
  // 1. The display first name, as given.
  const first = letters(firstName.split(/\s+/)[0] ?? '');
  if (first.length >= 2) {
    const g = lookup(first);
    if (g) return g;
  }
  // 2. Each piece of the username split on dots, underscores and digits: "mia.fit" -> mia.
  for (const part of username.toLowerCase().split(/[^a-z]+/)) {
    if (part.length >= 3) {
      const g = lookup(part);
      if (g) return g;
    }
  }
  // 3. The longest known name the username starts with: "jessicalifts" -> jessica.
  const u = letters(username);
  for (let len = Math.min(12, u.length); len >= 5; len--) {
    const g = lookup(u.slice(0, len));
    if (g) return g;
  }
  return 'unknown';
}
