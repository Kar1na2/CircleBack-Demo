# Recording plan

## Automated (no voiceover)

```bash
pnpm record:demos                      # videos/sales.mp4, review.mp4, interview.mp4, full-tour.mp4
pnpm record:demos --only review        # one clip
BASE_URL=http://localhost:3000 pnpm record:demos   # record the full app instead (outbox reset first)
```

Shot lists and captions live in `scripts/demo-script.ts` (data); the player is `scripts/record-demos.ts`, the
recording-only overlays (cursor, ripple, outline, caption bar, cards) are `scripts/lib/rec-overlay.ts`. By default the
static export is served locally under its Pages base path (rebuilt when stale). Review frames land in `videos/frames/`
(one every 5 s, plus one per caption). Captions differ from the narrated plan below; the narrated plan is for a manual
take with voiceover.

## Manual take with voiceover

Three screen recordings, 60–90 s each, one per meeting, all on the compare view (Maya | Tom, Priya | Marcus,
Sam | Riley).

## Before each take

```bash
pnpm build && pnpm start      # production build: no dev overlay in the corner
pnpm demo:reset               # every proposed action back to "proposed"
```

- Browser window at **1440×900**, zoom 100%, a clean profile (no extensions bar).
- Start on http://localhost:3000 and click **Compare** on the meeting's card. The links are prefetched, so the page
  appears with no loading state.
- The director strip is off until you press `d`; the transcript drawer is closed until you click a chip.
- Retake: `pnpm demo:reset`, then reload.

## 1. Sales: Ledgerline pilot (Maya | Tom), about 80 s

| Time | On screen | Do | Say (roughly) |
|---|---|---|---|
| 0:00 | `/` | Click **Compare** on "Ledgerline pilot — Harbor & Pine" | "One sales call. Same meeting, two people." |
| 0:05 | Maya's **Deal blockers** | Point at "Run annual plan pricing by CFO · Tentative · Condition: CFO approval" and the Brightspend concern ("Competition · Open") | "These are Maya's notes. If they went to Tom as-is, he'd read that we think he's tentative, and that we logged his competitor." |
| 0:20 | Tom's pane | Run the cursor down: What we agreed, What Ledgerline owes you, What you said you'd do | "Tom gets his own page: what was agreed, what Ledgerline owes him, what he said he'd do. No deal blockers, no Tentative, no competitor." |
| 0:30 | Tom's "What you said you'd do" | Point at "Run annual plan pricing by CFO" | "It's the same commitment, without the internal labels. It's one extraction, projected twice." |
| 0:38 | Director strip | Press `d` | "Withheld from Tom: one item, a competition concern. Labels hidden on five items. The webhook arrived twice, signature valid, duplicate ignored." |
| 0:48 | Maya's NetSuite item (04:39) | Click the **04:39** chip | "Every line is backed by a quote that code checked against the transcript." Drawer opens on "Does it integrate with NetSuite? That's a dealbreaker for us." |
| 0:58 | Maya's pane, scrolled to **Proposed actions** | Scroll down; point at the CRM card's + lines, then the email | "From her view: a CRM update she can approve, and a follow-up email." |
| 1:08 | Email card | Click **Approve** → toast "Sent (mock)"; point at **Built only from what Tom can see** | "The email was written only from Tom's view, so it can't mention anything Tom couldn't see. That's enforced by the type system." |
| 1:18 | (optional) | Click the caption → Tom's own page | End on Tom's view. |

## 2. Review: Onboarding v2 (Priya | Marcus), about 70 s

| Time | On screen | Do | Say (roughly) |
|---|---|---|---|
| 0:00 | `/` | Click **Compare** on "Onboarding v2 review" | "An internal review: a PM and her VP of Engineering." |
| 0:05 | Priya's **Your follow-ups** | Point at "Send rollback plan doc · for Marcus · Due Tue, Nov 24 · Firm" and its context "Marcus asked: What's the rollback plan…? · Unanswered" | "Priya's promise, with the question it answers." |
| 0:15 | Marcus's **Owed to you or the team** | Point at the same item: "Priya · for You · Due Tue, Nov 24", "You asked: …" | "The same promise from Marcus's side. Same date, same words. The views can't disagree because they come from one extraction." |
| 0:28 | Priya's **Waiting on others** / Marcus's **Your follow-ups** | Point at "Check with design lead on designer" on both sides | "And the other way round: Priya asked for a designer, and Marcus owes her an answer." |
| 0:40 | Marcus's item | Click the **05:23** chip | Drawer: "Let me check with the design lead and get back to you." |
| 0:48 | Priya's pane | Point at **What it takes to get approval**: "Activation numbers from the full beta · Conditional · by Dana" | "Dana's condition becomes Priya's to-do." |
| 0:55 | Priya's **Proposed actions** | Scroll down; **Approve** the "Send rollback plan doc" ticket → "Sent to Tracker (mock)" | "Tickets are proposed. Nothing is filed until she approves." |
| 1:05 | (optional) | Press `d` | "Withheld: none. Everyone here is internal." |

## 3. Interview: Riley Tanaka (Sam | Riley), about 75 s

| Time | On screen | Do | Say (roughly) |
|---|---|---|---|
| 0:00 | `/` | Click **Compare** on "Product Engineer interview — Riley Tanaka" | "An interview, the most sensitive case." |
| 0:05 | Sam's banner | Point at "Evidence only — no scores, ratings, recommendations, or emotion inference." | "No scores, no fit, no reading of nerves. It's text only, by design." |
| 0:12 | **Rubric coverage** | Point at the quotes, then "Product judgment and tradeoffs — Not discussed — probe in next round" | "It records that a topic came up, with Riley's own words. Product judgment never did, so the next interviewer should ask." |
| 0:25 | Riley's **Your questions** | Point at "Do you sponsor visas for this role? · Still open", reply "Sam: I'll check with recruiting and get back to you." | "Riley's view of the visa question: still open, and Sam's exact reply." |
| 0:37 | Riley's **Next steps** | Point at "Check visa sponsorship with recruiting · Sam · for You" | "And the promise Sam made about it." |
| 0:45 | Sam's **Your follow-ups** | Point at the same commitment with "Riley asked: … · Deferred"; click **05:00** | Drawer highlights "I'll check with recruiting and get back to you." |
| 0:55 | Director strip | Press `d` | "Withheld from Riley: the three rubric entries. Labels hidden on four items." |
| 1:05 | Sam's **Proposed actions** | Scroll down; point at the email's **Built only from what Riley can see**; **Approve** → "Sent (mock)" | "The follow-up email to Riley is built only from Riley's own view, so nothing from the rubric can reach it." |
