import { GoogleGenAI } from "@google/genai";
import { ANSWER_SCHEMA, ModelError, type Model } from "./model.ts";

/** In order of preference. Each has its own free limit, so the next one helps when one is busy or used up. */
const DEFAULT_MODELS = ["gemini-helium", "gemini-3.6-flash"];
/** Two attempts must fit in the host's 300-second limit. */
const CALL_TIMEOUT_MS = 120_000;

export interface GeminiOptions {
  apiKey?: string | undefined;
  models?: string[];
  timeoutMs?: number;
  /** Tests point this at a local server. */
  baseUrl?: string;
}

/** Overloaded, retired, or its free limit is used up. */
function isUnavailable(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return status === 404 || status === 429 || (typeof status === "number" && status >= 500);
}

/** Calls Gemini. The caller retries failed calls. */
export function geminiModel({ apiKey, models = DEFAULT_MODELS, timeoutMs = CALL_TIMEOUT_MS, baseUrl }: GeminiOptions): Model {
  return async ({ system, user, afterFailure }) => {
    // Checked per request, so a missing key is reported and logged instead of stopping the server.
    if (!apiKey) throw new ModelError("no_api_key");
    const client = new GoogleGenAI({ apiKey, ...(baseUrl && { httpOptions: { baseUrl } }) });
    const signal = AbortSignal.timeout(timeoutMs);
    // The SDK stops watching the signal once a reply has started, so the limit is also enforced here.
    const timedOut = new Promise<never>((_, reject) =>
      signal.addEventListener("abort", () => reject(new ModelError("timeout")), { once: true }),
    );
    timedOut.catch(() => {});
    const ask = (model: string) =>
      client.interactions.create(
        {
          model,
          system_instruction: system,
          input: user,
          response_format: { type: "text", mime_type: "application/json", schema: ANSWER_SCHEMA },
          generation_config: { thinking_level: "medium" },
          // Logs contain guest names, so ask Google not to keep the request.
          store: false,
        },
        { signal, maxRetries: 0 },
      );
    let interaction = null;
    let answeredBy = "";
    const inOrder = afterFailure ? [...models.slice(1), ...models.slice(0, 1)] : models;
    for (const [i, model] of inOrder.entries()) {
      try {
        interaction = await Promise.race([ask(model), timedOut]);
        answeredBy = model;
        break;
      } catch (error) {
        if (i === inOrder.length - 1 || !isUnavailable(error)) throw error;
      }
    }
    if (!interaction) throw new ModelError("no_model");
    if (interaction.status !== "completed") throw new ModelError(`stopped_${interaction.status}`);
    if (!interaction.output_text) throw new ModelError("no_text");
    return { value: JSON.parse(interaction.output_text), model: answeredBy };
  };
}
