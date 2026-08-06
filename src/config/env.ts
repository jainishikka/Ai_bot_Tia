import "dotenv/config";
import { z } from "zod";

/**
 * Every environment variable this service reads is declared here, and nowhere
 * else. If you are about to type `process.env.SOMETHING` in another file,
 * add it to this schema instead.
 */
const EnvSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),

  PORT: z.coerce.number().int().positive().default(3000),

  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  PROJECTS_DIR: z.string().default("projects"),
  
  GOOGLE_GENERATIVE_AI_API_KEY: z
    .string()
    .min(1, "required — get one free at https://aistudio.google.com/apikey"),
});

export type Env = z.infer<typeof EnvSchema>;

function loadEnv(): Env {
  const parsed = EnvSchema.safeParse(process.env);

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("\n");

    console.error(`Invalid environment configuration:\n${issues}`);
    process.exit(1);
  }

  return parsed.data;
}

export const env = loadEnv();
