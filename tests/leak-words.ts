/**
 * Words that must never reach an external attendee: internal label names, plus the competitor from the sales
 * meeting (Tom's view withholds the competition concern). Used by the external-view leak tests and the email
 * draft tests. Moved here from perspectives-leak.test.ts unchanged.
 */
export const FORBIDDEN_WORDS = ["strength", "condition", "tentative", "conditional", "rubric", "Brightspend", "competition"];
