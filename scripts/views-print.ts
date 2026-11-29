/**
 * pnpm views:print
 * Prints every perspective of every stored meeting as compact text: section titles, then one line per item
 * with its mm:ss. Same code path as the API (DB + context file + cached extraction → lib/perspectives).
 * Reads the cache only (DB → committed fixture); it never calls the LLM.
 */
import "./lib/env";
import { buildView } from "@/lib/perspectives/view";
import { renderViewText } from "@/lib/perspectives/text";
import { prisma } from "@/lib/server/db";
import { listMeetings, loadMeetingData } from "@/lib/server/views";

async function main(): Promise<number> {
  const meetings = await listMeetings();
  if (meetings.length === 0) {
    console.error("No meetings in the database. Run `pnpm seed` first.");
    return 1;
  }
  let views = 0;
  for (const m of meetings) {
    const data = await loadMeetingData(m.id, { allowLlm: false });
    if (!data) throw new Error(`meeting ${m.id} disappeared`);
    for (const a of m.attendees) {
      if (!a.role) continue;
      console.log(`${renderViewText(buildView(data, a.id))}\n`);
      views++;
    }
  }
  console.log(`${views} views · ${meetings.length} meetings`);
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
