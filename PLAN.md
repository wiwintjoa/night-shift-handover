# Plan

Goal: `POST /handover` plus a small browser view. Every statement traces to a source, and a failure never looks like a quiet night.

## Pipeline

1. **Validate (code).** Bad JSON, types, dates or timestamps return `4xx`. Empty input returns a warning.
2. **Split the prose (code).** Each heading, paragraph or bullet becomes a source with its own ID and verbatim text. Nothing is dropped. The night comes from its heading; an unreadable heading produces a warning.
3. **Filter by time (code).** Drop everything after 07:00 on the requested morning, in the hotel's timezone, before the model sees anything.
4. **Group into threads (model).** The model receives the remaining records as untrusted data. It returns threads with text, priority and flags, and labels what each source does to its thread: `opens`, `updates` or `resolves`.
5. **Set `state` (code).** Replay those labels in time order (see below).
6. **Check (code).** Every ref exists, every input record is in a thread or explicitly listed as not an item, and rooms, amounts and names in the text appear in the cited sources. Retry once with the errors. After that, wrong structure returns `502`; unsupported wording is replaced by the original source text and flagged.
7. **Log (code).** JSON lines with request ID, hotel, morning, stage, counts and rejection reasons.

Identical input is cached by hash so repeated requests agree while the instance is alive.

## State

| Open before tonight | Open now | State |
|---|---|---|
| Yes | Yes | `still_open` |
| Yes | No | `newly_resolved` |
| No | Has an entry tonight | `new_tonight` |
| No | No entry tonight | `resolved_earlier` |

A closed issue that reopens is `new_tonight`, with its full history in `refs`. Example: the 312 no-show was charged and settled on 28 May, then disputed on 29 May.

## Rules

- A shift covers everything after 07:00 the previous day, up to and including 07:00 on the morning, so daytime events are not lost.
- `status` is evidence, not truth: `resolved` can still need action (evt_0022).
- An assumption by staff is not a resolution (the wifi complaint).
- The input covers nights only. Say "no resolution recorded", never "nobody did this".
- Proposed actions read as suggestions, separate from recorded facts.
- Doubts are flagged on the item itself, not only in the general `warnings`.
- Link records by meaning: four sample events name their room only in the text, and the same room or amount does not prove a link.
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
6. Browser view in React and Tailwind CSS: morning picker, source inspection, loading, error and retry
7. Deploy and test with `curl`
8. `CLAUDE.md` (started early), `DECISIONS.md`, `README.md` and stop time

## Tests that matter most

- evt_0014 is absent on 29 May and present on 30 May.
- The 48-hour passport deadline is not cited on 29 May.
- The leak is `newly_resolved` on 29 May and `resolved_earlier` on 30 May.
- The 312 dispute is `newly_resolved` on 28 May, `new_tonight` on 29 May and `still_open` on 30 May.
- The 220 refund flags that no deposit is on record.
- The breakfast complaint (logged 02:15 about a 6am opening) flags the odd timing.
- The 230 deposit waiver is not turned into a collection task.
- The note in evt_0026 changes nothing else and creates no credit.
- An invented ref is rejected; an invented room, amount or name never reaches the manager; a model failure returns `502`.
- HTML in source text is displayed as text.

## Deliverables

- [ ] GitHub repo with full history, pushed and readable by the reviewers
- [x] Deployed browser URL and API URL (in `README.md`)
- [x] Sample `curl` command (in `README.md`, tested against the live API)
- [x] `CLAUDE.md`
- [ ] `DECISIONS.md` (started; unfinished parts are marked in italics)
- [ ] One AI conversation export
- [ ] Stop time recorded
- [ ] Everything sent to the address in `BRIEF.md`
