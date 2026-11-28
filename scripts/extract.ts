/**
 * pnpm extract [--force] [--meeting <id>]
 * Runs (or loads) the one extraction per meeting. Cached mode: DB → fixtures/extractions → live LLM only
 * if a key exists. --force calls the LLM even when a cached extraction exists.
 */
import "./lib/env";
import { prisma } from "@/lib/server/db";
import { ExtractionLlmError } from "@/lib/server/extraction/anthropic";
import { ExtractionUnavailableError, extractionMode, getExtraction } from "@/lib/server/extraction/run";
import { formatSignalLine } from "./lib/format";

function parseArgs(argv: string[]): { force: boolean; meeting: string | null } {
  let force = false;
  let meeting: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--force") force = true;
    else if (argv[i] === "--meeting") meeting = argv[++i] ?? null;
    else if (argv[i].startsWith("--meeting=")) meeting = argv[i].slice("--meeting=".length);
    else throw new Error(`unknown argument: ${argv[i]} (usage: pnpm extract [--force] [--meeting <id>])`);
  }
  return { force, meeting };
}

async function main(): Promise<number> {
  const { force, meeting } = parseArgs(process.argv.slice(2));
  const meetings = await prisma.meeting.findMany({
    where: meeting ? { id: meeting } : undefined,
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true },
  });
  if (meetings.length === 0) {
    console.error(meeting ? `Meeting ${meeting} is not in the database.` : "No meetings in the database. Run `pnpm seed` first.");
    return 1;
  }
  console.log(`mode=${extractionMode()}${force ? " --force" : ""}\n`);

  for (const m of meetings) {
    try {
      const { record, source, notes } = await getExtraction(m.id, { force });
      const usage = record.usage ? ` · ${record.usage.inputTokens} in / ${record.usage.outputTokens} out tokens` : "";
      console.log(`■ ${m.id} — ${m.name}`);
      console.log(
        `  source=${source} model=${record.model}${record.servedModel && record.servedModel !== record.model ? ` (served by ${record.servedModel})` : ""} prompt=${record.promptVersion}${usage}`,
      );
      if (notes.length) console.log(`  notes: ${notes.join("; ")}`);
      console.log(`  ${record.signals.length} signals, ${record.rejected.length} rejected`);
      for (const s of record.signals) console.log(`    ${formatSignalLine(s)}`);
      for (const r of record.rejected) console.log(`    ✗ ${r.type} [${r.stage}] ${r.reason}`);
      console.log("");
    } catch (err) {
      if (err instanceof ExtractionLlmError || err instanceof ExtractionUnavailableError) {
        console.error(`✗ ${m.id}: ${err.message}`);
        console.error("Stopped. Nothing was faked or mocked.");
        return 1;
      }
      throw err;
    }
  }
  return 0;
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
