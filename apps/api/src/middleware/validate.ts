import type { EndpointContract } from "@hireflow/shared";
import type { Request } from "express";
import type { z } from "zod";
import { AppError } from "../utils/errors.js";

type Parsed<T> = T extends z.ZodType ? z.output<T> : undefined;

export interface ValidatedInput<C extends EndpointContract> {
  params: Parsed<C["params"]>;
  query: Parsed<C["query"]>;
  body: Parsed<C["body"]>;
}

/**
 * Validates a request against its shared contract and returns typed input:
 *
 *   const { body } = parseRequest(endpoints.createJob, req);
 */
export function parseRequest<const C extends EndpointContract>(
  contract: C,
  req: Pick<Request, "params" | "query" | "body">,
): ValidatedInput<C> {
  const details: { path: string; message: string }[] = [];

  const parse = (part: "params" | "query" | "body", schema: z.ZodType | null) => {
    if (!schema) return undefined;
    // Express leaves the body undefined when none is sent.
    const result = schema.safeParse(req[part] ?? {});
    if (result.success) return result.data;
    for (const issue of result.error.issues) {
      details.push({ path: [part, ...issue.path].join("."), message: issue.message });
    }
    return undefined;
  };

  const input = {
    params: parse("params", contract.params),
    query: parse("query", contract.query),
    body: parse("body", contract.body),
  };
  if (details.length > 0) {
    throw new AppError("VALIDATION_ERROR", "The request is not valid", details);
  }
  return input as ValidatedInput<C>;
}
