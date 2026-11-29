/**
 * pnpm drafts [--force]
 * Writes (or loads) every follow-up email draft, then exports each to fixtures/drafts/ so cached mode works
 * without a key. A draft's only content input is the recipient's external view. Cached: DB → fixture → live LLM
 * only with a key. --force calls the LLM even when a cached draft exists. Stops on any failure; nothing is faked.
 */
import "./lib/env";
import { resolveViewer } from "@/lib/perspectives/meeting";
import { proposeActions } from "@/lib/perspectives/proposals";
import { isExternalView } from "@/lib/perspectives/types";
import { buildView } from "@/lib/perspectives/view";
import { prisma } from "@/lib/server/db";
import { DraftError, exportDraftFixture, getEmailDraft } from "@/lib/server/drafts";
import { listMeetings, loadMeetingData } from "@/lib/server/views";

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  for (const a of args) if (a !== "--force") throw new Error(`unknown argument: ${a} (usage: pnpm drafts [--force])`);
  const force = args.includes("--force");

  const meetings = await listMeetings();
  if (meetings.length === 0) {
    console.error("No meetings in the database. Run `pnpm seed` first.");
    return 1;
  }
  let count = 0;
  for (const m of meetings) {
    const meeting = await loadMeetingData(m.id);
    if (!meeting) continue;
    for (const a of meeting.attendees) {
      if (a.side !== "internal" || !a.role) continue;
      const viewer = resolveViewer(meeting, a.id);
      if (viewer.side !== "internal") continue;
      for (const spec of proposeActions(meeting, viewer)) {
        if (spec.kind !== "email_draft") continue;
        const view = buildView(meeting, spec.recipientId);
        if (!isExternalView(view)) throw new Error(`${spec.recipientId} is not external`);
        try {
          const result = await getEmailDraft(view, spec.senderId, { allowLlm: true, force });
          if (!result) {
            console.error(`✗ ${m.id}: ${spec.senderId} → ${spec.recipientId}: nothing cached and no ANTHROPIC_API_KEY in .env.local`);
            return 1;
          }
          const { record, source } = result;
          const usage = record.usage ? ` · ${record.usage.inputTokens} in / ${record.usage.outputTokens} out tokens` : "";
          console.log(`■ ${m.id}: ${spec.senderId} → ${spec.recipientId}`);
          console.log(`  source=${source} model=${record.model} prompt=${record.promptVersion}${source === "llm" ? usage : ""}`);
          console.log(`  Subject: ${record.subject}`);
          console.log(record.body.replace(/^/gm, "  | "));
          console.log(`  wrote ${await exportDraftFixture(record)}\n`);
          count++;
        } catch (err) {
          if (err instanceof DraftError) {
            console.error(`✗ ${m.id}: ${spec.senderId} → ${spec.recipientId}: ${err.message}\nStopped. Nothing was faked or mocked.`);
            return 1;
          }
          throw err;
        }
      }
    }
  }
  console.log(`${count} drafts`);
  return 0;
}

main()
  .then(async (code) => {
    await prisma.$disconnect();
    process.exit(code);
  })
  .catch(async (err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    await prisma.$disconnect();
    process.exit(1);
  });
