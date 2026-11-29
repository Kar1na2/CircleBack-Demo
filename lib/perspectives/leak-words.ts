/**
 * Words that must never reach an external attendee: internal label names, plus the competitor from the sales
 * meeting (Tom's view withholds the competition concern). Used by the external-view leak tests, the email-draft
 * tests and scripts/check-static-leaks.ts (the same check on the static build's output). Pure.
 */
export const LEAK_WORDS = ["strength", "condition", "tentative", "conditional", "rubric", "Brightspend", "competition"] as const;
