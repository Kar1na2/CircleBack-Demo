/**
 * Shot lists for `pnpm record:demos` (scripts/record-demos.ts). Data only: the runner knows how to play a step,
 * this file says which steps, on which elements, with which captions.
 *
 * - `title` / `end`: full-screen cards (2.5 s). `{repo}` in an end card is replaced by `demo-links.json`'s repo URL.
 * - `shot`: `before` actions run with no caption (navigation); then the caption appears and `during` runs under it.
 *   The caption stays up for at least max(2.5 s, words / 2.8 + 1 s) and until the last action has had time to land.
 *   `avoid` lists extra elements the caption must not cover once they appear (the highlighted quote, a toast).
 * - Actions: `click` (cursor glides there, ripple, real click, optional `waitFor`), `point` (scroll into view,
 *   glide, pulsing outline for `dwellMs`), `press` (a key, optional `waitFor`), `wait`.
 * - Targets are CSS selectors over the app's existing data attributes, filtered by visible text (`text`,
 *   case-insensitive substring), optionally narrowed to a descendant (`inner`).
 */

export type Target = { css: string; text?: string; nth?: number; inner?: string };

export type Action =
  | { type: "click"; target: Target; waitFor?: string }
  | { type: "point"; target: Target; dwellMs?: number }
  | { type: "press"; key: string; waitFor?: string }
  | { type: "wait"; ms: number };

export type Step =
  | { type: "title"; text: string }
  | { type: "end"; text: string }
  | { type: "shot"; caption: string; before?: Action[]; during?: Action[]; avoid?: string[] };

export type Pace = {
  /** Cursor glide (CSS transition). */
  glideMs: number;
  /** Default time an outline stays on one pointed element. */
  pointMs: number;
  /** Pause after a click lands (and its `waitFor` settles). */
  afterClickMs: number;
  /** Minimum time a caption stays up after its last action. */
  lingerMs: number;
  /** Gap between shots (no caption). */
  gapMs: number;
};

export type Scenario = {
  name: "sales" | "review" | "interview";
  /** Short label for the full tour's divider card. */
  label: string;
  targetSec: number;
  pace: Pace;
  steps: Step[];
};

export const CARD_MS = 2500;
export const END_CARD = "Text only · no emotion or scoring · {repo}";

const BASE_PACE: Pace = { glideMs: 600, pointMs: 2200, afterClickMs: 650, lingerMs: 900, gapMs: 450 };
/** The interview has fewer, denser shots: each one is held longer. */
const SLOW_PACE: Pace = { ...BASE_PACE, lingerMs: 1500, gapMs: 750 };

// ── Target helpers ──────────────────────────────────────────────────────────────────────────────

const SALES = "mtg_sales_ledgerline";
const REVIEW = "mtg_review_copperleaf";
const INTERVIEW = "mtg_interview_tidewater";

/** The single-perspective page's sections pane, and the two compare panes. */
const AS = '[data-pane="sections"]';
const LEFT = '[data-pane="left"]';
const RIGHT = '[data-pane="right"]';

const section = (scope: string, id: string): Target => ({ css: `${scope} [data-section="${id}"]` });
const header = (scope: string, id: string): Target => ({ css: `${scope} [data-section="${id}"] > header` });
const item = (scope: string, id: string, text?: string): Target => ({ css: `${scope} [data-section="${id}"] li[data-item]`, text });
const chip = (scope: string, id: string, time: string): Target => ({ css: `${scope} [data-section="${id}"] [data-evidence-chip]`, text: time });

/** The transcript row holding the highlighted quote (after a chip click). */
const QUOTE_ROW: Target = { css: "[data-transcript] li:has(mark[data-quote-highlight])" };
const QUOTE = "mark[data-quote-highlight]";
const TOAST = "[data-toast]";

const home: Action = { type: "click", target: { css: "a", text: "All meetings" }, waitFor: "[data-meeting]" };
const viewAs = (meeting: string, label: string, viewerId: string): Action => ({
  type: "click",
  target: { css: `[data-meeting="${meeting}"] a`, text: label },
  waitFor: `[data-viewer="${viewerId}"]`,
});
const compare = (meeting: string): Action => ({
  type: "click",
  target: { css: `[data-meeting="${meeting}"] a`, text: "Compare" },
  waitFor: `${RIGHT} [data-evidence-chip]`,
});
const point = (target: Target, dwellMs?: number): Action => ({ type: "point", target, dwellMs });
const click = (target: Target, waitFor?: string): Action => ({ type: "click", target, waitFor });
const directorKey: Action = { type: "press", key: "d", waitFor: "[data-director-strip]" };
/** The strip's "Withheld from …" group (what the captions describe). */
const WITHHELD: Target = { css: "[data-director-strip] > div", nth: 0 };
const hideDrawer: Action = click({ css: "[data-transcript-drawer] > button" }, '[data-transcript-drawer="closed"]');
const actionsLink = (scope: string): Action => click({ css: `${scope} [data-actions-link]` }, `${scope} [data-section="proposed-actions"]`);
const approve = (card: Target): Action => click({ ...card, inner: "[data-approve]" }, TOAST);

// ── Scenarios ───────────────────────────────────────────────────────────────────────────────────

export const SCENARIOS: Scenario[] = [
  {
    name: "sales",
    label: "Sales call",
    targetSec: 90,
    pace: BASE_PACE,
    steps: [
      { type: "title", text: "Follow-through · One sales call, one view per person" },
      {
        type: "shot",
        before: [viewAs(SALES, "View as Maya · Salesperson", "maya-chen")],
        caption: "Maya's view after the call: blockers, follow-ups and proposed actions.",
        during: [
          point(header(AS, "deal-blockers"), 1500),
          point(header(AS, "your-follow-ups"), 1500),
          point({ css: "[data-actions-link]" }, 1500),
        ],
      },
      {
        type: "shot",
        caption: "Internal notes: Tom sounded tentative, and he's also talking to Brightspend.",
        during: [
          point(item(AS, "deal-blockers", "Run annual plan pricing by CFO"), 2400),
          point(item(AS, "deal-blockers", "Brightspend"), 2400),
        ],
      },
      {
        type: "shot",
        caption: "Every item links to the exact words. Code verifies each quote.",
        during: [click(chip(AS, "deal-blockers", "04:39"), QUOTE), point(QUOTE_ROW, 2300)],
      },
      {
        type: "shot",
        before: [home, viewAs(SALES, "View as Tom · Customer", "tom-alvarez")],
        caption: "Same meeting, Tom's view: what was agreed and who owes what.",
        during: [point(section(AS, "what-we-agreed"), 2000), point(section(AS, "owed-to-you"), 2000)],
      },
      {
        type: "shot",
        caption: "His CFO step shows without 'Tentative'. The competitor note isn't here.",
        during: [point(item(AS, "you-said-youd-do", "Run annual plan pricing by CFO"), 3600)],
      },
      {
        type: "shot",
        before: [home, compare(SALES)],
        caption: "Side by side: one extraction, projected into two views.",
        during: [point({ css: `${LEFT} > header h2` }, 1900), point({ css: `${RIGHT} > header h2` }, 1900)],
      },
      {
        type: "shot",
        caption: "Withheld from Tom: one item, plus internal labels on five more.",
        during: [directorKey, point(WITHHELD, 3400)],
      },
      {
        type: "shot",
        caption: "Both views share one transcript.",
        avoid: [QUOTE],
        during: [
          click(chip(LEFT, "deal-blockers", "04:10"), QUOTE),
          point(QUOTE_ROW, 2200),
          point({ css: `${RIGHT} [data-evidence-chip][aria-pressed="true"]` }, 2000),
        ],
      },
      {
        type: "shot",
        before: [hideDrawer],
        caption: "Maya gets a CRM update to approve. Nothing is sent until she does.",
        during: [actionsLink(LEFT), point({ css: `${LEFT} [data-proposal="crm_update"]` }, 2800)],
      },
      {
        type: "shot",
        caption: "The follow-up email is built only from Tom's view, so it can't leak.",
        avoid: [TOAST],
        during: [
          point({ css: `${LEFT} [data-proposal="email_draft"]` }, 2200),
          point({ css: `${LEFT} [data-draft-caption]` }, 2400),
          approve({ css: `${LEFT} [data-proposal="email_draft"]` }),
        ],
      },
      { type: "end", text: END_CARD },
    ],
  },
  {
    name: "review",
    label: "Internal review",
    targetSec: 70,
    pace: BASE_PACE,
    steps: [
      { type: "title", text: "Follow-through · An internal review, seen from both sides" },
      {
        type: "shot",
        before: [viewAs(REVIEW, "View as Priya · Presenter", "priya-nair")],
        caption: "Priya's view: what it takes to get approval.",
        during: [point(section(AS, "approval"), 2600)],
      },
      {
        type: "shot",
        caption: "Dana's condition and Marcus's concern become Priya's to-dos.",
        during: [point(item(AS, "approval"), 2600), point(item(AS, "concerns-to-address"), 2600)],
      },
      {
        type: "shot",
        caption: "Her promise, with the question it answers.",
        during: [
          click(chip(AS, "your-follow-ups", "03:40"), QUOTE),
          point(QUOTE_ROW, 2000),
          point({ css: `${AS} [data-section="your-follow-ups"] [data-paired-question]` }, 2400),
        ],
      },
      {
        type: "shot",
        before: [home, compare(REVIEW)],
        caption: "Marcus sees the same promise from his side. Same date, same words.",
        during: [
          point(item(LEFT, "your-follow-ups", "Send rollback plan doc"), 2600),
          point(item(RIGHT, "owed-to-you", "Send rollback plan doc"), 2600),
        ],
      },
      {
        type: "shot",
        caption: "And the reverse: Marcus owes Priya an answer about a designer.",
        avoid: [QUOTE],
        during: [
          point(item(LEFT, "waiting-on-others", "designer"), 2100),
          point(item(RIGHT, "your-follow-ups", "designer"), 2100),
          click(chip(RIGHT, "your-follow-ups", "05:23"), QUOTE),
          point(QUOTE_ROW, 2200),
        ],
      },
      {
        type: "shot",
        caption: "Everyone here is internal, so nothing is withheld.",
        during: [directorKey, point(WITHHELD, 3000)],
      },
      {
        type: "shot",
        before: [hideDrawer],
        caption: "Tickets are proposed. Nothing is filed until she approves.",
        avoid: [TOAST],
        during: [
          actionsLink(LEFT),
          point({ css: `${LEFT} [data-proposal="tracker_ticket"]`, text: "Send rollback plan doc" }, 2600),
          approve({ css: `${LEFT} [data-proposal="tracker_ticket"]`, text: "Send rollback plan doc" }),
        ],
      },
      { type: "end", text: END_CARD },
    ],
  },
  {
    name: "interview",
    label: "Interview",
    targetSec: 75,
    pace: SLOW_PACE,
    steps: [
      { type: "title", text: "Follow-through · An interview, with evidence only" },
      {
        type: "shot",
        before: [viewAs(INTERVIEW, "View as Sam · Interviewer", "sam-okafor")],
        caption: "Sam's view: no scores, ratings, recommendations or emotion inference.",
        during: [point({ css: `${AS} [data-banner]` }, 4000)],
      },
      {
        type: "shot",
        caption: "It records that a topic came up, never how well. Product judgment never did.",
        during: [
          point(section(AS, "rubric-coverage"), 3000),
          point({ css: `${AS} li[data-rubric-key="product_judgment"]` }, 3600),
        ],
      },
      {
        type: "shot",
        caption: "Riley's own words, linked to the transcript.",
        during: [click(chip(AS, "rubric-coverage", "01:11"), QUOTE), point(QUOTE_ROW, 3400)],
      },
      {
        type: "shot",
        before: [home, viewAs(INTERVIEW, "View as Riley · Candidate", "riley-tanaka")],
        caption: "Riley's view: her questions, the answers, and what Sam promised.",
        during: [point(item(AS, "your-questions", "visas"), 3200), point(section(AS, "next-steps"), 3200)],
      },
      {
        type: "shot",
        before: [home, compare(INTERVIEW)],
        caption: "Withheld from Riley: the rubric entries.",
        during: [directorKey, point(WITHHELD, 3000), point(section(LEFT, "rubric-coverage"), 3000)],
      },
      {
        type: "shot",
        caption: "Sam's follow-up email is built only from Riley's view.",
        avoid: [TOAST],
        during: [
          actionsLink(LEFT),
          point({ css: `${LEFT} [data-draft-caption]` }, 3400),
          approve({ css: `${LEFT} [data-proposal="email_draft"]` }),
        ],
      },
      { type: "end", text: END_CARD },
    ],
  },
];

/** Minimum caption hold: max(2.5 s, words / 2.8 + 1 s). */
export function captionHoldMs(caption: string): number {
  const words = caption.trim().split(/\s+/).length;
  return Math.round(Math.max(2500, (words / 2.8 + 1) * 1000));
}
