import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { loadMeetingContext } from "./context";
import { prisma } from "./db";
import { processDelivery, type DeliveryStore, type WebhookResult } from "./webhook-core";

export type { WebhookResult } from "./webhook-core";

/** The full app's store: Postgres, with the meeting, its rows and the delivery log written in one transaction. */
const prismaStore: DeliveryStore = {
  async hasMeeting(id) {
    return (await prisma.meeting.findUnique({ where: { id }, select: { id: true } })) !== null;
  },
  loadContext: loadMeetingContext,
  async storeMeeting({ meeting, attendees, segments }, rawPayload, delivery) {
    try {
      await prisma.$transaction([
        prisma.meeting.create({ data: { ...meeting, rawPayload } }),
        prisma.attendee.createMany({ data: attendees.map((a) => ({ ...a, meetingId: meeting.id })) }),
        prisma.segment.createMany({ data: segments.map((s) => ({ ...s, meetingId: meeting.id })) }),
        prisma.webhookDelivery.create({ data: delivery }),
      ]);
      return "stored";
    } catch (err) {
      // A concurrent retry of the same meeting won the race.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return "duplicate";
      throw err;
    }
  },
  async logDelivery(entry) {
    try {
      await prisma.webhookDelivery.create({ data: entry });
    } catch (err) {
      console.error("[webhook] could not write delivery log", err);
    }
  },
};

/**
 * Handles one Circleback webhook delivery against the database (see webhook-core.ts for the steps).
 * The signing secret comes from .env.local and is never logged.
 */
export function handleCirclebackDelivery(rawBody: Buffer, signatureHeader: string | null): Promise<WebhookResult> {
  return processDelivery(rawBody, signatureHeader, process.env.CIRCLEBACK_SIGNING_SECRET ?? "", prismaStore);
}
