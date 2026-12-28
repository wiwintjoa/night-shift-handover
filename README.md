# Night-shift handover

Turns a hotel's structured front-desk events and free-text night logs into a handover the morning manager can act on, with every statement traced to its source.

Built for the Vouch full stack assessment. The requirements are in [BRIEF.md](BRIEF.md).

## Status

In progress. Input validation, shift filtering and log splitting work and are tested. The model step, the `POST /handover` endpoint, the browser view and the deployment are not built yet. [PLAN.md](PLAN.md) has the build order.

## Tech stack

| Part | Choice | Status |
|---|---|---|
| Language | TypeScript, run directly by Node.js 22.18+ | In use |
| Tests | Node's built-in test runner | In use |
| HTTP server | Hono | Planned |
| Model | Claude API, behind a small interface so tests can use a fake | Planned |
| Browser view | One plain HTML and JavaScript page | Planned |
| Hosting | Vercel | Planned |

## Folder structure

```text
data/            Sample input from the assessment
src/
  input.ts       Validates the request body
  time.ts        Strict dates and shift boundaries
  prose.ts       Splits the free-text log into exact excerpts
  records.ts     Merges both formats and removes later entries
test/            One test file per module, plus helpers.ts
```

## Run the tests

Requires Node.js 22.18 or later. There is no build step.

```sh
npm install
npm test
npm run typecheck
```

## Sample data

- [data/events.json](data/events.json): structured front-desk events.
- [data/night-logs.md](data/night-logs.md): one night written as free text by relief staff, partly in Chinese.

A shift ends at 07:00 in the hotel's timezone, which is given as an offset such as `+08:00`. Anything later is left out of that morning's handover.

## Documents

- [PLAN.md](PLAN.md): design, rules and build order.
- [DECISIONS.md](DECISIONS.md): time log and tradeoffs.
- [CLAUDE.md](CLAUDE.md): guide for AI agents and other builders.
