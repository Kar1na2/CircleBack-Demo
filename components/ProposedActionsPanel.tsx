"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import useSWR from "swr";
import { sentMessage, type ProposalDto, type ProposalList } from "@/lib/perspectives/proposals";
import { STATIC_DEMO } from "@/lib/demo-mode";
import type { EvidenceRef } from "@/lib/perspectives/types";
import { approveProposal, fetchProposals, proposalsKey, swrOptions } from "@/lib/ui/api";
import { cn, firstNameOf, formatDate } from "@/lib/ui/format";
import { applyStaticApprovals, approveStatic, useStaticApprovals } from "@/lib/ui/static-approvals";
import { EvidenceChip, EvidenceChips } from "./EvidenceChip";
import { Pill } from "./Pill";
import type { People } from "./people";
import { useToast } from "./Toast";

/**
 * Full app: prefetch the whole page (cached page reads → instant navigation). Static export: Next's default
 * prefetch, which fetches the exported __next.*.txt segment files; a full prefetch would ask the static host for
 * `page/?_rsc=…`, which only a Next server can answer.
 */
const FULL_PREFETCH = STATIC_DEMO ? undefined : true;

/**
 * "Proposed actions" at the bottom of an internal view: deterministic proposals (CRM update, tracker tickets,
 * tasks) and the LLM email draft, each persisted as an OutboxItem. Nothing is sent until a person approves, and
 * every destination is a mock. The approved state comes from the server, so it survives reloads.
 */
export function ProposedActionsPanel({
  meetingId,
  viewerId,
  people,
}: {
  meetingId: string;
  viewerId: string;
  people: People;
}) {
  const key = proposalsKey(meetingId, viewerId);
  const { data: fetched, mutate } = useSWR(key, fetchProposals, swrOptions);
  const toast = useToast();
  const approvals = useStaticApprovals();
  if (!fetched) return null;
  // Static demo: the precomputed proposals, with this browser's approvals applied.
  const data = STATIC_DEMO ? applyStaticApprovals(fetched, approvals) : fetched;

  async function approve(p: ProposalDto, edits?: { subject: string; body: string }) {
    if (!p.id) return;
    if (STATIC_DEMO) {
      approveStatic(p.key, edits);
      toast(sentMessage(p.kind));
      return;
    }
    try {
      const result = await approveProposal(p.id, edits);
      const next = (list: ProposalList | undefined): ProposalList | undefined =>
        list && {
          ...list,
          proposals: list.proposals.map((x): ProposalDto => {
            if (x.key !== p.key) return x;
            const approved = { ...x, status: "approved" as const, approvedAt: result.approvedAt };
            return approved.kind === "email_draft" && approved.content && edits
              ? { ...approved, content: { ...approved.content, ...edits } }
              : approved;
          }),
        };
      await mutate(next, { revalidate: true });
      toast(result.message);
    } catch (err) {
      toast(`Couldn't approve: ${err instanceof Error ? err.message : "unknown error"}`, "error");
    }
  }

  const open = data.proposals.filter((p) => p.status !== "approved").length;
  return (
    <section
      id={panelId(viewerId)}
      data-section="proposed-actions"
      aria-label="Proposed actions"
      className="scroll-mt-3 rounded-lg border border-slate-200 bg-white"
    >
      <header className="flex items-center gap-2 border-b border-slate-100 px-4 py-2">
        <h3 className="text-[13px] font-semibold text-slate-800">Proposed actions</h3>
        <span className="rounded-full bg-slate-100 px-1.5 text-[11.5px] font-medium leading-[18px] tabular-nums text-slate-500">
          {open} to review
        </span>
        <span className="ml-auto text-[12px] text-slate-500">
          {STATIC_DEMO
            ? "Nothing is sent · approvals are kept in this browser"
            : "Nothing is sent until you approve · destinations are mocks"}
        </span>
      </header>
      {data.proposals.length === 0 ? (
        <p className="px-4 py-2.5 text-[13px] text-slate-400">Nothing here</p>
      ) : (
        <ul className="space-y-2.5 p-3">
          {data.proposals.map((p) => (
            <ProposalCard key={p.key} proposal={p} people={people} meetingId={meetingId} onApprove={approve} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** The panel's element id (one panel per viewer, so both compare panes can have one). */
const panelId = (viewerId: string) => `proposed-actions-${viewerId}`;

/**
 * "Proposed actions (N)" in the viewer header: scrolls the viewer's pane to the panel. Reads the same SWR entry as
 * the panel, so the count matches it.
 */
export function ProposedActionsLink({ meetingId, viewerId }: { meetingId: string; viewerId: string }) {
  const { data } = useSWR(proposalsKey(meetingId, viewerId), fetchProposals, swrOptions);
  if (!data) return null;
  return (
    <button
      type="button"
      data-actions-link=""
      onClick={() => {
        const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        document.getElementById(panelId(viewerId))?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
      }}
      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-accent-200 bg-accent-50 px-2 py-0.5 text-[12.5px] font-medium text-accent-800 hover:border-accent-500"
    >
      Proposed actions ({data.proposals.length})
      <span aria-hidden>↓</span>
    </button>
  );
}

function ProposalCard({
  proposal: p,
  people,
  meetingId,
  onApprove,
}: {
  proposal: ProposalDto;
  people: People;
  meetingId: string;
  onApprove: (p: ProposalDto, edits?: { subject: string; body: string }) => Promise<void>;
}) {
  if (p.kind === "email_draft") {
    // Remount when the server's text changes (a reset or a new draft), never while the person is typing.
    const version = `${p.status}:${p.content?.subject ?? ""}:${p.content?.body ?? ""}`;
    return <EmailCard key={version} proposal={p} meetingId={meetingId} onApprove={onApprove} />;
  }
  const heading = p.kind === "crm_update" ? "Update the deal record" : p.kind === "tracker_ticket" ? "New ticket" : "New task";
  return (
    <CardShell proposal={p} heading={heading} action={<ApproveButton proposal={p} onClick={() => onApprove(p)} />}>
      <dl className="divide-y divide-slate-100">
        {p.kind === "crm_update" && (
          <>
            <FieldDiff label="Next step">
              {p.content.nextStep ? (
                <DiffLine evidence={p.content.nextStep.evidence}>
                  {p.content.nextStep.text}
                  <Due due={p.content.nextStep.due} />
                </DiffLine>
              ) : (
                <NoChange />
              )}
            </FieldDiff>
            <FieldDiff label="Blockers">
              {p.content.blockers.length === 0 && <NoChange />}
              {p.content.blockers.map((b) => (
                <DiffLine key={b.signalId} evidence={b.evidence}>
                  {b.text}
                </DiffLine>
              ))}
            </FieldDiff>
            <FieldDiff label="Tasks">
              {p.content.tasks.length === 0 && <NoChange />}
              {p.content.tasks.map((t) => (
                <DiffLine key={t.signalIds.join("+")} evidence={t.evidence}>
                  {t.text}
                  <Due due={t.due} />
                </DiffLine>
              ))}
            </FieldDiff>
          </>
        )}
        {(p.kind === "tracker_ticket" || p.kind === "task") && (
          <>
            <FieldDiff label={p.kind === "task" ? "Task" : "Title"}>
              <DiffLine evidence={p.content.evidence}>{p.content.title}</DiffLine>
            </FieldDiff>
            {p.content.due && (
              <FieldDiff label="Due">
                <DiffLine>{formatDate(p.content.due)}</DiffLine>
              </FieldDiff>
            )}
            {p.content.beneficiary && (
              <FieldDiff label="For">
                <DiffLine>{people.who(p.content.beneficiary)}</DiffLine>
              </FieldDiff>
            )}
            {p.kind === "tracker_ticket" && p.content.unblocks && (
              <FieldDiff label="Unblocks">
                <DiffLine>
                  {p.content.unblocks.summary}{" "}
                  <span className="text-slate-500">({p.content.unblocks.decidedBy.map(people.who).join(", ")})</span>
                </DiffLine>
              </FieldDiff>
            )}
            {p.content.context && (
              <FieldDiff label="Context">
                <div className="flex items-start gap-2 text-[13px] leading-snug text-slate-600">
                  <p className="min-w-0 flex-1">
                    {people.who(p.content.context.askedBy)} asked: “{p.content.context.quote}”
                  </p>
                  <EvidenceChips evidence={p.content.context.evidence} />
                </div>
              </FieldDiff>
            )}
          </>
        )}
      </dl>
    </CardShell>
  );
}

function EmailCard({
  proposal: p,
  meetingId,
  onApprove,
}: {
  proposal: Extract<ProposalDto, { kind: "email_draft" }>;
  meetingId: string;
  onApprove: (p: ProposalDto, edits?: { subject: string; body: string }) => Promise<void>;
}) {
  const [subject, setSubject] = useState(p.content?.subject ?? "");
  const [body, setBody] = useState(p.content?.body ?? "");
  const approved = p.status === "approved";
  const recipientFirst = firstNameOf(p.recipient.name, p.recipient.id);
  const caption = (
    <Link
      href={`/meetings/${meetingId}/as/${p.recipient.id}`}
      prefetch={FULL_PREFETCH}
      data-draft-caption=""
      className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-accent-800 hover:underline"
    >
      <svg aria-hidden viewBox="0 0 16 16" className="size-3.5 fill-accent-700">
        <path d="M5 7V5a3 3 0 0 1 6 0v2h.5A1.5 1.5 0 0 1 13 8.5v5A1.5 1.5 0 0 1 11.5 15h-7A1.5 1.5 0 0 1 3 13.5v-5A1.5 1.5 0 0 1 4.5 7H5Zm1.5 0h3V5a1.5 1.5 0 0 0-3 0v2Z" />
      </svg>
      Built only from what {recipientFirst} can see
    </Link>
  );
  const disabled = !p.content || !subject.trim() || !body.trim();
  return (
    <CardShell
      proposal={p}
      heading={`Follow-up email to ${p.recipient.name}`}
      action={<ApproveButton proposal={p} disabled={disabled} onClick={() => onApprove(p, { subject, body })} />}
    >
      {!p.content ? (
        <div className="space-y-1.5 py-1">
          <p className="text-[13px] text-slate-500">{p.note}</p>
          {caption}
        </div>
      ) : (
        <div className="space-y-2 py-1" data-email-draft="">
          <div className="flex gap-4 text-[12.5px] text-slate-500">
            <span>
              To <span className="text-slate-800">{p.content.to.name}</span>
            </span>
            <span>
              From <span className="text-slate-800">{p.content.from.name}</span>
            </span>
          </div>
          <label className="flex items-center gap-2 text-[12.5px] text-slate-500">
            Subject
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              readOnly={approved}
              aria-label="Email subject"
              className="min-w-0 flex-1 rounded-md border border-slate-300 px-2 py-1 text-[13.5px] text-slate-900 read-only:bg-slate-50 focus:border-accent-600 focus:outline-none"
            />
          </label>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            readOnly={approved}
            aria-label="Email body"
            rows={Math.max(6, body.split("\n").length + 4)}
            className="block min-h-40 w-full resize-none rounded-md border border-slate-300 px-2.5 py-2 text-[13.5px] leading-[1.5] text-slate-900 field-sizing-content read-only:bg-slate-50 focus:border-accent-600 focus:outline-none"
          />
          <div className="flex items-center gap-3">
            {caption}
            <span className="ml-auto text-[11.5px] text-slate-400">
              {p.content.promptVersion} · {p.content.model}
            </span>
          </div>
        </div>
      )}
    </CardShell>
  );
}

function CardShell({
  proposal: p,
  heading,
  action,
  children,
}: {
  proposal: ProposalDto;
  heading: string;
  action: ReactNode;
  children: ReactNode;
}) {
  return (
    <li
      data-proposal={p.kind}
      data-status={p.status}
      className={cn("rounded-md border", p.status === "approved" ? "border-green-200 bg-green-50/30" : "border-slate-200 bg-white")}
    >
      <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-1.5">
        <Pill tone="outline">{p.destination}</Pill>
        <span className="text-[13px] font-medium text-slate-800">{heading}</span>
        <span className="ml-auto">{action}</span>
      </div>
      <div className="px-3 py-1">{children}</div>
    </li>
  );
}

function ApproveButton({ proposal: p, onClick, disabled }: { proposal: ProposalDto; onClick: () => void; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  if (p.status === "approved") {
    return (
      <span data-approved="" className="inline-flex items-center gap-1 text-[12.5px] font-medium text-green-800">
        <svg aria-hidden viewBox="0 0 16 16" className="size-3.5 fill-green-700">
          <path d="M6.2 11.4 2.8 8l1.1-1.1 2.3 2.3 5.9-5.9L13.2 4.4z" />
        </svg>
        Approved
      </span>
    );
  }
  if (p.status === "unavailable") return <span className="text-[12px] text-slate-400">Not available</span>;
  return (
    <button
      type="button"
      data-approve=""
      disabled={disabled || busy}
      onClick={async () => {
        setBusy(true);
        try {
          await onClick();
        } finally {
          setBusy(false);
        }
      }}
      className="cursor-pointer rounded-md bg-accent-700 px-3 py-1 text-[12.5px] font-medium text-white hover:bg-accent-800 disabled:cursor-default disabled:opacity-50"
    >
      {busy ? "Approving…" : "Approve"}
    </button>
  );
}

function FieldDiff({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[76px_1fr] gap-x-3 py-1.5">
      <dt className="pt-0.5 text-[11.5px] font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="min-w-0 space-y-1">{children}</dd>
    </div>
  );
}

/** An added value, shown as a diff line against the (empty) mock record. */
function DiffLine({ children, evidence }: { children: ReactNode; evidence?: readonly EvidenceRef[] }) {
  return (
    <div className="flex items-start gap-2 rounded bg-green-50 px-1.5 py-0.5 text-[13px] leading-snug text-slate-800">
      <span aria-label="added" className="select-none font-mono text-green-700">
        +
      </span>
      <span className="min-w-0 flex-1">{children}</span>
      {evidence && evidence.length > 0 && <EvidenceChip evidence={evidence[0]} />}
    </div>
  );
}

function NoChange() {
  return <p className="text-[13px] text-slate-400">No change</p>;
}

function Due({ due }: { due: string | null }) {
  return due ? <span className="ml-2 text-slate-500">· due {formatDate(due)}</span> : null;
}
