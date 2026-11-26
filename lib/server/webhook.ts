import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { circlebackMeetingSchema } from "@/lib/circleback/schema";
import { verifySignature } from "@/lib/circleback/signature";
import { Prisma } from "@/lib/generated/prisma/client";
import { buildMeetingRecords } from "@/lib/meetings/records";
import { loadMeetingContext } from "./context";
import { prisma } from "./db";

export interface WebhookResult {
  status: number;
  body: Record<string, string | number | boolean | string[] | null>;
}

interface DeliveryLog {
  meetingId: string | null;
  signatureValid: boolean;
  duplicate: boolean;
  bodySha256: string;
  responseStatus: number;
  note: string | null;
}

// The stored copy of the payload, exactly as received (unknown keys included).
const rawJsonObjectSchema = z.record(z.string(), z.json());

/**
 * Handles one Circleback webhook delivery.
 * Order matters: signature on the raw bytes → JSON + Zod → dedupe by id → one transaction.
 * Every delivery is logged (DB row + one console line), whatever the outcome.
 */
export async function handleCirclebackDelivery(
  rawBody: Buffer,
  signatureHeader: string | null,
): Promise<WebhookResult> {
  const bodySha256 = createHash("sha256").update(rawBody).digest("hex");
  const base = { bodySha256, duplicate: false };

  const secret = process.env.CIRCLEBACK_SIGNING_SECRET ?? "";
  if (!secret) {
    const note = "CIRCLEBACK_SIGNING_SECRET is not set";
    await logDelivery({ ...base, meetingId: null, signatureValid: false, responseStatus: 500, note });
    return { status: 500, body: { error: "server misconfigured" } };
  }

  // 1. Signature, before any parsing.
  if (!verifySignature(rawBody, signatureHeader, secret)) {
    const note = signatureHeader ? "signature mismatch" : "missing X-Signature header";
    await logDelivery({ ...base, meetingId: null, signatureValid: false, responseStatus: 401, note });
    return { status: 401, body: { error: "invalid signature" } };
  }

  // 2. Parse.
  let json: unknown;
  try {
    json = JSON.parse(rawBody.toString("utf8"));
  } catch {
    await logDelivery({ ...base, meetingId: null, signatureValid: true, responseStatus: 400, note: "body is not JSON" });
    return { status: 400, body: { error: "body is not valid JSON" } };
  }
  const parsed = circlebackMeetingSchema.safeParse(json);
  const raw = rawJsonObjectSchema.safeParse(json);
  if (!parsed.success || !raw.success) {
    const issues = parsed.success
      ? ["payload is not a JSON object"]
      : parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    const meetingId = peekId(json);
    await logDelivery({ ...base, meetingId, signatureValid: true, responseStatus: 400, note: issues.join("; ") });
    return { status: 400, body: { error: "payload does not match the Circleback schema", issues } };
  }
  const payload = parsed.data;

  // 3. Dedupe by id: Circleback retries non-2xx responses up to 9 more times.
  const existing = await prisma.meeting.findUnique({ where: { id: payload.id }, select: { id: true } });
  if (existing) return duplicate(payload.id, bodySha256);

  // 4. Context (kind, side, role) and rows.
  const ctx = await loadMeetingContext(payload.id);
  const built = ctx.ok ? buildMeetingRecords(payload, ctx.context) : ctx;
  if (!built.ok) {
    await logDelivery({ ...base, meetingId: payload.id, signatureValid: true, responseStatus: 422, note: built.reason });
    return { status: 422, body: { error: "unprocessable meeting", reason: built.reason } };
  }
  const { meeting, attendees, segments, unknownSpeakers } = built.records;
  const note = unknownSpeakers.length ? `unknown speakers: ${unknownSpeakers.join(", ")}` : null;

  // 5. Store everything, delivery log included, in one transaction.
  try {
    await prisma.$transaction([
      prisma.meeting.create({ data: { ...meeting, rawPayload: raw.data } }),
      prisma.attendee.createMany({ data: attendees.map((a) => ({ ...a, meetingId: meeting.id })) }),
      prisma.segment.createMany({ data: segments.map((s) => ({ ...s, meetingId: meeting.id })) }),
      prisma.webhookDelivery.create({
        data: { ...base, meetingId: meeting.id, signatureValid: true, responseStatus: 200, note },
      }),
    ]);
  } catch (err) {
    // A concurrent retry of the same meeting won the race.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return duplicate(payload.id, bodySha256);
    }
    console.error("[webhook] storage failed", err);
    await logDelivery({ ...base, meetingId: payload.id, signatureValid: true, responseStatus: 500, note: "storage failed" });
    return { status: 500, body: { error: "storage failed" } };
  }
  console.info(`[webhook] 200 stored meeting=${meeting.id} sha256=${bodySha256.slice(0, 12)}`);

  return {
    status: 200,
    body: {
      status: "stored",
      meetingId: meeting.id,
      attendees: attendees.length,
      segments: segments.length,
      unknownSpeakers,
    },
  };
}

async function duplicate(meetingId: string, bodySha256: string): Promise<WebhookResult> {
  await logDelivery({
    meetingId,
    bodySha256,
    signatureValid: true,
    duplicate: true,
    responseStatus: 200,
    note: "duplicate delivery ignored",
  });
  return { status: 200, body: { status: "duplicate", meetingId } };
}

async function logDelivery(entry: DeliveryLog): Promise<void> {
  console.info(
    `[webhook] ${entry.responseStatus} ${entry.duplicate ? "duplicate" : entry.note ?? "ok"} ` +
      `meeting=${entry.meetingId ?? "-"} sig=${entry.signatureValid ? "valid" : "invalid"} ` +
      `sha256=${entry.bodySha256.slice(0, 12)}`,
  );
  try {
    await prisma.webhookDelivery.create({ data: entry });
  } catch (err) {
    console.error("[webhook] could not write delivery log", err);
  }
}

function peekId(json: unknown): string | null {
  if (typeof json === "object" && json !== null && "id" in json && typeof json.id === "string") {
    return json.id.slice(0, 200);
  }
  return null;
}
