import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import type { ModelMessage } from "ai";
import { loadAllProjects, getProject } from "../config/project.js";
import { runAgent } from "../model/agent.js";

/**
 * Runs every case in evals/cases.json against the current prompt and reports
 * pass/fail. Exits 1 if anything fails, so it can gate a deploy later.
 *
 * Deterministic string checks only — no LLM judging. They are free, instant,
 * and never flaky. Add a judge later only for things a string cannot express.
 */

const CaseSchema = z.object({
  id: z.string(),
  why: z.string(),
  turns: z.array(z.string()).min(1),
  includesAll: z.array(z.string()).optional(),
  includesAny: z.array(z.string()).optional(),
  excludes: z.array(z.string()).optional(),
  maxChars: z.number().int().positive().optional(),
});

type EvalCase = z.infer<typeof CaseSchema>;

const PROJECT_ID = process.env.PROJECT_ID ?? "tirun";
const ONLY = process.env.ONLY;
const DELAY_MS = Number(process.env.EVAL_DELAY_MS ?? 13000);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Applied to every case. Markdown renders as literal characters in WhatsApp. */
function markdownFailures(text: string): string[] {
  const failures: string[] = [];
  if (/\*\*/.test(text)) failures.push("contains ** (bold)");
  if (/^\s*[-*]\s/m.test(text)) failures.push("contains a bullet list");
  if (/^#{1,6}\s/m.test(text)) failures.push("contains a heading");
  return failures;
}

function checkCase(testCase: EvalCase, reply: string): string[] {
  const failures: string[] = [];
  const haystack = reply.toLowerCase();

  for (const needle of testCase.includesAll ?? []) {
    if (!haystack.includes(needle.toLowerCase())) {
      failures.push(`missing "${needle}"`);
    }
  }

  const any = testCase.includesAny ?? [];
  if (any.length > 0 && !any.some((n) => haystack.includes(n.toLowerCase()))) {
    failures.push(`none of [${any.join(", ")}]`);
  }

  for (const needle of testCase.excludes ?? []) {
    if (haystack.includes(needle.toLowerCase())) {
      failures.push(`must not contain "${needle}"`);
    }
  }

  if (testCase.maxChars !== undefined && reply.length > testCase.maxChars) {
    failures.push(`${reply.length} chars > ${testCase.maxChars}`);
  }

  failures.push(...markdownFailures(reply));
  return failures;
}

/** Google tells us how long to wait. Use its number, not a guess. */
function retryDelayFromError(message: string): number | null {
  const match = /retry in ([\d.]+)s/i.exec(message);
  const seconds = match?.[1];
  return seconds ? Math.ceil(Number(seconds) * 1000) : null;
}

async function runWithRateLimitRetry(
  project: Parameters<typeof runAgent>[0],
  messages: ModelMessage[],
  attempts = 4,
) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await runAgent(project, messages);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const isRateLimit = /quota|rate limit|429|exceeded/i.test(message);

      if (!isRateLimit || attempt === attempts) throw err;

      // +2s of headroom: the server's window and our clock are not identical.
      const waitMs = (retryDelayFromError(message) ?? 30_000) + 2_000;
      console.log(`        rate limited, waiting ${Math.round(waitMs / 1000)}s`);
      await sleep(waitMs);
    }
  }
  throw new Error("unreachable");
}

async function main() {
  await loadAllProjects();

  const project = getProject(PROJECT_ID);
  if (!project) {
    console.error(`Unknown project: ${PROJECT_ID}`);
    process.exit(1);
  }

  const raw = await readFile(resolve(process.cwd(), "evals/cases.json"), "utf8");
  const all = z.array(CaseSchema).parse(JSON.parse(raw));
  const cases = ONLY ? all.filter((c) => c.id.includes(ONLY)) : all;

  console.log(
    `\nRunning ${cases.length} cases against ${project.config.model.model} ` +
      `(prompt ${project.config.prompt.version})\n`,
  );

  let passed = 0;
  const failed: { id: string; why: string; failures: string[]; reply: string }[] = [];

  for (const [index, testCase] of cases.entries()) {
    const messages: ModelMessage[] = [];
    let reply = "";

    try {
      // Replay the whole conversation; only the final reply is checked.
      for (const turn of testCase.turns) {
        messages.push({ role: "user", content: turn });
        const result = await runWithRateLimitRetry(project, messages);
        messages.push({ role: "assistant", content: result.text });
        reply = result.text;

        if (result.truncated) reply += " [TRUNCATED]";
        if (DELAY_MS > 0) await sleep(DELAY_MS);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      failed.push({ id: testCase.id, why: testCase.why, failures: [`ERROR: ${message}`], reply: "" });
      console.log(`  FAIL  ${testCase.id}  (request failed)`);
      continue;
    }

    const failures = checkCase(testCase, reply);

    if (failures.length === 0) {
      passed += 1;
      console.log(`  pass  ${testCase.id}`);
    } else {
      failed.push({ id: testCase.id, why: testCase.why, failures, reply });
      console.log(`  FAIL  ${testCase.id}  ${failures.join("; ")}`);
    }

    void index;
  }

  console.log(`\n${passed}/${cases.length} passed\n`);

  if (failed.length > 0) {
    console.log("Failures in detail:\n");
    for (const f of failed) {
      console.log(`--- ${f.id}`);
      console.log(`    why: ${f.why}`);
      console.log(`    problems: ${f.failures.join("; ")}`);
      console.log(`    reply: ${f.reply.replace(/\n+/g, " ").slice(0, 300)}\n`);
    }
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});