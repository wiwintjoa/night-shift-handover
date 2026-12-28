import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../data/${path}`, import.meta.url), "utf8");

export const sampleProse = read("night-logs.md");

/** A fresh, unvalidated request body built from the supplied data. */
export function sampleBody(morningDate: string): any {
  const { hotel, events } = JSON.parse(read("events.json"));
  return { hotel, events, proseText: sampleProse, morningDate };
}
