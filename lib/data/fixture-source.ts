import "server-only";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { signBody } from "@/lib/circleback/signature";
import type { MeetingRecords } from "@/lib/meetings/records";
import { PerspectiveError, resolveViewer, toMeetingData } from "@/lib/perspectives/meeting";
import { proposalDto, proposeActions, type EmailContent, type ProposalList } from "@/lib/perspectives/proposals";
import {
  isExternalView,
  type CompareView,
  type MeetingData,
  type MeetingSummary,
  type PerspectiveView,
  type WebhookDeliveryDto,
} from "@/lib/perspectives/types";
import { buildCompare, buildView } from "@/lib/perspectives/view";
import { loadMeetingContext } from "@/lib/server/context";
import { draftInputHash, draftRecordSchema } from "@/lib/server/draft-input";
import { buildExtractionInput, computeInputHash } from "@/lib/server/extraction/input";
import { configuredModel } from "@/lib/server/extraction/model";
import { extractionRecordSchema, validateRawOutput } from "@/lib/server/extraction/record";
import { PROMPT_VERSION } from "@/lib/server/prompts/extraction";
import { processDelivery, type DeliveryLog, type DeliveryStore, type RawPayload } from "@/lib/server/webhook-core";
import { meetingIdParamSchema, viewParamsSchema, type ApiFailure, type ApiResult, type DataSource } from "./source";

/**
 * The static demo's data, built once per build from the committed fixtures by the same code the full app runs:
 * 1. Each fixture body is signed with a throwaway key made for this build (never read from the environment) and
 *    delivered twice through the webhook core (HMAC verification, Zod, dedupe), into an in-memory store. The
 *    director strip's "2 deliveries · signature valid · 1 duplicate ignored" is therefore computed, not typed in.
 * 2. Each extraction's stored raw model output goes through the validation pipeline again, and must reproduce the
 *    committed signals and hash for this prompt version and model. Drift fails the build.
 * 3. Views, compares and proposals come from the same projection code as the API.
 * 4. Email drafts come from fixtures/drafts, each checked against the hash of the recipient's view.
 * It imports no database client and reads no secret (tests/static-source.test.ts walks its import graph).
 */

const FIXTURES = path.join(process.cwd(), "fixtures");
const readJson = (...p: string[]): unknown => JSON.parse(readFileSync(path.join(FIXTURES, ...p), "utf8"));

interface StoredDelivery extends DeliveryLog {
  seq: number;
  receivedAt: string;
}

/** The webhook store, in memory: meetings by id and the delivery log. */
class MemoryStore implements DeliveryStore {
  readonly meetings = new Map<string, MeetingRecords>();
  readonly deliveries: StoredDelivery[] = [];
  loadContext = loadMeetingContext;
  async hasMeeting(id: string) {
    return this.meetings.has(id);
  }
  async storeMeeting(records: MeetingRecords, _raw: RawPayload, delivery: DeliveryLog) {
    if (this.meetings.has(records.meeting.id)) return "duplicate" as const;
    this.meetings.set(records.meeting.id, records);
    this.record(delivery);
    return "stored" as const;
  }
  async logDelivery(entry: DeliveryLog) {
    this.record(entry);
  }
  private record(entry: DeliveryLog) {
    this.deliveries.push({ ...entry, seq: this.deliveries.length + 1, receivedAt: new Date().toISOString() });
  }
}

interface DemoMeeting {
  data: MeetingData;
  deliveries: WebhookDeliveryDto[];
}
interface Demo {
  meetings: Map<string, DemoMeeting>;
  summaries: MeetingSummary[];
}

async function buildDemo(): Promise<Demo> {
  const secret = randomBytes(32).toString("hex"); // this build only; the demo never sees a real signing secret
  const store = new MemoryStore();
  const files = readdirSync(path.join(FIXTURES, "payloads"))
    .filter((f) => f.endsWith(".json"))
    .sort();
  for (const file of files) {
    const body = readFileSync(path.join(FIXTURES, "payloads", file));
    const signature = signBody(body, secret);
    for (const attempt of ["delivery", "retry"]) {
      const result = await processDelivery(body, signature, secret, store);
      if (result.status !== 200) {
        throw new Error(`static demo: ${file} ${attempt} → ${result.status} ${JSON.stringify(result.body)}`);
      }
    }
  }

  const model = configuredModel();
  const meetings = new Map<string, DemoMeeting>();
  for (const [id, records] of store.meetings) {
    const ctx = await loadMeetingContext(id);
    if (!ctx.ok) throw new Error(`static demo: ${ctx.reason}`);
    const input = buildExtractionInput(records, ctx.context);
    const stored = extractionRecordSchema.parse(readJson("extractions", `${id}.json`));
    if (stored.inputHash !== computeInputHash(input, PROMPT_VERSION, model)) {
      throw new Error(`static demo: fixtures/extractions/${id}.json is stale for ${PROMPT_VERSION} / ${model} (run pnpm extract, then pnpm extract:export)`);
    }
    const { signals } = validateRawOutput(input, stored.raw);
    if (JSON.stringify(signals) !== JSON.stringify(stored.signals)) {
      throw new Error(`static demo: re-validating fixtures/extractions/${id}.json does not reproduce its stored signals`);
    }
    const deliveries: WebhookDeliveryDto[] = store.deliveries
      .filter((d) => d.meetingId === id)
      .map((d) => ({
        id: `delivery-${d.seq}`,
        receivedAt: d.receivedAt,
        signatureValid: d.signatureValid,
        duplicate: d.duplicate,
        responseStatus: d.responseStatus,
        note: d.note,
      }));
    meetings.set(id, { data: toMeetingData(records, ctx.context, signals), deliveries });
  }

  const summaries = [...meetings.values()]
    .map(({ data }): MeetingSummary => ({
      id: data.id,
      name: data.name,
      kind: data.kind,
      createdAt: data.createdAt,
      durationSec: data.durationSec,
      attendees: data.attendees.map((a) => ({ id: a.id, name: a.name, role: a.role, side: a.side })),
    }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { meetings, summaries };
}

let demo: Promise<Demo> | null = null;
const getDemo = () => (demo ??= buildDemo());

function notFound(error: string): ApiFailure {
  return { ok: false, status: 404, body: { error } };
}

/** Same status mapping as the API for viewer problems; anything else fails the build loudly. */
function viewerFailure(err: unknown): ApiFailure {
  if (err instanceof PerspectiveError) {
    return { ok: false, status: err.code === "unknown_attendee" ? 404 : 422, body: { error: err.message, code: err.code } };
  }
  throw err;
}

async function meetingFor(rawId: string): Promise<DemoMeeting | null> {
  if (!meetingIdParamSchema.safeParse(rawId).success) return null;
  return (await getDemo()).meetings.get(rawId) ?? null;
}

async function proposalsFor(meeting: MeetingData, viewerId: string): Promise<ProposalList> {
  const viewer = resolveViewer(meeting, viewerId);
  if (viewer.side === "external") return { viewerId, proposals: [] };
  const model = configuredModel();
  const proposals = proposeActions(meeting, viewer).map((spec) => {
    if (spec.kind !== "email_draft") {
      return proposalDto(spec, { id: spec.key, status: "proposed", approvedAt: null, payload: spec.content, note: null, recipient: null });
    }
    const view = buildView(meeting, spec.recipientId);
    if (!isExternalView(view)) throw new Error(`static demo: ${spec.recipientId} is not external`);
    const recipient = { id: view.viewer.id, name: view.viewer.name ?? view.viewer.id };
    const file = `${meeting.id}--${spec.senderId}--${spec.recipientId}.json`;
    const draft = draftRecordSchema.parse(readJson("drafts", file));
    if (draft.inputHash !== draftInputHash(view, spec.senderId, model)) {
      throw new Error(`static demo: fixtures/drafts/${file} is stale for this view (run pnpm drafts)`);
    }
    const sender = meeting.attendees.find((a) => a.id === spec.senderId);
    const payload: EmailContent = {
      to: recipient,
      from: { id: spec.senderId, name: sender?.name ?? spec.senderId },
      subject: draft.subject,
      body: draft.body,
      promptVersion: draft.promptVersion,
      model: draft.model,
    };
    return proposalDto(spec, { id: spec.key, status: "proposed", approvedAt: null, payload, note: null, recipient });
  });
  return { viewerId, proposals };
}

export const fixtureSource: DataSource & {
  /** Every page the static build exports: one per meeting (compare) and one per attendee with a role (view). */
  staticParams(): Promise<{ meetings: { id: string }[]; views: { id: string; attendeeId: string }[] }>;
} = {
  mode: "static",

  async listMeetings(): Promise<ApiResult<{ meetings: MeetingSummary[] }>> {
    return { ok: true, data: { meetings: (await getDemo()).summaries } };
  },

  async getView(rawId, rawAttendeeId): Promise<ApiResult<PerspectiveView>> {
    const params = viewParamsSchema.safeParse({ id: rawId, attendeeId: rawAttendeeId });
    const m = params.success ? await meetingFor(params.data.id) : null;
    if (!params.success || !m) return notFound(`no meeting ${rawId}`);
    try {
      return { ok: true, data: buildView(m.data, params.data.attendeeId) };
    } catch (err) {
      return viewerFailure(err);
    }
  },

  async getCompare(rawId): Promise<ApiResult<CompareView>> {
    const m = await meetingFor(rawId);
    if (!m) return notFound(`no meeting ${rawId}`);
    return { ok: true, data: buildCompare(m.data, m.deliveries) };
  },

  async getProposals(rawId, rawAttendeeId): Promise<ApiResult<ProposalList>> {
    const params = viewParamsSchema.safeParse({ id: rawId, attendeeId: rawAttendeeId });
    const m = params.success ? await meetingFor(params.data.id) : null;
    if (!params.success || !m) return notFound(`no meeting ${rawId}`);
    try {
      return { ok: true, data: await proposalsFor(m.data, params.data.attendeeId) };
    } catch (err) {
      return viewerFailure(err);
    }
  },

  async staticParams() {
    const { summaries } = await getDemo();
    return {
      meetings: summaries.map((m) => ({ id: m.id })),
      views: summaries.flatMap((m) => m.attendees.filter((a) => a.role !== null).map((a) => ({ id: m.id, attendeeId: a.id }))),
    };
  },
};
