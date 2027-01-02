import type { Logger } from "pino";
import type { z } from "zod";
import type { AgentContract } from "../agents/contracts.js";
import type { AiProvider, StructuredResult } from "../ai/provider.js";
import { AppError } from "../utils/errors.js";

/**
 * Runs one agent: validate input, build the prompt, call the provider, validate
 * output, log metadata. Services compose workflows by awaiting several runs:
 *
 *   const { data } = await orchestrator.run(jdAnalyzerAgent, input, { requestId });
 *
 * Database writes, passage verification and audit events belong to the service.
 */
export class Orchestrator {
  constructor(
    private readonly provider: AiProvider,
    private readonly logger: Logger,
  ) {}

  async run<I extends z.ZodType, O extends z.ZodType>(
    agent: AgentContract<I, O>,
    input: z.input<I>,
    context: { requestId: string; signal?: AbortSignal | undefined },
  ): Promise<StructuredResult<z.output<O>>> {
    // A bad input here is a bug in the calling service, so it surfaces as a 500.
    const parsedInput = agent.input.parse(input);

    if (!agent.buildPrompt && this.provider.mode === "live") {
      throw new AppError("NOT_IMPLEMENTED", `The ${agent.name} agent is not implemented yet`);
    }
    const prompt = agent.buildPrompt?.(parsedInput) ?? { system: "", prompt: "" };

    const startedAt = performance.now();
    const log = { requestId: context.requestId, agent: agent.name, mode: this.provider.mode };
    try {
      const result = await this.provider.generateStructured<z.output<O>>({
        agent: agent.name,
        ...prompt,
        input: parsedInput,
        schema: agent.output as z.ZodType<z.output<O>>,
        signal: context.signal,
      });
      this.logger.info(
        { ...log, ...result.meta, durationMs: Math.round(performance.now() - startedAt) },
        "agent run completed",
      );
      return result;
    } catch (error) {
      this.logger.warn(
        {
          ...log,
          code: error instanceof AppError ? error.code : "INTERNAL_ERROR",
          durationMs: Math.round(performance.now() - startedAt),
        },
        "agent run failed",
      );
      throw error;
    }
  }
}
