# Night-shift handover

Turns a hotel's structured front-desk events and free-text night logs into a handover the morning manager can act on, with every statement traced to its source.

Built for the Vouch full stack assessment. The requirements are in [BRIEF.md](BRIEF.md).

## Status

In progress. Input validation, shift filtering, log splitting, the model step and the grounding checks are written and tested with a fake model. The real model has not been run yet. `POST /handover` and the browser view work with the fake model. Nothing is deployed yet. [PLAN.md](PLAN.md) has the build order.

## Tech stack

| Part | Choice | Status |
|---|---|---|
| Language | TypeScript, run directly by Node.js 22.18+ | In use |
| Tests | Node's built-in test runner; Vitest for the browser view | In use |
| HTTP server | Hono | In use |
| Model | Gemini API on its free tier, behind a small interface so tests can use a fake | Written, not yet run against the API |
| Browser view | React and Tailwind CSS, built with Vite | In use |
| Hosting | Vercel, running the container in `Dockerfile.vercel` | Prepared, not deployed |

## Folder structure

```text
data/            Sample input from the assessment
src/
  input.ts       Validates the request body
  time.ts        Strict dates and shift boundaries
  prose.ts       Splits the free-text log into exact excerpts
  records.ts     Merges both formats and removes later entries
  model.ts       Prompt, answer schema and model interface
  check.ts       Checks the model's answer against its sources
  handover.ts    Runs the pipeline and derives each item's state
  gemini.ts      Calls the Gemini API
  app.ts         HTTP routes, caching, error responses and logging
  server.ts      Starts the server
web/
  App.tsx        The browser view
  feed.ts        Loads the sample feed and calls the API
  App.test.tsx   Browser view tests
test/            Server tests, with a fake model for the generation step
```

## API

`POST /handover` takes `hotel`, `events`, `proseText` and `morningDate`, as described in [BRIEF.md](BRIEF.md).

| Status | Meaning |
|---|---|
| 200 | A handover. An empty feed returns no items and a warning |
| 400 | Invalid JSON, field, date or timestamp; the message names the field |
| 413 | Body larger than 200 KB |
| 502 | The handover could not be generated or verified; safe to retry |

Errors have the form `{ "error": { "code", "message" }, "requestId" }`. Beyond the required fields, items also have `action` (a suggestion) and `flags` (doubts), and the response lists `notItems`, the prose entries judged to need no item.

## Logs

Each request writes one JSON line with the hotel, morning, outcome, duration, number of attempts and the reason for any problem. To investigate a bad handover, take `x-request-id` from the response and search for that `requestId`. `issues` lists each failed check with the record IDs involved. Guest names and log text are never written.

## Run it

Copy `.env.example` to `.env` and add a free Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey). No payment card is needed as long as its project has no billing account. Then:

```sh
npm install
npm run build
npm start
```

Open http://localhost:3000. The browser view sends the sample data in `data/`; a link such as `/?morning=2026-05-30` opens one morning directly. To work on the view with live reload, also run `npm run dev:web`.

## Deploy

`Dockerfile.vercel` holds the page and the API in one container. To try it locally:

```sh
docker build -f Dockerfile.vercel -t handover .
docker run --rm -p 8080:80 --env-file .env -e PORT=80 handover
```

To deploy, sign in with `npx vercel login`, link the project with `npx vercel link`, add the key with `npx vercel env add GEMINI_API_KEY production`, then run `npx vercel deploy --prod`.

## Run the tests

Requires Node.js 22.18 or later. The server needs no build step; only the browser view does.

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
