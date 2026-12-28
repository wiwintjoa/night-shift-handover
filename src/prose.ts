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

// Whole names only, in English and Indonesian: "2 separate leaks" is not a date in September.
const month =
  "(?:jan(?:uary|uari)?|feb(?:ruary|ruari)?|mar(?:ch|et)?|apr(?:il)?|may|mei|june?|juni|july?|juli|aug(?:ust)?|agu(?:stus)?|" +
  "sep(?:t(?:ember)?)?|oct(?:ober)?|okt(?:ober)?|nov(?:ember)?|dec(?:ember)?|des(?:ember)?)\\b\\.?";
const INDONESIAN: Record<string, string> = { mei: "may", agu: "aug", okt: "oct", des: "dec" };
const day = "\\d{1,2}(?:st|nd|rd|th)?";
const range = "\\s*[-–—/→]\\s*";
const DATE = new RegExp(
  [
    `(?<iso>\\d{4}-\\d{2}-\\d{2})`,
    `(?:\\b(?<weekday>${WEEKDAYS.join("|")})[a-z]*\\.?,?\\s+)?(?:` +
      `\\b(?:(?<from1>${day})${range})?(?<day1>${day})\\s+(?<month1>${month})(?:,?\\s+(?<year1>\\d{4}))?` +
      `|\\b(?<month2>${month})\\s+(?<day2>${day})(?!\\d)(?:${range}(?<to2>${day})(?!\\d))?(?:,?\\s+(?<year2>\\d{4}))?)`,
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
  let afterEnding = false;
  for (const { groups: g = {}, index } of heading.matchAll(DATE)) {
    afterEnding = /\b(?:end(?:ing|ed|s)|until|till)\b(?:(?!\b(?:night|of|from)\b).)*$/i.test(heading.slice(0, index));
    if (g.iso) {
      dates.push(isCalendarDate(g.iso) ? g.iso : null);
      continue;
    }
    const name = g.month1 ?? g.month2;
    const short = name?.slice(0, 3).toLowerCase() ?? "";
    const monthNo = name ? MONTHS.indexOf(INDONESIAN[short] ?? short) + 1 : Number(g.month3);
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
    // A lone date names the evening the shift began, unless the heading says morning or "ending".
    const isMorning = afterEnding || /morning|早上|早晨/i.test(heading) && !/night|夜|晚/i.test(heading);
    return { morning: isMorning ? last : addDays(last, 1), warnings };
  }
  if (addDays(dates.at(-2)!, 1) !== last)
    warnings.push(`Night log heading "${heading}": the dates are not consecutive; used ${last} as the morning.`);
  return { morning: last, warnings };
}

/** Whether a dated heading names a shift. "Room 4 checkout 2 June" has a date but is a log entry. */
const namesShift = (heading: string) =>
  heading.search(DATE) >= 0 && (/night|shift|morning|evening|malam|pagi|夜|晚|早/i.test(heading) || /^\W*(?:\d+[.)]\s*)?(?:(?:date|tanggal|日期)\W*)?$/i.test(heading.slice(0, heading.search(DATE))));

/** Splits a free-text log into exact excerpts, one per heading, paragraph or top-level bullet. No text is dropped. */
export function splitProse(text: string, morningDate: string): { entries: ProseEntry[]; warnings: string[] } {
  const entries: ProseEntry[] = [];
  const warnings: string[] = [];
  let morning: string | null = null;
  /** Dated headings around the current line, outermost first; null when the date cannot be used. */
  const dated: { level: number; morning: string | null }[] = [];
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
      while (dated.length && dated.at(-1)!.level >= level) dated.pop();
      const found = readHeading(heading[2]!, morningDate);
      const setsDate = dated.length ? namesShift(heading[2]!) : !!found.morning;
      if (setsDate || !dated.length) warnings.push(...found.warnings);
      else if (heading[2]!.search(DATE) >= 0)
        warnings.push(`Night log heading "${heading[2]}" has its own date, but was kept under the night above it.`);
      if (setsDate) {
        // A title over several nights says nothing about later sections without a date of their own.
        for (const outer of dated) outer.morning = null;
        dated.push({ level, morning: found.morning });
      }
      morning = dated.at(-1)?.morning ?? null;
      // Headings can carry facts ("Room 412 flooding"), so they are kept like any other text.
      if (heading[2]) entries.push({ morning, text: heading[2], context: setsDate || morning === null });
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
      context = !dated.length && /^\s*>/.test(line);
    }
    end = match.index + line.trimEnd().length;
  }
  flush();

  const undated = entries.filter((e) => e.morning === null && !e.context).length;
  if (undated)
    warnings.push(`${undated} night log ${undated === 1 ? "entry has" : "entries have"} no readable date; check which night they belong to.`);
  return { entries, warnings };
}
