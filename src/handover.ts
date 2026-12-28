import { ambiguousTomorrow, checkAnswer, isOpen, type CheckResult, type Unverified } from "./check.ts";
import type { HandoverRequest } from "./input.ts";
import { buildPrompt, ModelError, PRIORITIES, type Answer, type Model, type Priority, type Thread } from "./model.ts";
import { collectRecords, type SourceRecord } from "./records.ts";

export const STATES = ["new_tonight", "still_open", "newly_resolved", "resolved_earlier"] as const;
export type State = (typeof STATES)[number];

export interface Item {
  text: string;
  /** A suggestion, not a recorded fact. */
  action: string | null;
  priority: Priority;
  state: State;
  /** What is missing, ambiguous or contradictory. */
  flags: string[];
  refs: string[];
}

export interface Handover {
  morningDate: string;
  items: Item[];
  /** Prose entries judged to carry nothing to hand over; listed so nothing is hidden. */
  notItems: string[];
  sources: Record<string, Omit<SourceRecord, "id">>;
  warnings: string[];
}

/** What happened while generating, for the logs. Holds codes and record IDs, never names or log text. */
export interface Trace {
  records: number;
  attempts: number;
  /** Which model answered each attempt that got an answer. */
  models: string[];
  /** Items where some wording was replaced or left out because it could not be verified. */
  unverifiedItems: number;
  issues: { attempt: number; code: string; refs: string[] }[];
}

/** No trustworthy handover could be produced. Must never be shown as an empty one. */
export class GenerationError extends Error {
  trace: Trace;
  constructor(message: string, trace: Trace) {
    super(message);
    this.trace = trace;
  }
}

const MAX_ATTEMPTS = 2;

function stateOf(entries: Thread["entries"], byId: Map<string, SourceRecord>, morning: string): State {
  const tonight = entries.filter((e) => byId.get(e.id)?.morning === morning);
  const earlier = entries.filter((e) => !tonight.includes(e));
  if (isOpen(earlier)) return isOpen(entries) ? "still_open" : "newly_resolved";
  // A settled issue is new again only if something tonight reopened it.
  const isNew = tonight.length > 0 && (!earlier.length || tonight.some((e) => e.effect === "opens"));
  return isNew ? "new_tonight" : "resolved_earlier";
}

/** The latest original entry that says something. */
function originalText(sources: SourceRecord[]): string {
  const { type, room } = sources.at(-1)!;
  const about = [type, room && `room ${room}`].filter(Boolean).join(", ");
  return sources.findLast((r) => r.text.trim())?.text ?? `Entry without a description${about && ` (${about})`}.`;
}

function toItem(thread: Thread, unverified: Unverified | undefined, byId: Map<string, SourceRecord>, morning: string): Item {
  const refs = thread.entries.map((e) => e.id);
  const sources = refs.map((id) => byId.get(id)!);
  const flags = thread.flags.filter((_, i) => !unverified?.flags.has(i));
  if (unverified?.text) flags.push("The summary could not be verified, so an original entry is shown.");
  if (unverified?.action || unverified?.flags.size) flags.push("A suggestion or note could not be verified and was left out; check the original entries.");
  if (sources.some((r) => r.morning === null)) flags.push("A source has no date; check which night it belongs to.");
  const tomorrow = isOpen(thread.entries) && ambiguousTomorrow(sources);
  if (tomorrow) flags.push(tomorrow);
  return {
    text: unverified?.text ? originalText(sources) : thread.text,
    action: unverified?.action ? null : thread.action,
    priority: thread.priority,
    state: stateOf(thread.entries, byId, morning),
    flags,
    refs,
  };
}

const errorCode = (error: unknown) =>
  `model_${error instanceof ModelError ? error.message : error instanceof Error ? error.constructor.name : "unknown"}`;

/** Asks until an answer passes every check, or returns the last one whose only problem is wording. */
async function askModel(request: HandoverRequest, records: SourceRecord[], model: Model, trace: Trace) {
  let usable: (CheckResult & { answer: Answer }) | undefined;
  let previous: Parameters<typeof buildPrompt>[2];
  let afterFailure = false;
  while (trace.attempts < MAX_ATTEMPTS) {
    const attempt = ++trace.attempts;
    let value: unknown;
    try {
      const answer = await model({ ...buildPrompt(request, records, previous), afterFailure });
      trace.models.push(answer.model);
      value = answer.value;
    } catch (error) {
      trace.issues.push({ attempt, code: errorCode(error), refs: [] });
      afterFailure = true;
      continue;
    }
    const result = checkAnswer(value, records);
    trace.issues.push(...result.problems.map(({ code, refs }) => ({ attempt, code, refs })));
    if (result.answer) usable = { ...result, answer: result.answer };
    if (!result.problems.length) break;
    previous = { answer: value, problems: result.problems.map((p) => p.message) };
  }
  if (!usable) throw new GenerationError("No handover could be generated and verified.", trace);
  return usable;
}

export async function generateHandover(request: HandoverRequest, model: Model): Promise<{ handover: Handover; trace: Trace }> {
  const { morningDate } = request;
  const { records, warnings } = collectRecords(request);
  const trace: Trace = { records: records.length, attempts: 0, models: [], unverifiedItems: 0, issues: [] };
  const handover: Handover = { morningDate, items: [], notItems: [], sources: {}, warnings };
  if (!records.length) return { handover, trace };

  const { answer, unverified } = await askModel(request, records, model, trace);
  trace.unverifiedItems = unverified.size;
  const byId = new Map(records.map((r) => [r.id, r]));
  const rank = (i: Item) => PRIORITIES.indexOf(i.priority) * STATES.length + STATES.indexOf(i.state);
  handover.items = answer.threads
    .map((thread, i) => toItem(thread, unverified.get(i), byId, morningDate))
    .sort((a, b) => rank(a) - rank(b));
  handover.notItems = answer.notItems;
  for (const { id, ...source } of records) handover.sources[id] = source;
  return { handover, trace };
}
