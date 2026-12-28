import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRequest } from "../src/input.ts";
import { collectRecords } from "../src/records.ts";
import { sampleBody } from "./helpers.ts";

const collect = (body: any) => collectRecords(parseRequest(body));
const sample = (morning: string) => collect(sampleBody(morning));
const idsFor = (morning: string) =>
  sample(morning).records.filter((r) => r.morning === morning).map((r) => r.id);

test("assigns the supplied events to the right morning, in time order", () => {
  assert.deepEqual(idsFor("2026-05-29"), ["evt_0012", "evt_0013", "evt_0015", "evt_0016", "evt_0017"]);
  assert.deepEqual(idsFor("2026-05-30"), [
    "evt_0018", "evt_0019", "evt_0014", "evt_0020", "evt_0021", "evt_0026", "evt_0023", "evt_0025", "evt_0022",
  ]);
});

test("excludes everything after the selected morning", () => {
  const ids = sample("2026-05-29").records.map((r) => r.id);
  assert.ok(!ids.includes("evt_0014") && !ids.includes("evt_0019"));
  // The night log is for the following shift; only its undated title and introduction remain.
  const prose = sample("2026-05-27").records.filter((r) => r.source === "prose");
  assert.deepEqual(prose.map((r) => [r.morning, r.text.slice(0, 12)]), [[null, "Night logs —"], [null, "> Some night"]]);
  assert.equal(sample("2026-05-30").records.length, 40); // 26 events + 14 prose entries
});

test("07:00 belongs to the shift that is ending, one second later to the next", () => {
  const body = sampleBody("2026-05-30");
  body.proseText = "";
  body.events = [
    { id: "in", timestamp: "2026-05-30T07:00:00+08:00", description: "x" },
    { id: "out", timestamp: "2026-05-30T07:00:01+08:00", description: "x" },
    { id: "utc", timestamp: "2026-05-29T22:59:00Z", description: "x" },
    { id: "daytime", timestamp: "2026-05-29T15:00:00+08:00", description: "x" },
  ];
  const { records } = collect(body);
  assert.deepEqual(records.map((r) => [r.id, r.morning]), [
    ["daytime", "2026-05-30"], ["utc", "2026-05-30"], ["in", "2026-05-30"],
  ]);
});

test("warns on an empty feed", () => {
  const { records, warnings } = collect({ ...sampleBody("2026-05-30"), events: [], proseText: " \n" });
  assert.deepEqual(records, []);
  assert.deepEqual(warnings, ["No input received; verify the feed."]);
});

test("warns when the selected shift has no entries", () => {
  assert.match(sample("2026-05-31").warnings.join(), /2026-05-31/);
  assert.deepEqual(sample("2026-05-28").warnings, []);
});

test("a night with only a date heading still counts as having no entries", () => {
  const body = { ...sampleBody("2026-05-29"), events: [], proseText: "## Night of 28 May" };
  assert.match(collect(body).warnings.join(), /No entries found/);
});

test("drops exact duplicates and keeps conflicting ones, warning about both", () => {
  const body = sampleBody("2026-05-26");
  body.proseText = "";
  const first = body.events[0];
  body.events = [first, { ...first }, { ...first, description: "different" }];
  const { records, warnings } = collect(body);
  assert.deepEqual(records.map((r) => r.id), ["evt_0001", "evt_0001#2"]);
  assert.equal(warnings.length, 2);
});
