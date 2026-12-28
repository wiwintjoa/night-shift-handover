import type { HandoverRequest, HotelEvent } from "./input.ts";
import { splitProse } from "./prose.ts";
import { morningOf, shiftEnd, toLocal } from "./time.ts";

/** One source entry in a common shape, whichever format it arrived in. */
export interface SourceRecord {
  id: string;
  source: "event" | "prose";
  /** Morning of the shift it belongs to; null for prose without a readable date. */
  morning: string | null;
  /** In the hotel's local time, whatever offset it arrived with. */
  timestamp: string | null;
  type: string | null;
  room: string | null;
  guest: string | null;
  status: string | null;
  /** Original description or exact prose excerpt. */
  text: string;
  /** A title or date heading rather than a log entry. */
  context: boolean;
}

const contentOf = (e: HotelEvent) => JSON.stringify([e.time, e.type, e.room, e.guest, e.status, e.description]);

/** Everything known by 07:00 on the requested morning, oldest first. Later entries never leave here. */
export function collectRecords(request: HandoverRequest): { records: SourceRecord[]; warnings: string[] } {
  const { hotel, events, proseText, morningDate } = request;
  if (!events.length && !proseText.trim())
    return { records: [], warnings: ["No input received; verify the feed."] };

  const warnings: string[] = [];
  const usedIds = new Set<string>();
  const uniqueId = (id: string) => {
    let unique = id;
    for (let n = 2; usedIds.has(unique); n++) unique = `${id}#${n}`;
    usedIds.add(unique);
    return unique;
  };

  const dated: { order: number; record: SourceRecord }[] = [];
  const cutoff = shiftEnd(morningDate, hotel.timezone);
  const seen = new Map<string, Set<string>>();
  for (const event of events) {
    if (event.time > cutoff) continue;
    const contents = seen.get(event.id) ?? new Set();
    seen.set(event.id, contents);
    if (contents.has(contentOf(event))) {
      warnings.push(`Event ${event.id} was received more than once; the copy was ignored.`);
      continue;
    }
    contents.add(contentOf(event));
    const id = uniqueId(event.id);
    if (contents.size > 1) warnings.push(`Event ID ${event.id} is used by different entries; one is shown as ${id}.`);
    const { type, room, guest, status, description } = event;
    dated.push({
      order: event.time,
      record: {
        id, source: "event", morning: morningOf(event.time, hotel.timezone),
        timestamp: toLocal(event.time, hotel.timezone), type, room, guest, status, text: description, context: false,
      },
    });
  }

  const prose = splitProse(proseText, morningDate);
  warnings.push(...prose.warnings);
  const counts = new Map<string, number>();
  let hasShiftEntry = dated.some(({ record }) => record.morning === morningDate);
  for (const { morning, text, context } of prose.entries) {
    if (morning !== null && morning > morningDate) continue;
    if (morning === morningDate && !context) hasShiftEntry = true;
    const night = morning ?? "undated";
    const n = (counts.get(night) ?? 0) + 1;
    counts.set(night, n);
    dated.push({
      order: morning ? shiftEnd(morning, hotel.timezone) : Infinity,
      record: {
        id: uniqueId(`prose_${night}_${String(n).padStart(2, "0")}`), source: "prose", morning,
        timestamp: null, type: null, room: null, guest: null, status: null, text, context,
      },
    });
  }

  if (!hasShiftEntry)
    warnings.push(`No entries found for the shift ending ${morningDate}; verify the feed.`);

  // Infinity - Infinity is NaN, so compare rather than subtract.
  dated.sort((a, b) => (a.order === b.order ? 0 : a.order < b.order ? -1 : 1));
  return { records: dated.map((d) => d.record), warnings };
}
