import { describe, expect, it } from "vitest";
import { kindFromTags, roleForEmail, sideForEmail } from "@/lib/meetings/context";
import { assignAttendeeIds, normalizePersonName, resolveSpeaker } from "@/lib/meetings/speakers";

const attendees = assignAttendeeIds([
  { name: "Maya Chen", email: "maya.chen@ledgerline.example" },
  { name: "Tom Alvarez", email: "tom.alvarez@harborpine.example" },
  { name: "Tom Brooks", email: "tom.brooks@harborpine.example" },
  { name: "José Núñez", email: "jose@harborpine.example" },
]);

describe("normalizePersonName", () => {
  it("ignores case, punctuation, diacritics and parentheticals", () => {
    expect(normalizePersonName("  Maya   CHEN ")).toBe("maya chen");
    expect(normalizePersonName("Maya Chen (Ledgerline)")).toBe("maya chen");
    expect(normalizePersonName("José Núñez")).toBe("jose nunez");
    expect(normalizePersonName("maya.chen")).toBe("maya chen");
  });
});

describe("resolveSpeaker", () => {
  it("matches full names loosely", () => {
    expect(resolveSpeaker("Maya Chen", attendees)).toBe("maya-chen");
    expect(resolveSpeaker("maya chen (Ledgerline)", attendees)).toBe("maya-chen");
    expect(resolveSpeaker("Jose Nunez", attendees)).toBe("jose-nunez");
  });

  it("matches an email or its local part", () => {
    expect(resolveSpeaker("tom.alvarez@harborpine.example", attendees)).toBe("tom-alvarez");
    expect(resolveSpeaker("tom.alvarez", attendees)).toBe("tom-alvarez");
  });

  it("matches a unique first name, but not an ambiguous one", () => {
    expect(resolveSpeaker("Maya", attendees)).toBe("maya-chen");
    expect(resolveSpeaker("Tom", attendees)).toBeNull();
  });

  it("returns null for unknown or empty speakers", () => {
    expect(resolveSpeaker("Speaker 3", attendees)).toBeNull();
    expect(resolveSpeaker("Unknown", attendees)).toBeNull();
    expect(resolveSpeaker("   ", attendees)).toBeNull();
  });
});

describe("assignAttendeeIds", () => {
  it("makes readable, unique ids and skips unusable entries", () => {
    const ids = assignAttendeeIds([
      { name: "Sam Okafor", email: "sam.okafor@tidewater.example" },
      { name: "Sam Okafor", email: "sam.o@other.example" },
      { name: null, email: "riley.tanaka@mail.example" },
      { name: null, email: null },
      { name: "Dup", email: "SAM.OKAFOR@tidewater.example" },
    ]).map((a) => a.id);
    expect(ids).toEqual(["sam-okafor", "sam-okafor-2", "riley-tanaka"]);
  });
});

describe("meeting context helpers", () => {
  it("maps tags to kind", () => {
    expect(kindFromTags(["Sales"])).toBe("sales");
    expect(kindFromTags(["Q4", "review"])).toBe("review");
    expect(kindFromTags(["Interview"])).toBe("interview");
    expect(kindFromTags(["Standup"])).toBeNull();
    expect(kindFromTags([])).toBeNull();
  });

  it("derives side from the email domain only", () => {
    expect(sideForEmail("maya.chen@Ledgerline.example", "ledgerline.example")).toBe("internal");
    expect(sideForEmail("tom@harborpine.example", "ledgerline.example")).toBe("external");
    expect(sideForEmail("x@eu.ledgerline.example", "ledgerline.example")).toBe("external");
    expect(sideForEmail(null, "ledgerline.example")).toBe("external");
  });

  it("looks roles up by email, case-insensitively", () => {
    const roles = { "maya.chen@ledgerline.example": "salesperson" } as const;
    expect(roleForEmail("Maya.Chen@ledgerline.example", roles)).toBe("salesperson");
    expect(roleForEmail("nobody@ledgerline.example", roles)).toBeNull();
    expect(roleForEmail(null, roles)).toBeNull();
  });
});
