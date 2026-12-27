import { serve } from "@hono/node-server";
import { app } from "./app.js";
import { parseApiEnv } from "./env.js";

const env = parseApiEnv(process.env);

serve(
  {
    fetch: app.fetch,
    port: env.PORT,
  },
  (info) => {
    console.log(`Lector API listening on http://localhost:${info.port}`);
  },
);
