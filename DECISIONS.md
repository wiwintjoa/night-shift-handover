# Decisions

## Time log

All times are UTC+08:00. Budget: 2 hours of focused work in one sitting.

| | Date | Time | Evidence |
|---|---|---|---|
| Start | 2026-12-28 | 14:52 | Initial commit `1da264a` at 14:52:42 |
| Stop | 2026-12-28 | 16:42 | The last commit, which adds this line |

## What I built and what I skipped

A `POST /handover` endpoint and a small browser view over the same endpoint. Current progress is in `README.md`.

Main tradeoffs:

| Choice | Why | What it costs |
|---|---|---|
| The model groups and words; code decides dates, scope and `state` | The risky parts are predictable and testable | The model can still group records wrongly |
| One model call for the whole history | Simple, and it can link records across nights and languages | Will not scale to months of history |
| Check numbers, dates and names, not meaning | Catches the costliest inventions, such as amounts and rooms, without a second model | A wrong claim in ordinary words can pass, so sources stay one click away |
| Show the original entry when wording fails the check | The manager still gets the fact | That item is less readable |
| Fail with `502` when the structure is wrong | A missing handover is safer than a misleading one | The manager has to retry |
| Gemini's free tier instead of a paid model | A public URL without login cannot run up a bill | A shared daily limit can be used up, and Google may use the text to improve its products, so it is not suitable for real guest data |
| Cache in memory only | Repeated requests agree, with nothing to operate | Lost on restart; not shared between instances |
| Deploy one container instead of a split frontend and API | The tested server is exactly what runs online, on any host | Vercel's container support is in beta, and a first request after a quiet period is slower |

Skipped on purpose:

- **Database and saved handovers:** each request carries its full input, so none is needed yet.
- **Login and rate limits:** needed before real guest data is used. Until then, anyone with the URL can use up the free daily limit. Requests are limited to 200 KB, and the key's project has no billing account, so nothing can be charged.
- **Choosing a hotel or uploading data in the browser:** the page shows the supplied sample; other feeds go through the API.
- **Visual polish:** the page is plain, and only urgency and doubts stand out.

Known limits:

- The hotel timezone must be an offset such as `+08:00`, as in the supplied data. Names such as `Asia/Singapore` are rejected with a clear message.
- A handover of the sample data took between 33 seconds and 3 minutes 17 seconds on the free models. Two are configured, because each was overloaded at some point during testing; the second one notices fewer contradictions.
- Wording and priority can differ between runs, for example whether the room 226 damage is `act` or `pending`. States come from code, but depend on how the model labels each record. In both live runs for 29 May, the backup model labelled the disputed 312 charge so that it came out as `still_open`; the expected state is `new_tonight`, which the main model gave in local runs. The item is still shown as urgent.
- The "tomorrow" flag knows English, Chinese and Indonesian. In other languages it depends on the model.
- Night-log headings with dates like `27/05/2026` are ambiguous, so their entries are kept but flagged as undated.

## Reconciliation across nights

Events and prose entries become one list of source records, sorted by time, with everything after 07:00 on the requested morning removed. Records about the same issue are grouped into a thread, and each is labelled as opening, updating or resolving it. Code replays the labels in order and derives the state (table in `PLAN.md`). This handles reopened issues: the 312 no-show charge was settled on 28 May and disputed on 29 May.

## Grounding and incomplete or contradictory input

In place now:

- Prose sources are exact slices of the log, so evidence is never paraphrased.
- Later entries are removed before a model sees the input, so they cannot leak into an earlier morning.
- Undated text, contradictory headings, duplicate or conflicting event IDs, empty feeds and nights without entries all produce warnings.

The model groups records and words the items. Its answer is untrusted until code has checked it:

- Every source record must be in a thread. Only prose, such as a greeting, may be listed as "not an item", and that list is returned too, so nothing disappears silently.
- An event marked `unresolved` or `pending` cannot end up closed, so text inside a log cannot talk the model into hiding it.
- A closed issue cannot carry an urgent priority.
- Every number, known guest name, weekday and month in the text, suggested action and flags must appear in the cited sources. So must other capitalised words in the middle of a sentence.
- Date and time numbers count only as dates and times: an entry logged at 00:45 does not support "SGD 45".
- A failed check or model call gets one retry. If no answer has a correct structure, generation fails. If only some wording is unsupported, that part is replaced by the original source text or left out, with a flag.
- Code, not the model, flags every open issue where "tomorrow" was written after midnight or at an unknown time. In the first real run, one model turned room 309's "tomorrow morning" into "Saturday morning" without a flag. On the live site, another wrote "this morning" for a "tomorrow" logged a day earlier, so code now rejects that wording too.
- Prose has no exact time, so its order among events of the same shift is the model's judgment.

Limits: the wording check covers numbers and names, not meaning. A wrong claim made only of ordinary words, or a name at the start of a sentence, can pass. The visible source behind each item is the backstop.

## AI use, and one claim I verified

- **Claim:** the AI-written log splitter kept every log entry.
- **Checked against:** small logs with facts in a heading (`### Room 412 flooding`) and in an opening quote, then a word-by-word comparison of input and output.
- **Command:** `node --test test/prose.test.ts`
- **Result:** the claim was false. Headings and opening quotes were dropped without a warning. The new test failed before the fix and passes after it.
- **Commit:** `291453a`. The mistake was found before the first commit of that file, so only the fixed version is in the history.

**Where AI helped most:** brainstorming, getting the detailed requirements clear and creating the development plan. We could discuss freely with it and shape our decisions.

## Hours 3–6

1. Build a small set of nights with known correct handovers and run it on every prompt or model change.
2. Add login and rate limits, and agree how long guest data may be kept.
3. Store each handover with its input, so that a bad one can be replayed and the next night can build on it.
4. Let the manager mark an item as wrong or done. The day team's work is invisible today.
5. Send an alert when a hotel's handover fails or its feed is empty.

## One thing that surprised me

I was surprised that we could create something in so little time and with a good result.
