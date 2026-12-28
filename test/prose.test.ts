import assert from "node:assert/strict";
import { test } from "node:test";
import { splitProse } from "../src/prose.ts";
import { sampleProse } from "./helpers.ts";

const split = (text: string, morning = "2026-05-30") => splitProse(text, morning);
/** Log entries only, without titles, date headings and introductory quotes. */
const logged = (text: string, morning?: string) => split(text, morning).entries.filter((e) => !e.context);

test("splits the sample log into one entry per paragraph or bullet", () => {
  const entries = logged(sampleProse);
  assert.deepEqual(split(sampleProse).warnings, []);
  assert.equal(entries.length, 11); // 4 paragraphs + 7 bullets
  assert.ok(entries.every((e) => e.morning === "2026-05-28"));
  assert.equal(entries.filter((e) => e.text.includes("保险箱")).length, 1);
});

test("every entry is an exact excerpt, with either line ending", () => {
  for (const text of [sampleProse.replace(/\r\n/g, "\n"), sampleProse.replace(/\r?\n/g, "\r\n")]) {
    const { entries } = split(text);
    assert.equal(entries.length, 14); // title, introduction, date heading + 11 log entries
    for (const e of entries) assert.ok(text.includes(e.text));
  }
});

test("keeps adjacent bullets apart and continuation lines together", () => {
  const entries = logged("## Night of 28 May\n- one\n  more\n  - nested\n- two\n1. three");
  assert.deepEqual(entries.map((e) => e.text), ["one\n  more\n  - nested", "two", "three"]);
});

test("reads the morning from different heading styles", () => {
  const cases: [string, string][] = [
    ["Night of Wed 27 May → morning Thu 28 May", "2026-05-28"],
    ["Night of 27 May", "2026-05-28"],
    ["Morning of 28 May", "2026-05-28"],
    ["Night of 27-28 May 2026", "2026-05-28"],
    ["May 27, 2026 night shift", "2026-05-28"],
    ["Night of 31 May", "2026-06-01"],
    ["2026-05-27 to 2026-05-28", "2026-05-28"],
    ["5月27日 夜班", "2026-05-28"],
  ];
  for (const [heading, morning] of cases)
    assert.equal(logged(`## ${heading}\n\ntext`)[0]?.morning, morning, heading);
});

test("infers a missing year across New Year", () => {
  assert.equal(logged("## Night of 31 Dec → 1 Jan\n\nx", "2027-01-02")[0]?.morning, "2027-01-01");
});

test("keeps undated text but warns about it", () => {
  for (const text of ["Room 5 tap broken", "## Tuesday\n\nRoom 5 tap broken", "## Night of 31 June\n\nRoom 5 tap broken"]) {
    assert.deepEqual(logged(text).map((e) => [e.morning, e.text]), [[null, "Room 5 tap broken"]]);
    assert.equal(split(text).warnings.length, 1);
  }
});

test("an undated section does not inherit the previous night, but a subheading does", () => {
  const entries = logged("## Night of 27 May\n\na\n\n### Maintenance\n\nb\n\n## Next night\n\nc");
  assert.deepEqual(entries.map((e) => [e.text, e.morning]), [
    ["a", "2026-05-28"], ["Maintenance", "2026-05-28"], ["b", "2026-05-28"], ["c", null],
  ]);
});

test("warns when a heading contradicts itself", () => {
  assert.match(split("## Night of Mon 27 May\n\nx").warnings.join(), /weekday/);
  assert.match(split("## Night of 25 May → 28 May\n\nx").warnings.join(), /consecutive/);
});

test("loses no text: every word outside Markdown markers is in some entry", () => {
  const logs = [
    sampleProse,
    "# Log\n\n> Room 9 needs a doctor\n\n## Night of 28 May (fire panel isolated)\n\n### Room 412 flooding\n- a\n> quoted\n***\n## Tuesday\nb",
  ];
  const words = (text: string) => text.match(/[\p{L}\p{N}]+/gu) ?? [];
  for (const log of logs) assert.deepEqual(split(log).entries.flatMap((e) => words(e.text)), words(log));
});

test("a subheading inside a dated night counts as a log entry", () => {
  assert.deepEqual(logged("## Night of 28 May\n\n### Room 412 flooding").map((e) => [e.text, e.morning]), [
    ["Room 412 flooding", "2026-05-29"],
  ]);
});
