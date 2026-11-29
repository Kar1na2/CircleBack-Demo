import type { CommitmentSignal, QuestionSignal, Signal } from "@/lib/signals/schema";
import { dealBlocker, type SectionContext } from "./membership";
import { findAttendee, firstName } from "./meeting";
import { pairQuestionsWithCommitments } from "./pairing";
import type { CrmUpdateItem, EvidenceRef, InternalViewer, MeetingData } from "./types";
import { evidenceRefs } from "./visibility";

/**
 * The salesperson's proposed CRM (mock) update (CLAUDE.md "Proposed actions"). Deterministic, from the
 * signals only:
 * - next step: the earliest-due own commitment (undated ones after dated ones, then by time)
 * - blockers: the same clauses as the "Deal blockers" section
 * - tasks: one per own commitment and per deferred question to the viewer; a paired question and
 *   commitment are one task
 * Approving it and the follow-up email draft come later; this is the proposal only.
 */
export function proposeCrmUpdate(meeting: MeetingData, viewer: InternalViewer): CrmUpdateItem | null {
  const ctx: SectionContext = { meeting, viewer };
  const firstAt = (s: Signal): EvidenceRef => evidenceRefs([s.evidence[0]], meeting)[0];
  const byTime = (a: Signal, b: Signal) => firstAt(a).timestamp - firstAt(b).timestamp || a.id.localeCompare(b.id);

  const own = meeting.signals
    .filter((s): s is CommitmentSignal => s.type === "commitment" && s.owner === viewer.id)
    .sort(byTime);
  const deferred = meeting.signals
    .filter((s): s is QuestionSignal => s.type === "question" && s.directedTo === viewer.id && s.status === "deferred")
    .sort(byTime);

  const [next] = [...own].sort((a, b) => (a.due ?? "9999-12-31").localeCompare(b.due ?? "9999-12-31") || byTime(a, b));
  const nextStep = next
    ? { text: next.action, due: next.due, signalId: next.id, evidence: evidenceRefs(next.evidence, meeting) }
    : null;

  const blockers = meeting.signals
    .filter((s) => dealBlocker(s, ctx))
    .sort(byTime)
    .map((s) => ({ text: s.summary, signalId: s.id, evidence: evidenceRefs(s.evidence, meeting) }));

  const pairs = pairQuestionsWithCommitments(meeting.signals);
  const questionFor = new Map<string, string>();
  for (const [q, c] of pairs) questionFor.set(c, q);
  const pairedQuestionIds = new Set(own.map((c) => questionFor.get(c.id)).filter((q): q is string => !!q));

  const tasks = [
    ...own.map((c) => {
      const qid = questionFor.get(c.id);
      return {
        at: firstAt(c),
        task: {
          text: c.action,
          due: c.due,
          signalIds: qid && deferred.some((q) => q.id === qid) ? [c.id, qid] : [c.id],
          evidence: evidenceRefs(c.evidence, meeting),
        },
      };
    }),
    ...deferred
      .filter((q) => !pairedQuestionIds.has(q.id))
      .map((q) => ({
        at: firstAt(q),
        task: {
          text: `Get back to ${firstName(findAttendee(meeting, q.askedBy))}: "${q.evidence[0].quote}"`,
          due: null,
          signalIds: [q.id],
          evidence: evidenceRefs(q.evidence, meeting),
        },
      })),
  ]
    .sort((a, b) => a.at.timestamp - b.at.timestamp || a.at.segment - b.at.segment)
    .map((t) => t.task);

  if (!nextStep && blockers.length === 0 && tasks.length === 0) return null;
  return { type: "crm_update", destination: "CRM (mock)", nextStep, blockers, tasks };
}
