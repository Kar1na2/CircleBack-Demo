import "server-only";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { ExternalItem, ExternalView } from "@/lib/perspectives/types";
import { configuredModel, hasApiKey } from "@/lib/server/extraction/anthropic";
import { canonicalJson } from "@/lib/server/extraction/input";
import { extractionMode } from "@/lib/server/extraction/mode";
import { findBannedTerms, findInternalLabelWords, findRelativeTimeWords } from "@/lib/server/guards";
import {
  DRAFT_SYSTEM_PROMPT,
  PROMPT_VERSION as DRAFT_PROMPT_VERSION,
  buildDraftUserPrompt,
  renderDraftFacts,
  type DraftFacts,
} from "@/lib/server/prompts/draft";

/**
 * Follow-up email drafts (salesperson → customer, interviewer → candidate).
 *
 * The ONLY content input is the recipient's `ExternalView`: the projection that recipient receives. The type
 * signature enforces it (an `InternalView`, a `PerspectiveView` or raw signals don't compile; see
 * tests/drafts-types.test.ts), so a draft cannot contain anything the recipient couldn't already see. The sender
 * is passed as an attendee id that must appear in that view; its name comes from the view too.
 *
 * Only the view's sections are rendered for the model, not its transcript, so every claim in a draft can be
 * checked against the listed facts. Cached like extractions: DB → fixtures/drafts → LLM (only with a key).
 */

export { DRAFT_PROMPT_VERSION };
export const DRAFT_FIXTURE_DIR = path.join(process.cwd(), "fixtures", "drafts");

/** Loaded on first use, so the pure helpers here (facts, hash, checks) import without a database. */
const db = async () => (await import("@/lib/server/db")).prisma;
const SAFE_ID = /^[A-Za-z0-9_-]+$/;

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

const llmDraftSchema = z.object({ subject: z.string(), body: z.string() });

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

// ── Cache: DB → committed fixture → LLM ─────────────────────────────────────────────────────────

function fixturePath(meetingId: string, senderId: string, recipientId: string): string {
  for (const id of [meetingId, senderId, recipientId]) if (!SAFE_ID.test(id)) throw new DraftError(`unsafe id: ${id}`);
  return path.join(DRAFT_FIXTURE_DIR, `${meetingId}--${senderId}--${recipientId}.json`);
}

async function readFixture(file: string): Promise<DraftRecord | null> {
  const text = await readFile(file, "utf8").catch(() => null);
  return text === null ? null : draftRecordSchema.parse(JSON.parse(text));
}

function fromRow(row: {
  meetingId: string;
  recipientId: string;
  senderId: string;
  inputHash: string;
  promptVersion: string;
  model: string;
  servedModel: string | null;
  subject: string;
  body: string;
  usage: unknown;
  createdAt: Date;
}): DraftRecord {
  return draftRecordSchema.parse({
    meetingId: row.meetingId,
    recipientId: row.recipientId,
    senderId: row.senderId,
    inputHash: row.inputHash,
    promptVersion: row.promptVersion,
    model: row.model,
    servedModel: row.servedModel,
    subject: row.subject,
    body: row.body,
    usage: row.usage ?? null,
    createdAt: row.createdAt.toISOString(),
  });
}

export interface DraftResult {
  record: DraftRecord;
  source: DraftSource;
}

/**
 * The cached draft for this exact view, or a new one when `allowLlm` and a key allow it. Null when nothing is
 * cached and no draft can be made. `force` skips the cache. A draft that fails its checks throws `DraftError`.
 */
export async function getEmailDraft(
  view: ExternalView,
  senderId: string,
  options: { allowLlm: boolean; force?: boolean },
): Promise<DraftResult | null> {
  const model = configuredModel();
  const inputHash = draftInputHash(view, senderId, model);
  const file = fixturePath(view.meeting.id, senderId, view.viewer.id);

  if (!options.force) {
    const row = await (await db()).emailDraft.findUnique({ where: { inputHash } });
    if (row) return { record: fromRow(row), source: "db" };
    if (extractionMode() === "cached") {
      const fixture = await readFixture(file);
      if (fixture?.inputHash === inputHash) return { record: fixture, source: "fixture" };
    }
  }
  if (!options.allowLlm || !hasApiKey()) return null;

  const facts = draftFactsFor(view, senderId);
  const { subject, body, servedModel, usage } = await callDraftModel(facts, model);
  const problems = draftProblems({ subject, body }, facts);
  if (problems.length > 0) {
    throw new DraftError(`draft for ${view.viewer.id} failed its checks: ${problems.join("; ")}`);
  }
  const data = {
    meetingId: view.meeting.id,
    recipientId: view.viewer.id,
    senderId,
    inputHash,
    promptVersion: DRAFT_PROMPT_VERSION,
    model,
    servedModel,
    subject,
    body,
    usage,
  };
  const row = await (await db()).emailDraft.upsert({ where: { inputHash }, create: data, update: data });
  return { record: fromRow(row), source: "llm" };
}

/** Writes a draft to fixtures/drafts so cached mode works without a key. */
export async function exportDraftFixture(record: DraftRecord): Promise<string> {
  await mkdir(DRAFT_FIXTURE_DIR, { recursive: true });
  const file = fixturePath(record.meetingId, record.senderId, record.recipientId);
  await writeFile(file, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  return path.relative(process.cwd(), file);
}

async function callDraftModel(
  facts: DraftFacts,
  model: string,
): Promise<{ subject: string; body: string; servedModel: string; usage: { inputTokens: number; outputTokens: number } }> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new DraftError("ANTHROPIC_API_KEY is not set in .env.local");
  const client = new Anthropic({ apiKey });
  let message;
  try {
    message = await client.messages
      .stream({
        model,
        max_tokens: 4000,
        system: DRAFT_SYSTEM_PROMPT,
        messages: [{ role: "user", content: buildDraftUserPrompt(facts) }],
        output_config: { effort: "medium", format: zodOutputFormat(llmDraftSchema) },
      })
      .finalMessage();
  } catch (err) {
    if (err instanceof Anthropic.APIError) throw new DraftError(`Anthropic API error ${err.status ?? "?"}: ${err.message}`);
    throw new DraftError(`LLM call failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (message.stop_reason === "refusal") throw new DraftError("the model declined to write the draft (refusal)");
  if (message.stop_reason === "max_tokens") throw new DraftError("the model hit max_tokens before finishing the draft");
  const parsed = message.parsed_output;
  if (!parsed) throw new DraftError(`no structured output in the response (stop_reason: ${message.stop_reason})`);
  const subject = parsed.subject.trim();
  const body = parsed.body.trim();
  if (!subject || !body) throw new DraftError("the draft came back empty");
  return {
    subject,
    body,
    servedModel: message.model,
    usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens },
  };
}
