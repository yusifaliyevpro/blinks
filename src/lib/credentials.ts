// Shared by the unlock form and deriveVault, so no code path can derive a key
// from credentials the policy rejects.

export const MIN_USERNAME = 8;
export const MAX_USERNAME = 254;
export const MIN_PASSWORD = 20;
export const MIN_DISTINCT_CHARS = 8;

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// Counts what the user sees as characters, so an emoji is one, not two or more.
export function graphemes(value: string): string[] {
  return Array.from(segmenter.segment(value), (s) => s.segment);
}

// Flat and permanent (trim, NFKC, lowercase): changing this mapping later makes
// every existing vault unreachable.
export function normalizeUsername(username: string): string {
  return username.trim().normalize("NFKC").toLowerCase();
}

export function usernameProblem(normalized: string): string | null {
  const length = graphemes(normalized).length;
  if (length < MIN_USERNAME) return `Username must be at least ${MIN_USERNAME} characters.`;
  if (length > MAX_USERNAME) return `Username must be at most ${MAX_USERNAME} characters.`;
  return null;
}

export function passwordProblem(password: string): string | null {
  const chars = graphemes(password);
  if (chars.length < MIN_PASSWORD) return `Password must be at least ${MIN_PASSWORD} characters.`;
  if (new Set(chars).size < MIN_DISTINCT_CHARS) {
    return `Password must use at least ${MIN_DISTINCT_CHARS} different characters.`;
  }
  return null;
}
