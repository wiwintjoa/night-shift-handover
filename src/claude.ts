import Anthropic from "@anthropic-ai/sdk";
import { ANSWER_SCHEMA, ModelError, type Model } from "./model.ts";

/** Limits the whole call. The SDK's own timeout only covers the wait for a stream to start. */
const CALL_TIMEOUT_MS = 120_000;

/** Calls Claude. Credentials come from the environment. The caller retries failed calls. */
export function claudeModel(client?: Anthropic, timeoutMs = CALL_TIMEOUT_MS): Model {
  return async ({ system, user }) => {
    // Created on first use, so missing credentials fail the request and are logged, not the whole server.
    client ??= new Anthropic({ maxRetries: 0 });
    const message = await client.beta.messages
      .stream({
        model: "claude-opus-5-6",
        max_tokens: 64_000,
        system,
        messages: [{ role: "user", content: user }],
        output_config: { effort: "medium", format: { type: "json_schema", schema: ANSWER_SCHEMA } },
        // If a safety classifier declines, the API reruns the request on another model.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      }, { signal: AbortSignal.timeout(timeoutMs) })
      .finalMessage();
    if (message.stop_reason !== "end_turn") throw new ModelError(`stopped_${message.stop_reason}`);
    const text = message.content.findLast((block) => block.type === "text")?.text;
    if (!text) throw new ModelError("no_text");
    return JSON.parse(text);
  };
}
