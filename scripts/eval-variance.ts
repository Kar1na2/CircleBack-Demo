/**
 * pnpm eval:variance --runs N [--out file.json]
 * How stable is the extraction? Runs N FRESH live extractions per meeting (the 3 demo meetings + the held-out
 * meeting) and reports, for every expected item, how many runs passed it, plus totals per meeting. Each input is
 * built from the fixture files (no DB). Nothing is cached or written: not the DB, not fixtures/extractions, not
 * fixtures/heldout (only `--out` writes, a JSON dump of the raw results). Needs ANTHROPIC_API_KEY; makes 4 × N calls.
 * A report, not a gate (always exits 0 unless a call fails, which stops the run: nothing is faked).
 */
import "./lib/env";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { circlebackMeetingSchema } from "@/lib/circleback/schema";
import { expectedFileSchema, type ExpectedFile } from "@/lib/eval/expected";
import { scoreExtraction } from "@/lib/eval/score";
import { meetingContextSchema } from "@/lib/meetings/context";
import { buildMeetingRecords } from "@/lib/meetings/records";
import { callExtractionModel, configuredModel, ExtractionLlmError, hasApiKey } from "@/lib/server/extraction/anthropic";
import { buildExtractionInput, type ExtractionInput } from "@/lib/server/extraction/input";
import { validateRawOutput } from "@/lib/server/extraction/record";
import { PROMPT_VERSION } from "@/lib/server/prompts/extraction";

const MEETINGS = [
  { id: "mtg_sales_ledgerline", dir: "fixtures", heldOut: false },
  { id: "mtg_review_copperleaf", dir: "fixtures", heldOut: false },
  { id: "mtg_interview_tidewater", dir: "fixtures", heldOut: false },
  { id: "mtg_heldout_quillworks", dir: path.join("fixtures", "heldout"), heldOut: true },
] as const;
const CONCURRENCY = 4;

interface RunResult {
  meetingId: string;
  run: number;
  passed: boolean;
  items: { label: string; pass: boolean; failures: string[] }[];
  distractorCited: boolean;
  forbiddenCoverage: boolean;
  signals: number;
  rejected: number;
  usage: { inputTokens: number; outputTokens: number };
}

function parseArgs(argv: string[]): { runs: number; out: string | null } {
  let runs = 0;
  let out: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--runs") runs = Number(argv[++i]);
    else if (argv[i].startsWith("--runs=")) runs = Number(argv[i].slice(7));
    else if (argv[i] === "--out") out = argv[++i] ?? null;
    else throw new Error(`unknown argument: ${argv[i]} (usage: pnpm eval:variance --runs N [--out file.json])`);
  }
  if (!Number.isInteger(runs) || runs < 1 || runs > 20) throw new Error("--runs must be an integer from 1 to 20");
  return { runs, out };
}

async function load(dir: string, id: string): Promise<{ input: ExtractionInput; expected: ExpectedFile }> {
  const read = async (...p: string[]): Promise<unknown> => JSON.parse(await readFile(path.join(dir, ...p), "utf8"));
  const payload = circlebackMeetingSchema.parse(await read("payloads", `${id}.json`));
  const context = meetingContextSchema.parse(await read("context", `${id}.json`));
  const built = buildMeetingRecords(payload, context);
  if (!built.ok) throw new Error(`${id}: ${built.reason}`);
  return { input: buildExtractionInput(built.records, context), expected: expectedFileSchema.parse(await read("expected", `${id}.json`)) };
}

async function main(): Promise<number> {
  const { runs, out } = parseArgs(process.argv.slice(2));
  if (!hasApiKey()) {
    console.error("ANTHROPIC_API_KEY is not set in .env.local; eval:variance makes live calls.");
    return 1;
  }
  const model = configuredModel();
  const loaded = await Promise.all(MEETINGS.map(async (m) => ({ ...m, ...(await load(m.dir, m.id)) })));
  const jobs = loaded.flatMap((m) => Array.from({ length: runs }, (_, i) => ({ m, run: i + 1 })));
  console.log(`eval:variance · ${PROMPT_VERSION} · ${model} · ${runs} fresh runs × ${loaded.length} meetings = ${jobs.length} live calls\n`);

  const results: RunResult[] = [];
  let failure: string | null = null;
  let next = 0;
  async function worker() {
    while (failure === null && next < jobs.length) {
      const { m, run } = jobs[next++];
      try {
        const llm = await callExtractionModel(m.input, model);
        const { signals, rejected } = validateRawOutput(m.input, llm.output);
        const report = scoreExtraction({
          meetingId: m.id,
          expected: m.expected,
          signals,
          attendees: m.input.attendees,
          segments: m.input.segments,
        });
        results.push({
          meetingId: m.id,
          run,
          passed: report.passed,
          items: report.items.map((r) => ({
            label: `${r.item.type} "${r.item.quoteIncludes}"`,
            pass: r.failures.length === 0,
            failures: r.failures,
          })),
          distractorCited: report.distractorHits.some((d) => d.signalIds.length > 0),
          forbiddenCoverage: report.forbiddenCoverage.some((f) => f.signalIds.length > 0),
          signals: signals.length,
          rejected: rejected.length,
          usage: llm.usage,
        });
        process.stdout.write(`  ${m.id} run ${run}: ${report.items.filter((r) => r.failures.length === 0).length}/${report.items.length}\n`);
      } catch (err) {
        failure = `${m.id} run ${run}: ${err instanceof ExtractionLlmError ? err.message : String(err)}`;
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (failure) {
    console.error(`\n✗ ${failure}\nStopped. Nothing was faked or mocked; ${results.length} runs completed before the failure.`);
    return 1;
  }

  let itemRuns = 0;
  let itemPasses = 0;
  const totals: string[] = [];
  for (const m of loaded) {
    const rs = results.filter((r) => r.meetingId === m.id).sort((a, b) => a.run - b.run);
    const fullPasses = rs.filter((r) => r.passed).length;
    console.log(`\n■ ${m.id}${m.heldOut ? " (held-out)" : ""} · all checks passed in ${fullPasses}/${rs.length} runs`);
    for (let i = 0; i < m.expected.items.length; i++) {
      const passes = rs.filter((r) => r.items[i].pass).length;
      const misses = rs
        .filter((r) => !r.items[i].pass)
        .map((r) => `run ${r.run}: ${r.items[i].failures.join("; ")}`)
        .join(" | ");
      console.log(`  ${passes}/${rs.length}  ${rs[0].items[i].label}${misses ? `   ← ${misses}` : ""}`);
      itemRuns += rs.length;
      itemPasses += passes;
    }
    const perRun = rs.map((r) => `${r.items.filter((x) => x.pass).length}/${r.items.length}`).join(", ");
    console.log(`  per run: ${perRun} · distractor cited: ${rs.filter((r) => r.distractorCited).length}/${rs.length}` +
      ` · forbidden coverage: ${rs.filter((r) => r.forbiddenCoverage).length}/${rs.length}` +
      ` · signals ${rs.map((r) => r.signals).join("/")} · rejected ${rs.map((r) => r.rejected).join("/")}`);
    totals.push(`${m.id}: items ${rs.reduce((n, r) => n + r.items.filter((x) => x.pass).length, 0)}/${rs.length * m.expected.items.length}, full passes ${fullPasses}/${rs.length}`);
  }
  const tokens = results.reduce((t, r) => ({ i: t.i + r.usage.inputTokens, o: t.o + r.usage.outputTokens }), { i: 0, o: 0 });
  console.log(`\nTotals\n  ${totals.join("\n  ")}\n  all item-runs: ${itemPasses}/${itemRuns} (${((100 * itemPasses) / itemRuns).toFixed(1)}%)`);
  console.log(`  tokens: ${tokens.i} in / ${tokens.o} out over ${results.length} calls`);
  console.log("Report only: nothing was cached, and the prompt is not tuned on these runs.");
  if (out) {
    await writeFile(out, `${JSON.stringify({ promptVersion: PROMPT_VERSION, model, runs, results }, null, 2)}\n`, "utf8");
    console.log(`raw results: ${out}`);
  }
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
