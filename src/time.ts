const DAY = 86_400_000;
const SHIFT_END = "07:00:00";

/** Strict calendar check: `Date.parse` silently turns 30 February into 2 March. */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

export function isOffset(value: string): boolean {
  return /^[+-](0\d|1[0-4]):[0-5]\d$/.test(value);
}

/** Epoch milliseconds, or null unless this is a real date and time with an explicit offset. */
export function parseTimestamp(value: string): number | null {
  const m = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!m || !isCalendarDate(m[1]!) || (m[5] !== "Z" && !isOffset(m[5]!))) return null;
  return Date.parse(value);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/** The same instant written in the hotel's local time. */
export function toLocal(time: number, offset: string): string {
  const shift = Date.parse("1970-01-01T00:00:00Z") - Date.parse(`1970-01-01T00:00:00${offset}`);
  return new Date(time + shift).toISOString().slice(0, 19) + offset;
}

/** The instant a shift ends: 07:00 on that morning in the hotel's timezone. */
export function shiftEnd(morning: string, offset: string): number {
  return Date.parse(`${morning}T${SHIFT_END}${offset}`);
}

/** The morning whose handover covers this instant: after 07:00 the day before, up to and including 07:00. */
export function morningOf(time: number, offset: string): string {
  const days = Math.ceil((time - shiftEnd("1970-01-01", offset)) / DAY);
  return addDays("1970-01-01", days);
}
