import assert from "node:assert/strict";
import { test } from "node:test";
import { GenerationError, generateHandover } from "../src/handover.ts";
import { parseRequest } from "../src/input.ts";
import { ModelError, type Model } from "../src/model.ts";

const T = (day: string, time: string) => `2026-05-${day}T${time}:00+08:00`;
const event = (id: string, timestamp: string, description: string, status: string, extra = {}) =>
  ({ id, timestamp, description, status, type: "note", room: null, guest: null, ...extra });

const request = (events: unknown[], morningDate: string, proseText = "") =>
  parseRequest({ hotel: { id: "h", name: "Hotel", timezone: "+08:00" }, events, proseText, morningDate });

const thread = (text: string, entries: [string, string][], extra = {}) => ({
  text, action: null, priority: "pending", flags: [], entries: entries.map(([id, effect]) => ({ id, effect })), ...extra,
});

/** A fake model that returns the given answers in turn and records what it was asked. */
function fake(...answers: unknown[]) {
  const prompts: string[] = [];
  const model: Model = async ({ user }) => {
    prompts.push(user);
    const answer = answers[Math.min(prompts.length, answers.length) - 1];
    if (answer instanceof Error) throw answer;
    return { value: answer, model: "fake" };
  };
  return { model, prompts };
}
const answer = (threads: unknown[], notItems: string[] = []) => ({ threads, notItems });

const noShow = [
  event("a", T("27", "02:30"), "312 no-show, not charged", "unresolved", { room: "312", guest: "Lim Boon Heng" }),
  event("b", T("28", "02:30"), "312 charged, settled", "resolved"),
  event("c", T("28", "23:30"), "312 guest disputes the charge", "pending"),
];

test("tracks an issue that is settled and then reopened", async () => {
  const entries: [string, string][] = [["a", "opens"], ["b", "resolves"], ["c", "opens"]];
  const expected = { "27": "new_tonight", "28": "newly_resolved", "29": "new_tonight", "30": "still_open" };
  for (const [day, state] of Object.entries(expected)) {
    const count = Math.min(Number(day) - 26, 3);
    const priority = state === "newly_resolved" ? "fyi" : "pending";
    const { model } = fake(answer([thread("Room 312 no-show", entries.slice(0, count), { priority })]));
    const { handover } = await generateHandover(request(noShow, `2026-05-${day}`), model);
    assert.equal(handover.items[0]?.state, state, day);
    assert.equal(handover.items[0]?.refs.length, count);
  }
});

test("a closed issue is resolved_earlier the next morning", async () => {
  const { model } = fake(answer([thread("Room 312 charged", [["a", "opens"], ["b", "resolves"]], { priority: "fyi" })]));
  const { handover } = await generateHandover(request(noShow.slice(0, 2), "2026-05-29"), model);
  assert.equal(handover.items[0]?.state, "resolved_earlier");
});

test("replays effects in time order, whatever order the model lists them", async () => {
  const { model } = fake(answer([thread("Room 312 charged", [["b", "resolves"], ["a", "opens"]], { priority: "fyi" })]));
  const { handover } = await generateHandover(request(noShow.slice(0, 2), "2026-05-28"), model);
  assert.equal(handover.items[0]?.state, "newly_resolved");
  assert.deepEqual(handover.items[0]?.refs, ["a", "b"]);
});

test("maps every ref to its original text and sorts urgent items first", async () => {
  const { model } = fake(answer([
    thread("Parcel held", [["p", "opens"]], { priority: "fyi" }),
    thread("Room 5 flooding", [["f", "opens"]], { priority: "act", action: "Call a plumber." }),
  ]));
  const events = [event("p", T("30", "01:00"), "Parcel <b>held</b>", "resolved"), event("f", T("30", "02:00"), "Room 5 flooding", "unresolved")];
  const { handover } = await generateHandover(request(events, "2026-05-30"), model);
  assert.deepEqual(handover.items.map((i) => i.priority), ["act", "fyi"]);
  assert.equal(handover.sources.p?.text, "Parcel <b>held</b>");
  assert.equal(handover.items[0]?.action, "Call a plumber.");
});

test("an empty feed never calls the model", async () => {
  const { model, prompts } = fake(new Error("must not be called"));
  const { handover } = await generateHandover(request([], "2026-05-30"), model);
  assert.deepEqual(handover.items, []);
  assert.deepEqual(handover.warnings, ["No input received; verify the feed."]);
  assert.equal(prompts.length, 0);
});

test("the model never sees entries after the cutoff", async () => {
  const { model, prompts } = fake(answer([thread("Room 312 no-show", [["a", "opens"]])]));
  await generateHandover(request(noShow, "2026-05-27"), model);
  assert.ok(!prompts[0]!.includes("disputes"));
  assert.ok(prompts[0]!.includes('"2026-05-27 02:30"') && !prompts[0]!.includes("+08:00"));
});

const one = [event("x", T("30", "00:45"), "Room 309 deposit SGD 100 not collected", "unresolved", { guest: "Jay Suthar" }),
  event("y", T("30", "01:00"), "Room 230 prepaid", "resolved", { guest: "Hannah Lim" })];
const y = thread("Room 230 is prepaid", [["y", "resolves"]], { priority: "fyi" });

test("retries with the problems listed, then accepts a corrected answer", async () => {
  const { model, prompts } = fake(
    answer([thread("Room 309 owes SGD 500", [["x", "opens"]]), y]),
    answer([thread("Room 309 owes SGD 100", [["x", "opens"]]), y]),
  );
  const { handover, trace } = await generateHandover(request(one, "2026-05-30"), model);
  assert.match(prompts[1]!, /500/);
  assert.equal(trace.attempts, 2);
  assert.equal(handover.items[0]?.text, "Room 309 owes SGD 100");
});

test("shows the source text when wording stays unsupported", async () => {
  const bad: [string, object][] = [
    ["Room 309 owes SGD 500", {}],
    ["Room 309 deposit missing", { action: "Collect SGD 200." }],
    ["Room 309 deposit missing", { flags: ["Room 231 may be affected"] }],
    ["Room 309 deposit missing for Hannah Lim", {}],
    ["Room 309 deposit missing, says Kevin", {}],
    ["Room 309 deposit due on Monday", {}],
  ];
  for (const [text, extra] of bad) {
    const { model } = fake(answer([thread(text, [["x", "opens"]], extra), y]));
    const { handover, trace } = await generateHandover(request(one, "2026-05-30"), model);
    const item = handover.items.find((i) => i.refs.includes("x"))!;
    const textIsFine = text === "Room 309 deposit missing";
    assert.equal(item.text, textIsFine ? text : "Room 309 deposit SGD 100 not collected", text);
    assert.equal(item.action, null);
    assert.equal(item.flags.length, 1);
    assert.match(item.flags[0]!, /could not be verified/);
    assert.deepEqual(trace.issues.map((i) => i.code), ["unsupported_wording", "unsupported_wording"]);
  }
});

test("accepts dates, times and names that come from the cited source", async () => {
  const { model } = fake(answer([
    thread("On Saturday 30 May at 00:45, Mr Jay Suthar in room 309 had not paid the SGD 100 deposit", [["x", "opens"]]), y,
  ]));
  const { trace } = await generateHandover(request(one, "2026-05-30"), model);
  assert.deepEqual(trace.issues, []);
});

test("fails rather than returning a structurally wrong handover", async () => {
  const x = thread("Room 309 deposit missing", [["x", "opens"]]);
  const wrong: Record<string, unknown> = {
    "not an object": "all clear",
    "missing record": answer([x]),
    "unresolved event hidden": answer([y], ["x"]),
    "event discarded": answer([x], ["y"]),
    "unknown ref": answer([x, y, thread("Room 309", [["zzz", "opens"]])]),
    "no refs": answer([x, y, thread("All clear", [])]),
    "bad priority": answer([{ ...x, priority: "urgent" }, y]),
    "bad effect": answer([thread("Room 309", [["x", "closed"]]), y]),
    "unresolved event closed": answer([thread("Room 309", [["x", "resolves"]], { priority: "fyi" }), y]),
    "closed but still needs action": answer([x, { ...y, priority: "act" }]),
  };
  for (const [name, value] of Object.entries(wrong)) {
    const { model, prompts } = fake(value);
    await assert.rejects(generateHandover(request(one, "2026-05-30"), model), GenerationError, name);
    assert.equal(prompts.length, 2, name);
  }
});

test("reports a model failure as a generation error", async () => {
  const { model } = fake(new ModelError("stopped_refusal"));
  await assert.rejects(generateHandover(request(one, "2026-05-30"), model), (e) =>
    e instanceof GenerationError && e.trace.attempts === 2 && e.trace.issues[0]?.code === "model_stopped_refusal");
});

test("lists prose that is not an item instead of hiding it", async () => {
  const { model } = fake(answer([thread("Tap broken", [["prose_2026-05-30_02", "opens"]])], ["prose_2026-05-30_01", "prose_2026-05-30_03"]));
  const { handover } = await generateHandover(request([], "2026-05-30", "## Night of 29 May\n\nTap broken\n\nBye all"), model);
  assert.deepEqual(handover.notItems, ["prose_2026-05-30_01", "prose_2026-05-30_03"]);
  assert.equal(handover.sources["prose_2026-05-30_03"]?.text, "Bye all");
});

test("flags undated sources and never treats them as tonight or as closing a dated issue", async () => {
  const { model } = fake(answer([thread("Tap broken", [["t", "opens"], ["prose_undated_01", "resolves"]])]));
  const { handover } = await generateHandover(request([event("t", T("29", "01:00"), "Tap broken", "unresolved")], "2026-05-30", "Tap fixed"), model);
  assert.equal(handover.items[0]?.state, "still_open");
  assert.match(handover.items[0]!.flags.join(), /no date/);
});

const x = thread("Room 309 deposit missing", [["x", "opens"]]);

test("a failed call is retried, and a usable first answer survives a failed retry", async () => {
  const retried = await generateHandover(request(one, "2026-05-30"), fake(new Error("overloaded"), answer([x, y])).model);
  assert.equal(retried.handover.items.length, 2);

  const badWording = answer([thread("Room 309 owes SGD 500", [["x", "opens"]]), y]);
  for (const second of [new Error("timeout"), "nonsense"]) {
    const { handover } = await generateHandover(request(one, "2026-05-30"), fake(badWording, second).model);
    assert.equal(handover.items[0]?.text, "Room 309 deposit SGD 100 not collected");
  }
});

test("unverified parts are replaced one by one, keeping the valid ones", async () => {
  const mixed = thread("Room 309 deposit missing", [["x", "opens"]], {
    action: "Collect SGD 200.", flags: ["No approval on record", "Also affects 777"],
  });
  const { handover } = await generateHandover(request(one, "2026-05-30"), fake(answer([mixed, y])).model);
  const item = handover.items[0]!;
  assert.equal(item.text, "Room 309 deposit missing");
  assert.equal(item.action, null);
  assert.equal(item.flags[0], "No approval on record");
  assert.equal(item.flags.length, 2);
});

test("an item always has text", async () => {
  const events = [event("e", T("30", "01:00"), " ", "unresolved", { room: "12" })];
  const { handover } = await generateHandover(request(events, "2026-05-30"), fake(answer([thread("Costs 99", [["e", "opens"]])])).model);
  assert.match(handover.items[0]!.text, /room 12/);
});

test("logs carry codes and record IDs, not names or log text", async () => {
  const { trace } = await generateHandover(
    request(one, "2026-05-30"), fake(answer([thread("Room 309, Hannah Lim, owes 555", [["x", "opens"]]), y])).model);
  assert.doesNotMatch(JSON.stringify(trace), /Hannah|555|deposit/);
  assert.deepEqual(trace.issues[0], { attempt: 1, code: "unsupported_wording", refs: ["x"] });
});

test("a night of real entries cannot come back without items", async () => {
  const ids = ["prose_2026-05-30_01", "prose_2026-05-30_02"];
  const input = request([], "2026-05-30", "## Night of 29 May\n\nRoom 5 flooding");
  await assert.rejects(generateHandover(input, fake(answer([], ids)).model), GenerationError);
});

test("an unfinished event cannot end up closed through another label", async () => {
  const input = request([event("t", T("30", "01:00"), "Tap broken", "unresolved")], "2026-05-30", "Tap fixed");
  const closed = thread("Tap fixed", [["prose_undated_01", "resolves"], ["t", "updates"]], { priority: "fyi" });
  await assert.rejects(generateHandover(input, fake(answer([closed])).model), GenerationError);
});

test("prose and events of one shift keep the order the model gave", async () => {
  const input = request([event("e", T("28", "05:00"), "Tap fixed", "resolved")], "2026-05-29", "## Night of 27 May\n\nTap broken at 23:30");
  const tap = thread("Tap fixed", [["prose_2026-05-28_02", "opens"], ["e", "resolves"]], { priority: "fyi" });
  const { handover } = await generateHandover(input, fake(answer([tap], ["prose_2026-05-28_01"])).model);
  assert.equal(handover.items[0]?.state, "resolved_earlier");
});

test("an update tonight does not make a settled issue new", async () => {
  const events = [
    event("a", T("27", "01:00"), "Leak", "unresolved"), event("b", T("28", "01:00"), "Leak fixed", "resolved"),
    event("c", T("30", "01:00"), "Still dry", "resolved"),
  ];
  const leak = thread("Leak fixed", [["a", "opens"], ["b", "resolves"], ["c", "updates"]], { priority: "fyi" });
  const { handover } = await generateHandover(request(events, "2026-05-30"), fake(answer([leak])).model);
  assert.equal(handover.items[0]?.state, "resolved_earlier");
});
