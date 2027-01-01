import type { Env } from "../schemas/env.js";
import { AnthropicProvider } from "./anthropic.provider.js";
import { MockProvider } from "./mock.provider.js";
import type { AiProvider } from "./provider.js";

export function createAiProvider(env: Env): AiProvider {
  if (env.AI_MODE === "mock") return new MockProvider();
  // loadEnv already guarantees both values in live mode. This check narrows the types.
  if (!env.ANTHROPIC_API_KEY || !env.ANTHROPIC_MODEL) {
    throw new Error("AI_MODE=live needs ANTHROPIC_API_KEY and ANTHROPIC_MODEL");
  }
  return AnthropicProvider.fromApiKey(env.ANTHROPIC_API_KEY, env.ANTHROPIC_MODEL);
}
