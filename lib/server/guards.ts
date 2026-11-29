import "server-only";

/**
 * Text guards applied by the validation pipeline (CLAUDE.md "Validation pipeline", steps 4–5).
 * Matching is case-insensitive and on word boundaries, so "benefit" never matches "fit".
 */

/** Evaluative terms banned from interview signals (CLAUDE.md, step 4). */
export const BANNED_EVALUATIVE_TERMS = [
  "strong",
  "weak",
  "confident",
  "nervous",
  "hesitant",
  "unsure",
  "impressive",
  "excellent",
  "poor",
  "fit",
  "score",
  "rating",
  "recommend",
  "hire",
  "red flag",
] as const;

/**
 * Each banned term with the inflections that carry the same judgment
 * ("confidence", "strongly", "recommended", "hired", "red flags").
 */
const BANNED_PATTERNS: Readonly<Record<(typeof BANNED_EVALUATIVE_TERMS)[number], string>> = {
  strong: "strong(?:ly|er|est)?",
  weak: "weak(?:ly|er|est|ness|nesses)?",
  confident: "confiden(?:t|tly|ce)",
  nervous: "nervous(?:ly|ness)?",
  hesitant: "hesita(?:nt|ntly|nce|ncy|te|ted|tes|ting|tion|tions)",
  unsure: "unsure",
  impressive: "impress(?:ive|ively|ed)",
  excellent: "excellen(?:t|tly|ce)",
  poor: "poor(?:ly)?",
  fit: "fit(?:s)?",
  score: "scor(?:e|es|ed|ing)",
  rating: "rat(?:ing|ings|ed)",
  recommend: "recommend(?:s|ed|ing|ation|ations)?",
  hire: "hir(?:e|es|ed|ing)",
  "red flag": "red[\\s-]+flags?",
};

const BANNED_REGEXES = BANNED_EVALUATIVE_TERMS.map(
  (term) => [term, new RegExp(`\\b${BANNED_PATTERNS[term]}\\b`, "i")] as const,
);

/** The banned evaluative terms found in `text` (empty when clean). */
export function findBannedTerms(text: string): string[] {
  return BANNED_REGEXES.filter(([, re]) => re.test(text)).map(([term]) => term);
}

/** Likelihood and condition words a commitment `action` must not contain (CLAUDE.md, step 5). */
export const ACTION_FORBIDDEN_WORDS = ["maybe", "probably", "might", "depends", "if", "tentative"] as const;

const ACTION_PATTERNS: Readonly<Record<(typeof ACTION_FORBIDDEN_WORDS)[number], string>> = {
  maybe: "maybe",
  probably: "probabl(?:e|y)",
  might: "might",
  depends: "depend(?:s|ing)?",
  if: "if",
  tentative: "tentative(?:ly)?",
};

const ACTION_REGEXES = ACTION_FORBIDDEN_WORDS.map(
  (w) => [w, new RegExp(`\\b${ACTION_PATTERNS[w]}\\b`, "i")] as const,
);

export function findForbiddenActionWords(action: string): string[] {
  return ACTION_REGEXES.filter(([, re]) => re.test(action)).map(([w]) => w);
}

/**
 * Words naming internal-only labels. An email draft goes to an external attendee, so none of these may appear in
 * it (the same words the external-view leak tests look for).
 */
export const INTERNAL_LABEL_WORDS = ["strength", "condition", "conditional", "tentative", "rubric", "competition", "competitor"] as const;
const INTERNAL_LABEL_REGEXES = INTERNAL_LABEL_WORDS.map((w) => [w, new RegExp(`\\b${w}s?\\b`, "i")] as const);

export function findInternalLabelWords(text: string): string[] {
  return INTERNAL_LABEL_REGEXES.filter(([, re]) => re.test(text)).map(([w]) => w);
}

/**
 * Relative time words a draft must not use: it may be read on another day than the meeting, so it names the
 * meeting by weekday or date instead.
 */
export const RELATIVE_TIME_WORDS = [
  "today",
  "tonight",
  "yesterday",
  "tomorrow",
  "this morning",
  "this afternoon",
  "this evening",
  "earlier",
  "later today",
] as const;
const RELATIVE_TIME_REGEXES = RELATIVE_TIME_WORDS.map((w) => [w, new RegExp(`\\b${w.replace(" ", "\\s+")}\\b`, "i")] as const);

export function findRelativeTimeWords(text: string): string[] {
  return RELATIVE_TIME_REGEXES.filter(([, re]) => re.test(text)).map(([w]) => w);
}
