import "server-only";
import { createHash } from "node:crypto";
import { normalizePersonName, resolveSpeaker } from "@/lib/meetings/speakers";
import { locateQuote, MIN_QUOTE_WORDS, normalizeForMatch, quoteWordCount } from "@/lib/signals/quotes";
import {
  signalDraftSchema,
  signalTypeSchema,
  type Evidence,
  type RejectedSignal,
  type RejectionStage,
  type Signal,
  type SignalDraft,
  type SignalType,
} from "@/lib/signals/schema";
import { findBannedTerms, findForbiddenActionWords } from "@/lib/server/guards";
import type { ExtractionInput } from "./input";

/**
 * The validation pipeline (CLAUDE.md): runs after the LLM, before storing. Each candidate goes through
 * 1. Zod parse · 2. verbatim quotes · 3. attendee/rubric references · 4. interview guards ·
 * 5. commitment action words · 6. dedupe. The first failing step sends it to `rejected` with a reason.
 */

export interface ValidationResult {
  signals: Signal[];
  rejected: RejectedSignal[];
}

class Rejection extends Error {
  constructor(
    readonly stage: RejectionStage,
    message: string,
  ) {
    super(message);
  }
}

type JsonValue = RejectedSignal["candidate"];

function toJson(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as JsonValue;
}

export function validateCandidates(input: ExtractionInput, candidates: readonly unknown[]): ValidationResult {
  const signals: Signal[] = [];
  const rejected: RejectedSignal[] = [];

  for (const candidate of candidates) {
    const type = guessType(candidate);
    try {
      let draft = parseDraft(candidate); // 1
      draft = verifyQuotes(draft, input); // 2
      draft = resolveReferences(draft, input); // 3
      if (input.kind === "interview") checkInterviewGuards(draft, input); // 4
      checkAction(draft); // 5
      const dup = signals.find((s) => isNearDuplicate(s, draft)); // 6
      if (dup) throw new Rejection("duplicate", `near-duplicate of ${dup.id}`);
      // Two kept signals can share an id key (one person, two different commitments in one line): number them.
      const occurrence = 1 + signals.filter((s) => signalIdKey(s) === signalIdKey(draft)).length;
      signals.push({ ...draft, id: signalId(draft, occurrence) });
    } catch (err) {
      if (!(err instanceof Rejection)) throw err;
      rejected.push({ type, stage: err.stage, reason: err.message, candidate: toJson(candidate) });
    }
  }

  return { signals, rejected };
}

function guessType(candidate: unknown): SignalType {
  const raw = typeof candidate === "object" && candidate !== null && "type" in candidate ? candidate.type : null;
  const parsed = signalTypeSchema.safeParse(raw);
  return parsed.success ? parsed.data : "commitment";
}

// 1. Zod ---------------------------------------------------------------------------------------------

function parseDraft(candidate: unknown): SignalDraft {
  const parsed = signalDraftSchema.safeParse(candidate);
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues
    .slice(0, 3)
    .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
    .join("; ");
  throw new Rejection("schema", issues);
}

// 2. Quotes ------------------------------------------------------------------------------------------

function verifyEvidence(list: readonly Evidence[], input: ExtractionInput, field: string): Evidence[] {
  return list.map((e, i) => {
    const segment = input.segments.find((s) => s.idx === e.segment);
    if (!segment) throw new Rejection("quote", `${field}[${i}]: segment ${e.segment} does not exist`);
    const found = locateQuote(segment.text, e.quote);
    if (!found) throw new Rejection("quote", `${field}[${i}]: quote is not verbatim in segment ${e.segment}`);
    const wholeLine = normalizeForMatch(found.text) === normalizeForMatch(segment.text);
    if (!wholeLine && quoteWordCount(found.text) < MIN_QUOTE_WORDS) {
      throw new Rejection("quote", `${field}[${i}]: quote is under ${MIN_QUOTE_WORDS} words and not the whole line`);
    }
    // Store the exact source span, so the UI can highlight it without fuzzy matching.
    return { segment: e.segment, quote: found.text };
  });
}

function verifyQuotes(draft: SignalDraft, input: ExtractionInput): SignalDraft {
  const evidence = verifyEvidence(draft.evidence, input, "evidence");
  switch (draft.type) {
    case "question":
      return { ...draft, evidence, answerEvidence: verifyEvidence(draft.answerEvidence, input, "answerEvidence") };
    case "concern":
      return {
        ...draft,
        evidence,
        resolutionEvidence: verifyEvidence(draft.resolutionEvidence, input, "resolutionEvidence"),
      };
    default:
      return { ...draft, evidence };
  }
}

// 3. References --------------------------------------------------------------------------------------

/** Accepts an attendee id, a name or an email; returns the canonical attendee id. */
export function resolveAttendeeRef(ref: string, input: ExtractionInput): string | null {
  const trimmed = ref.trim();
  const byId = input.attendees.find((a) => a.id === trimmed);
  if (byId) return byId.id;
  const slug = normalizePersonName(trimmed).replace(/ /g, "-");
  const bySlug = input.attendees.find((a) => a.id === slug);
  if (bySlug) return bySlug.id;
  return resolveSpeaker(trimmed, input.attendees);
}

function resolveReferences(draft: SignalDraft, input: ExtractionInput): SignalDraft {
  const one = (field: string, ref: string): string => {
    const id = resolveAttendeeRef(ref, input);
    if (!id) throw new Rejection("reference", `${field} "${ref}" is not an attendee of this meeting`);
    return id;
  };
  const maybe = (field: string, ref: string | null) => (ref === null ? null : one(field, ref));

  switch (draft.type) {
    case "commitment":
      return { ...draft, owner: one("owner", draft.owner), beneficiary: maybe("beneficiary", draft.beneficiary) };
    case "decision": {
      const decidedBy = [...new Set(draft.decidedBy.map((r) => one("decidedBy", r)))];
      return { ...draft, decidedBy };
    }
    case "question":
      return { ...draft, askedBy: one("askedBy", draft.askedBy), directedTo: maybe("directedTo", draft.directedTo) };
    case "concern":
      return { ...draft, raisedBy: one("raisedBy", draft.raisedBy) };
    case "coverage": {
      if (input.kind !== "interview") throw new Rejection("reference", "coverage is only for interview meetings");
      if (!input.rubric.some((r) => r.key === draft.rubricKey)) {
        throw new Rejection("reference", `rubricKey "${draft.rubricKey}" is not in this meeting's rubric`);
      }
      return draft;
    }
  }
}

// 4. Interview guards --------------------------------------------------------------------------------

/** All text the model wrote itself (quotes are checked separately). */
function generatedText(draft: SignalDraft): string[] {
  switch (draft.type) {
    case "commitment":
      return [draft.summary, draft.action, draft.condition ?? ""];
    case "decision":
      return [draft.summary, draft.condition ?? ""];
    default:
      return [draft.summary];
  }
}

function checkInterviewGuards(draft: SignalDraft, input: ExtractionInput): void {
  const sideOf = (id: string) => input.attendees.find((a) => a.id === id)?.side;
  if (draft.type === "concern" && sideOf(draft.raisedBy) === "internal") {
    throw new Rejection("interview", "concerns raised by internal attendees are not recorded in interviews");
  }

  const banned = new Set(generatedText(draft).flatMap(findBannedTerms));
  // Quotes are the speakers' own words. A candidate's words are kept as said; an interviewer's quoted
  // remark is checked too, so an evaluative comment can never surface as evidence.
  const allQuotes =
    draft.type === "question"
      ? [...draft.evidence, ...draft.answerEvidence]
      : draft.type === "concern"
        ? [...draft.evidence, ...draft.resolutionEvidence]
        : draft.evidence;
  for (const e of allQuotes) {
    const speakerId = input.segments.find((s) => s.idx === e.segment)?.attendeeId ?? null;
    if (!speakerId || sideOf(speakerId) !== "external") findBannedTerms(e.quote).forEach((t) => banned.add(t));
  }
  if (banned.size) {
    throw new Rejection("interview", `contains banned evaluative term(s): ${[...banned].join(", ")}`);
  }
}

// 5. Commitment action -------------------------------------------------------------------------------

function checkAction(draft: SignalDraft): void {
  if (draft.type !== "commitment") return;
  const words = findForbiddenActionWords(draft.action);
  if (words.length) throw new Rejection("action", `action contains ${words.map((w) => `"${w}"`).join(", ")}`);
}

// 6. Ids and dedupe ----------------------------------------------------------------------------------

function normalizeSummary(summary: string): string {
  return normalizeForMatch(summary)
    .replace(/[^a-z0-9 ]+/g, "")
    .replace(/ +/g, " ")
    .trim();
}

/** The person (or, for coverage, the rubric key) a signal's id is anchored to. */
export function primaryPerson(s: SignalDraft): string {
  switch (s.type) {
    case "commitment":
      return s.owner;
    case "question":
      return s.askedBy;
    case "concern":
      return s.raisedBy;
    case "decision":
      return s.decidedBy[0];
    case "coverage":
      return s.rubricKey;
  }
}

/**
 * What an id is derived from: type, the sorted (unique) segment indexes of the main evidence, and the primary
 * person. Never the wording, so rewording a summary or action keeps the id.
 */
export function signalIdKey(draft: SignalDraft): string {
  const segments = [...new Set(draft.evidence.map((e) => e.segment))].sort((a, b) => a - b);
  return `${draft.type}|${segments.join(",")}|${primaryPerson(draft)}`;
}

/** Stable id. `occurrence` > 1 only when an earlier kept signal has the same key (numbered in candidate order). */
export function signalId(draft: SignalDraft, occurrence = 1): string {
  const key = occurrence > 1 ? `${signalIdKey(draft)}|#${occurrence}` : signalIdKey(draft);
  return `sig_${createHash("sha256").update(key).digest("hex").slice(0, 12)}`;
}

/** Who the signal is about, per type; two signals about different people are never duplicates. */
function subjectKey(s: SignalDraft): string {
  switch (s.type) {
    case "commitment":
      return s.owner;
    case "decision":
      return [...s.decidedBy].sort().join(",");
    case "question":
      return s.askedBy;
    case "concern":
      return s.raisedBy;
    case "coverage":
      return s.rubricKey;
  }
}

function tokenSet(text: string): Set<string> {
  return new Set(normalizeSummary(text).split(" ").filter(Boolean));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  const union = a.size + b.size - shared;
  return union === 0 ? 1 : shared / union;
}

/**
 * A concern that cites the same first line as a decision or question by the same person restates that
 * item ("I want the full-beta numbers before we commit Q1 headcount" is the conditional decision, not
 * also a concern), so it is a duplicate of it.
 */
function concernRestates(concern: SignalDraft, other: SignalDraft): boolean {
  if (concern.type !== "concern") return false;
  if (concern.evidence[0].segment !== other.evidence[0].segment) return false;
  if (other.type === "decision") return other.decidedBy.includes(concern.raisedBy);
  if (other.type === "question") return other.askedBy === concern.raisedBy;
  return false;
}

/**
 * Near-identical: same type and same subject, plus either summaries sharing at least 80% of their words
 * or the same first evidence segment. A segment holds at most one decision, question or concern, but a
 * speaker can make two commitments in one line, so commitments there must also have similar actions.
 * Coverage is one item per rubric key. Across types, only a concern restating the same person's decision
 * or question from the same line counts.
 */
export function isNearDuplicate(a: SignalDraft, b: SignalDraft): boolean {
  if (a.type !== b.type) return concernRestates(a, b) || concernRestates(b, a);
  if (subjectKey(a) !== subjectKey(b)) return false;
  if (a.type === "coverage") return true;
  if (jaccard(tokenSet(a.summary), tokenSet(b.summary)) >= 0.8) return true;
  if (a.evidence[0].segment !== b.evidence[0].segment) return false;
  if (a.type === "commitment" && b.type === "commitment") {
    return jaccard(tokenSet(a.action), tokenSet(b.action)) >= 0.5;
  }
  return true;
}
