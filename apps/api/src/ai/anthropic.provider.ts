import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { AppError } from "../utils/errors.js";
import type { AiProvider, StructuredRequest, StructuredResult } from "./provider.js";

/** Includes the model's thinking, so it bounds the cost of a request. */
export const DEFAULT_MAX_TOKENS = 16_000;
const TIMEOUT_MS = 180_000;

/** The part of the SDK this provider uses, so tests can replace it. */
export type MessagesClient = { messages: Pick<Anthropic["messages"], "parse"> };

/**
 * Live Claude provider. Unit-tested against a fake client only: no live request
 * was made in Phase 1, so check it with a real key before relying on it.
 */
export class AnthropicProvider implements AiProvider {
  readonly mode = "live";

  constructor(
    private readonly model: string,
    private readonly client: MessagesClient,
  ) {}

  /**
   * The SDK retries rate limits, timeouts and server errors. A request that timed
   * out may still be billed, so use maxRetries 0 where cost must be bounded.
   *
   * `timeoutMs` limits one attempt, not the request: before each new attempt the SDK waits
   * as long as Retry-After asks, up to 24 days. Pass a `signal` to bound all of it.
   */
  static fromApiKey(
    apiKey: string,
    model: string,
    { maxRetries = 2, timeoutMs = TIMEOUT_MS } = {},
  ): AnthropicProvider {
    return new AnthropicProvider(model, new Anthropic({ apiKey, maxRetries, timeout: timeoutMs }));
  }

  async generateStructured<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>> {
    const message = await this.send(request);

    // Any other stop reason (max_tokens, refusal, schema_enforcement_failed) means
    // the output is incomplete or untrustworthy, even if some of it parsed.
    if (message.stop_reason !== "end_turn") {
      throw new AppError("AI_INVALID_OUTPUT", "The AI service did not return a usable answer");
    }
    const parsed = request.schema.safeParse(message.parsed_output);
    if (!parsed.success) {
      throw new AppError("AI_INVALID_OUTPUT", "The AI service returned an unexpected answer");
    }
    return {
      data: parsed.data,
      meta: {
        mode: this.mode,
        model: message.model,
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
      },
    };
  }

  private async send<T>(request: StructuredRequest<T>) {
    try {
      return await this.client.messages.parse(
        {
          model: this.model,
          max_tokens: request.maxTokens ?? DEFAULT_MAX_TOKENS,
          system: request.system,
          messages: [{ role: "user", content: request.prompt }],
          output_config: { format: zodOutputFormat(request.schema) },
        },
        request.signal ? { signal: request.signal } : undefined,
      );
    } catch (error) {
      if (error instanceof Anthropic.APIError) {
        throw new AppError("AI_UNAVAILABLE", "The AI service is unavailable. Try again shortly", undefined, {
          cause: error,
        });
      }
      // parse() throws a non-API error when the JSON is cut short or off schema.
      throw new AppError("AI_INVALID_OUTPUT", "The AI service returned an unreadable answer", undefined, {
        cause: error,
      });
    }
  }
}
