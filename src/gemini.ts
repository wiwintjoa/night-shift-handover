import { GoogleGenAI } from "@google/genai";
import { ANSWER_SCHEMA, ModelError, type Model } from "./model.ts";

const DEFAULT_MODEL = "gemini-3.8-flash";
/** Two attempts must fit in the host's 300-second limit. */
const CALL_TIMEOUT_MS = 120_000;

export interface GeminiOptions {
  apiKey?: string | undefined;
  model?: string | undefined;
  timeoutMs?: number;
  /** Tests point this at a local server. */
  baseUrl?: string;
}

/** Calls Gemini. The caller retries failed calls. */
export function geminiModel({ apiKey, model = DEFAULT_MODEL, timeoutMs = CALL_TIMEOUT_MS, baseUrl }: GeminiOptions): Model {
  return async ({ system, user }) => {
    // Checked per request, so a missing key is reported and logged instead of stopping the server.
    if (!apiKey) throw new ModelError("no_api_key");
    const client = new GoogleGenAI({ apiKey, ...(baseUrl && { httpOptions: { baseUrl } }) });
    const interaction = await client.interactions.create(
      {
        model,
        system_instruction: system,
        input: user,
        response_format: { type: "text", mime_type: "application/json", schema: ANSWER_SCHEMA },
        generation_config: { thinking_level: "medium" },
        // Logs contain guest names, so ask Google not to keep the request.
        store: false,
      },
      { signal: AbortSignal.timeout(timeoutMs), maxRetries: 0 },
    );
    if (interaction.status !== "completed") throw new ModelError(`stopped_${interaction.status}`);
    if (!interaction.output_text) throw new ModelError("no_text");
    return JSON.parse(interaction.output_text);
  };
}
