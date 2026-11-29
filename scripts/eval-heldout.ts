/**
 * pnpm eval:heldout [--live] [--force]
 * Scores the held-out meeting in fixtures/heldout, which the prompt was never tuned on. No DB, no seed, and
 * not part of `pnpm eval` or the UI.
 * Default: re-scores fixtures/heldout/extraction.json from cache (no API key needed) if it is current for this
 * prompt version and model. --live: one LLM call, only when there is no current extraction (the held-out runs
 * once per prompt version); --live --force re-runs anyway. A report, not a gate: it exits 0 whatever the score
 * (`pnpm eval` on the committed cache is the only gate), and 1 only when it can't run (stale cache, no key, LLM error).
 */
import "./lib/env";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { circlebackMeetingSchema } from "@/lib/circleback/schema";
import { expectedFileSchema } from "@/lib/eval/expected";
import { scoreExtraction } from "@/lib/eval/score";
import { meetingContextSchema } from "@/lib/meetings/context";
import { buildMeetingRecords } from "@/lib/meetings/records";
import { callExtractionModel, configuredModel, ExtractionLlmError, hasApiKey } from "@/lib/server/extraction/anthropic";
import { buildExtractionInput, computeInputHash, type ExtractionInput } from "@/lib/server/extraction/input";
import { extractionRecordSchema, validateRawOutput, type ExtractionRecord } from "@/lib/server/extraction/record";
import { PROMPT_VERSION } from "@/lib/server/prompts/extraction";
import { formatSignalLine, printEvalReport } from "./lib/format";

const DIR = path.join("fixtures", "heldout");
const MEETING_ID = "mtg_heldout_quillworks";
const EXTRACTION_FILE = path.join(DIR, "extraction.json");

const readJson = async (...p: string[]): Promise<unknown> => JSON.parse(await readFile(path.join(DIR, ...p), "utf8"));

function parseArgs(argv: string[]): { live: boolean; force: boolean } {
  let live = false;
  let force = false;
  for (const arg of argv) {
    if (arg === "--live") live = true;
    else if (arg === "--force") force = true;
    else throw new Error(`unknown argument: ${arg} (usage: pnpm eval:heldout [--live] [--force])`);
  }
  if (force && !live) throw new Error("--force only applies with --live");
  return { live, force };
}

async function loadInput(): Promise<ExtractionInput> {
  const payload = circlebackMeetingSchema.parse(await readJson("payloads", `${MEETING_ID}.json`));
  const context = meetingContextSchema.parse(await readJson("context", `${MEETING_ID}.json`));
  const built = buildMeetingRecords(payload, context);
  if (!built.ok) throw new Error(built.reason);
  return buildExtractionInput(built.records, context);
}

async function readStored(): Promise<ExtractionRecord | null> {
  try {
    return extractionRecordSchema.parse(JSON.parse(await readFile(EXTRACTION_FILE, "utf8")));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

async function main(): Promise<number> {
  const { live, force } = parseArgs(process.argv.slice(2));
  const input = await loadInput();
  const expected = expectedFileSchema.parse(await readJson("expected", `${MEETING_ID}.json`));
  const model = configuredModel();
  const inputHash = computeInputHash(input, PROMPT_VERSION, model);
  const stored = await readStored();
  const current = stored?.inputHash === inputHash ? stored : null;

  let record: ExtractionRecord;
  let source: "cache" | "llm";
  if (live) {
    if (current && !force) {
      console.error(`${EXTRACTION_FILE} is already current for ${PROMPT_VERSION}. The held-out check runs once per prompt version (add --force to re-run anyway).`);
      return 1;
    }
    if (!hasApiKey()) {
      console.error("ANTHROPIC_API_KEY is not set in .env.local; --live needs it.");
      return 1;
    }
    try {
      const llm = await callExtractionModel(input, model);
      const { signals, rejected } = validateRawOutput(input, llm.output);
      record = extractionRecordSchema.parse({
        meetingId: MEETING_ID,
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
    } catch (err) {
      if (err instanceof ExtractionLlmError) {
        console.error(`✗ ${MEETING_ID}: ${err.message}`);
        console.error("Stopped. Nothing was faked or mocked.");
        return 1;
      }
      throw err;
    }
    await writeFile(EXTRACTION_FILE, `${JSON.stringify(record, null, 2)}\n`, "utf8");
    source = "llm";
  } else {
    if (!current) {
      console.error(
        stored
          ? `${EXTRACTION_FILE} is stale: it is for ${stored.promptVersion} / ${stored.model}, current is ${PROMPT_VERSION} / ${model}. Run pnpm eval:heldout --live (one LLM call).`
          : `No held-out extraction yet. Run pnpm eval:heldout --live (one LLM call).`,
      );
      return 1;
    }
    record = current;
    source = "cache";
  }

  const usage = record.usage ? ` · ${record.usage.inputTokens} in / ${record.usage.outputTokens} out tokens` : "";
  console.log(`■ ${MEETING_ID} (held-out, never tuned on)`);
  console.log(`  source=${source} model=${record.model} prompt=${record.promptVersion} extracted=${record.createdAt}${usage}`);
  console.log(`  ${record.signals.length} signals:`);
  for (const s of record.signals) console.log(`    ${formatSignalLine(s)}`);
  const report = scoreExtraction({
    meetingId: MEETING_ID,
    expected,
    signals: record.signals,
    attendees: input.attendees,
    segments: input.segments,
  });
  printEvalReport(report, expected, record.rejected);
  const ok = report.items.filter((r) => r.failures.length === 0).length;
  console.log(`${ok}/${report.items.length} expected items pass (report only; pnpm eval is the gate)`);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
