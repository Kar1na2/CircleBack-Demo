import type { CommitmentSignal, QuestionSignal, Signal } from "@/lib/signals/schema";

/**
 * "Let me check and get back to you" produces two stored signals: a deferred question and a commitment by
 * the person it was directed to. They stay two signals. Only the projection pairs them: within one section,
 * the pair renders as the commitment with the question attached as context.
 *
 * Rule: the commitment's owner is the question's `directedTo`, and some segment of the question's evidence is
 * within ±PAIR_MAX_SEGMENT_GAP of some segment of the commitment's evidence. The rule doesn't look at the
 * question's status. Matching is one-to-one, closest gap first.
 */
export const PAIR_MAX_SEGMENT_GAP = 2;

function segmentGap(q: QuestionSignal, c: CommitmentSignal): number {
  let best = Number.POSITIVE_INFINITY;
  for (const a of q.evidence) for (const b of c.evidence) best = Math.min(best, Math.abs(a.segment - b.segment));
  return best;
}

/** question id → commitment id, for every pair in the meeting. */
export function pairQuestionsWithCommitments(signals: readonly Signal[]): Map<string, string> {
  const questions = signals.filter((s): s is QuestionSignal => s.type === "question" && s.directedTo !== null);
  const commitments = signals.filter((s): s is CommitmentSignal => s.type === "commitment");

  const candidates: { q: QuestionSignal; c: CommitmentSignal; gap: number }[] = [];
  for (const q of questions) {
    for (const c of commitments) {
      if (c.owner !== q.directedTo) continue;
      const gap = segmentGap(q, c);
      if (gap <= PAIR_MAX_SEGMENT_GAP) candidates.push({ q, c, gap });
    }
  }
  candidates.sort(
    (x, y) =>
      x.gap - y.gap ||
      x.q.evidence[0].segment - y.q.evidence[0].segment ||
      x.c.evidence[0].segment - y.c.evidence[0].segment ||
      x.q.id.localeCompare(y.q.id) ||
      x.c.id.localeCompare(y.c.id),
  );

  const pairs = new Map<string, string>();
  const taken = new Set<string>();
  for (const { q, c } of candidates) {
    if (pairs.has(q.id) || taken.has(c.id)) continue;
    pairs.set(q.id, c.id);
    taken.add(c.id);
  }
  return pairs;
}
