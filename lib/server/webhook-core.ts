import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { circlebackMeetingSchema } from "@/lib/circleback/schema";
import { verifySignature } from "@/lib/circleback/signature";
import { buildMeetingRecords, type MeetingRecords } from "@/lib/meetings/records";
import type { ContextResult } from "./context";

/**
 * One Circleback webhook delivery, independent of where it is stored. Order matters: signature on the raw bytes →
 * JSON + Zod → dedupe by id → context and records → one atomic store. Every delivery is logged, whatever the
 * outcome. The full app plugs in a Postgres store (webhook.ts); the static demo plugs in an in-memory store
 * (lib/data/fixture-source.ts), so both run exactly this code.
 */

export interface WebhookResult {
  status: number;
  body: Record<string, string | number | boolean | string[] | null>;
}

export interface DeliveryLog {
  meetingId: string | null;
  signatureValid: boolean;
  duplicate: boolean;
  bodySha256: string;
  responseStatus: number;
  note: string | null;
}

/** The stored copy of the payload, exactly as received (unknown keys included). */
const rawJsonObjectSchema = z.record(z.string(), z.json());
export type RawPayload = z.infer<typeof rawJsonObjectSchema>;

export interface DeliveryStore {
  hasMeeting(id: string): Promise<boolean>;
  loadContext(meetingId: string): Promise<ContextResult>;
  /**
   * Meeting, attendees, segments and this delivery's log entry, atomically. Returns "duplicate" when a concurrent
   * delivery of the same meeting won the race. Throws on any other storage failure.
   */
  storeMeeting(records: MeetingRecords, rawPayload: RawPayload, delivery: DeliveryLog): Promise<"stored" | "duplicate">;
  logDelivery(entry: DeliveryLog): Promise<void>;
}

export async function processDelivery(
  rawBody: Buffer,
  signatureHeader: string | null,
  secret: string,
  store: DeliveryStore,
): Promise<WebhookResult> {
  const bodySha256 = createHash("sha256").update(rawBody).digest("hex");
  const base = { bodySha256, duplicate: false };
  const log = async (entry: DeliveryLog) => {
    console.info(
      `[webhook] ${entry.responseStatus} ${entry.duplicate ? "duplicate" : entry.note ?? "ok"} ` +
        `meeting=${entry.meetingId ?? "-"} sig=${entry.signatureValid ? "valid" : "invalid"} ` +
        `sha256=${entry.bodySha256.slice(0, 12)}`,
    );
    await store.logDelivery(entry);
  };
  const duplicate = async (meetingId: string): Promise<WebhookResult> => {
    await log({ meetingId, bodySha256, signatureValid: true, duplicate: true, responseStatus: 200, note: "duplicate delivery ignored" });
    return { status: 200, body: { status: "duplicate", meetingId } };
  };

  if (!secret) {
    await log({ ...base, meetingId: null, signatureValid: false, responseStatus: 500, note: "CIRCLEBACK_SIGNING_SECRET is not set" });
    return { status: 500, body: { error: "server misconfigured" } };
  }

  // 1. Signature, before any parsing.
  if (!verifySignature(rawBody, signatureHeader, secret)) {
    const note = signatureHeader ? "signature mismatch" : "missing X-Signature header";
    await log({ ...base, meetingId: null, signatureValid: false, responseStatus: 401, note });
    return { status: 401, body: { error: "invalid signature" } };
  }

  // 2. Parse.
  let json: unknown;
  try {
    json = JSON.parse(rawBody.toString("utf8"));
  } catch {
    await log({ ...base, meetingId: null, signatureValid: true, responseStatus: 400, note: "body is not JSON" });
    return { status: 400, body: { error: "body is not valid JSON" } };
  }
  const parsed = circlebackMeetingSchema.safeParse(json);
  const raw = rawJsonObjectSchema.safeParse(json);
  if (!parsed.success || !raw.success) {
    const issues = parsed.success
      ? ["payload is not a JSON object"]
      : parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    await log({ ...base, meetingId: peekId(json), signatureValid: true, responseStatus: 400, note: issues.join("; ") });
    return { status: 400, body: { error: "payload does not match the Circleback schema", issues } };
  }
  const payload = parsed.data;

  // 3. Dedupe by id: Circleback retries non-2xx responses up to 9 more times.
  if (await store.hasMeeting(payload.id)) return duplicate(payload.id);

  // 4. Context (kind, side, role) and rows.
  const ctx = await store.loadContext(payload.id);
  const built = ctx.ok ? buildMeetingRecords(payload, ctx.context) : ctx;
  if (!built.ok) {
    await log({ ...base, meetingId: payload.id, signatureValid: true, responseStatus: 422, note: built.reason });
    return { status: 422, body: { error: "unprocessable meeting", reason: built.reason } };
  }
  const { meeting, attendees, segments, unknownSpeakers } = built.records;
  const note = unknownSpeakers.length ? `unknown speakers: ${unknownSpeakers.join(", ")}` : null;

  // 5. Store everything, delivery log included, in one transaction.
  let outcome: "stored" | "duplicate";
  try {
    outcome = await store.storeMeeting(built.records, raw.data, {
      ...base,
      meetingId: meeting.id,
      signatureValid: true,
      responseStatus: 200,
      note,
    });
  } catch (err) {
    console.error("[webhook] storage failed", err);
    await log({ ...base, meetingId: payload.id, signatureValid: true, responseStatus: 500, note: "storage failed" });
    return { status: 500, body: { error: "storage failed" } };
  }
  if (outcome === "duplicate") return duplicate(payload.id);
  console.info(`[webhook] 200 stored meeting=${meeting.id} sha256=${bodySha256.slice(0, 12)}`);

  return {
    status: 200,
    body: { status: "stored", meetingId: meeting.id, attendees: attendees.length, segments: segments.length, unknownSpeakers },
  };
}

function peekId(json: unknown): string | null {
  if (typeof json === "object" && json !== null && "id" in json && typeof json.id === "string") {
    return json.id.slice(0, 200);
  }
  return null;
}
