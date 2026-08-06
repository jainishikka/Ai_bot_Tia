import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import type { ModelMessage } from "ai";
import { loadAllProjects, getProject } from "../config/project.js";
import { runAgent } from "../model/agent.js";

const PROJECT_ID = process.env.PROJECT_ID ?? "tirun";

async function main() {
  await loadAllProjects();

  const project = getProject(PROJECT_ID);
  if (!project) {
    console.error(`Unknown project: ${PROJECT_ID}`);
    process.exit(1);
  }

  const name = project.config.assistantName;
  const rl = createInterface({ input, output });

  // In-memory only. Closing the terminal loses the conversation.
  // Persistence arrives in Step 6.
  const messages: ModelMessage[] = [];

  console.log(`\n${name} is ready. Type "exit" to quit.\n`);

  for (;;) {
    const question = (await rl.question("You: ")).trim();
    if (question === "") continue;
    if (question === "exit" || question === "quit") break;

    messages.push({ role: "user", content: question });

    try {
      const reply = await runAgent(project, messages);
      messages.push({ role: "assistant", content: reply.text });

      console.log(`\n${name}: ${reply.text}`);
      console.log(
        `  [${reply.inputTokens ?? "?"} in / ${reply.outputTokens ?? "?"} out · ` +
          `${reply.latencyMs}ms · ${reply.finishReason}]\n`,
        );
        if (reply.truncated) {
        console.log("  ⚠ TRUNCATED — hit maxOutputTokens\n");
      }
    } catch (err) {
      console.error(`\nError: ${err instanceof Error ? err.message : String(err)}\n`);
      // Remove the failed question so history doesn't end on an unanswered turn.
      messages.pop();
    }
  }

  rl.close();
}

main();