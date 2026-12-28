import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { claudeModel } from "../src/claude.ts";

const start = { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } };
const reply = (text: string, stop_reason: string) => [
  start,
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 1 } },
  { type: "message_stop" },
];

/** Runs the real client against a local server that streams the given events. */
async function call(events: { type: string }[], { end = true, timeoutMs = 5_000 } = {}) {
  const server = createServer((_, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const e of events) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    if (end) res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    return await claudeModel(new Anthropic({ apiKey: "test", baseURL, maxRetries: 0 }), timeoutMs)({ system: "s", user: "u" });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test("returns the parsed answer", async () => {
  assert.deepEqual(await call(reply('{"threads":[]}', "end_turn")), { threads: [] });
});

test("rejects answers that stopped early", async () => {
  for (const reason of ["refusal", "max_tokens", "schema_enforcement_failed"])
    await assert.rejects(call(reply('{"threads":[]}', reason)), { message: `stopped_${reason}` });
});

test("fails on an overload in the middle of a stream", async () => {
  const error = { type: "error", error: { type: "overloaded_error", message: "Overloaded" } };
  await assert.rejects(call([start, error]), Anthropic.APIError);
});

test("gives up on a stream that goes silent", async () => {
  const began = Date.now();
  await assert.rejects(call([start], { end: false, timeoutMs: 300 }));
  assert.ok(Date.now() - began < 3_000);
});
