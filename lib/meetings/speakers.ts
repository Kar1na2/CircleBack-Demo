import type { CirclebackPerson } from "@/lib/circleback/schema";

/** An attendee with its meeting-scoped id (a readable slug such as "tom-alvarez"). */
export interface AttendeeRef {
  id: string;
  name: string | null;
  email: string | null;
}

/**
 * Normalizes a person's name or a transcript speaker label for comparison:
 * strips diacritics and parentheticals ("Maya Chen (Ledgerline)"), lowercases, collapses punctuation.
 */
export function normalizePersonName(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\([^)]*\)/g, " ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function slugify(value: string): string {
  return normalizePersonName(value).replace(/ /g, "-");
}

function emailLocalPart(email: string): string {
  const at = email.indexOf("@");
  return at < 0 ? email : email.slice(0, at);
}

/**
 * Gives each payload attendee a stable, readable, meeting-unique id.
 * Skips entries with neither name nor email, and repeated emails.
 */
export function assignAttendeeIds(people: readonly CirclebackPerson[]): AttendeeRef[] {
  const used = new Set<string>();
  const seenEmails = new Set<string>();
  const result: AttendeeRef[] = [];

  for (const person of people) {
    const name = person.name?.trim() || null;
    const email = person.email?.trim() || null;
    if (!name && !email) continue;
    if (email) {
      const key = email.toLowerCase();
      if (seenEmails.has(key)) continue;
      seenEmails.add(key);
    }

    const base = (name && slugify(name)) || (email && slugify(emailLocalPart(email))) || "attendee";
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);

    result.push({ id, name, email });
  }
  return result;
}

/**
 * Maps a transcript speaker label to an attendee id, or null for an unknown speaker.
 * Tries, in order: full name, email (or its local part, "maya.chen"), then a unique first name.
 */
export function resolveSpeaker(speaker: string, attendees: readonly AttendeeRef[]): string | null {
  const wanted = normalizePersonName(speaker);
  if (!wanted) return null;

  const unique = (matches: readonly AttendeeRef[]) => (matches.length === 1 ? matches[0].id : null);

  const byName = unique(attendees.filter((a) => a.name && normalizePersonName(a.name) === wanted));
  if (byName) return byName;

  const byEmail = unique(
    attendees.filter(
      (a) =>
        a.email &&
        (a.email.toLowerCase() === speaker.trim().toLowerCase() ||
          normalizePersonName(emailLocalPart(a.email)) === wanted),
    ),
  );
  if (byEmail) return byEmail;

  if (!wanted.includes(" ")) {
    const byFirstName = unique(
      attendees.filter((a) => a.name && normalizePersonName(a.name).split(" ")[0] === wanted),
    );
    if (byFirstName) return byFirstName;
  }

  return null;
}
