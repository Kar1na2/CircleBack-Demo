import { z } from "zod";

/**
 * Meeting context that Circleback's payload doesn't carry.
 * In production: kind comes from tags, side from the workspace domain, role from the CRM/ATS.
 * In this demo: `fixtures/context/<meetingId>.json`.
 */

export const meetingKindSchema = z.enum(["sales", "review", "interview"]);
export type MeetingKind = z.infer<typeof meetingKindSchema>;

export const sideSchema = z.enum(["internal", "external"]);
export type Side = z.infer<typeof sideSchema>;

export const roleSchema = z.enum([
  "salesperson",
  "customer",
  "presenter",
  "executive",
  "interviewer",
  "candidate",
]);
export type Role = z.infer<typeof roleSchema>;

export const rubricItemSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*$/),
  label: z.string().min(1),
});
export type RubricItem = z.infer<typeof rubricItemSchema>;

export const meetingContextSchema = z.object({
  internalDomain: z
    .string()
    .min(1)
    .transform((d) => d.toLowerCase()),
  /** Keyed by attendee email. */
  roles: z.record(z.string(), roleSchema),
  rubric: z.array(rubricItemSchema).optional(),
});
export type MeetingContext = z.infer<typeof meetingContextSchema>;

const TAG_TO_KIND: Readonly<Record<string, MeetingKind>> = {
  sales: "sales",
  review: "review",
  interview: "interview",
};

/** `Sales` → sales, `Review` → review, `Interview` → interview (case-insensitive). First match wins. */
export function kindFromTags(tags: readonly string[]): MeetingKind | null {
  for (const tag of tags) {
    const kind = TAG_TO_KIND[tag.trim().toLowerCase()];
    if (kind) return kind;
  }
  return null;
}

export function emailDomain(email: string | null): string | null {
  if (!email) return null;
  const at = email.lastIndexOf("@");
  if (at < 0 || at === email.length - 1) return null;
  return email.slice(at + 1).trim().toLowerCase();
}

/** Internal only if the email's domain equals the internal domain. Unknown email → external. */
export function sideForEmail(email: string | null, internalDomain: string): Side {
  return emailDomain(email) === internalDomain.toLowerCase() ? "internal" : "external";
}

export function roleForEmail(email: string | null, roles: MeetingContext["roles"]): Role | null {
  if (!email) return null;
  const wanted = email.trim().toLowerCase();
  for (const [key, role] of Object.entries(roles)) {
    if (key.trim().toLowerCase() === wanted) return role;
  }
  return null;
}
