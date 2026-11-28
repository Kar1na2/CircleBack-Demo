import "server-only";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Prisma } from "@/lib/generated/prisma/client";
import { loadMeetingContext } from "@/lib/server/context";
import { prisma } from "@/lib/server/db";
import { PROMPT_VERSION } from "@/lib/server/prompts/extraction";
import { callExtractionModel, configuredModel, hasApiKey, ExtractionLlmError } from "./anthropic";
import { buildExtractionInput, computeInputHash, type ExtractionInput } from "./input";
import { extractionRecordSchema, validateRawOutput, type ExtractionRecord } from "./record";

export const EXTRACTION_FIXTURE_DIR = path.join(process.cwd(), "fixtures", "extractions");
const SAFE_ID = /^[A-Za-z0-9_-]+$/;

export type ExtractionMode = "cached" | "live";
export type ExtractionSource = "db" | "fixture" | "llm";

export function extractionMode(): ExtractionMode {
  return process.env.EXTRACTION_MODE?.trim() === "live" ? "live" : "cached";
}

/** Nothing cached for this input and no way to extract it. Reported, never papered over. */
export class ExtractionUnavailableError extends Error {}

/** Builds the extraction input from the stored meeting (DB) plus its context file. */
export async function loadExtractionInput(meetingId: string): Promise<ExtractionInput> {
  const meeting = await prisma.meeting.findUnique({
    where: { id: meetingId },
    include: { attendees: true, segments: { orderBy: { idx: "asc" } } },
  });
  if (!meeting) throw new ExtractionUnavailableError(`meeting ${meetingId} is not in the database (run pnpm seed)`);
  const ctx = await loadMeetingContext(meetingId);
  if (!ctx.ok) throw new ExtractionUnavailableError(ctx.reason);
  return buildExtractionInput({ meeting, attendees: meeting.attendees, segments: meeting.segments }, ctx.context);
}

function fixturePath(meetingId: string): string {
  if (!SAFE_ID.test(meetingId)) throw new Error(`unsafe meeting id: ${meetingId}`);
  return path.join(EXTRACTION_FIXTURE_DIR, `${meetingId}.json`);
}

function toInputJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

async function findInDb(inputHash: string): Promise<ExtractionRecord | null> {
  const row = await prisma.extraction.findUnique({ where: { inputHash } });
  if (!row) return null;
  return extractionRecordSchema.parse({
    meetingId: row.meetingId,
    inputHash: row.inputHash,
    promptVersion: row.promptVersion,
    model: row.model,
    servedModel: row.servedModel,
    createdAt: row.createdAt.toISOString(),
    usage: row.usage ?? null,
    raw: row.raw,
    signals: row.signals,
    rejected: row.rejected,
  });
}

/** The committed fixture, if there is one for exactly this input. A stale fixture is ignored. */
export async function readExtractionFixture(
  meetingId: string,
  inputHash: string,
): Promise<{ record: ExtractionRecord | null; note: string | null }> {
  let text: string;
  try {
    text = await readFile(fixturePath(meetingId), "utf8");
  } catch {
    return { record: null, note: "no fixture file" };
  }
  const parsed = extractionRecordSchema.safeParse(JSON.parse(text));
  if (!parsed.success) return { record: null, note: "fixture file does not match the extraction schema" };
  if (parsed.data.inputHash !== inputHash) {
    return { record: null, note: "fixture is stale (input, prompt version or model changed)" };
  }
  return { record: parsed.data, note: null };
}

async function saveToDb(record: ExtractionRecord): Promise<void> {
  const data = {
    meetingId: record.meetingId,
    promptVersion: record.promptVersion,
    model: record.model,
    servedModel: record.servedModel,
    raw: toInputJson(record.raw),
    signals: toInputJson(record.signals),
    rejected: toInputJson(record.rejected),
    usage: record.usage ? toInputJson(record.usage) : Prisma.DbNull,
    createdAt: new Date(record.createdAt),
  };
  await prisma.extraction.upsert({
    where: { inputHash: record.inputHash },
    create: { inputHash: record.inputHash, ...data },
    update: data,
  });
}

export interface GetExtractionResult {
  record: ExtractionRecord;
  source: ExtractionSource;
  notes: string[];
}

/**
 * The one extraction for a meeting.
 * cached (default): DB → committed fixture → live LLM, only if a key exists.
 * live: DB → live LLM. force: live LLM regardless of the cache (needs a key).
 */
export async function getExtraction(
  meetingId: string,
  options: { force?: boolean; mode?: ExtractionMode } = {},
): Promise<GetExtractionResult> {
  const mode = options.mode ?? extractionMode();
  const input = await loadExtractionInput(meetingId);
  const model = configuredModel();
  const inputHash = computeInputHash(input, PROMPT_VERSION, model);
  const notes: string[] = [];

  if (!options.force) {
    const fromDb = await findInDb(inputHash);
    if (fromDb) return { record: fromDb, source: "db", notes };

    if (mode === "cached") {
      const fixture = await readExtractionFixture(meetingId, inputHash);
      if (fixture.record) {
        await saveToDb(fixture.record);
        return { record: fixture.record, source: "fixture", notes };
      }
      if (fixture.note) notes.push(fixture.note);
    }
  }

  if (!hasApiKey()) {
    throw new ExtractionUnavailableError(
      `no cached extraction for ${meetingId} (${notes.join("; ") || "cache bypassed"}) and ANTHROPIC_API_KEY is not set`,
    );
  }

  const llm = await callExtractionModel(input, model);
  const { signals, rejected } = validateRawOutput(input, llm.output);
  const record: ExtractionRecord = extractionRecordSchema.parse({
    meetingId,
    inputHash,
    promptVersion: PROMPT_VERSION,
    model,
    servedModel: llm.servedModel,
    createdAt: new Date().toISOString(),
    usage: llm.usage,
    raw: llm.output,
    signals,
    rejected,
  });
  await saveToDb(record);
  return { record, source: "llm", notes };
}

/** Cache lookup only (DB → fixture). Never calls the LLM. */
export async function findCachedExtraction(meetingId: string): Promise<GetExtractionResult | null> {
  const input = await loadExtractionInput(meetingId);
  const inputHash = computeInputHash(input, PROMPT_VERSION, configuredModel());
  const fromDb = await findInDb(inputHash);
  if (fromDb) return { record: fromDb, source: "db", notes: [] };
  const fixture = await readExtractionFixture(meetingId, inputHash);
  return fixture.record ? { record: fixture.record, source: "fixture", notes: [] } : null;
}

/** Writes the current extraction for a meeting to `fixtures/extractions/<id>.json`. */
export async function exportExtractionFixture(meetingId: string): Promise<{ path: string } | null> {
  const input = await loadExtractionInput(meetingId);
  const record = await findInDb(computeInputHash(input, PROMPT_VERSION, configuredModel()));
  if (!record) return null;
  await mkdir(EXTRACTION_FIXTURE_DIR, { recursive: true });
  const file = fixturePath(meetingId);
  await writeFile(file, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  return { path: path.relative(process.cwd(), file) };
}

export { ExtractionLlmError };
