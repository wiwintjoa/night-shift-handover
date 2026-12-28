import { createHash, randomUUID } from "node:crypto";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { GenerationError, generateHandover, type Trace } from "./handover.ts";
import { InputError, parseRequest, type HandoverRequest } from "./input.ts";
import { PRIORITIES, type Model } from "./model.ts";
import { isCalendarDate } from "./time.ts";

/** Over ten times the sample week. Every accepted byte uses up the model's free limit. */
const MAX_BODY_BYTES = 200_000;
const MAX_CACHED = 50;

/** One line per request: which hotel, which night, what happened and why. Never holds log text or guest names. */
export interface LogEntry extends Partial<Trace> {
  level: "info" | "warn" | "error";
  requestId: string;
  hotelId: string | null;
  morningDate: string | null;
  outcome: "ok" | "invalid_input" | "too_large" | "generation_failed" | "internal_error";
  status: number;
  durationMs: number;
  /** Why the request failed. */
  reason?: string;
  cached?: boolean;
  /** Items by priority. */
  items?: Record<string, number>;
  /** Number of warnings shown to the manager. */
  warnings?: number;
}

type Result = Awaited<ReturnType<typeof generateHandover>>;
type Details = Omit<LogEntry, "requestId" | "hotelId" | "morningDate" | "durationMs">;

export interface AppOptions {
  model: Model;
  log?: (entry: LogEntry) => void;
}

const logJson = (entry: LogEntry) => console.log(JSON.stringify({ time: new Date().toISOString(), event: "handover", ...entry }));

/** Identifies a request that may be invalid, logging only values that look like an ID and a date. */
function identify(body: unknown): Pick<LogEntry, "hotelId" | "morningDate"> {
  const { hotel, morningDate } = (body ?? {}) as { hotel?: { id?: unknown } | null; morningDate?: unknown };
  const id = hotel?.id;
  return {
    hotelId: typeof id === "string" && /^[\w.:-]{1,100}$/.test(id) ? id : null,
    morningDate: typeof morningDate === "string" && isCalendarDate(morningDate) ? morningDate : null,
  };
}

class TooLargeError extends Error {}

/** Reads the body strictly: text that is not UTF-8 would otherwise be stored as unreadable evidence. */
async function readJson(c: Context): Promise<unknown> {
  let bytes: ArrayBuffer;
  try {
    await bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: () => {
        throw new TooLargeError(`The request body is larger than ${MAX_BODY_BYTES} bytes.`);
      },
    })(c, async () => {});
    bytes = await c.req.arrayBuffer();
  } catch (error) {
    throw error instanceof TooLargeError ? error : new InputError("The request body could not be read.");
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new InputError("The request body is not valid UTF-8.");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new InputError("The request body is not valid JSON.");
  }
}

export function createApp({ model, log = logJson }: AppOptions) {
  const app = new Hono();
  // Keeps repeated requests identical while this instance runs. Holding the promise also joins simultaneous ones.
  const cache = new Map<string, Promise<Result>>();

  function generate(request: HandoverRequest): { result: Promise<Result>; cached: boolean } {
    const key = createHash("sha256").update(JSON.stringify(request)).digest("hex");
    const existing = cache.get(key);
    if (existing) return { result: existing, cached: true };
    const result = generateHandover(request, model);
    cache.set(key, result);
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
    // Failures and partly unverified results are not kept, so asking again can improve them.
    result.then(({ trace }) => trace.unverifiedItems && cache.delete(key), () => cache.delete(key));
    return { result, cached: false };
  }

  app.get("/health", (c) => c.json({ ok: true }));

  app.post("/handover", async (c) => {
    const began = Date.now();
    const requestId = randomUUID();
    c.header("x-request-id", requestId);
    let who: ReturnType<typeof identify> = { hotelId: null, morningDate: null };
    const record = (details: Details) => log({ requestId, ...who, durationMs: Date.now() - began, ...details });
    const failed = (code: Exclude<LogEntry["outcome"], "ok">, message: string) => ({ error: { code, message }, requestId });

    try {
      const body = await readJson(c);
      who = identify(body);
      const request = parseRequest(body);
      who = { hotelId: request.hotel.id.slice(0, 100), morningDate: request.morningDate };
      const { result, cached } = generate(request);
      const { handover, trace } = await result;
      const items = Object.fromEntries(PRIORITIES.map((p) => [p, handover.items.filter((i) => i.priority === p).length]));
      const level = trace.issues.length || handover.warnings.length ? "warn" : "info";
      record({ level, outcome: "ok", status: 200, cached, ...trace, items, warnings: handover.warnings.length });
      return c.json(handover);
    } catch (error) {
      if (error instanceof TooLargeError) {
        record({ level: "warn", outcome: "too_large", status: 413, reason: error.message });
        return c.json(failed("too_large", error.message), 413);
      }
      if (error instanceof InputError) {
        record({ level: "warn", outcome: "invalid_input", status: 400, reason: error.message });
        return c.json(failed("invalid_input", error.message), 400);
      }
      if (error instanceof GenerationError) {
        record({ level: "error", outcome: "generation_failed", status: 502, reason: error.message, ...error.trace });
        return c.json(failed("generation_failed", "The handover could not be generated. This does not mean the night was quiet; please retry."), 502);
      }
      record({ level: "error", outcome: "internal_error", status: 500, reason: error instanceof Error ? error.constructor.name : "unknown" });
      return c.json(failed("internal_error", "Something went wrong. Please retry."), 500);
    }
  });

  app.notFound((c) => c.json({ error: { code: "not_found", message: "Not found." } }, 404));
  return app;
}
