import { serve } from "@hono/node-server";
import { disconnectDatabase } from "@lector/persistence";
import { createApp } from "./app.js";
import { parseApiEnv } from "./env.js";

const SHUTDOWN_TIMEOUT_MS = 10_000;

const env = parseApiEnv(process.env);
let isShuttingDown = false;

const app = createApp({
  isShuttingDown: () => isShuttingDown,
});

const server = serve(
  {
    fetch: app.fetch,
    port: env.PORT,
  },
  (info) => {
    console.log(`Lector API listening on http://localhost:${info.port}`);
  },
);

function gracefulShutdown(signal: NodeJS.Signals): void {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  console.log(`Received ${signal}. Draining HTTP connections...`);

  const forceExitTimer = setTimeout(() => {
    console.error("Forced exit: graceful shutdown timed out.");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExitTimer.unref();

  server.close(() => {
    void disconnectDatabase()
      .then(() => {
        clearTimeout(forceExitTimer);
        process.exit(0);
      })
      .catch((error: unknown) => {
        clearTimeout(forceExitTimer);
        const errorName = error instanceof Error ? error.name : "Error";
        console.error(JSON.stringify({ event: "db_disconnect_failed", errorName }));
        process.exit(1);
      });
  });
}

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));
