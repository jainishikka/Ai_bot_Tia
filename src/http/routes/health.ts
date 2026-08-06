import { Router } from "express";
import { listProjectIds } from "../../config/project.js";

export const healthRouter: Router = Router();

/**
 * Liveness: "is the process alive?" Used by orchestrators to decide whether to
 * restart the container. It must stay dumb — never touch the database or an
 * upstream API here, or a slow dependency will get your healthy service killed
 * and restarted in a loop.
 */
healthRouter.get("/health", (_req, res) => {
  res.json({ status: "ok", uptimeSeconds: Math.round(process.uptime()) });
});

/**
 * Readiness: "can this instance serve traffic?" Used by load balancers to
 * decide whether to send requests. This is where dependency checks belong.
 * Right now the only dependency is loaded project config; the database check
 * joins it later.
 */
healthRouter.get("/ready", (_req, res) => {
  const projects = listProjectIds();

  if (projects.length === 0) {
    res.status(503).json({ status: "not_ready", reason: "no projects loaded" });
    return;
  }

  res.json({ status: "ready", projects });
});