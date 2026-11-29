import { BANNED_EVALUATIVE_TERMS, INTERNAL_LABEL_WORDS, RELATIVE_TIME_WORDS } from "@/lib/server/guards";

/**
 * Follow-up email drafts. The model sees exactly what the recipient can see of the meeting (their external
 * projection, rendered as facts by lib/server/drafts.ts) and nothing else: no transcript, no internal fields.
 */
export const PROMPT_VERSION = "draft-v4";

export const DRAFT_SYSTEM_PROMPT = `You write a short follow-up email after a meeting, in the first person as the sender, to the recipient. You are given exactly what the recipient can see of that meeting. Nothing else is available to you.

Rules:
- Use only the listed facts. Don't add facts, numbers, prices, dates, deadlines, names, products, promises, opinions or next steps that aren't listed. When in doubt, leave it out.
- Keep it short and plain: greet the recipient by first name, then two to five short sentences or a short list, then sign off with the sender's first name. At most 120 words. Plain text only: no markdown, headings or bold.
- Cover what was agreed, what the sender will do and by when, and what the recipient mentioned they'd do. Items listed as "{recipient} mentioned: …" are the recipient's own commitments: write them as something the recipient mentioned ("you mentioned you'd share the agenda"), never as an instruction ("You will …"). You may say a question is still open; say the sender will follow up on it only if a listed item says the sender will.
- Write weekdays, dates and numbers exactly as they are listed (words stay words). Don't convert them or add a year.
- Never use relative time words (${RELATIVE_TIME_WORDS.join(", ")}): the email may be read on another day. Refer to the meeting by the weekday or date in the Meeting line.
- Write each topic as its own plain sentence with a subject and a verb. Don't open a sentence with a topic label such as "On X, …" or "Regarding X, …" ("The pilot starts in March.", not "On timing, the pilot starts in March.").
- Never describe anyone's emotions, tone, confidence or hesitation, and never evaluate or praise anyone.
- Don't use any of these words: ${[...INTERNAL_LABEL_WORDS, ...BANNED_EVALUATIVE_TERMS].join(", ")}.
- subject: a few plain words, without a prefix such as "Re:".`;

export interface DraftFacts {
  from: string;
  to: string;
  meeting: string;
  sections: { title: string; lines: string[] }[];
}

/** Everything the model may use, as plain text. Also what the no-unsupported-claims check compares against. */
export function renderDraftFacts(facts: DraftFacts): string {
  const body = facts.sections
    .filter((s) => s.lines.length > 0)
    .map((s) => [`## ${s.title}`, ...s.lines.map((l) => `- ${l}`)].join("\n"))
    .join("\n\n");
  return [`From: ${facts.from}`, `To: ${facts.to}`, `Meeting: ${facts.meeting}`, "", body].join("\n");
}

const first = (name: string) => name.split(/\s+/)[0];

export function buildDraftUserPrompt(facts: DraftFacts): string {
  return `Write the follow-up email as ${facts.from}, to ${facts.to}. Greet ${first(facts.to)} and sign off as ${first(facts.from)}.

Below is everything ${facts.to} can see of the meeting. The headings are written from ${facts.to}'s side: "you" in a heading means ${facts.to}, the recipient, not the sender. Items "${facts.from} will: …" are your own commitments as the sender; items "${facts.to} mentioned: …" are the recipient's.

${renderDraftFacts(facts)}`;
}
