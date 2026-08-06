import { Router } from "express";
import { z } from "zod";
import { getProject } from "../../config/project.js";
import { runAgent, streamAgent } from "../../model/agent.js";
import { classifyError } from "../../lib/errors.js";
import { logger } from "../../lib/logger.js";
import { SseStream } from "../sse.js";
import { appendMessages, createSession, getSession } from "../sessions.js";

export const chatRouter: Router = Router();

const ChatRequestSchema = z.object({
  projectId: z.string().min(1),
  sessionId: z.string().uuid().optional(),
  message: z.string().min(1).max(4000),
  /** false returns one JSON body instead of a stream. WhatsApp needs this. */
  stream: z.boolean().default(true),
  channel: z.enum(["web", "whatsapp"]).default("web"),
});

chatRouter.post("/v1/chat", async (req, res) => {
  const parsed = ChatRequestSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      error: {
        code: "invalid_request",
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
    });
    return;
  }

  const body = parsed.data;
  const project = getProject(body.projectId);

  if (!project) {
    res.status(404).json({ error: { code: "unknown_project" } });
    return;
  }

  // Per-project message length, so one tenant's limit is not another's.
  if (body.message.length > project.config.limits.maxMessageLength) {
    res.status(400).json({ error: { code: "message_too_long" } });
    return;
  }

  // An unknown or expired sessionId silently starts a fresh session rather
  // than erroring — the guest should not see a failure because a server
  // restarted or their tab sat open overnight.
  const session =
    (body.sessionId ? getSession(body.sessionId) : undefined) ??
    createSession(project.config.id, body.channel, null);

  const messages = [...session.messages, { role: "user" as const, content: body.message }];

  const logContext = {
    sessionId: session.id,
    projectId: project.config.id,
    channel: body.channel,
    promptVersion: project.config.prompt.version,
    model: project.config.model.model,
  };

  // ---------- non-streaming (WhatsApp, server-to-server) ----------
  if (!body.stream) {
    try {
      const reply = await runAgent(project, messages);
      appendMessages(session, { role: "user", content: body.message }, { role: "assistant", content: reply.text });

      logger.info("turn completed", {
        ...logContext,
        streamed: false,
        inputTokens: reply.inputTokens,
        outputTokens: reply.outputTokens,
        latencyMs: reply.latencyMs,
        finishReason: reply.finishReason,
        truncated: reply.truncated,
      });

      res.json({
        sessionId: session.id,
        text: reply.text,
        truncated: reply.truncated,
      });
    } catch (err) {
      const { code, message } = classifyError(err);
      logger.error("turn failed", { ...logContext, code, error: String(err) });
      res.status(code === "rate_limited" ? 429 : 502).json({ error: { code, message } });
    }
    return;
  }

  // ---------- streaming (website widget) ----------
  const stream = new SseStream(res);
  const abort = new AbortController();

  // If the guest closes the tab, stop paying for tokens nobody will read.
  res.on("close", () => {
    // writableEnded means we finished normally. Anything else means the
    // guest closed the tab mid-answer.
    if (!res.writableEnded) {
      logger.info("client disconnected", logContext);
      abort.abort();
    }
    stream.close();
  });

  stream.send("session", { sessionId: session.id });

  try {
    const reply = await streamAgent(project, messages, {
      onDelta: (text) => stream.send("delta", { text }),
      abortSignal: abort.signal,
    });

    if (abort.signal.aborted) return;

    appendMessages(session, { role: "user", content: body.message }, { role: "assistant", content: reply.text });

    stream.send("done", {
      finishReason: reply.finishReason,
      truncated: reply.truncated,
      inputTokens: reply.inputTokens,
      outputTokens: reply.outputTokens,
      latencyMs: reply.latencyMs,
    });

    logger.info("turn completed", {
      ...logContext,
      streamed: true,
      inputTokens: reply.inputTokens,
      outputTokens: reply.outputTokens,
      latencyMs: reply.latencyMs,
      finishReason: reply.finishReason,
      truncated: reply.truncated,
    });
  } catch (err) {
      if (abort.signal.aborted) {
           logger.info("turn aborted", logContext);
          return;
      }

    const { code, message } = classifyError(err);
    logger.error("turn failed", { ...logContext, code, error: String(err) });

    // The 200 status went out with the headers, so an error cannot be an HTTP
    // status code any more. It has to be an event on the stream.
    stream.send("error", { code, message });
  } finally {
    stream.close();
  }
});