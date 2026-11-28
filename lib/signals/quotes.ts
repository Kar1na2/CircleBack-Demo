/**
 * Quote matching for evidence. A quote counts if, after normalizing case, whitespace and curly quotes,
 * it is a substring of its segment. Pure module (no IO), safe to import anywhere.
 */

const QUOTE_FOLDS: Readonly<Record<string, string>> = {
  "‘": "'",
  "’": "'",
  "‚": "'",
  "‛": "'",
  "′": "'",
  "“": '"',
  "”": '"',
  "„": '"',
  "‟": '"',
  "″": '"',
};

interface Normalized {
  text: string;
  /** For each char of `text`, the index of the source char it came from. */
  sourceIndex: number[];
}

function normalizeWithMap(input: string): Normalized {
  let text = "";
  const sourceIndex: number[] = [];
  let pendingSpace = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      pendingSpace = text.length > 0;
      continue;
    }
    if (pendingSpace) {
      text += " ";
      sourceIndex.push(i - 1);
      pendingSpace = false;
    }
    const folded = (QUOTE_FOLDS[ch] ?? ch).toLowerCase();
    for (const out of folded) {
      text += out;
      sourceIndex.push(i);
    }
  }
  return { text, sourceIndex };
}

/** Lowercase, curly quotes → straight, whitespace runs → one space, trimmed. */
export function normalizeForMatch(input: string): string {
  return normalizeWithMap(input).text;
}

/**
 * Finds `quote` in `segmentText` under normalization. Returns the exact original span (so the UI can
 * highlight it with a plain indexOf), or null when the quote isn't in the segment.
 */
export function locateQuote(
  segmentText: string,
  quote: string,
): { start: number; end: number; text: string } | null {
  const needle = normalizeForMatch(quote);
  if (!needle) return null;
  const hay = normalizeWithMap(segmentText);
  const at = hay.text.indexOf(needle);
  if (at < 0) return null;
  const start = hay.sourceIndex[at];
  const end = hay.sourceIndex[at + needle.length - 1] + 1;
  return { start, end, text: segmentText.slice(start, end) };
}

/** A quote must be at least this many words, unless it is the whole segment. */
export const MIN_QUOTE_WORDS = 3;

export function quoteWordCount(quote: string): number {
  return normalizeForMatch(quote).split(" ").filter((w) => /[a-z0-9]/.test(w)).length;
}
