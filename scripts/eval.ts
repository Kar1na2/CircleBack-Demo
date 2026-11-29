/**
 * pnpm eval [--fixtures]
 * THE GATE. Scores each meeting's committed extraction against fixtures/expected/<id>.json. Never calls the LLM.
 * Exits 1 if any check fails.
 * - Default: meetings from the database, each extraction from the cache chain (DB, else fixtures/extractions).
 * - `--fixtures` (or no DATABASE_URL, e.g. in CI): no database at all. Each input is built from the fixture payload
 *   and context, and the committed extraction in fixtures/extractions must be current for it (same input hash for
 *   this prompt version and model), or the meeting fails.
 */
import "./lib/env";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { circlebackMeetingSchema } from "@/lib/circleback/schema";
import { expectedFileSchema } from "@/lib/eval/expected";
import { scoreExtraction } from "@/lib/eval/score";
import { meetingContextSchema } from "@/lib/meetings/context";
import { buildMeetingRecords } from "@/lib/meetings/records";
import { buildExtractionInput, computeInputHash, type ExtractionInput } from "@/lib/server/extraction/input";
import { configuredModel } from "@/lib/server/extraction/model";
import { extractionRecordSchema, type ExtractionRecord } from "@/lib/server/extraction/record";
import { PROMPT_VERSION } from "@/lib/server/prompts/extraction";
import { printEvalReport } from "./lib/format";

interface Candidate {
  id: string;
  name: string;
  load(): Promise<{ input: ExtractionInput; record: ExtractionRecord; source: string } | { error: string }>;
}

const readJson = async (...p: string[]): Promise<unknown> => JSON.parse(await readFile(path.join("fixtures", ...p), "utf8"));

/** No database: inputs from fixtures/payloads + fixtures/context, extractions from fixtures/extractions. */
async function fixtureCandidates(): Promise<{ candidates: Candidate[]; close(): Promise<void> }> {
  const files = (await readdir(path.join("fixtures", "expected"))).filter((f) => f.endsWith(".json")).sort();
  const model = configuredModel();
  const candidates = await Promise.all(
    files.map(async (file): Promise<Candidate & { at: string }> => {
      const payload = circlebackMeetingSchema.parse(await readJson("payloads", file));
      return {
        id: payload.id,
        name: payload.name,
        at: payload.createdAt,
        async load() {
          const context = meetingContextSchema.parse(await readJson("context", file));
          const built = buildMeetingRecords(payload, context);
          if (!built.ok) return { error: built.reason };
          const input = buildExtractionInput(built.records, context);
          const record = extractionRecordSchema.parse(await readJson("extractions", file));
          if (record.inputHash !== computeInputHash(input, PROMPT_VERSION, model)) {
            return { error: `fixtures/extractions/${file} is stale for ${PROMPT_VERSION} / ${model}` };
          }
          return { input, record, source: "fixture (committed)" };
        },
      };
    }),
  );
  candidates.sort((a, b) => a.at.localeCompare(b.at));
  return { candidates, close: async () => {} };
}

/** The database: the stored meetings and their cached extractions (loaded only in this mode). */
async function dbCandidates(): Promise<{ candidates: Candidate[]; close(): Promise<void> }> {
  const { prisma } = await import("@/lib/server/db");
  const { findCachedExtraction, loadExtractionInput } = await import("@/lib/server/extraction/run");
  const meetings = await prisma.meeting.findMany({ orderBy: { createdAt: "asc" }, select: { id: true, name: true } });
  return {
    candidates: meetings.map((m) => ({
      ...m,
      async load() {
        const cached = await findCachedExtraction(m.id);
        if (!cached) return { error: "no cached extraction (run pnpm extract)" };
        return { input: await loadExtractionInput(m.id), record: cached.record, source: cached.source };
      },
    })),
    close: () => prisma.$disconnect(),
  };
}

async function main(): Promise<number> {
  const fixturesOnly = process.argv.includes("--fixtures") || !process.env.DATABASE_URL;
  for (const a of process.argv.slice(2)) if (a !== "--fixtures") throw new Error(`unknown argument: ${a}`);
  if (fixturesOnly && !process.argv.includes("--fixtures")) {
    console.log("No DATABASE_URL: scoring the committed fixtures directly (same as --fixtures).\n");
  }
  const { candidates, close } = fixturesOnly ? await fixtureCandidates() : await dbCandidates();
  try {
    if (candidates.length === 0) {
      console.error("No meetings in the database. Run `pnpm seed` first (or use --fixtures).");
      return 1;
    }
    let totalItems = 0;
    let passedItems = 0;
    let failedMeetings = 0;
    for (const m of candidates) {
      const expected = expectedFileSchema.parse(await readJson("expected", `${m.id}.json`));
      console.log(`■ ${m.id} — ${m.name}`);
      const loaded = await m.load();
      if ("error" in loaded) {
        console.log(`  ✗ ${loaded.error}\n`);
        failedMeetings++;
        totalItems += expected.items.length;
        continue;
      }
      const { input, record, source } = loaded;
      const report = scoreExtraction({
        meetingId: m.id,
        expected,
        signals: record.signals,
        attendees: input.attendees,
        segments: input.segments,
      });
      console.log(`  source=${source} model=${record.model} prompt=${record.promptVersion}`);
      totalItems += report.items.length;
      passedItems += report.items.filter((r) => r.failures.length === 0).length;
      printEvalReport(report, expected, record.rejected);
      if (!report.passed) failedMeetings++;
    }
    console.log(
      `${passedItems}/${totalItems} expected items pass · ${candidates.length - failedMeetings}/${candidates.length} meetings pass`,
    );
    return failedMeetings ? 1 : 0;
  } finally {
    await close();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
