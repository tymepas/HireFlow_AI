import type { z } from "zod";

export const AGENT_NAMES = [
  "jd-analyzer",
  "resume-intelligence",
  "evidence-mapping",
  "interview-intelligence",
  /** A helper, not one of the four evidence agents: it only interprets questions. */
  "candidate-query",
] as const;
export type AgentName = (typeof AGENT_NAMES)[number];

export interface StructuredRequest<T> {
  agent: AgentName;
  /** Trusted instructions. Never put document text or notes here. */
  system: string;
  /** User content. Wrap anything uploaded or typed with wrapUntrusted(). */
  prompt: string;
  /** The validated agent input. Only the mock reads it: a live model sees the prompt. */
  input: unknown;
  schema: z.ZodType<T>;
  maxTokens?: number;
  /** Ends the request, including any wait before another attempt, when it is aborted. */
  signal?: AbortSignal | undefined;
}

export interface StructuredResult<T> {
  data: T;
  /** Carry `mode` through to the UI or logs so mock output is never mistaken for AI output. */
  meta: {
    mode: "mock" | "live";
    model: string;
    inputTokens: number;
    outputTokens: number;
  };
}

/** The only way the application talks to a model. */
export interface AiProvider {
  readonly mode: "mock" | "live";
  generateStructured<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>>;
}
