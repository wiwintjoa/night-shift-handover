# Plan

Goal: `POST /handover` plus a small browser view. Every statement traces to a source, and a failure never looks like a quiet night.

## Pipeline

1. **Validate (code).** Bad JSON, types, dates or timestamps return `4xx`. Empty input returns a warning.
2. **Split the prose (code).** Each paragraph or bullet becomes a source with its own ID and verbatim text. The night comes from its heading; an unreadable heading produces a warning.
3. **Filter by time (code).** Drop everything after 07:00 on the requested morning, in the hotel's timezone, before the model sees anything.
4. **Group into threads (model).** The model receives the remaining records as untrusted data and returns threads: source IDs, text, priority, whether resolved, and flags.
5. **Set `state` (code).** Derived from the shifts of the thread's sources and whether it is resolved.
6. **Check (code).** Every ref exists, every input record is covered, and rooms, amounts and names in the text appear in the cited sources. Retry once with the errors, then return `502`.
7. **Log (code).** JSON lines with request ID, hotel, morning, stage, counts and rejection reasons.

Identical input is cached by hash so repeated requests agree while the instance is alive.

## Rules

- A shift covers everything after 07:00 the previous day, up to and including 07:00 on the morning, so daytime events are not lost.
- `status` is evidence, not truth: `resolved` can still need action (evt_0022).
- An assumption by staff is not a resolution (the wifi complaint).
- Relative dates stay tied to their original entry. Ambiguous ones are flagged.

## Checked before building

| Check | Result |
|---|---|
| Events per morning | 26 May: 5, 27 May: 7, 28 May: 0 (prose only), 29 May: 5, 30 May: 9 |
| File order | Not chronological, so sort by timestamp |
| Duplicate event IDs | None in the sample; unseen input still needs a check |
| `Date.parse("2026-02-30T00:00:00+08:00")` | Accepted, silently becomes 2 March. Needs strict calendar validation |

## Build order

Each step ends with passing tests and a commit approved by the owner.

1. Time log and plan
2. Project setup, validation, time filter and prose splitter, tests first
3. Model step and grounding checks, tested with a fake model
4. `POST /handover`, logging and failure handling
5. Real-model run for 29 and 30 May, compared with the expected results
6. Browser view: morning picker, source inspection, loading, error and retry
7. Deploy and test with `curl`
8. `AGENTS.md`, `DECISIONS.md`, `README.md` and stop time

## Tests that matter most

- evt_0014 is absent on 29 May and present on 30 May.
- The 48-hour passport deadline is not cited on 29 May.
- The leak is `newly_resolved` on 29 May and `resolved_earlier` on 30 May.
- The 312 charge is an open dispute, not settled.
- The 230 deposit waiver is not turned into a collection task.
- The note in evt_0026 changes nothing else and creates no credit.
- An invented ref, room or amount is rejected; a model failure returns `502`.
- HTML in source text is displayed as text.
