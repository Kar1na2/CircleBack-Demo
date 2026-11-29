"use client";

import Link from "next/link";
import { STATIC_DEMO } from "@/lib/demo-mode";
import useSWR from "swr";
import type { MeetingSummary } from "@/lib/perspectives/types";
import { fetchMeetings, meetingsKey, swrOptions } from "@/lib/ui/api";
import { firstNameOf, formatDuration, formatMeetingDate, kindLabel, roleLabel, sideLabel } from "@/lib/ui/format";
import { Pill } from "./Pill";
import { RefreshNotice } from "./RefreshNotice";

/**
 * Full app: prefetch the whole page (cached page reads → instant navigation). Static export: Next's default
 * prefetch, which fetches the exported __next.*.txt segment files; a full prefetch would ask the static host for
 * `page/?_rsc=…`, which only a Next server can answer.
 */
const FULL_PREFETCH = STATIC_DEMO ? undefined : true;

/** `/`: one card per meeting, one button per attendee perspective, plus Compare. */
export function MeetingCards() {
  const { data, error } = useSWR(meetingsKey, fetchMeetings, swrOptions);
  if (!data) return <RefreshNotice error={error} />;
  if (data.meetings.length === 0) {
    return <p className="text-slate-500">No meetings yet. Run `pnpm seed`.</p>;
  }
  return (
    <>
      <RefreshNotice error={error} />
      <ul className="grid grid-cols-1 gap-4 lg:grid-cols-3" data-testid="meeting-list">
      {data.meetings.map((m) => (
        <MeetingCard key={m.id} meeting={m} />
      ))}
      </ul>
    </>
  );
}

function MeetingCard({ meeting }: { meeting: MeetingSummary }) {
  const viewers = meeting.attendees.filter((a) => a.role !== null);
  return (
    <li className="flex flex-col rounded-lg border border-slate-200 bg-white p-4" data-meeting={meeting.id}>
      <div className="flex items-center justify-between">
        <Pill tone="neutral">{kindLabel(meeting.kind)}</Pill>
        <span className="text-[12.5px] text-slate-500">{formatDuration(meeting.durationSec)}</span>
      </div>
      <h2 className="mt-2.5 text-[15px] font-semibold leading-snug text-slate-900">{meeting.name}</h2>
      <p className="mt-0.5 text-[12.5px] text-slate-500">{formatMeetingDate(meeting.createdAt)}</p>

      <ul className="mt-3 space-y-1 border-t border-slate-100 pt-3">
        {meeting.attendees.map((a) => (
          <li key={a.id} className="flex items-baseline justify-between gap-2 text-[13px]">
            <span className="truncate text-slate-800">{a.name ?? a.id}</span>
            <span className="shrink-0 text-[12.5px] text-slate-500">
              {roleLabel(a.role)} · {sideLabel(a.side)}
            </span>
          </li>
        ))}
      </ul>

      <div className="mt-4 flex flex-col gap-1.5">
        {viewers.map((a) => (
          <Link
            key={a.id}
            href={`/meetings/${meeting.id}/as/${a.id}`}
            prefetch={FULL_PREFETCH}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[13px] font-medium text-slate-700 hover:border-accent-600 hover:text-accent-800"
          >
            View as {firstNameOf(a.name, a.id)} · {roleLabel(a.role)}
          </Link>
        ))}
      </div>
      <div className="mt-auto pt-3">
        <Link
          href={`/meetings/${meeting.id}/compare`}
          prefetch={FULL_PREFETCH}
          className="block rounded-md bg-accent-700 px-3 py-1.5 text-center text-[13px] font-medium text-white hover:bg-accent-800"
        >
          Compare
        </Link>
      </div>
    </li>
  );
}
