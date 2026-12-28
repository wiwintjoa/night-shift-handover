import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { geminiModel } from "../src/gemini.ts";

const reply = (text: string, status = "completed") => ({
  id: "i", object: "interaction", status, steps: [{ type: "model_output", content: [{ type: "text", text }] }],
});

/** Runs the real client against a local server. A null body never gets an answer. */
async function call(body: object | null, { status = 200, timeoutMs = 5_000, apiKey = "test" } = {}) {
  const requests: { path: string; body: any }[] = [];
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    requests.push({ path: req.url!, body: JSON.parse(text) });
    if (body) res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const run = geminiModel({ apiKey, baseUrl, timeoutMs })({ system: "rules", user: "records" });
    return { requests, result: await run.then((value) => ({ value }), (error: Error) => ({ error })) };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test("returns the parsed answer and asks for nothing to be stored", async () => {
  const { requests, result } = await call(reply('{"threads":[]}'));
  assert.deepEqual(result, { value: { threads: [] } });
  assert.equal(requests.length, 1);
  assert.match(requests[0]!.path, /interactions/);
  assert.deepEqual([requests[0]!.body.store, requests[0]!.body.system_instruction, requests[0]!.body.input], [false, "rules", "records"]);
});

test("rejects answers that are not complete", async () => {
  const { result } = await call(reply('{"threads":[]}', "incomplete"));
  assert.equal("error" in result && result.error.message, "stopped_incomplete");
});

test("fails once when the free limit is reached", async () => {
  const { requests, result } = await call({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "quota" } }, { status: 429 });
  assert.ok("error" in result);
  assert.equal(requests.length, 1);
});

test("gives up when no answer comes", async () => {
  const began = Date.now();
  assert.ok("error" in (await call(null, { timeoutMs: 300 })).result);
  assert.ok(Date.now() - began < 3_000);
});

test("reports a missing key without calling anything", async () => {
  const { requests, result } = await call(reply("{}"), { apiKey: "" });
  assert.equal("error" in result && result.error.message, "no_api_key");
  assert.equal(requests.length, 0);
});
