/** Classifies upstream failures into codes the HTTP layer can act on. */
export type ErrorCode = "rate_limited" | "upstream_unavailable" | "internal_error";

export function classifyError(err: unknown): { code: ErrorCode; message: string } {
  const raw = err instanceof Error ? err.message : String(err);

  if (/quota|rate limit|429|exceeded/i.test(raw)) {
    return {
      code: "rate_limited",
      message: "I am handling a lot of questions right now. Please try again in a moment.",
    };
  }

  if (/timeout|ECONNRESET|ETIMEDOUT|fetch failed|503|502/i.test(raw)) {
    return {
      code: "upstream_unavailable",
      message: "I could not reach my assistant service just now. Please try again shortly.",
    };
  }

  return { code: "internal_error", message: "Something went wrong on my side. Please try again." };
}