/**
 * pnpm eval
 * Scores each meeting's cached extraction (DB, else the committed fixture) against
 * fixtures/expected/<id>.json. Never calls the LLM. Exits 1 if any check fails.
 */
import "./lib/env";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expectedFileSchema } from "@/lib/eval/expected";
import { scoreExtraction } from "@/lib/eval/score";
import { prisma } from "@/lib/server/db";
import { findCachedExtraction, loadExtractionInput } from "@/lib/server/extraction/run";
import { formatSignalLine } from "./lib/format";

async function main(): Promise<number> {
  const meetings = await prisma.meeting.findMany({ orderBy: { createdAt: "asc" }, select: { id: true, name: true } });
  if (meetings.length === 0) {
    console.error("No meetings in the database. Run `pnpm seed` first.");
    return 1;
  }

  let totalItems = 0;
  let passedItems = 0;
  let failedMeetings = 0;

  for (const m of meetings) {
    const expected = expectedFileSchema.parse(
      JSON.parse(await readFile(path.join("fixtures", "expected", `${m.id}.json`), "utf8")),
    );
    const cached = await findCachedExtraction(m.id);
    console.log(`■ ${m.id} — ${m.name}`);
    if (!cached) {
      console.log("  ✗ no cached extraction (run pnpm extract)\n");
      failedMeetings++;
      totalItems += expected.items.length;
      continue;
    }
    const input = await loadExtractionInput(m.id);
    const report = scoreExtraction({
      meetingId: m.id,
      expected,
      signals: cached.record.signals,
      attendees: input.attendees,
      segments: input.segments,
    });

    console.log(`  source=${cached.source} model=${cached.record.model} prompt=${cached.record.promptVersion}`);
    for (const r of report.items) {
      totalItems++;
      const ok = r.failures.length === 0;
      if (ok) passedItems++;
      const label = `${r.item.type} "${r.item.quoteIncludes}"`;
      console.log(`  ${ok ? "✓" : "✗"} ${label}${ok ? "" : `\n      ${r.failures.join("\n      ")}`}`);
    }
    for (const h of report.distractorHits) console.log(`  ✗ distractor cited: "${h.needle}" by ${h.signalIds.join(", ")}`);
    if (expected.mustNotExtract.length && report.distractorHits.length === 0) {
      console.log(`  ✓ distractor not cited: ${expected.mustNotExtract.map((n) => `"${n}"`).join(", ")}`);
    }
    for (const f of report.forbiddenCoverage) console.log(`  ✗ ${f.rubricKey} must not be covered: ${f.signalIds.join(", ")}`);
    if (expected.mustNotCover?.length && report.forbiddenCoverage.length === 0) {
      console.log(`  ✓ not covered: ${expected.mustNotCover.join(", ")}`);
    }
    if (report.extras.length) {
      console.log(`  extra signals (not in the expected file, not a failure):`);
      for (const s of report.extras) console.log(`    · ${formatSignalLine(s)}`);
    }
    console.log(`  rejected by validation: ${cached.record.rejected.length}`);
    for (const r of cached.record.rejected) console.log(`    · ${r.type} [${r.stage}] ${r.reason}`);
    console.log(report.passed ? "  PASS\n" : "  FAIL\n");
    if (!report.passed) failedMeetings++;
  }

  console.log(`${passedItems}/${totalItems} expected items pass · ${meetings.length - failedMeetings}/${meetings.length} meetings pass`);
  return failedMeetings ? 1 : 0;
}

main()
  .then(async (code) => {
    await prisma.$disconnect();
    process.exit(code);
  })
  .catch(async (err: unknown) => {
    console.error(err);
    await prisma.$disconnect();
    process.exit(1);
  });
