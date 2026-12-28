import { addDays, isCalendarDate } from "./time.ts";

export interface ProseEntry {
  /** Morning the shift ended, or null when the log does not say. */
  morning: string | null;
  /** Exact excerpt of the input. */
  text: string;
  /** A title, date heading or introductory quote: kept as evidence, but not a log entry by itself. */
  context: boolean;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

const month = `(?:${MONTHS.join("|")})[a-z]*\\.?`;
const day = "\\d{1,2}(?:st|nd|rd|th)?";
const range = "\\s*[-–—/→]\\s*";
const DATE = new RegExp(
  [
    `(?<iso>\\d{4}-\\d{2}-\\d{2})`,
    `(?:\\b(?<weekday>${WEEKDAYS.join("|")})[a-z]*\\.?,?\\s+)?(?:` +
      `\\b(?:(?<from1>${day})${range})?(?<day1>${day})\\s+(?<month1>${month})(?:,?\\s+(?<year1>\\d{4}))?` +
      `|\\b(?<month2>${month})\\s+(?<day2>${day})(?:${range}(?<to2>${day})(?!\\d))?(?:,?\\s+(?<year2>\\d{4}))?)`,
    `(?:(?<year3>\\d{4})年)?(?<month3>\\d{1,2})月(?<day3>\\d{1,2})日`,
  ].join("|"),
  "gi",
);

/** Builds a date; without a year, picks the one closest to the requested morning. */
function resolve(year: string | undefined, monthNo: number, dayText: string, near: string): string | null {
  const suffix = `-${String(monthNo).padStart(2, "0")}-${String(parseInt(dayText, 10)).padStart(2, "0")}`;
  const nearYear = Number(near.slice(0, 4));
  const years = year ? [year] : [nearYear - 1, nearYear, nearYear + 1];
  const distance = (date: string) => Math.abs(Date.parse(date) - Date.parse(near));
  return (
    years.map((y) => `${y}${suffix}`).filter(isCalendarDate).sort((a, b) => distance(a) - distance(b))[0] ?? null
  );
}

function readHeading(heading: string, near: string): { morning: string | null; warnings: string[] } {
  const dates: (string | null)[] = [];
  const warnings: string[] = [];
  for (const { groups: g = {} } of heading.matchAll(DATE)) {
    if (g.iso) {
      dates.push(isCalendarDate(g.iso) ? g.iso : null);
      continue;
    }
    const name = g.month1 ?? g.month2;
    const monthNo = name ? MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1 : Number(g.month3);
    const year = g.year1 ?? g.year2 ?? g.year3;
    const found = [g.from1, g.day1 ?? g.day2 ?? g.day3, g.to2]
      .filter((d) => d !== undefined)
      .map((d) => resolve(year, monthNo, d, near));
    dates.push(...found);
    if (g.weekday && found[0] && WEEKDAYS[new Date(found[0]).getUTCDay()] !== g.weekday.toLowerCase())
      warnings.push(`Night log heading "${heading}": the weekday does not match the date.`);
  }

  const last = dates.at(-1);
  if (!last || dates.includes(null)) return { morning: null, warnings };
  if (dates.length === 1) {
    // A lone date names the evening the shift began, unless the heading says morning.
    const isMorning = /morning|早上|早晨/i.test(heading) && !/night|夜|晚/i.test(heading);
    return { morning: isMorning ? last : addDays(last, 1), warnings };
  }
  if (addDays(dates.at(-2)!, 1) !== last)
    warnings.push(`Night log heading "${heading}": the dates are not consecutive; used ${last} as the morning.`);
  return { morning: last, warnings };
}

/** Splits a free-text log into exact excerpts, one per heading, paragraph or top-level bullet. No text is dropped. */
export function splitProse(text: string, morningDate: string): { entries: ProseEntry[]; warnings: string[] } {
  const entries: ProseEntry[] = [];
  const warnings: string[] = [];
  let morning: string | null = null;
  let datedLevel = 0;
  let start = -1;
  let end = -1;
  let breaks = 0;
  let context = false;

  const flush = () => {
    if (start >= 0) entries.push({ morning, text: text.slice(start, end), context });
    start = -1;
    context = false;
  };

  for (const match of text.matchAll(/[^\r\n]+|\r\n|\n|\r/g)) {
    const line = match[0];
    if (/^[\r\n]/.test(line)) {
      // A second line break with only whitespace between them ends a paragraph.
      if (++breaks === 2) flush();
      continue;
    }
    if (!line.trim()) continue;
    breaks = 0;

    const heading = /^(#{1,6})\s+(.*)$/.exec(line.trimEnd());
    if (heading) {
      flush();
      const level = heading[1]!.length;
      const found = readHeading(heading[2]!, morningDate);
      warnings.push(...found.warnings);
      if (found.morning) {
        morning = found.morning;
        datedLevel = level;
      } else if (level <= datedLevel) {
        morning = null;
        datedLevel = 0;
      }
      // Headings can carry facts ("Room 412 flooding"), so they are kept like any other text.
      if (heading[2]) entries.push({ morning, text: heading[2], context: !!found.morning || morning === null });
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      continue;
    }

    const bullet = /^(?:[-*•]|\d+[.)])\s+/.exec(line);
    if (bullet) flush();
    if (start < 0) {
      start = match.index + (bullet?.[0].length ?? line.length - line.trimStart().length);
      context = datedLevel === 0 && /^\s*>/.test(line);
    }
    end = match.index + line.trimEnd().length;
  }
  flush();

  const undated = entries.filter((e) => e.morning === null && !e.context).length;
  if (undated)
    warnings.push(`${undated} night log ${undated === 1 ? "entry has" : "entries have"} no readable date; check which night they belong to.`);
  return { entries, warnings };
}
