import type { Role } from "@/lib/meetings/context";
import type { Signal } from "@/lib/signals/schema";
import { hasRole, isExternalAttendee, isInternalAttendee } from "./meeting";
import type { MeetingAttendee, MeetingData } from "./types";

/**
 * Section membership predicates. Each is one clause of CLAUDE.md's "Sections per role", named so the
 * section config in `sections.ts` reads like the spec. Membership is not visibility: every member is still
 * projected for the viewer, and anything the viewer may not see is dropped there.
 */

export interface SectionContext {
  meeting: MeetingData;
  viewer: MeetingAttendee & { role: Role };
}
export type Member = (s: Signal, ctx: SectionContext) => boolean;

export const anyOf =
  (...members: Member[]): Member =>
  (s, ctx) =>
    members.some((m) => m(s, ctx));

// commitments
export const ownCommitment: Member = (s, { viewer }) => s.type === "commitment" && s.owner === viewer.id;
export const internalOwnedCommitment: Member = (s, { meeting }) =>
  s.type === "commitment" && isInternalAttendee(meeting, s.owner);
export const externalOwnedCommitment: Member = (s, { meeting }) =>
  s.type === "commitment" && isExternalAttendee(meeting, s.owner);
export const externalCommitmentNotFirm: Member = (s, ctx) =>
  externalOwnedCommitment(s, ctx) && s.type === "commitment" && s.strength !== "firm";
/** Someone else's commitment where the viewer is the beneficiary. */
export const commitmentToViewer: Member = (s, { viewer }) =>
  s.type === "commitment" && s.owner !== viewer.id && s.beneficiary === viewer.id;
/** Someone else's commitment to the viewer, to another internal attendee, or to nobody in particular. */
export const commitmentToViewerOrTeam: Member = (s, { meeting, viewer }) =>
  s.type === "commitment" &&
  s.owner !== viewer.id &&
  (s.beneficiary === null || s.beneficiary === viewer.id || isInternalAttendee(meeting, s.beneficiary));
export const candidateCommitment: Member = (s, { meeting }) =>
  s.type === "commitment" && hasRole(meeting, s.owner, "candidate");

// questions
/** A question to the viewer that is deferred or unanswered: the viewer owes an answer. */
export const openQuestionToViewer: Member = (s, { viewer }) =>
  s.type === "question" && s.directedTo === viewer.id && s.status !== "answered";
export const questionByViewer: Member = (s, { viewer }) => s.type === "question" && s.askedBy === viewer.id;
export const questionInvolvingViewer: Member = (s, { viewer }) =>
  s.type === "question" && (s.askedBy === viewer.id || s.directedTo === viewer.id);
export const externalQuestionNotAnswered: Member = (s, { meeting }) =>
  s.type === "question" && isExternalAttendee(meeting, s.askedBy) && s.status !== "answered";
export const candidateQuestion: Member = (s, { meeting }) =>
  s.type === "question" && hasRole(meeting, s.askedBy, "candidate");

// concerns
export const unresolvedConcern: Member = (s) => s.type === "concern" && s.status !== "resolved";
export const othersUnresolvedConcern: Member = (s, ctx) =>
  unresolvedConcern(s, ctx) && s.type === "concern" && s.raisedBy !== ctx.viewer.id;
export const concernByViewer: Member = (s, { viewer }) => s.type === "concern" && s.raisedBy === viewer.id;
export const candidateConcern: Member = (s, { meeting }) =>
  s.type === "concern" && hasRole(meeting, s.raisedBy, "candidate");

// decisions
export const anyDecision: Member = (s) => s.type === "decision";
export const madeDecision: Member = (s) => s.type === "decision" && s.status === "made";
export const conditionalDecision: Member = (s) => s.type === "decision" && s.status === "conditional";
export const decisionByViewer: Member = (s, { viewer }) => s.type === "decision" && s.decidedBy.includes(viewer.id);
export const conditionalDecisionByViewer: Member = (s, ctx) => conditionalDecision(s, ctx) && decisionByViewer(s, ctx);

/** Own commitments + questions to the viewer that are deferred or unanswered. Used by every "Your follow-ups". */
export const yourFollowUps: Member = anyOf(ownCommitment, openQuestionToViewer);

/** Unresolved concerns · external commitments that aren't firm · external questions not answered. */
export const dealBlocker: Member = anyOf(unresolvedConcern, externalCommitmentNotFirm, externalQuestionNotAnswered);
