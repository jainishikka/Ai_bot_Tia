import { randomUUID } from "node:crypto";
import type { ModelMessage } from "ai";

/**
 * TEMPORARY in-memory session store.
 *
 * Everything here is wrong for production and deliberately so:
 *   - a restart loses every conversation
 *   - two instances behind a load balancer do not share sessions
 *   - memory grows until the process dies
 *
 * Step 6 replaces this with Postgres. The interface below is what that
 * implementation will satisfy, so the route code will not change.
 */

export interface Session {
  id: string;
  channel: "web" | "whatsapp";
  externalId: string | null;
  projectId: string;
  messages: ModelMessage[];
  createdAt: number;
  updatedAt: number;
}

/** Keeps history bounded so token cost and latency stay flat. */
const MAX_MESSAGES = 20;
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;

const sessions = new Map<string, Session>();

export function createSession(projectId: string, channel: Session["channel"], externalId: string | null): Session {
  const now = Date.now();
  const session: Session = {
    id: randomUUID(),
    channel,
    externalId,
    projectId,
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
  sessions.set(session.id, session);
  return session;
}

export function getSession(id: string): Session | undefined {
  const session = sessions.get(id);
  if (!session) return undefined;

  if (Date.now() - session.updatedAt > SESSION_TTL_MS) {
    sessions.delete(id);
    return undefined;
  }

  return session;
}

export function appendMessages(session: Session, ...messages: ModelMessage[]): void {
  session.messages.push(...messages);

  // Drop the oldest turns rather than the newest. Losing the start of a long
  // conversation is far less damaging than losing what was just said.
  if (session.messages.length > MAX_MESSAGES) {
    session.messages = session.messages.slice(-MAX_MESSAGES);
  }

  session.updatedAt = Date.now();
}

export function sessionCount(): number {
  return sessions.size;
}   