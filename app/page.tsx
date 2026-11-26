import { Suspense } from "react";
import { connection } from "next/server";
import { prisma } from "@/lib/server/db";

// Placeholder list (Prompt 1). The real meeting cards come later.
const meetingDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  dateStyle: "medium",
  timeStyle: "short",
});

export default function Home() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-8">
      <h1 className="text-xl font-semibold">Follow-through</h1>
      <Suspense fallback={<p className="mt-4 text-sm text-slate-500">Loading meetings…</p>}>
        <MeetingList />
      </Suspense>
    </main>
  );
}

async function MeetingList() {
  await connection(); // DB read happens per request, never at build time
  const meetings = await prisma.meeting.findMany({
    orderBy: { createdAt: "asc" },
    include: { attendees: { orderBy: { id: "asc" } } },
  });

  if (meetings.length === 0) {
    return <p className="mt-4 text-sm text-slate-500">No meetings yet. Run `pnpm seed`.</p>;
  }

  return (
    <ul className="mt-4 space-y-3" data-testid="meeting-list">
      {meetings.map((m) => (
        <li key={m.id} className="rounded border border-slate-200 p-3">
          <div className="font-medium">{m.name}</div>
          <div className="text-sm text-slate-600">
            {m.kind} · {meetingDate.format(m.createdAt)} · {m.id}
          </div>
          <div className="text-sm text-slate-600">
            {m.attendees.map((a) => `${a.name ?? a.email ?? a.id} (${a.role ?? "no role"}, ${a.side})`).join(" · ")}
          </div>
        </li>
      ))}
    </ul>
  );
}
