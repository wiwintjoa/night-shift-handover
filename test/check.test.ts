import assert from "node:assert/strict";
import { test } from "node:test";
import { ambiguousTomorrow, mentionsName, unsupported } from "../src/check.ts";
import { parseRequest } from "../src/input.ts";
import { collectRecords } from "../src/records.ts";

/** Words the check rejects in a statement citing one event. */
function rejected(statement: string, description: string, extra: object = {}) {
  const event = { id: "e", timestamp: "2026-05-30T00:45:00+08:00", description, room: "309", ...extra };
  const body = { hotel: { id: "h", name: "H", timezone: "+08:00" }, events: [event], proseText: "", morningDate: "2026-05-30" };
  return unsupported(statement, collectRecords(parseRequest(body)).records);
}

test("numbers from the timestamp count only as a date or time", () => {
  assert.deepEqual(rejected("Guest owes SGD 45", "No deposit collected."), ["45"]);
  assert.deepEqual(rejected("Guest in 30 owes SGD 2026", "No deposit collected."), ["30", "2026"]);
  assert.deepEqual(rejected("Reported at 00:45 on Saturday 30 May 2026", "No deposit."), []);
  assert.deepEqual(rejected("Reported 2026-05-30", "No deposit."), []);
});

test("accepts the shift's evening date and 12-hour times", () => {
  assert.deepEqual(rejected("Reported on the night of 29 May at 12:45am", "x"), []);
  assert.deepEqual(rejected("Reported on May 29-30", "x"), []);
  assert.deepEqual(rejected("Reported at 11:40pm", "x", { timestamp: "2026-05-29T23:40:00+08:00" }), []);
  assert.deepEqual(rejected("Leaving at 05:30, kitchen due 06:00", "Leaving 5:30am, wants 6am breakfast"), []);
});

test("rejects other dates and times", () => {
  assert.deepEqual(rejected("Reported at 00:46", "x"), ["00:46"]);
  assert.deepEqual(rejected("Leaving at 5pm", "Leaving at 5am"), ["5pm"]);
  assert.deepEqual(rejected("Checks out 31 May", "Checks out tomorrow"), ["31 May"]);
  assert.deepEqual(rejected("Checks out 30 June", "x"), ["30 June"]);
  assert.deepEqual(rejected("Checks out 31 May", "离店 5月31日"), []);
});

test("uses the hotel's local time for events sent in UTC", () => {
  const utc = { timestamp: "2026-05-29T17:20:00Z" };
  assert.deepEqual(rejected("Reported at 01:20 on 30 May", "x", utc), []);
  assert.deepEqual(rejected("Reported at 17:20", "x", utc), ["17:20"]);
});

test("reads room lists and amounts written with commas", () => {
  assert.deepEqual(rejected("Rooms 204, 207 and 210 pending", "passports 204,207,210 pending"), []);
  assert.deepEqual(rejected("Fee of SGD 1500", "Fee of SGD 1,500"), []);
  assert.deepEqual(rejected("Fee of SGD 1,500", "Fee of SGD 1500"), []);
  assert.deepEqual(rejected("Fee of SGD 500", "Fee of SGD 1,500"), ["500"]);
});

test("accepts ordinary capitalised words but not invented names", () => {
  assert.deepEqual(rejected("Deposit for Room 309, the Wi-Fi and the OTA", "wifi"), []);
  assert.deepEqual(rejected("The guest, says Kevin, left on Monday", "x"), ["Kevin", "Monday"]);
});

test("matches guest names as whole words, in any script", () => {
  assert.equal(mentionsName("Call a technician", "Ian"), false);
  assert.equal(mentionsName("Ask Ian.", "Ian"), true);
  assert.equal(mentionsName("王伟说空调坏了", "王伟"), true);
});

test("flags a tomorrow that could mean either of two days", () => {
  const flag = (timestamp: string | null, text: string) =>
    ambiguousTomorrow([{ id: "e", source: "event", morning: "2026-05-30", timestamp, type: null, room: null, guest: null, status: null, text, context: false }]);
  assert.match(flag("2026-05-30T00:45:00+08:00", "Checks out tomorrow morning")!, /2026-05-30 00:45/);
  assert.match(flag(null, "明天一早要退房")!, /shift ending 2026-05-30/);
  assert.equal(flag("2026-05-29T23:30:00+08:00", "Checks out tomorrow"), null);
  assert.equal(flag("2026-05-30T00:45:00+08:00", "Checks out Sunday"), null);
});
