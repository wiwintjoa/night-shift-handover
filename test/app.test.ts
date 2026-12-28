import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp, type LogEntry } from "../src/app.ts";
import type { Model } from "../src/model.ts";

const body = (change: object = {}) => ({
  hotel: { id: "h1", name: "Hotel", timezone: "+08:00" },
  events: [{ id: "x", timestamp: "2026-05-30T01:00:00+08:00", description: "Tap broken, says Ann", status: "unresolved", guest: "Ann" }],
  proseText: "",
  morningDate: "2026-05-30",
  ...change,
});
const as = (value: unknown) => ({ value, model: "fake" });
const good = { threads: [{ text: "Tap broken", action: null, priority: "pending", flags: [], entries: [{ id: "x", effect: "opens" }] }], notItems: [] };

function setup(model: Model = async () => as(good)) {
  const logs: LogEntry[] = [];
  let calls = 0;
  const app = createApp({ model: (p) => (calls++, model(p)), log: (e) => logs.push(e) });
  const post = async (payload: unknown) => {
    const res = await app.request("/handover", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    });
    return { status: res.status, id: res.headers.get("x-request-id"), json: (await res.json()) as any };
  };
  return { app, post, logs, calls: () => calls };
}

test("returns a handover with the required fields and logs it", async () => {
  const { post, logs } = setup();
  const { status, json, id } = await post(body());
  assert.equal(status, 200);
  assert.equal(json.morningDate, "2026-05-30");
  assert.deepEqual(json.items[0].refs, ["x"]);
  assert.equal(json.items[0].state, "new_tonight");
  assert.equal(json.sources.x.text, "Tap broken, says Ann");
  assert.deepEqual(json.warnings, []);
  const entry = logs[0]!;
  assert.deepEqual(
    [entry.requestId, entry.hotelId, entry.morningDate, entry.outcome, entry.status, entry.attempts, entry.items?.pending],
    [id, "h1", "2026-05-30", "ok", 200, 1, 1],
  );
});

test("an empty feed returns a warning", async () => {
  const { json, status } = await setup().post(body({ events: [] }));
  assert.equal(status, 200);
  assert.deepEqual([json.items, json.sources], [[], {}]);
  assert.deepEqual(json.warnings, ["No input received; verify the feed."]);
});

test("rejects bad input with 400, saying why, and logs which hotel", async () => {
  const { post, logs, calls } = setup();
  for (const payload of ["{", "", "null", body({ morningDate: "2026-02-30" }), body({ events: "x" })]) {
    const { status, json } = await post(payload);
    assert.equal(status, 400);
    assert.equal(json.items, undefined);
    assert.ok(json.error.message);
  }
  assert.equal(calls(), 0);
  assert.deepEqual([logs[3]?.hotelId, logs[3]?.outcome, logs[3]?.reason], ["h1", "invalid_input", "morningDate must be a valid YYYY-MM-DD date"]);
});

test("rejects bodies that are too large with 413", async () => {
  const { post, logs } = setup();
  assert.equal((await post(body({ proseText: "x".repeat(200_000) }))).status, 413);
  assert.equal(logs[0]?.outcome, "too_large");
});

test("a generation failure is a 502 without items, and the log says why", async () => {
  const { post, logs } = setup(async () => { throw new Error("secret detail"); });
  const { status, json } = await post(body());
  assert.equal(status, 502);
  assert.equal(json.items, undefined);
  assert.equal(json.error.code, "generation_failed");
  assert.equal(logs[0]?.outcome, "generation_failed");
  assert.equal(logs[0]?.issues?.length, 2);
  assert.doesNotMatch(JSON.stringify([json, logs]), /secret/);
});

test("logs contain no guest names or log text", async () => {
  const { post, logs } = setup();
  await post(body());
  assert.doesNotMatch(JSON.stringify(logs), /Ann|Tap/);
});

test("the same input is generated once, even when requested at the same time", async () => {
  const { post, logs, calls } = setup();
  const [a, b] = await Promise.all([post(body()), post(body())]);
  await post(body());
  assert.deepEqual(a.json, b.json);
  assert.equal(calls(), 1);
  assert.deepEqual(logs.map((l) => l.cached), [false, true, true]);
  await post(body({ morningDate: "2026-05-31" }));
  assert.equal(calls(), 2);
});

test("tells the model when the previous attempt got no answer", async () => {
  const seen: unknown[] = [];
  const { post } = setup(async ({ afterFailure }) => {
    seen.push(afterFailure);
    if (seen.length === 1) throw new Error("timeout");
    return as(good);
  });
  assert.equal((await post(body())).status, 200);
  assert.deepEqual(seen, [false, true]);
});

test("a failure is not cached", async () => {
  let fail = true;
  const { post } = setup(async () => { if (fail) throw new Error("down"); return as(good); });
  assert.equal((await post(body())).status, 502);
  fail = false;
  assert.equal((await post(body())).status, 200);
});

test("unknown routes return JSON 404 and health returns ok", async () => {
  const { app } = setup();
  assert.equal((await app.request("/nope")).status, 404);
  assert.equal((await app.request("/health")).status, 200);
});

test("a body that breaks off or is not UTF-8 is a logged 400", async () => {
  const { app, logs, calls } = setup();
  const broken = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"hotel"'));
      controller.error(new Error("secret socket detail"));
    },
  });
  const [before, after] = JSON.stringify(body({ proseText: "@" })).split("@");
  const gbk = Buffer.concat([Buffer.from(before!), Buffer.from([0xc2, 0xa9, 0xcb, 0xae, 0xff]), Buffer.from(after!)]);
  for (const payload of [broken, gbk]) {
    const res = await app.request("/handover", { method: "POST", body: payload, duplex: "half" } as RequestInit);
    assert.equal(res.status, 400);
    assert.equal(((await res.json()) as any).error.code, "invalid_input");
  }
  assert.deepEqual(logs.map((l) => l.outcome), ["invalid_input", "invalid_input"]);
  assert.doesNotMatch(JSON.stringify(logs), /secret/);
  assert.equal(calls(), 0);
});

test("a partly unverified handover is not cached", async () => {
  let text = "Costs SGD 999";
  const { post, logs } = setup(async () => as({ ...good, threads: [{ ...good.threads[0], text }] }));
  assert.equal((await post(body())).json.items[0].text, "Tap broken, says Ann");
  assert.equal(logs[0]?.unverifiedItems, 1);
  text = "Tap broken";
  assert.equal((await post(body())).json.items[0].text, "Tap broken");
});

test("misplaced text in the ID or date is not logged", async () => {
  const { post, logs } = setup();
  await post(body({ morningDate: "Mr Tan lost his passport" }));
  await post(body({ hotel: { id: "Mr Tan in 312", name: "H", timezone: "bad" } }));
  assert.doesNotMatch(JSON.stringify(logs), /Tan/);
});
