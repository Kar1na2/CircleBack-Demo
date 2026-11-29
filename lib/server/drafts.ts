import "server-only";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { ExternalView } from "@/lib/perspectives/types";
import { hasApiKey } from "@/lib/server/extraction/anthropic";
import { extractionMode } from "@/lib/server/extraction/mode";
import { configuredModel } from "@/lib/server/extraction/model";
import { DRAFT_SYSTEM_PROMPT, buildDraftUserPrompt, type DraftFacts } from "@/lib/server/prompts/draft";
import {
  DRAFT_PROMPT_VERSION,
  DraftError,
  draftFactsFor,
  draftInputHash,
  draftProblems,
  draftRecordSchema,
  type DraftRecord,
  type DraftSource,
} from "./draft-input";

export * from "./draft-input";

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

export const DRAFT_FIXTURE_DIR = path.join(process.cwd(), "fixtures", "drafts");

const llmDraftSchema = z.object({ subject: z.string(), body: z.string() });

/** Loaded on first use, so the pure helpers here (facts, hash, checks) import without a database. */
const db = async () => (await import("@/lib/server/db")).prisma;
const SAFE_ID = /^[A-Za-z0-9_-]+$/;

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
