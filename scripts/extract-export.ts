/**
 * pnpm extract:export
 * Writes each meeting's current extraction (DB) to fixtures/extractions/<id>.json, the committed cache
 * that lets the demo and the tests run without an API key.
 */
import "./lib/env";
import { prisma } from "@/lib/server/db";
import { exportExtractionFixture } from "@/lib/server/extraction/run";

async function main(): Promise<number> {
  const meetings = await prisma.meeting.findMany({ orderBy: { createdAt: "asc" }, select: { id: true } });
  if (meetings.length === 0) {
    console.error("No meetings in the database. Run `pnpm seed` first.");
    return 1;
  }
  let missing = 0;
  for (const m of meetings) {
    const written = await exportExtractionFixture(m.id);
    if (written) console.log(`wrote ${written.path}`);
    else {
      missing++;
      console.error(`no current extraction for ${m.id} in the DB (run pnpm extract first)`);
    }
  }
  return missing ? 1 : 0;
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
