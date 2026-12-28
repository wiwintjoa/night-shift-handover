import type { Handover } from "../src/handover.ts";
import { addDays, morningOf, parseTimestamp } from "../src/time.ts";
import data from "../data/events.json";
import proseText from "../data/night-logs.md?raw";

/** The supplied sample. A real deployment would load each hotel's own feed here. */
export const hotel = data.hotel;

/** Every morning from the first to the last recorded shift. */
export const mornings: string[] = (() => {
  const days = data.events.map((e) => morningOf(parseTimestamp(e.timestamp)!, hotel.timezone)).sort();
  const all: string[] = [];
  for (let day = days[0]!; day <= days.at(-1)!; day = addDays(day, 1)) all.push(day);
  return all;
})();

export async function fetchHandover(morningDate: string, signal: AbortSignal): Promise<Handover> {
  const response = await fetch("/handover", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ hotel, events: data.events, proseText, morningDate }),
    signal,
  });
  // A host can answer with an HTML error page, so the body may not be JSON.
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const reference = body?.requestId ? ` Reference: ${body.requestId}` : "";
    throw new Error((body?.error?.message ?? `The server answered with status ${response.status}.`) + reference);
  }
  if (!Array.isArray(body?.items)) throw new Error("The server sent an unreadable answer.");
  return body;
}
