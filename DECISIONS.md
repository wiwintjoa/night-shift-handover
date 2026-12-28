# Decisions

## Time log

All times are UTC+08:00. Budget: 2 hours of focused work in one sitting.

| | Date | Time | Evidence |
|---|---|---|---|
| Start | 2026-12-28 | 14:52 | Initial commit `1da264a` at 14:52:42 |
| Stop | | | |

## What I built and what I skipped

*Final version at the end of the build; current progress is in `README.md`.*

Known limits so far:

- The hotel timezone must be an offset such as `+08:00`, as in the supplied data. Names such as `Asia/Singapore` are rejected with a clear message.
- Night-log headings with dates like `27/05/2026` are ambiguous, so their entries are kept but flagged as undated.

## Reconciliation across nights

Events and prose entries become one list of source records, sorted by time, with everything after 07:00 on the requested morning removed. Records about the same issue are grouped into a thread, and each is labelled as opening, updating or resolving it. Code replays the labels in order and derives the state (table in `PLAN.md`). This handles reopened issues: the 312 no-show charge was settled on 28 May and disputed on 29 May.

## Grounding and incomplete or contradictory input

In place now:

- Prose sources are exact slices of the log, so evidence is never paraphrased.
- Later entries are removed before a model sees the input, so they cannot leak into an earlier morning.
- Undated text, contradictory headings, duplicate or conflicting event IDs, empty feeds and nights without entries all produce warnings.

*To add with step 3: how the model's output is checked and rejected.*

## AI use, and one claim I verified

- **Claim:** the AI-written log splitter kept every log entry.
- **Checked against:** small logs with facts in a heading (`### Room 412 flooding`) and in an opening quote, then a word-by-word comparison of input and output.
- **Command:** `node --test test/prose.test.ts`
- **Result:** the claim was false. Headings and opening quotes were dropped without a warning. The new test failed before the fix and passes after it.
- **Commit:** `291453a`. The mistake was found before the first commit of that file, so only the fixed version is in the history.

*Where AI helped most: to write at the end.*

## Hours 3–6

*To write at the end.*

## One thing that surprised me

*To write at the end, by the owner.*
