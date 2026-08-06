import { google } from "@ai-sdk/google";
import type { LanguageModel } from "ai";
import type { ProjectConfig } from "../config/project.js";

/**
 * The ONLY file in this codebase that names a model vendor.
 *
 * Everything else works with the LanguageModel interface, so switching
 * providers is a change here plus one line in project.json.
 */
export function resolveModel(config: ProjectConfig): LanguageModel {
  switch (config.model.provider) {
    case "google":
      // Reads GOOGLE_GENERATIVE_AI_API_KEY from the environment by convention.
      return google(config.model.model);

    case "anthropic":
      throw new Error(
        'Provider "anthropic" not installed. Run: npm install @ai-sdk/anthropic',
      );

    case "openai":
      throw new Error(
        'Provider "openai" not installed. Run: npm install @ai-sdk/openai',
      );
  }
}