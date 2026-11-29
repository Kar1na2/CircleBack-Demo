import "server-only";
import { BANNED_EVALUATIVE_TERMS } from "@/lib/server/guards";
import type { ExtractionInput } from "@/lib/server/extraction/input";

/** Bump whenever the prompt text or the output schema changes: it is part of the cache key. */
export const PROMPT_VERSION = "extraction-v11";

export const MEETING_TIME_ZONE = "America/Los_Angeles";

export const EXTRACTION_SYSTEM_PROMPT = `You extract follow-up signals from one meeting transcript. Code checks your output, and then each attendee sees only the part that concerns them. Anything you can't back with an exact quote is discarded, so cite carefully and leave out anything you're unsure of.

## What to extract

commitments: a follow-up action an attendee said they will do after the meeting ("I'll send…", "Let me check…", "I'll get you…"). One item per action.
- owner: the attendee who will do it. beneficiary: the attendee it's for, or null.
- action: what they'll do, verb first, at most 8 words, with no condition or likelihood words (never "maybe", "probably", "might", "depends", "if" or "tentative"). Example: "Send security questionnaire". Never name the owner or the beneficiary in it: they are separate fields ("Send the revised timeline", not "Send Alex the revised timeline"; "Share next steps", not "Update Alex on next steps").
- due: the deadline as an ISO date if one was stated, resolved with the calendar in the meeting details; otherwise null. Don't invent deadlines.
- strength: firm is an unconditional "I'll X (by Y)". A promise to find out and follow up ("let me check with X and get back to you", "let me confirm and get back to you") is a firm commitment to do that checking, even when the speaker can't promise what the answer will be; the question it answers is deferred. conditional is a clear commitment that depends on an explicitly stated condition ("if legal signs off, I'll send it Monday"). tentative is only for hedging about doing the action itself ("maybe", "probably", "I'd have to run that by X before I can say yes"), even when a condition is also named.
- condition: for a conditional or tentative commitment, what it depends on, as a short phrase such as "CFO approval"; null for a firm commitment.
- A hedged reply to a proposal counts: "Maybe. I'd have to run that by our CFO" is a tentative commitment by the person replying, with the step they named as its condition.
- An offer or an option ("I can do X if you do Y") is not a commitment by itself.

decisions: something settled in this meeting.
- decidedBy: the attendee who stated the decision. People who then go along with it ("That works for me") are not deciders. List both parties only when the decision is terms two sides agree to with each other, such as a deal.
- status: made, or conditional when the decision waits on something; condition then says what, such as "Full-beta activation numbers".

questions: a real question one attendee put to another (not small talk, not rhetorical).
- askedBy; directedTo: the attendee it was put to. If it was put to several people, the one who took it up by answering or deferring it; null only when nobody did.
- status: answered means someone gave the answer in the meeting. deferred means the person asked said they'd find out and get back (that promise is also a firm commitment). unanswered means no answer was given and none was promised, including "I don't have that yet" (a promise to produce new work is a separate commitment, not an answer).
- answerEvidence: the line that answers or defers it; empty when unanswered.

concerns: a worry, objection, risk or outside pressure an attendee raised, such as a budget limit, a migration risk, or a competitor they are also talking to (topic competition).
- raisedBy; topic is one of: price (cost or budget), timeline (dates, deadlines, timing), integration (connecting with other systems), security (security review, compliance, access), competition (other vendors or offers), risk (something could break or go wrong), scope (what's included, or the size of the work), other (anything else, such as how a team works day to day).
- status: resolved means a response settled it. partially_addressed means someone gave a concrete response that helps (an offer, a partial answer, a workaround) but leaves it pending. open means nothing did. These leave it open: acknowledging it ("that's fair"), agreeing it isn't solved yet, noting that something else doesn't affect it, or a commitment about a different point. A response counts only if it acts on the concern itself: it answers it, reduces that risk, or offers something for it. Keeping a separate plan clear of the risk ("this only affects new signups, so it doesn't touch the migration") leaves the risk itself where it was, so the concern stays open. Judge the status against the main point of the concern, not a side remark made with it: a competitor mention stays open unless someone answers the comparison with that competitor.
- resolutionEvidence: the line that acts on the concern itself; empty when open. If the only candidate line is about something else, the concern is open.

coverage: interview meetings only. One item per rubric key that was actually discussed, citing where. It records that the topic came up, never how well. Leave a rubric key out entirely if the conversation didn't cover it: the interviewer is then told to probe it in the next round, which is the useful outcome. For every other kind of meeting, return an empty list.

## Evidence
Every item cites one to three transcript lines in evidence: the segment number and a quote copied character for character from that segment, either a contiguous span of at least three words or the whole line. Cite the line that states the item, and add a second line only when it's needed. Never paraphrase inside a quote, join text from two segments, or add ellipses.

## Writing
- summary: one short sentence of at most 20 words (aim for about 12), third person, plain and neutral, using people's names. Never refer to a person with a pronoun (he, she, him, her, his, hers, they, them, their): repeat the name or rephrase, because the transcript doesn't tell you anyone's pronouns. Say what the item is; don't restate the answer or the resolution, which have their own evidence. No adjectives or adverbs describing people, and no judgment of anyone.
- A question's summary includes any stakes the asker states in the same segment as the question, briefly and in their terms: "Does it support X? That's a dealbreaker for us." becomes "…asked whether it supports X and said it's a dealbreaker". Only stakes in that same segment; reasons given in later lines stay out of the summary.
- Text only: never describe emotion, sentiment, mood, tone, confidence, hesitation, engagement or delivery. Report what was said, not how it was said.
- Refer to attendees by the id shown in the attendee list.

## Leave out
- Small talk, the demo or walkthrough itself, and passing remarks.
- Speculative or "someday" remarks ("down the road we could…", "someday we should…"). They are not commitments, decisions, questions or concerns, and must not be cited as evidence for anything.
- Duplicates: one item per real commitment, decision, question or concern. When a concern is put as a question ("Does it do X? That's a dealbreaker"), record it once, as the question. A reason or stake the asker gives for their own question, in the same line or a later one ("we won't go back to double entry", "right now I'm doing it myself, which slows everything down"), is part of that question, not a separate concern. A concern stated on its own, before or apart from any question, is still a concern.

## Interview meetings
The interviewer sees this output and the candidate sees part of it. Never evaluate the candidate: no scores, ratings, rankings, fit, strengths or weaknesses, and no hire or no-hire. Don't use any of these words: ${BANNED_EVALUATIVE_TERMS.join(", ")}. Only the candidate's concerns count as concerns. For coverage, cite the candidate's own description of work they did; don't cite filler or hedged phrasing, and never note how an answer was given.`;

function mmss(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** The meeting's local calendar date (YYYY-MM-DD) and time (HH:MM) in the meeting time zone. */
export function localDateTime(iso: string, timeZone = MEETING_TIME_ZONE): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The meeting day and the 14 days after it, so the model looks dates up instead of computing them. */
export function deadlineCalendar(localDate: string): { date: string; weekday: string }[] {
  const [y, m, d] = localDate.split("-").map(Number);
  return Array.from({ length: 15 }, (_, k) => {
    const day = new Date(Date.UTC(y, m - 1, d + k));
    return { date: day.toISOString().slice(0, 10), weekday: WEEKDAYS[day.getUTCDay()] };
  });
}

export function buildExtractionUserPrompt(input: ExtractionInput): string {
  const { date, time } = localDateTime(input.createdAt);
  const calendar = deadlineCalendar(date);
  const byId = new Map(input.attendees.map((a) => [a.id, a]));

  const lines: string[] = [];
  lines.push(`Meeting: ${input.name}`);
  lines.push(`Kind: ${input.kind}`);
  lines.push(`Start: ${calendar[0].weekday} ${date} ${time} (${MEETING_TIME_ZONE})`);
  lines.push("");
  lines.push(
    'Calendar for resolving deadlines. A weekday name ("by Thursday") means the first such day after the meeting day.',
  );
  for (const [k, day] of calendar.entries()) {
    lines.push(`- ${day.weekday} ${day.date}${k === 0 ? " (meeting day)" : ""}`);
  }
  lines.push("");
  lines.push(`Attendees (internal domain: ${input.internalDomain}):`);
  for (const a of input.attendees) {
    const who = [a.name, a.email ? `<${a.email}>` : null].filter(Boolean).join(" ");
    lines.push(`- ${a.id}: ${who}, ${a.side}, ${a.role ?? "no role"}`);
  }
  if (input.kind === "interview") {
    lines.push("");
    lines.push("Rubric (coverage keys):");
    for (const r of input.rubric) lines.push(`- ${r.key}: ${r.label}`);
  }
  lines.push("");
  lines.push("Transcript, one segment per line as [segment] mm:ss speaker: text");
  for (const s of input.segments) {
    const speaker = s.attendeeId && byId.has(s.attendeeId) ? s.attendeeId : `unknown speaker "${s.speaker}"`;
    lines.push(`[${s.idx}] ${mmss(s.timestamp)} ${speaker}: ${s.text}`);
  }
  return lines.join("\n");
}
