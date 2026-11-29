import type { Role } from "@/lib/meetings/context";
import type { Signal } from "@/lib/signals/schema";
import { proposeCrmUpdate } from "./crm";
import {
  anyDecision,
  anyOf,
  candidateCommitment,
  candidateConcern,
  candidateQuestion,
  commitmentToViewer,
  commitmentToViewerOrTeam,
  concernByViewer,
  conditionalDecision,
  conditionalDecisionByViewer,
  dealBlocker,
  decisionByViewer,
  externalOwnedCommitment,
  internalOwnedCommitment,
  madeDecision,
  othersUnresolvedConcern,
  ownCommitment,
  questionByViewer,
  questionInvolvingViewer,
  unresolvedConcern,
  yourFollowUps,
  type Member,
  type SectionContext,
} from "./membership";
import { externalNames, vendorName, type ExternalRole, type InternalRole } from "./meeting";
import { pairQuestionsWithCommitments } from "./pairing";
import {
  NOT_DISCUSSED_NOTE,
  type EvidenceRef,
  type ExternalItem,
  type ExternalSection,
  type ExternalViewer,
  type InternalCommitmentItem,
  type InternalCoverageItem,
  type InternalSection,
  type InternalSignalItem,
  type InternalViewer,
  type MeetingData,
  type RubricRowItem,
  type SectionEmphasis,
} from "./types";
import { projectExternal, projectInternal } from "./visibility";

/**
 * Role → ordered sections (CLAUDE.md "Sections per role"). Membership lives in `membership.ts`; this file
 * only lists which clause each section uses, so there are no per-role branches anywhere else.
 *
 * One appearance per view: a signal is listed only in the first section (config order) that claims it. A
 * question attached to its paired commitment as context is not an appearance. The CRM proposal is exempt.
 */

type Title = string | ((ctx: SectionContext) => string);

/** A section whose items are signals chosen by a membership predicate. */
interface SignalSectionConfig {
  id: string;
  title: Title;
  members: Member;
  emphasis?: SectionEmphasis;
}
/** A section built from the whole meeting rather than from a predicate. */
interface BuiltSectionConfig {
  id: string;
  title: Title;
  build: "rubric_coverage" | "crm_update";
}
export type InternalSectionConfig = SignalSectionConfig | BuiltSectionConfig;
export type ExternalSectionConfig = Omit<SignalSectionConfig, "emphasis">;

const followUps: SignalSectionConfig = { id: "your-follow-ups", title: "Your follow-ups", members: yourFollowUps };

export const INTERNAL_SECTIONS: Readonly<Record<InternalRole, readonly InternalSectionConfig[]>> = {
  salesperson: [
    { id: "deal-blockers", title: "Deal blockers", members: dealBlocker },
    followUps,
    {
      id: "customer-commitments",
      title: ({ meeting }) => `What ${externalNames(meeting)} committed to`,
      members: externalOwnedCommitment,
    },
    { id: "decisions", title: "Decisions", members: anyDecision },
    { id: "proposed-crm-updates", title: "Proposed CRM updates", build: "crm_update" },
  ],
  presenter: [
    { id: "approval", title: "What it takes to get approval", members: conditionalDecision, emphasis: "condition" },
    { id: "concerns-to-address", title: "Concerns to address", members: othersUnresolvedConcern },
    followUps,
    { id: "waiting-on-others", title: "Waiting on others", members: commitmentToViewer },
    { id: "decided", title: "Decided", members: madeDecision },
  ],
  executive: [
    { id: "your-decisions", title: "Your decisions", members: decisionByViewer },
    {
      id: "what-you-asked-for",
      title: "What you asked for",
      members: anyOf(questionByViewer, conditionalDecisionByViewer),
      emphasis: "condition",
    },
    { id: "owed-to-you", title: "Owed to you or the team", members: commitmentToViewerOrTeam },
    followUps,
    { id: "open-concerns", title: "Open concerns", members: unresolvedConcern },
  ],
  interviewer: [
    { id: "rubric-coverage", title: "Rubric coverage", build: "rubric_coverage" },
    { id: "candidate-questions", title: "Candidate's questions", members: candidateQuestion },
    { id: "candidate-points", title: "Points the candidate raised", members: candidateConcern },
    followUps,
    { id: "candidate-will-send", title: "Candidate will send", members: candidateCommitment },
  ],
};

export const EXTERNAL_SECTIONS: Readonly<Record<ExternalRole, readonly ExternalSectionConfig[]>> = {
  customer: [
    { id: "what-we-agreed", title: "What we agreed", members: anyDecision },
    { id: "owed-to-you", title: ({ meeting }) => `What ${vendorName(meeting)} owes you`, members: internalOwnedCommitment },
    { id: "you-said-youd-do", title: "What you said you'd do", members: ownCommitment },
    { id: "your-questions", title: "Your questions", members: questionInvolvingViewer },
    { id: "points-you-raised", title: "Points you raised", members: concernByViewer },
  ],
  candidate: [
    { id: "next-steps", title: "Next steps", members: internalOwnedCommitment },
    { id: "your-questions", title: "Your questions", members: questionInvolvingViewer },
    { id: "you-said-youd-send", title: "What you said you'd send", members: ownCommitment },
    { id: "points-you-raised", title: "Points you raised", members: concernByViewer },
  ],
};

/** Shown above the interviewer's sections. Kept out of `sections`, which hold evidence only. */
export const BANNERS: Readonly<Partial<Record<Role, string>>> = {
  interviewer: "Evidence only — no scores, ratings, recommendations, or emotion inference.",
};

const TYPE_ORDER = ["decision", "commitment", "question", "concern", "coverage"] as const;

/** Items are sorted by first evidence timestamp (then segment, type, id, so the order is total). */
export function byFirstEvidence<T extends { type: string; id: string; evidence: EvidenceRef[] }>(a: T, b: T): number {
  const ea = a.evidence[0];
  const eb = b.evidence[0];
  return (
    ea.timestamp - eb.timestamp ||
    ea.segment - eb.segment ||
    TYPE_ORDER.indexOf(a.type as (typeof TYPE_ORDER)[number]) - TYPE_ORDER.indexOf(b.type as (typeof TYPE_ORDER)[number]) ||
    a.id.localeCompare(b.id)
  );
}

function titleOf(title: Title, ctx: SectionContext): string {
  return typeof title === "string" ? title : title(ctx);
}

/**
 * Pairing in internal views: every commitment that has a paired question carries it as context, wherever
 * the commitment appears. If the question is also in the same section, it isn't listed separately (the pair
 * renders as one item). Returns the items and the ids of the questions absorbed that way.
 */
export function attachPairs(
  items: readonly InternalSignalItem[],
  pairs: ReadonlyMap<string, string>,
  meeting: MeetingData,
  viewer: InternalViewer,
): { items: InternalSignalItem[]; absorbed: Set<string> } {
  const questionFor = new Map<string, string>(); // commitment id → question id
  for (const [q, c] of pairs) questionFor.set(c, q);

  const inSection = new Set(items.map((i) => i.id));
  const absorbed = new Set<string>();
  const withContext = items.map((item): InternalSignalItem => {
    if (item.type !== "commitment") return item;
    const qid = questionFor.get(item.id);
    const signal = qid ? meeting.signals.find((s) => s.id === qid) : undefined;
    const question = signal ? projectInternal(signal, viewer, meeting) : null;
    if (!qid || question?.type !== "question") return item;
    if (inSection.has(qid)) absorbed.add(qid);
    const paired: InternalCommitmentItem = { ...item, pairedQuestion: question };
    return paired;
  });
  return { items: withContext.filter((i) => !absorbed.has(i.id)), absorbed };
}

function rubricRows(meeting: MeetingData, viewer: InternalViewer): RubricRowItem[] {
  return meeting.rubric.map((r) => {
    const coverage = meeting.signals
      .filter((s) => s.type === "coverage" && s.rubricKey === r.key)
      .map((s) => projectInternal(s, viewer, meeting))
      .filter((i): i is InternalCoverageItem => i?.type === "coverage")
      .sort(byFirstEvidence);
    return {
      type: "rubric",
      rubricKey: r.key,
      label: r.label,
      coverage,
      note: coverage.length ? null : NOT_DISCUSSED_NOTE,
    };
  });
}

/** The section's members that no earlier section in this view has claimed. */
function unclaimed(meeting: MeetingData, member: Member, ctx: SectionContext, claimed: ReadonlySet<string>): Signal[] {
  return meeting.signals.filter((s) => !claimed.has(s.id) && member(s, ctx));
}

export function buildInternalSections(meeting: MeetingData, viewer: InternalViewer): InternalSection[] {
  if (!isInternalRoleKey(viewer.role)) throw new Error(`no internal sections for role ${viewer.role}`);
  const ctx: SectionContext = { meeting, viewer };
  const pairs = pairQuestionsWithCommitments(meeting.signals);
  const claimed = new Set<string>();

  return INTERNAL_SECTIONS[viewer.role].map((cfg): InternalSection => {
    const title = titleOf(cfg.title, ctx);
    if ("build" in cfg) {
      if (cfg.build === "rubric_coverage") {
        // A checklist: kept in rubric order, including keys that never came up.
        const rows = rubricRows(meeting, viewer);
        for (const row of rows) for (const c of row.coverage) claimed.add(c.id);
        return { id: cfg.id, title, emphasis: null, items: rows };
      }
      // Proposed actions are exempt from the one-appearance rule: they neither claim nor skip signals.
      const crm = proposeCrmUpdate(meeting, viewer);
      return { id: cfg.id, title, emphasis: null, items: crm ? [crm] : [] };
    }
    const projected = unclaimed(meeting, cfg.members, ctx, claimed)
      .map((s) => projectInternal(s, viewer, meeting))
      .filter((i): i is InternalSignalItem => i !== null);
    const { items } = attachPairs(projected, pairs, meeting, viewer);
    for (const i of items) claimed.add(i.id); // absorbed questions are context, not appearances
    return { id: cfg.id, title, emphasis: cfg.emphasis ?? null, items: items.sort(byFirstEvidence) };
  });
}

export function buildExternalSections(meeting: MeetingData, viewer: ExternalViewer): ExternalSection[] {
  if (!isExternalRoleKey(viewer.role)) throw new Error(`no external sections for role ${viewer.role}`);
  const ctx: SectionContext = { meeting, viewer };
  const claimed = new Set<string>();
  return EXTERNAL_SECTIONS[viewer.role].map((cfg): ExternalSection => {
    const items = unclaimed(meeting, cfg.members, ctx, claimed)
      .map((s) => projectExternal(s, viewer, meeting))
      .filter((i): i is ExternalItem => i !== null)
      .sort(byFirstEvidence);
    for (const i of items) claimed.add(i.id);
    return { id: cfg.id, title: titleOf(cfg.title, ctx), items };
  });
}

function isInternalRoleKey(role: Role): role is InternalRole {
  return Object.hasOwn(INTERNAL_SECTIONS, role);
}
function isExternalRoleKey(role: Role): role is ExternalRole {
  return Object.hasOwn(EXTERNAL_SECTIONS, role);
}
