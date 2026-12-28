import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createApp } from "./app.ts";
import { claudeModel } from "./claude.ts";

const port = Number(process.env.PORT ?? 3000);
const app = createApp({ model: claudeModel() });
// The browser view, once `npm run build` has created it.
app.use(
  serveStatic({
    root: "./dist",
    // Script names change with every build, so a stored copy of the page must be rechecked.
    onFound: (path, c) => {
      if (path.endsWith(".html")) c.header("cache-control", "no-cache");
    },
  }),
);
serve({ fetch: app.fetch, port }, () => console.log(JSON.stringify({ level: "info", event: "listening", port })));
