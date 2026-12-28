import { EFFECTS, PRIORITIES, type Answer, type Thread } from "./model.ts";
import type { SourceRecord } from "./records.ts";
import { addDays } from "./time.ts";

export interface Problem {
  /** Safe to log, together with `refs`. */
  code: string;
  refs: string[];
  /** For the model's retry only: may quote names and log text. */
  message: string;
}

/** Which parts of a thread mention things its records do not contain. */
export interface Unverified {
  text: boolean;
  action: boolean;
  /** Indexes into the thread's flags. */
  flags: Set<number>;
}

export interface CheckResult {
  /** Null when the answer is structurally wrong and must not be used. */
  answer: Answer | null;
  /** Unsupported wording, by thread index. */
  unverified: Map<number, Unverified>;
  problems: Problem[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");

function isThread(v: unknown): v is Thread {
  return (
    isObject(v) &&
    typeof v.text === "string" && v.text.trim() !== "" &&
    (v.action === null || typeof v.action === "string") &&
    PRIORITIES.some((p) => p === v.priority) &&
    isStrings(v.flags) &&
    Array.isArray(v.entries) && v.entries.length > 0 &&
    v.entries.every((e) => isObject(e) && typeof e.id === "string" && EFFECTS.some((x) => x === e.effect))
  );
}

const isUnfinished = (r: SourceRecord) => /^(unresolved|pending|open)$/i.test(r.status ?? "");

/** Whether the issue is still open after replaying its records, oldest first. */
export function isOpen(entries: Thread["entries"]): boolean {
  return entries.reduce((open, { effect }, i) => (effect === "updates" ? open || i === 0 : effect === "opens"), false);
}

/**
 * Orders a thread's entries by shift, then time. Prose has no exact time, so within a shift it keeps
 * the place the model gave it. Undated records come first, so they can never close a dated issue.
 */
function inOrder(entries: Thread["entries"], records: SourceRecord[]): Thread["entries"] {
  const index = new Map(records.map((r, i) => [r.id, i]));
  const record = (e: { id: string }) => records[index.get(e.id) ?? -1];
  const shifts = new Map<string, Thread["entries"]>();
  for (const entry of entries) {
    const key = record(entry)?.morning ?? "";
    shifts.set(key, [...(shifts.get(key) ?? []), entry]);
  }
  return [...shifts.keys()].sort().flatMap((key) => {
    const shift = shifts.get(key)!;
    const isEvent = (e: { id: string }) => record(e)?.source === "event";
    const events = shift.filter(isEvent).sort((a, b) => index.get(a.id)! - index.get(b.id)!);
    return shift.map((e) => (isEvent(e) ? events.shift()! : e));
  });
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const TIME = /(?<![\d:])(\d{1,2})(?:[:.](\d{2})(?::\d{2})?\s*([ap])\.?m\b\.?|:(\d{2})(?::\d{2})?(?![\d:])|\s*([ap])\.?m\b\.?)/gi;
const month = `(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join("|")})\\b\\.?`;
const day = "(\\d{1,2})(?:st|nd|rd|th)?";
const range = `(?:${day}\\s*(?:[-–/]|to|and)\\s*)?`;
const DATE = new RegExp(
  `\\b(\\d{4})-(\\d{2})-(\\d{2})\\b|\\b${range}${day}\\s+(?:of\\s+)?${month}(?:,?\\s+(\\d{4})\\b)?` +
    `|\\b${month}\\s+${range}${day}(?!\\d)(?:,?\\s+(\\d{4})\\b)?`,
  "gi",
);

const plain = (n: string) => String(Number(n));
const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? [];

/** Numbers in a text. "1,500" is one number; "204,207" may be a list, so it counts both ways. */
function numbers(text: string): string[] {
  return (text.match(/\d+(?:,\d{3}(?!\d))*/g) ?? []).flatMap((match) => {
    const parts = match.split(",");
    const joined = plain(parts.join(""));
    return parts.length > 1 && parts[0]!.length === 3 ? [joined, ...parts.map(plain)] : [joined];
  });
}

/** Minutes since midnight for each clock time in a text. */
function times(text: string): { match: string; hour: string; minutes: number }[] {
  return [...text.matchAll(TIME)].map((m) => {
    const half = (m[3] ?? m[5])?.toLowerCase();
    const hour = half ? (Number(m[1]) % 12) + (half === "p" ? 12 : 0) : Number(m[1]);
    return { match: m[0].trim(), hour: m[1]!, minutes: hour * 60 + Number(m[2] ?? m[4] ?? 0) };
  });
}

/** Everything a statement citing these records may mention. */
function evidence(records: SourceRecord[]) {
  const text = records.flatMap((r) => [r.text, r.room ?? "", r.guest ?? "", r.type ?? ""]).join("\n").normalize("NFKC");
  // A shift touches two calendar dates, and either may be named.
  const dates = new Set(records.flatMap((r) => (r.morning ? [r.morning, addDays(r.morning, -1)] : [])));
  const known = new Set(words(text));
  for (const date of dates) {
    const d = new Date(`${date}T00:00:00Z`);
    for (const name of [DAYS[d.getUTCDay()]!, MONTHS[d.getUTCMonth()]!]) known.add(name.toLowerCase()).add(name.slice(0, 3).toLowerCase());
  }
  const clock = records.map((r) => r.timestamp?.slice(11, 16) ?? "").join(" ");
  return {
    numbers: new Set(numbers(text)),
    words: known,
    monthDays: new Set([...dates].map((d) => d.slice(5))),
    years: new Set([...dates].map((d) => d.slice(0, 4))),
    times: new Set([...times(text), ...times(clock)].map((t) => t.minutes)),
    clockTimesInText: times(text).length > 0,
  };
}

// Capitalised words that are not claims about who, where or when.
const NEUTRAL = new Set(["mr", "mrs", "ms", "miss", "dr", "i", "room", "rooms", "floor", "guest", "guests", "hotel", "wi", "fi", "wifi"]);

/** Numbers, dates, times and names in the statement that its sources do not contain. */
export function unsupported(statement: string, records: SourceRecord[]): string[] {
  const known = evidence(records);
  const found: string[] = [];
  const original = statement.normalize("NFKC");

  let rest = original.replace(DATE, (match, ...g: (string | undefined)[]) => {
    const [isoYear, isoMonth, isoDay, from1, day1, month1, year1, month2, from2, day2, year2] = g;
    const name = month1 ?? month2;
    if (name === "may") return match; // the verb, as in "room 12 may leave"
    const monthNo = isoMonth ? Number(isoMonth) : MONTHS.findIndex((m) => m.slice(0, 3).toLowerCase() === name!.slice(0, 3).toLowerCase()) + 1;
    const year = isoYear ?? year1 ?? year2;
    const days = [isoDay, from1, day1, from2, day2].filter((d) => d !== undefined);
    const monthInText = known.numbers.has(String(monthNo)) || (name !== undefined && known.words.has(name.toLowerCase()));
    const ok =
      days.every((d) =>
        known.monthDays.has(`${String(monthNo).padStart(2, "0")}-${d.padStart(2, "0")}`) || (monthInText && known.numbers.has(plain(d))),
      ) && (!year || known.years.has(year) || known.numbers.has(year));
    if (!ok) found.push(match.trim());
    return " ";
  });

  for (const time of times(rest)) {
    // Sources such as "凌晨3点" give an hour without a clock format this code can read.
    const bareHour = !known.clockTimesInText && time.minutes % 60 === 0 && known.numbers.has(plain(time.hour));
    if (!known.times.has(time.minutes) && !bareHour) found.push(time.match);
  }
  rest = rest.replace(TIME, " ");

  for (const m of rest.matchAll(/\d+(?:,\d{3}(?!\d))*/g)) {
    const parts = m[0].split(",").map(plain);
    if (!known.numbers.has(plain(m[0].replaceAll(",", ""))) && !(parts.length > 1 && parts.every((p) => known.numbers.has(p))))
      found.push(...(parts.length > 1 ? [m[0]] : parts));
  }

  // Mid-sentence capitals are names, weekdays or months. All-capital words are abbreviations.
  const checked = found.join(" ").toLowerCase();
  for (const m of original.matchAll(/(?<=[\p{L}\p{N},;)'"’”][ -]|[("'“‘])\p{Lu}\p{Ll}[\p{L}\p{M}]*/gu)) {
    const word = m[0].toLowerCase();
    if (!NEUTRAL.has(word) && !known.words.has(word) && !checked.includes(word)) found.push(m[0]);
  }
  return [...new Set(found)];
}

const TOMORROW = /\btomorrow\b|\bbesok\b|明天|明早|明日/iu;

/** "This morning" or "today" in a statement whose source only says "tomorrow": the manager would read the wrong day. It is
 * correct only for an entry written before midnight in the latest shift. */
export function movedTomorrow(statement: string, cited: SourceRecord[], latestMorning: string): string[] {
  const source = cited.map((r) => r.text).join("\n");
  const moved = cited.some(
    (r) => TOMORROW.test(r.text) && !(r.morning === latestMorning && (r.timestamp?.slice(11, 16) ?? "") >= "07:00"),
  );
  if (!moved || /今天|今早|今晨|hari ini|pagi ini/i.test(source)) return [];
  const found = statement.toLowerCase().match(/\bthis morning\b|\btoday\b/g) ?? [];
  return found.filter((phrase) => !source.toLowerCase().includes(phrase));
}

/**
 * An open issue whose latest mention of "tomorrow" was written after midnight, or at an unknown time, may mean
 * either of two days. Code flags this, so it does not depend on the model noticing.
 */
export function ambiguousTomorrow(records: SourceRecord[]): string | null {
  const record = records.findLast((r) => TOMORROW.test(r.text));
  if (!record) return null;
  const written = record.timestamp?.slice(0, 16).replace("T", " ");
  if (written && written.slice(11) >= "07:00") return null;
  return written
    ? `"Tomorrow" was written at ${written}, after midnight, so it could mean that day or the next. Confirm the date.`
    : `"Tomorrow" was written in the night log for the shift ending ${record.morning ?? "on an unknown date"}, without a time. Confirm the date.`;
}

/** Whole-word match, so "Ian" is not found in "technician". Scripts without spaces match anywhere. */
export function mentionsName(text: string, name: string): boolean {
  const literal = name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!literal) return false;
  const hasCase = /[\p{Lu}\p{Ll}]/u.test(name);
  return new RegExp(hasCase ? `(?<![\\p{L}\\p{M}])${literal}(?![\\p{L}\\p{M}])` : literal, "iu").test(text);
}

/** Checks a model answer against the records it was given. */
export function checkAnswer(value: unknown, records: SourceRecord[]): CheckResult {
  const unverified = new Map<number, Unverified>();
  if (!isObject(value) || !Array.isArray(value.threads) || !value.threads.every(isThread) || !isStrings(value.notItems))
    return { answer: null, unverified, problems: [{ code: "wrong_shape", refs: [], message: "The answer does not have the required shape." }] };

  const structural: Problem[] = [];
  const wording: Problem[] = [];
  const fail = (code: string, refs: string[], message: string) => structural.push({ code, refs, message });

  const byId = new Map(records.map((r) => [r.id, r]));
  const guests = new Set(records.flatMap((r) => (r.guest ? [r.guest] : [])));
  const used = new Set<string>();
  /** Records that some thread shows as open once they have been replayed. */
  const leftOpen = new Set<string>();
  const threads = (value.threads as Thread[]).map((t) => ({ ...t, entries: inOrder(t.entries, records) }));

  threads.forEach((thread, i) => {
    const label = `Thread ${i + 1}`;
    const ids = thread.entries.map((e) => e.id);
    const refs = ids.filter((id) => byId.has(id));
    if (refs.length < ids.length) fail("unknown_ref", refs, `${label} cites records that do not exist: ${ids.filter((id) => !byId.has(id)).join(", ")}.`);
    if (new Set(ids).size !== ids.length) fail("repeated_ref", refs, `${label} cites a record twice.`);
    if (!isOpen(thread.entries) && thread.priority !== "fyi")
      fail("closed_but_urgent", refs, `${label} (${ids.join(", ")}) is closed but has priority "${thread.priority}".`);
    ids.forEach((id, n) => {
      used.add(id);
      if (isOpen(thread.entries.slice(0, n + 1))) leftOpen.add(id);
    });

    const cited = refs.map((id) => byId.get(id)!);
    const latestMorning = records.reduce((max, r) => ((r.morning ?? "") > max ? r.morning! : max), "");
    const citedText = cited.map((r) => `${r.guest ?? ""}\n${r.text}`).join("\n");
    const missing = (statement: string) => [
      ...unsupported(statement, cited),
      ...[...guests].filter((g) => mentionsName(statement, g) && !mentionsName(citedText, g)),
    ];
    // Only the text states facts; a suggested action may well be for this morning.
    const inText = [...missing(thread.text), ...movedTomorrow(thread.text, cited, latestMorning)];
    const inAction = missing(thread.action ?? "");
    const inFlags = thread.flags.map(missing);
    const all = new Set([...inText, ...inAction, ...inFlags.flat()]);
    if (all.size) {
      unverified.set(i, {
        text: inText.length > 0,
        action: inAction.length > 0,
        flags: new Set(inFlags.flatMap((m, n) => (m.length ? [n] : []))),
      });
      wording.push({
        code: "unsupported_wording", refs,
        message: `${label} (${ids.join(", ")}) mentions things its records do not contain: ${[...all].join(", ")}.`,
      });
    }
  });

  const notItems = [...new Set(value.notItems)];
  for (const id of notItems) {
    const record = byId.get(id);
    if (!record) fail("unknown_ref", [], `notItems contains a record that does not exist: ${id}.`);
    else if (record.source === "event") fail("event_not_in_thread", [id], `Event ${id} must be in a thread, not in notItems.`);
  }
  const uncovered = records.filter((r) => !used.has(r.id) && !notItems.includes(r.id)).map((r) => r.id);
  if (uncovered.length) fail("missing_records", uncovered, `These records are missing: ${uncovered.join(", ")}.`);
  if (!threads.length && records.some((r) => !r.context))
    fail("no_items", [], "There are real log entries, so at least one thread is needed, even for a quiet night.");
  for (const r of records)
    if (used.has(r.id) && isUnfinished(r) && !leftOpen.has(r.id))
      fail("unfinished_closed", [r.id], `Event ${r.id} has status "${r.status}", so its issue must still be open after it.`);

  return { answer: structural.length ? null : { threads, notItems }, unverified, problems: [...structural, ...wording] };
}
