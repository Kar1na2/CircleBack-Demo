import { locateQuote } from "@/lib/signals/quotes";

/**
 * Where an evidence quote sits in its segment's text, for the transcript highlight. Quotes are stored as
 * exact source spans, so indexOf finds them; `locateQuote` covers case, whitespace and curly-quote
 * differences the same way the server's validator does. Null when the quote isn't in the text.
 */
export function quoteSpan(text: string, quote: string): { start: number; end: number } | null {
  if (!quote) return null;
  const at = text.indexOf(quote);
  if (at >= 0) return { start: at, end: at + quote.length };
  const found = locateQuote(text, quote);
  return found ? { start: found.start, end: found.end } : null;
}
