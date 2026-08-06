import { env } from "./config/env.js";
import { loadAllProjects } from "./config/project.js";
import { createApp } from "./http/app.js";
import { logger } from "./lib/logger.js";

async function main() {
  // Boot order matters: load and validate everything BEFORE accepting traffic.
  // A service that starts, accepts a request, and only then discovers its
  // config is broken has turned a deploy-time error into a customer-facing one.
  await loadAllProjects();

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info("server listening", { port: env.PORT, env: env.NODE_ENV });
  });

  // Graceful shutdown. This matters more than usual here: once we are streaming
  // SSE, a hard exit cuts off replies mid-sentence. stop accepting new
  // connections, let in-flight ones finish, then exit.
  const shutdown = (signal: string) => {
    logger.info("shutdown signal received", { signal });

    server.close(() => {
      logger.info("server closed cleanly");
      process.exit(0);
    });

    // Backstop: if something hangs, don't hang forever. Most platforms send
    // SIGKILL around 30s anyway, so exit on our own terms first.
    setTimeout(() => {
      logger.error("forced shutdown after timeout");
      process.exit(1);
    }, 10_000).unref();
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((err: unknown) => {
  // Any failure during boot is fatal and must be loud. Crashing on startup is
  // a good outcome — it is visible in your deploy, before users are affected.
  logger.error("failed to start", {
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });
  process.exit(1);
});