import { generateText, isStepCount, type ModelMessage, type ToolSet } from "ai";
import { resolveModel } from "./provider.js";
import type { LoadedProject } from "../config/project.js";

export interface AgentReply {
  text: string;
  truncated: boolean;
  inputTokens: number | undefined;
  outputTokens: number | undefined;
  finishReason: string;
  steps: number;
  latencyMs: number;
}

/**
 * The agent loop.
 *
 * Today `tools` is empty, so this is a single model call. When Phase 2 adds
 * searchSailings, pass the tools in and the SDK runs the loop: call model ->
 * model requests a tool -> run it -> feed the result back -> repeat until the
 * model answers in words.
 *
 * Nothing else in the codebase changes when that happens. That is the point.
 */
export async function runAgent(
  project: LoadedProject,
  messages: ModelMessage[],
  tools?: ToolSet,
): Promise<AgentReply> {
  const startedAt = Date.now();
  const hasTools = tools !== undefined && Object.keys(tools).length > 0;

  const result = await generateText({
    model: resolveModel(project.config),
    instructions: project.systemPrompt,
    messages,

    temperature: project.config.model.temperature,
    reasoning: project.config.model.reasoning,
    maxOutputTokens: project.config.model.maxOutputTokens,

    timeout: 30_000,
    maxRetries: 2,

    // Only send tool settings when tools actually exist. An empty tool list
    // is rejected by some providers.
    ...(hasTools ? { tools, stopWhen: isStepCount(5) } : {}),
  });

  return {
      text: result.text,
      truncated: result.finishReason === "length",
    inputTokens: result.usage.inputTokens,
    outputTokens: result.usage.outputTokens,
    finishReason: result.finishReason,
    steps: result.steps.length,
    latencyMs: Date.now() - startedAt,
  };
}
