import type { ConcernStatus, DecisionStatus, Evidence, QuestionStatus, Signal } from "@/lib/signals/schema";
import { PerspectiveError } from "./meeting";
import type {
  EvidenceRef,
  ExternalDecisionStatus,
  ExternalItem,
  ExternalStatus,
  ExternalViewer,
  InternalSignalItem,
  InternalViewer,
  MeetingData,
} from "./types";

/**
 * project(signal, viewer, meeting): the one place that decides what a viewer may see of a signal.
 * Implements CLAUDE.md's "Perspectives" field table exactly:
 *
 * | type       | internal viewer   | external viewer                                                          |
 * |------------|-------------------|--------------------------------------------------------------------------|
 * | decision   | all fields        | summary, Agreed/Pending, evidence (never the condition)                  |
 * | commitment | all fields        | owner, beneficiary, action, due, evidence                                |
 * | question   | all fields        | if askedBy/directedTo is the viewer: quote, Answered/Still open, answerEvidence |
 * | concern    | all fields        | if raisedBy is the viewer and topic ≠ competition: quote, Answered/Still open, reply quote |
 * | coverage   | interviewer only  | never                                                                    |
 *
 * External items are built field by field. Nothing is spread from a signal, and the external item types
 * forbid every internal-only key, so a leak doesn't compile.
 */
export function project(signal: Signal, viewer: InternalViewer, meeting: MeetingData): InternalSignalItem | null;
export function project(signal: Signal, viewer: ExternalViewer, meeting: MeetingData): ExternalItem | null;
export function project(
  signal: Signal,
  viewer: InternalViewer | ExternalViewer,
  meeting: MeetingData,
): InternalSignalItem | ExternalItem | null {
  return viewer.side === "internal"
    ? projectInternal(signal, viewer, meeting)
    : projectExternal(signal, viewer, meeting);
}

/** Adds the segment's timestamp to each quote. A quote that points at a missing segment fails loudly. */
export function evidenceRefs(evidence: readonly Evidence[], meeting: Pick<MeetingData, "id" | "segments">): EvidenceRef[] {
  return evidence.map((e) => {
    const seg = meeting.segments[e.segment];
    if (!seg || seg.idx !== e.segment) {
      throw new PerspectiveError("bad_evidence", `${meeting.id}: evidence cites missing segment ${e.segment}`);
    }
    return { segment: e.segment, quote: e.quote, timestamp: seg.timestamp };
  });
}

export function externalQuestionStatus(status: QuestionStatus): ExternalStatus {
  return status === "answered" ? "Answered" : "Still open";
}

/** A conditional decision is "Pending" for an external viewer, who never sees the condition itself. */
export function externalDecisionStatus(status: DecisionStatus): ExternalDecisionStatus {
  return status === "made" ? "Agreed" : "Pending";
}

/** Only a resolved concern counts as answered; partially addressed is still open. */
export function externalConcernStatus(status: ConcernStatus): ExternalStatus {
  return status === "resolved" ? "Answered" : "Still open";
}

export function projectInternal(
  signal: Signal,
  viewer: InternalViewer,
  meeting: MeetingData,
): InternalSignalItem | null {
  const evidence = evidenceRefs(signal.evidence, meeting);
  switch (signal.type) {
    case "commitment":
      return {
        type: "commitment",
        id: signal.id,
        summary: signal.summary,
        evidence,
        owner: signal.owner,
        beneficiary: signal.beneficiary,
        action: signal.action,
        due: signal.due,
        strength: signal.strength,
        condition: signal.condition,
        pairedQuestion: null,
      };
    case "decision":
      return {
        type: "decision",
        id: signal.id,
        summary: signal.summary,
        evidence,
        decidedBy: signal.decidedBy,
        status: signal.status,
        condition: signal.condition,
      };
    case "question":
      return {
        type: "question",
        id: signal.id,
        summary: signal.summary,
        evidence,
        askedBy: signal.askedBy,
        directedTo: signal.directedTo,
        status: signal.status,
        answerEvidence: evidenceRefs(signal.answerEvidence, meeting),
      };
    case "concern":
      return {
        type: "concern",
        id: signal.id,
        summary: signal.summary,
        evidence,
        raisedBy: signal.raisedBy,
        topic: signal.topic,
        status: signal.status,
        resolutionEvidence: evidenceRefs(signal.resolutionEvidence, meeting),
      };
    case "coverage":
      if (viewer.role !== "interviewer") return null;
      return { type: "coverage", id: signal.id, summary: signal.summary, evidence, rubricKey: signal.rubricKey };
  }
}

export function projectExternal(signal: Signal, viewer: ExternalViewer, meeting: MeetingData): ExternalItem | null {
  switch (signal.type) {
    case "decision":
      return {
        type: "decision",
        id: signal.id,
        summary: signal.summary,
        status: externalDecisionStatus(signal.status),
        evidence: evidenceRefs(signal.evidence, meeting),
      };
    case "commitment":
      return {
        type: "commitment",
        id: signal.id,
        owner: signal.owner,
        beneficiary: signal.beneficiary,
        action: signal.action,
        due: signal.due,
        evidence: evidenceRefs(signal.evidence, meeting),
      };
    case "question":
      if (signal.askedBy !== viewer.id && signal.directedTo !== viewer.id) return null;
      return {
        type: "question",
        id: signal.id,
        status: externalQuestionStatus(signal.status),
        evidence: evidenceRefs(signal.evidence, meeting),
        answerEvidence: evidenceRefs(signal.answerEvidence, meeting),
      };
    case "concern":
      if (signal.raisedBy !== viewer.id || signal.topic === "competition") return null;
      return {
        type: "concern",
        id: signal.id,
        status: externalConcernStatus(signal.status),
        evidence: evidenceRefs(signal.evidence, meeting),
        resolutionEvidence: evidenceRefs(signal.resolutionEvidence, meeting),
      };
    case "coverage":
      return null;
  }
}
