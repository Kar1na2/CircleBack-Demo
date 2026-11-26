import { describe, expect, it } from "vitest";
import { circlebackMeetingSchema } from "@/lib/circleback/schema";

const minimal = {
  id: "m1",
  name: "Test",
  createdAt: "2026-11-17T18:00:00.000Z",
  duration: 61.5,
  tags: ["Sales"],
  attendees: [{ name: null, email: "a@x.example" }],
  notes: "",
  actionItems: [{ id: 1, title: "t", description: "d", assignee: null, status: "DONE" }],
  transcript: [{ speaker: "A", text: "hi", timestamp: 0 }],
  insights: {
    Topic: [
      { insight: "plain", speaker: null, timestamp: null },
      { insight: { seats: 12 }, speaker: "A", timestamp: 3 },
    ],
  },
};

describe("circlebackMeetingSchema", () => {
  it("accepts documented nulls and normalizes missing nullable fields to null", () => {
    const parsed = circlebackMeetingSchema.parse(minimal);
    expect(parsed.url).toBeNull();
    expect(parsed.recordingUrl).toBeNull();
    expect(parsed.icalUid).toBeNull();
    expect(parsed.attendees[0].name).toBeNull();
    expect(parsed.actionItems[0].assignee).toBeNull();
    expect(parsed.insights.Topic[1].insight).toEqual({ seats: 12 });
  });

  it("keeps unknown extra fields out of the parsed object", () => {
    const parsed = circlebackMeetingSchema.parse({ ...minimal, somethingNew: true });
    expect("somethingNew" in parsed).toBe(false);
  });

  it("rejects payloads that don't match the documented shape", () => {
    expect(circlebackMeetingSchema.safeParse({ ...minimal, transcript: undefined }).success).toBe(false);
    expect(circlebackMeetingSchema.safeParse({ ...minimal, createdAt: "yesterday" }).success).toBe(false);
    expect(
      circlebackMeetingSchema.safeParse({
        ...minimal,
        actionItems: [{ ...minimal.actionItems[0], status: "OPEN" }],
      }).success,
    ).toBe(false);
  });
});
