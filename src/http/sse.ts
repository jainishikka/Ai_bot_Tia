import type { Response } from "express";

/**
 * Server-Sent Events writer.
 *
 * SSE is a plain HTTP response that never ends. The server keeps writing
 * text/event-stream chunks; the browser's built-in EventSource parses them.
 * Compared to WebSockets it is one-directional, works over normal HTTP, and
 * needs no special infrastructure — which is exactly right here, since only
 * the server streams.
 *
 * Wire format is strict: "event: name\ndata: json\n\n". Miss the blank line
 * and the browser buffers forever waiting for the message to end.
 */
export class SseStream {
  private closed = false;
  private heartbeat: NodeJS.Timeout | undefined;

  constructor(private readonly res: Response) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      // no-transform tells proxies not to buffer or rewrite the body.
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // nginx-specific: disables its response buffering for this route.
      "X-Accel-Buffering": "no",
    });

    // Flush headers immediately so the client knows the stream is open
    // before the first token has been generated.
    res.flushHeaders?.();

    // Idle proxies and load balancers kill connections after ~30-60s. A
    // comment line every 15s keeps the socket alive; clients ignore it.
    this.heartbeat = setInterval(() => {
      if (!this.closed) this.res.write(": ping\n\n");
    }, 15_000);
  }

  send(event: string, data: unknown): void {
    if (this.closed) return;
    this.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.res.end();
  }

  get isClosed(): boolean {
    return this.closed;
  }
}