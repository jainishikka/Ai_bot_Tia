import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import { env } from "./env.js";
import { logger } from "../lib/logger.js";

const ProjectConfigSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  assistantName: z.string().min(1),

  model: z.object({
    provider: z.enum(["google", "anthropic", "openai"]),
    model: z.string().min(1),
    temperature: z.number().min(0).max(2).default(0.2),
    maxOutputTokens: z.number().int().positive().default(600),
    reasoning: z
      .enum(["provider-default", "none", "minimal", "low", "medium", "high", "xhigh"])
      .default("none"),
  }),

  contacts: z.object({
    website: z.string().min(1),
    email: z.email(),
    phoneTollFree: z.string().min(1),
    phoneAlternate: z.string().min(1),
  }),

  prompt: z.object({
    file: z.string().min(1),
    version: z.string().min(1),
  }),

  knowledge: z.object({
    file: z.string().min(1),
    sourceLabel: z.string().min(1),
    lastUpdated: z.string().min(1),
  }),

  allowedOrigins: z.array(z.string()).min(1),

  limits: z.object({
    messagesPerSessionPerHour: z.number().int().positive(),
    messagesPerIpPerHour: z.number().int().positive(),
    maxMessageLength: z.number().int().positive(),
  }),
});

export type ProjectConfig = z.infer<typeof ProjectConfigSchema>;

export interface LoadedProject {
  config: ProjectConfig;
  systemPrompt: string;
}

function render(template: string, values: Record<string, string>): string {
  const output = template.replace(
    /\{\{(\w+)\}\}/g,
    (match, key: string) => values[key] ?? match,
  );

  const unresolved = [...output.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
  if (unresolved.length > 0) {
    throw new Error(
      `Unresolved template placeholders: ${[...new Set(unresolved)].join(", ")}`,
    );
  }

  return output;
}

async function loadProject(dir: string, id: string): Promise<LoadedProject> {
  const raw = await readFile(join(dir, "project.json"), "utf8");
  const config = ProjectConfigSchema.parse(JSON.parse(raw));

  if (config.id !== id) {
    throw new Error(
      `project.json id "${config.id}" does not match folder name "${id}"`,
    );
  }

  const [promptTemplate, knowledge] = await Promise.all([
    readFile(join(dir, config.prompt.file), "utf8"),
    readFile(join(dir, config.knowledge.file), "utf8"),
  ]);

  const systemPrompt = render(promptTemplate, {
    ASSISTANT_NAME: config.assistantName,
    COMPANY_NAME: config.displayName,
    WEBSITE: config.contacts.website,
    EMAIL: config.contacts.email,
    PHONE_TOLLFREE: config.contacts.phoneTollFree,
    PHONE_ALTERNATE: config.contacts.phoneAlternate,
    KNOWLEDGE_SOURCE: config.knowledge.sourceLabel,
    LAST_UPDATED: config.knowledge.lastUpdated,
    KNOWLEDGE: knowledge.trim(),
  });

  return { config, systemPrompt };
}

const registry = new Map<string, LoadedProject>();

export async function loadAllProjects(): Promise<void> {
  const root = resolve(process.cwd(), env.PROJECTS_DIR);
  const entries = await readdir(root, { withFileTypes: true });
  const dirs = entries.filter((e) => e.isDirectory());

  if (dirs.length === 0) {
    throw new Error(`No project folders found in ${root}`);
  }

  for (const entry of dirs) {
    const project = await loadProject(join(root, entry.name), entry.name);
    registry.set(project.config.id, project);

    logger.info("project loaded", {
      id: project.config.id,
      promptVersion: project.config.prompt.version,
      systemPromptChars: project.systemPrompt.length,
    });
  }
}

export function getProject(id: string): LoadedProject | undefined {
  return registry.get(id);
}

export function listProjectIds(): string[] {
  return [...registry.keys()];
}