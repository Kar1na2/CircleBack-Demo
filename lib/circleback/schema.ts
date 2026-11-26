import { z } from "zod";

/**
 * Circleback "Send webhook request" payload: one meeting object per delivery, no event types.
 * Mirrors the documented schema field for field. Nullable fields are accepted as null or missing
 * and normalized to null, so downstream code only has to handle `null`.
 */

const nullableString = z
  .string()
  .nullish()
  .transform((v) => v ?? null);

export const circlebackPersonSchema = z.object({
  name: nullableString,
  email: nullableString,
});

export const circlebackActionItemSchema = z.object({
  id: z.number(),
  title: z.string(),
  description: z.string(),
  assignee: circlebackPersonSchema.nullish().transform((v) => v ?? null),
  status: z.enum(["PENDING", "DONE"]),
});

export const circlebackTranscriptSegmentSchema = z.object({
  speaker: z.string(),
  text: z.string(),
  /** Seconds from the start of the meeting. */
  timestamp: z.number().nonnegative(),
});

export const circlebackInsightSchema = z.object({
  insight: z.union([z.string(), z.record(z.string(), z.unknown())]),
  speaker: nullableString,
  timestamp: z
    .number()
    .nullish()
    .transform((v) => v ?? null),
});

export const circlebackMeetingSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  createdAt: z.iso.datetime({ offset: true }),
  /** Seconds. */
  duration: z.number().nonnegative(),
  url: nullableString,
  recordingUrl: nullableString,
  tags: z.array(z.string()),
  icalUid: nullableString,
  attendees: z.array(circlebackPersonSchema),
  notes: z.string(),
  actionItems: z.array(circlebackActionItemSchema),
  transcript: z.array(circlebackTranscriptSegmentSchema),
  insights: z.record(z.string(), z.array(circlebackInsightSchema)),
});

export type CirclebackPerson = z.infer<typeof circlebackPersonSchema>;
export type CirclebackTranscriptSegment = z.infer<typeof circlebackTranscriptSegmentSchema>;
export type CirclebackMeeting = z.infer<typeof circlebackMeetingSchema>;
