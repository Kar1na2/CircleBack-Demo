# Held-out check (not part of the demo)

One extra meeting the extraction prompt was never tuned on. It is not seeded, not in the UI, and not in `pnpm eval`.

- `payloads/` and `expected/` were written by a separate agent that could not read the extraction prompt
  (`lib/server/prompts`), the expected files of the demo meetings, the committed extractions or the tests.
  Its only brief: a 6–8 minute Sales renewal call (Jordan Lee, internal; Aisha Rahman, external customer,
  Mon 2026-11-16) containing one firm commitment with a weekday deadline, one tentative commitment with an
  explicit condition, one deferred question, one answered question, one competitor mention, one decision,
  and one "someday/if" hypothetical that is not a commitment.
- `context/` (internal domain and roles) follows from that brief.
- `extractions/` is the single live run: prompt `extraction-v7`, `claude-sonnet-5-5`, 2026-11-28, scored once
  with the same scorer as `pnpm eval`. It was not re-run, and the prompt was not changed afterwards.

Result: **6/6 expected items pass, distractor not cited, 0 extra signals, 0 rejected.**

This is one meeting, written from a checklist of signal types, so it is a sanity check on generalization,
not a measurement.
