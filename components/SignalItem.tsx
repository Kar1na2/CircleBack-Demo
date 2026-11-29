"use client";

import type { ReactNode } from "react";
import type {
  CrmUpdateItem,
  EvidenceRef,
  ExternalItem,
  InternalCommitmentItem,
  InternalConcernItem,
  InternalDecisionItem,
  InternalItem,
  InternalQuestionItem,
  RubricRowItem,
  SectionEmphasis,
} from "@/lib/perspectives/types";
import { cn, formatDate } from "@/lib/ui/format";
import { EvidenceChip, EvidenceChips } from "./EvidenceChip";
import { Pill, type PillTone } from "./Pill";
import type { People } from "./people";

/**
 * One item in a section. Internal and external items are separate types with separate renderers: an external
 * item has no strength, condition, topic or summary field to render (decisions excepted), so nothing here
 * can show one. Everything shown comes from the server's projection; nothing is computed or hidden here.
 */

type Props =
  | { side: "internal"; item: InternalItem; emphasis: SectionEmphasis | null; people: People }
  | { side: "external"; item: ExternalItem; people: People };

export function SignalItem(props: Props) {
  return props.side === "internal" ? (
    <InternalSignalItem item={props.item} emphasis={props.emphasis} people={props.people} />
  ) : (
    <ExternalSignalItem item={props.item} people={props.people} />
  );
}

// ── Labels ──────────────────────────────────────────────────────────────────────────────────────

const QUESTION_STATUS: Record<InternalQuestionItem["status"], [string, PillTone]> = {
  answered: ["Answered", "green"],
  deferred: ["Deferred", "amber"],
  unanswered: ["Unanswered", "amber"],
};
const CONCERN_STATUS: Record<InternalConcernItem["status"], [string, PillTone]> = {
  resolved: ["Resolved", "green"],
  partially_addressed: ["Partly addressed", "amber"],
  open: ["Open", "amber"],
};
const DECISION_STATUS: Record<InternalDecisionItem["status"], [string, PillTone]> = {
  made: ["Agreed", "green"],
  conditional: ["Conditional", "blue-outline"],
};
const STRENGTH: Record<InternalCommitmentItem["strength"], [string, PillTone]> = {
  firm: ["Firm", "outline"],
  conditional: ["Conditional", "blue-outline"],
  tentative: ["Tentative", "amber-outline"],
};
const TOPIC: Record<InternalConcernItem["topic"], string> = {
  price: "Price",
  timeline: "Timeline",
  integration: "Integration",
  security: "Security",
  competition: "Competition",
  risk: "Risk",
  scope: "Scope",
  other: "Other",
};
const EXTERNAL_TONE: Record<"Answered" | "Still open" | "Agreed" | "Pending", PillTone> = {
  Answered: "green",
  "Still open": "amber",
  Agreed: "green",
  Pending: "amber-outline",
};

function StatusPill([label, tone]: [string, PillTone]) {
  return <Pill tone={tone}>{label}</Pill>;
}

function DuePill({ due }: { due: string | null }) {
  return due ? <Pill tone="outline">Due {formatDate(due)}</Pill> : null;
}

function OwnerMeta({ owner, beneficiary, people }: { owner: string; beneficiary: string | null; people: People }) {
  return (
    <>
      <Pill tone="neutral" title="Owner">
        {people.who(owner)}
      </Pill>
      {beneficiary && <span>for {people.who(beneficiary)}</span>}
    </>
  );
}

// ── Layout pieces ───────────────────────────────────────────────────────────────────────────────

function ItemRow({
  primary,
  secondary,
  meta,
  evidence,
  children,
  testId,
}: {
  primary: ReactNode;
  secondary?: ReactNode;
  meta?: ReactNode;
  evidence: readonly EvidenceRef[];
  children?: ReactNode;
  testId: string;
}) {
  return (
    <li className="py-2.5" data-item={testId}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[14px] leading-snug text-slate-900">{primary}</p>
          {secondary && <p className="mt-0.5 text-[13px] leading-snug text-slate-500">{secondary}</p>}
          {meta && <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12.5px] text-slate-500">{meta}</div>}
        </div>
        <EvidenceChips evidence={evidence} />
      </div>
      {children}
    </li>
  );
}

/** A quote someone else said in reply (or the quotes behind a rubric topic), with its own chip. */
function QuoteLine({ evidence, people, arrow = true }: { evidence: EvidenceRef; people: People; arrow?: boolean }) {
  return (
    <div className="mt-1.5 flex items-start gap-3 text-[13px] leading-snug">
      <p className={cn("min-w-0 flex-1 text-slate-600", arrow && "pl-4 -indent-4")}>
        {arrow && <span className="inline-block w-4 indent-0 text-slate-400">↳</span>}
        <span className="font-medium text-slate-700">{people.speakerOf(evidence.segment)}:</span> “{evidence.quote}”
      </p>
      <EvidenceChip evidence={evidence} />
    </div>
  );
}

function Replies({ evidence, people }: { evidence: readonly EvidenceRef[]; people: People }) {
  return evidence.map((e) => <QuoteLine key={`${e.segment}:${e.quote}`} evidence={e} people={people} />);
}

// ── Internal items ──────────────────────────────────────────────────────────────────────────────

function InternalSignalItem({
  item,
  emphasis,
  people,
}: {
  item: InternalItem;
  emphasis: SectionEmphasis | null;
  people: People;
}) {
  switch (item.type) {
    case "commitment":
      return <InternalCommitment item={item} people={people} />;
    case "decision": {
      const byCondition = emphasis === "condition" && item.condition;
      return (
        <ItemRow
          testId="decision"
          primary={byCondition ? item.condition : item.summary}
          secondary={byCondition ? item.summary : item.condition ? `Condition: ${item.condition}` : null}
          meta={
            <>
              {StatusPill(DECISION_STATUS[item.status])}
              <span>by {item.decidedBy.map(people.who).join(", ")}</span>
            </>
          }
          evidence={item.evidence}
        />
      );
    }
    case "question":
      return (
        <ItemRow
          testId="question"
          primary={item.summary}
          meta={
            <>
              <Pill tone="neutral" title="Asked by → asked of">
                {people.who(item.askedBy)}
                {item.directedTo ? ` → ${people.who(item.directedTo)}` : ""}
              </Pill>
              {StatusPill(QUESTION_STATUS[item.status])}
            </>
          }
          evidence={item.evidence}
        >
          <Replies evidence={item.answerEvidence} people={people} />
        </ItemRow>
      );
    case "concern":
      return (
        <ItemRow
          testId="concern"
          primary={item.summary}
          meta={
            <>
              <Pill tone="neutral" title="Raised by">
                {people.who(item.raisedBy)}
              </Pill>
              <Pill tone="outline" title="Topic">
                {TOPIC[item.topic]}
              </Pill>
              {StatusPill(CONCERN_STATUS[item.status])}
            </>
          }
          evidence={item.evidence}
        >
          <Replies evidence={item.resolutionEvidence} people={people} />
        </ItemRow>
      );
    case "coverage":
      return <ItemRow testId="coverage" primary={item.summary} evidence={item.evidence} />;
    case "rubric":
      return <RubricRow item={item} people={people} />;
    case "crm_update":
      return <CrmUpdate item={item} />;
  }
}

function InternalCommitment({ item, people }: { item: InternalCommitmentItem; people: People }) {
  const q = item.pairedQuestion;
  return (
    <ItemRow
      testId="commitment"
      primary={item.action}
      secondary={item.condition ? `Condition: ${item.condition}` : null}
      meta={
        <>
          <OwnerMeta owner={item.owner} beneficiary={item.beneficiary} people={people} />
          <DuePill due={item.due} />
          {StatusPill(STRENGTH[item.strength])}
        </>
      }
      evidence={item.evidence}
    >
      {q && (
        <div
          data-paired-question=""
          className="mt-2 flex items-start gap-3 rounded-md bg-slate-50 px-2.5 py-1.5 text-[13px] leading-snug ring-1 ring-inset ring-slate-200"
        >
          <p className="min-w-0 flex-1 text-slate-600">
            <span className="font-medium text-slate-700">{people.who(q.askedBy)} asked:</span> “{q.evidence[0].quote}”{" "}
            <span className="ml-1 inline-block align-[1px]">{StatusPill(QUESTION_STATUS[q.status])}</span>
          </p>
          <EvidenceChips evidence={q.evidence} />
        </div>
      )}
    </ItemRow>
  );
}

function RubricRow({ item, people }: { item: RubricRowItem; people: People }) {
  const quotes = item.coverage.flatMap((c) => c.evidence);
  return (
    <li className="py-2.5" data-item="rubric" data-rubric-key={item.rubricKey}>
      <p className="text-[14px] font-medium leading-snug text-slate-900">{item.label}</p>
      {quotes.length === 0 ? (
        <p className="mt-1.5 rounded-md border border-dashed border-slate-300 px-2.5 py-1 text-[13px] text-slate-500">
          {item.note}
        </p>
      ) : (
        quotes.map((e) => <QuoteLine key={`${e.segment}:${e.quote}`} evidence={e} people={people} arrow={false} />)
      )}
    </li>
  );
}

function CrmUpdate({ item }: { item: CrmUpdateItem }) {
  return (
    <li className="py-3" data-item="crm_update">
      <div className="overflow-hidden rounded-md border border-slate-200">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-[12.5px]">
          <span className="font-medium text-slate-700">{item.destination} · proposed update</span>
          <span className="text-slate-500">Built from the items above · not sent</span>
        </div>
        <dl className="divide-y divide-slate-100 text-[13px]">
          <CrmRow label="Next step">
            {item.nextStep ? (
              <CrmEntry text={item.nextStep.text} due={item.nextStep.due} evidence={item.nextStep.evidence} />
            ) : (
              <p className="text-slate-400">None</p>
            )}
          </CrmRow>
          <CrmRow label="Blockers">
            {item.blockers.length === 0 && <p className="text-slate-400">None</p>}
            {item.blockers.map((b) => (
              <CrmEntry key={b.signalId} text={b.text} due={null} evidence={b.evidence} />
            ))}
          </CrmRow>
          <CrmRow label="Tasks">
            {item.tasks.length === 0 && <p className="text-slate-400">None</p>}
            {item.tasks.map((t) => (
              <CrmEntry key={t.signalIds.join("+")} text={t.text} due={t.due} evidence={t.evidence} />
            ))}
          </CrmRow>
        </dl>
      </div>
    </li>
  );
}

function CrmRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[84px_1fr] gap-x-3 px-3 py-2">
      <dt className="pt-0.5 text-[12px] font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="min-w-0 space-y-1.5">{children}</dd>
    </div>
  );
}

function CrmEntry({ text, due, evidence }: { text: string; due: string | null; evidence: readonly EvidenceRef[] }) {
  return (
    <div className="flex items-start gap-3">
      <p className="min-w-0 flex-1 leading-snug text-slate-800">
        {text}
        {due && (
          <span className="ml-2 inline-block align-[1px]">
            <DuePill due={due} />
          </span>
        )}
      </p>
      <EvidenceChips evidence={evidence} />
    </div>
  );
}

// ── External items ──────────────────────────────────────────────────────────────────────────────

function ExternalSignalItem({ item, people }: { item: ExternalItem; people: People }) {
  switch (item.type) {
    case "decision":
      return (
        <ItemRow
          testId="decision"
          primary={item.summary}
          meta={<Pill tone={EXTERNAL_TONE[item.status]}>{item.status}</Pill>}
          evidence={item.evidence}
        />
      );
    case "commitment":
      return (
        <ItemRow
          testId="commitment"
          primary={item.action}
          meta={
            <>
              <OwnerMeta owner={item.owner} beneficiary={item.beneficiary} people={people} />
              <DuePill due={item.due} />
            </>
          }
          evidence={item.evidence}
        />
      );
    case "question":
    case "concern":
      return (
        <ItemRow
          testId={item.type}
          primary={`“${item.evidence[0].quote}”`}
          meta={
            <>
              <span>
                {people.speakerOf(item.evidence[0].segment)} {item.type === "question" ? "asked" : "said"}
              </span>
              <Pill tone={EXTERNAL_TONE[item.status]}>{item.status}</Pill>
            </>
          }
          evidence={item.evidence}
        >
          <Replies evidence={item.type === "question" ? item.answerEvidence : item.resolutionEvidence} people={people} />
        </ItemRow>
      );
  }
}
