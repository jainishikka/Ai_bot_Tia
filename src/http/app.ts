import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { resolve } from "node:path";
import { healthRouter } from "./routes/health.js";
import { chatRouter } from "./routes/chat.js";
import { logger } from "../lib/logger.js";

/**
 * Builds the Express app but does NOT listen on a port.
 *
 * Keeping "what the app is" separate from "the app is now running" means tests
 * can import this app and make requests against it without binding a port or
 * racing on cleanup. It costs one extra file and saves real pain later.
 */
export function createApp(): Express {
  const app = express();

  // Trust the first proxy hop so req.ip is the real client IP behind a load
  // balancer. Rate limiting in a later step depends on this being correct —
  // otherwise every request appears to come from the proxy.
  app.set("trust proxy", 1);

  // Do NOT add compression middleware globally. It buffers responses, which
  // silently breaks SSE streaming: the reply appears all at once at the end,
  // or not at all. If you add it later, exempt the chat route explicitly.

  app.use(express.json({ limit: "32kb" }));

  app.use(healthRouter);
  app.use(chatRouter);

  // Demo page only. The real widget is served from the host site, not here.
  app.use(express.static(resolve(process.cwd(), "public")));
  app.get("/demo", (_req, res) => {
    res.sendFile(resolve(process.cwd(), "public/demo.html"));
  });

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "not_found" } });
  });

  // Four arguments is what marks this as an error handler in Express. Drop the
  // unused `next` and Express silently treats it as normal middleware.
  app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
    logger.error("unhandled request error", {
      method: req.method,
      path: req.path,
      error: err.message,
      stack: err.stack,
    });

    // Log the detail, return the generic. Stack traces in an HTTP response are
    // a gift to anyone probing your service.
    res.status(500).json({ error: { code: "internal_error" } });
  });

  return app;
}