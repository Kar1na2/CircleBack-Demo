# Held-out check (not part of the demo)

One extra meeting the extraction prompt was never tuned on. It is not seeded, not in the UI, and not in `pnpm eval`.

- `payloads/` and `expected/` were written by a separate agent that could not read the extraction prompt
  (`lib/server/prompts`), the expected files of the demo meetings, the committed extractions or the tests.
  Its only brief: a 6–8 minute Sales renewal call (Jordan Lee, internal; Aisha Rahman, external customer,
  Mon 2026-11-16) containing one firm commitment with a weekday deadline, one tentative commitment with an
  explicit condition, one deferred question, one answered question, one competitor mention, one decision,
  and one "someday/if" hypothetical that is not a commitment.
- `context/` (internal domain and roles) follows from that brief.
- `extraction.json` is the latest live run, which `pnpm eval:heldout` re-scores from cache with no API key.
  `pnpm eval:heldout --live` makes one LLM call, and only when there is no extraction yet for the current
  prompt version (`--force` overrides that). Earlier runs are in git history. It is a report: it exits 0 whatever
  the score (`pnpm eval` on the demo meetings is the only gate).
- `pnpm eval:variance --runs 3` (2026-11-29, v11) also ran this meeting 3 times fresh: 5/6, 4/6, 4/6. The Toronto
  tentative commitment was missed 3/3; the multi-entity question was `unanswered` 2/3.

| Prompt | Date (PT) | Result |
|---|---|---|
| `extraction-v7` | 2026-11-28 | 6/6 pass, distractor not cited, 0 extras, 0 rejected |
| `extraction-v8` | 2026-11-28 | **5/6, FAIL**: the multi-entity question came back `unanswered`, expected `deferred` (the reply was "I don't know yet… let's come back to that one in January"). Distractor not cited, 0 extras, 0 rejected |
| `extraction-v9` | 2026-11-29 | **4/6, FAIL**: the multi-entity question again `unanswered`; the reissue-cards question was right but its quote was trimmed, so the strict quote match missed it |
| `extraction-v10` | 2026-11-29 | **5/6, FAIL**: multi-entity `unanswered` (v10 was superseded by v11 and never committed) |
| `extraction-v11` | 2026-11-29 | **4/6, FAIL**: multi-entity `unanswered`, and the tentative "add six seats for Toronto" commitment was not extracted at all (701 output tokens) |

Each row is a single run, scored with the same scorer as `pnpm eval` and reported as is. The prompt was
never changed in response to this meeting.

This is one meeting, written from a checklist of signal types, so it is a sanity check on generalization,
not a measurement.
