import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { claudeModel } from "./claude.ts";

const port = Number(process.env.PORT ?? 3000);
serve({ fetch: createApp({ model: claudeModel() }).fetch, port }, () => console.log(JSON.stringify({ level: "info", event: "listening", port })));
