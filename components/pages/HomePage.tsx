import { readFileSync } from "node:fs";
import path from "node:path";
import type { ReactNode } from "react";
import { SWRConfig } from "swr";
import { z } from "zod";
import { ErrorPanel } from "@/components/ErrorPanel";
import { MeetingCards } from "@/components/MeetingCards";
import type { DataSource } from "@/lib/data/source";
import { STATIC_DEMO } from "@/lib/demo-mode";
import { meetingsKey } from "@/lib/ui/api";
import { swrConfigFor } from "./swr";

/** `/`: the intro, then the meeting cards (data from whichever source the page file passes in). */
export function HomePage({ children }: { children: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl px-6 py-6">
        <h1 className="text-[17px] font-semibold text-slate-900">Meetings</h1>
        <p className="mt-1 max-w-3xl text-slate-600">
          Each meeting arrived as a signed webhook and was extracted once. Every attendee gets their own view of that
          one extraction, and every item links to the transcript line behind it.
        </p>
        {STATIC_DEMO && <DemoLinks />}
        {/* No skeleton: the fallback is empty and the server-rendered data streams in with the page. */}
        <div className="mt-5">{children}</div>
      </div>
    </div>
  );
}

export async function MeetingsData({ source }: { source: DataSource }) {
  const result = await source.listMeetings();
  if (!result.ok) return <ErrorPanel status={result.status} message={result.body.error} />;
  return (
    <SWRConfig value={swrConfigFor(source, { [meetingsKey]: result.data })}>
      <MeetingCards />
    </SWRConfig>
  );
}

const linkSchema = z.string().min(1);
const demoLinksSchema = z.object({
  repo: linkSchema,
  videos: z.object({ sales: linkSchema, review: linkSchema, interview: linkSchema }).strict(),
});

/** Static demo only: one line linking the repo and the three recordings (demo-links.json; TODO = not linked yet). */
function DemoLinks() {
  const links = demoLinksSchema.parse(
    JSON.parse(readFileSync(path.join(process.cwd(), "demo-links.json"), "utf8")),
  );
  const item = (label: string, url: string) =>
    url === "TODO" ? (
      <span className="text-slate-400" title="Not published yet">
        {label}
      </span>
    ) : (
      <a href={url} className="text-accent-800 underline-offset-2 hover:underline" target="_blank" rel="noreferrer">
        {label}
      </a>
    );
  return (
    <p className="mt-2 text-[13px] text-slate-500" data-demo-links="">
      {item("Source on GitHub", links.repo)} · Recordings: {item("Sales", links.videos.sales)} ·{" "}
      {item("Review", links.videos.review)} · {item("Interview", links.videos.interview)}
    </p>
  );
}
