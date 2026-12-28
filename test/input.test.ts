import assert from "node:assert/strict";
import { test } from "node:test";
import { InputError, parseRequest } from "../src/input.ts";
import { sampleBody } from "./helpers.ts";

const rejects = (change: (body: any) => void, message: RegExp) => {
  const body = sampleBody("2026-05-30");
  change(body);
  assert.throws(() => parseRequest(body), (e) => e instanceof InputError && message.test(e.message));
};

test("accepts the supplied data", () => {
  assert.equal(parseRequest(sampleBody("2026-05-30")).events.length, 26);
});

test("rejects bodies that are not objects", () => {
  for (const body of [null, [], "x", 1]) assert.throws(() => parseRequest(body), InputError);
});

test("rejects invalid morning dates, including impossible ones", () => {
  for (const date of ["2026-02-30", "2026-13-01", "30-05-2026", "", 20260530, undefined])
    rejects((b) => (b.morningDate = date), /morningDate/);
});

test("rejects invalid timestamps and names the event", () => {
  for (const ts of ["2026-02-30T00:00:00+08:00", "2026-05-30T24:10:00+08:00", "2026-05-30T00:10:00", "yesterday", 5])
    rejects((b) => (b.events[1].timestamp = ts), /events\[1\]\.timestamp/);
});

test("rejects invalid field types", () => {
  rejects((b) => (b.events = {}), /events/);
  rejects((b) => (b.events[0] = null), /events\[0\]/);
  rejects((b) => (b.events[0].room = 204), /events\[0\]\.room/);
  rejects((b) => (b.events[0].description = null), /events\[0\]\.description/);
  rejects((b) => (b.events[0].id = " "), /events\[0\]\.id/);
  rejects((b) => (b.proseText = null), /proseText/);
  rejects((b) => (b.hotel = "lumen"), /hotel/);
  rejects((b) => (b.hotel.timezone = "Singapore"), /hotel\.timezone/);
});

test("accepts events with missing optional fields", () => {
  const body = sampleBody("2026-05-30");
  body.events = [{ id: "a", timestamp: "2026-05-29T18:00:00Z", description: "x" }];
  const event = parseRequest(body).events[0]!;
  assert.deepEqual([event.type, event.room, event.guest, event.status], [null, null, null, null]);
});
