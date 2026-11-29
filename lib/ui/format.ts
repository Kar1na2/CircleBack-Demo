import type { Role } from "@/lib/meetings/context";

/** Display formatting for the UI. Assembled from Intl parts so server and browser render the same string. */

export { mmss } from "@/lib/perspectives/text";

const MEETING_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

function parts(fmt: Intl.DateTimeFormat, date: Date): Record<string, string> {
  return Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
}

/** "Tue, Nov 17, 2026 · 10:00 AM PT" (meetings are in America/Los_Angeles). */
export function formatMeetingDate(iso: string): string {
  const p = parts(MEETING_PARTS, new Date(iso));
  return `${p.weekday}, ${p.month} ${p.day}, ${p.year} · ${p.hour}:${p.minute} ${p.dayPeriod} PT`;
}

const DATE_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "short",
  month: "short",
  day: "numeric",
});

/** An ISO calendar date ("2026-11-19") → "Thu, Nov 19". A date, never "overdue" or "in 2 days". */
export function formatDate(isoDate: string): string {
  const p = parts(DATE_PARTS, new Date(`${isoDate}T00:00:00Z`));
  return `${p.weekday}, ${p.month} ${p.day}`;
}

/** 432 → "7 min". */
export function formatDuration(seconds: number): string {
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}

export function roleLabel(role: Role | null): string {
  return role ? role.charAt(0).toUpperCase() + role.slice(1) : "No role";
}

export function sideLabel(side: "internal" | "external"): string {
  return side === "internal" ? "Internal" : "External";
}

export function kindLabel(kind: "sales" | "review" | "interview"): string {
  return kind.charAt(0).toUpperCase() + kind.slice(1);
}

/** "Tom" from "Tom Alvarez". */
export function firstNameOf(name: string | null, fallback: string): string {
  return (name ?? fallback).split(/[\s@]/)[0] || fallback;
}

export function cn(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(" ");
}
