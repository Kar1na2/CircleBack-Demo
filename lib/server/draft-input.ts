import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { ExternalItem, ExternalView } from "@/lib/perspectives/types";
import { canonicalJson } from "@/lib/server/extraction/input";
import { findBannedTerms, findInternalLabelWords, findRelativeTimeWords } from "@/lib/server/guards";
import { PROMPT_VERSION as DRAFT_PROMPT_VERSION, renderDraftFacts, type DraftFacts } from "@/lib/server/prompts/draft";

/**
 * The pure half of the email drafts: the facts the model sees (rendered from the recipient's `ExternalView`, the
 * ONLY content input), the cache hash, the record schema and the checks. No database, no SDK, no secrets, so the
 * static fixture source can verify committed drafts with the same code. `drafts.ts` adds the cache and the LLM call.
 */

export { DRAFT_PROMPT_VERSION };

/** A draft that can't be made or failed its checks. Reported, never replaced by a fallback. */
export class DraftError extends Error {}

export const draftRecordSchema = z
  .object({
    meetingId: z.string().min(1),
    recipientId: z.string().min(1),
    senderId: z.string().min(1),
    inputHash: z.string().regex(/^[0-9a-f]{64}$/),
    promptVersion: z.string().min(1),
    model: z.string().min(1),
    servedModel: z.string().nullable(),
    subject: z.string().min(1),
    body: z.string().min(1),
    usage: z.object({ inputTokens: z.number(), outputTokens: z.number() }).strict().nullable(),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .strict();
export type DraftRecord = z.infer<typeof draftRecordSchema>;
export type DraftSource = "db" | "fixture" | "llm";


// ── The facts the model sees ────────────────────────────────────────────────────────────────────

const LONG_DATE = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
/** No year: drafts name the meeting "Tuesday, November 17". */
const MEETING_DATE = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  weekday: "long",
  month: "long",
  day: "numeric",
});

/** Renders the recipient's view as facts. Throws if the sender isn't an attendee of that meeting. */
export function draftFactsFor(view: ExternalView, senderId: string): DraftFacts {
  const names = new Map(view.meeting.attendees.map((a) => [a.id, a.name ?? a.id]));
  const sender = names.get(senderId);
  if (!sender || senderId === view.viewer.id) {
    throw new DraftError(`sender ${senderId} is not another attendee of ${view.meeting.id}`);
  }
  const speaker = new Map(view.transcript.map((l) => [l.idx, l.speakerId ? (names.get(l.speakerId) ?? l.speaker) : l.speaker]));
  const said = (e: { segment: number; quote: string }) => `${speaker.get(e.segment) ?? "Someone"}: "${e.quote}"`;
  const who = (id: string | null) => (id ? (names.get(id) ?? id) : null);

  const line = (item: ExternalItem): string => {
    switch (item.type) {
      case "decision":
        return `${item.status}: ${item.summary}`;
      case "commitment": {
        const due = item.due ? `, by ${LONG_DATE.format(new Date(`${item.due}T00:00:00Z`))}` : "";
        const forWhom = item.beneficiary ? ` (for ${who(item.beneficiary)})` : "";
        // The recipient's own commitments are things they mentioned, not orders: "you mentioned you'd …".
        const verb = item.owner === view.viewer.id ? "mentioned" : "will";
        return `${who(item.owner)} ${verb}: ${item.action}${due}${forWhom}`;
      }
      case "question":
      case "concern": {
        const status = item.status === "Answered" ? "answered" : "still open";
        const replies = (item.type === "question" ? item.answerEvidence : item.resolutionEvidence).map(
          (e) => ` Reply from ${said(e)}`,
        );
        const verb = item.type === "question" ? "asked" : "raised";
        return `${speaker.get(item.evidence[0].segment) ?? "Someone"} ${verb}: "${item.evidence[0].quote}" (${status}).${replies.join("")}`;
      }
    }
  };

  return {
    from: sender,
    to: view.viewer.name ?? view.viewer.id,
    meeting: `${view.meeting.name}, ${MEETING_DATE.format(new Date(view.meeting.createdAt))}`,
    sections: view.sections.map((s) => ({ title: s.title, lines: s.items.map(line) })),
  };
}

/** sha256 of the recipient's whole view, the sender, the draft prompt version and the model. */
export function draftInputHash(view: ExternalView, senderId: string, model: string): string {
  return createHash("sha256")
    .update(canonicalJson({ view, senderId, promptVersion: DRAFT_PROMPT_VERSION, model }))
    .digest("hex");
}

// ── Checks on a finished draft ──────────────────────────────────────────────────────────────────

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
/** "may" is left out: as a verb it is too common to check. */
const MONTHS = ["january", "february", "march", "april", "june", "july", "august", "september", "october", "november", "december"];

/** Weekdays, months, digits and currency in the draft that the facts don't contain: claims it can't back. */
export function findUnsupportedClaims(text: string, facts: string): string[] {
  const hay = facts.toLowerCase();
  const tokens = text.toLowerCase().match(/\$|\b\d+(?:[.,]\d+)*\b|\b[a-z]+\b/g) ?? [];
  const checked = tokens.filter((t) => t === "$" || /^\d/.test(t) || WEEKDAYS.includes(t) || MONTHS.includes(t));
  return [...new Set(checked.filter((t) => !hay.includes(t)))];
}

/**
 * Who is writing to whom: the greeting (first line) names the recipient and not the sender, and the sign-off
 * (last line) names the sender. Catches a draft written in the wrong direction.
 */
export function findAddressingProblems(body: string, facts: Pick<DraftFacts, "from" | "to">): string[] {
  const lines = body.split("\n").map((l) => l.trim()).filter(Boolean);
  const has = (line: string | undefined, name: string) => new RegExp(`\\b${name.split(/\s+/)[0]}\\b`, "i").test(line ?? "");
  const problems: string[] = [];
  if (!has(lines[0], facts.to)) problems.push(`the greeting doesn't name the recipient (${facts.to})`);
  if (has(lines[0], facts.from)) problems.push(`the greeting names the sender (${facts.from})`);
  if (!has(lines[lines.length - 1], facts.from)) problems.push(`the sign-off isn't the sender (${facts.from})`);
  return problems;
}

/** Everything wrong with a draft, empty when it may be shown. */
export function draftProblems(draft: { subject: string; body: string }, facts: DraftFacts): string[] {
  const factsText = renderDraftFacts(facts);
  const text = `${draft.subject}\n${draft.body}`;
  return [
    ...findAddressingProblems(draft.body, facts),
    ...findInternalLabelWords(text).map((w) => `internal label word "${w}"`),
    ...findBannedTerms(text).map((w) => `evaluative term "${w}"`),
    ...findRelativeTimeWords(text).map((w) => `relative time word "${w}"`),
    ...findUnsupportedClaims(text, factsText).map((t) => `"${t}" is not in the recipient's view`),
  ];
}
