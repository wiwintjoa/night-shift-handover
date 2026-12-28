import { isCalendarDate, isOffset, parseTimestamp } from "./time.ts";

export interface Hotel {
  id: string;
  name: string;
  /** UTC offset such as "+08:00". */
  timezone: string;
}

export interface HotelEvent {
  id: string;
  timestamp: string;
  time: number;
  type: string | null;
  room: string | null;
  guest: string | null;
  description: string;
  status: string | null;
}

export interface HandoverRequest {
  hotel: Hotel;
  events: HotelEvent[];
  proseText: string;
  morningDate: string;
}

/** The caller sent something invalid; maps to a 4xx response. */
export class InputError extends Error {}

type Fields = Record<string, unknown>;

function object(value: unknown, path: string): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new InputError(`${path} must be an object`);
  return value as Fields;
}

function string(value: unknown, path: string): string {
  if (typeof value !== "string") throw new InputError(`${path} must be a string`);
  return value;
}

function nonEmpty(value: unknown, path: string): string {
  const text = string(value, path);
  if (!text.trim()) throw new InputError(`${path} must not be empty`);
  return text;
}

function optional(value: unknown, path: string): string | null {
  return value === undefined || value === null ? null : string(value, path);
}

function parseEvent(value: unknown, path: string): HotelEvent {
  const event = object(value, path);
  const timestamp = string(event.timestamp, `${path}.timestamp`);
  const time = parseTimestamp(timestamp);
  if (time === null)
    throw new InputError(`${path}.timestamp must be a valid ISO 8601 date and time with a UTC offset`);
  return {
    id: nonEmpty(event.id, `${path}.id`),
    timestamp,
    time,
    type: optional(event.type, `${path}.type`),
    room: optional(event.room, `${path}.room`),
    guest: optional(event.guest, `${path}.guest`),
    description: string(event.description, `${path}.description`),
    status: optional(event.status, `${path}.status`),
  };
}

export function parseRequest(value: unknown): HandoverRequest {
  const body = object(value, "body");
  const hotel = object(body.hotel, "hotel");
  const timezone = string(hotel.timezone, "hotel.timezone");
  if (!isOffset(timezone)) throw new InputError('hotel.timezone must be a UTC offset such as "+08:00"');
  const morningDate = string(body.morningDate, "morningDate");
  if (!isCalendarDate(morningDate)) throw new InputError("morningDate must be a valid YYYY-MM-DD date");
  if (!Array.isArray(body.events)) throw new InputError("events must be an array");
  return {
    hotel: { id: nonEmpty(hotel.id, "hotel.id"), name: nonEmpty(hotel.name, "hotel.name"), timezone },
    events: body.events.map((event, i) => parseEvent(event, `events[${i}]`)),
    proseText: string(body.proseText, "proseText"),
    morningDate,
  };
}
