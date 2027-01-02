import {
  IdSchema,
  WORKSPACE_HEADER,
  type AuthUser,
  type EndpointContract,
} from "@hireflow/shared";
import type { Request, Response, Router } from "express";
import type { z } from "zod";
import type { PrismaClient } from "../generated/prisma/client.js";
import { readUploadedFiles, type UploadedFile } from "../middleware/upload.js";
import { parseRequest, type ValidatedInput } from "../middleware/validate.js";
import type { Orchestrator } from "../orchestration/orchestrator.js";
import { isWorkspaceMember } from "../repositories/workspace.repository.js";
import type { DocumentStorage } from "../services/document-storage.service.js";
import type { TokenVerifier } from "../services/token-verifier.js";
import { AppError } from "../utils/errors.js";

/** What signed-in endpoints need. Missing in local mock mode without Supabase. */
export interface Backend {
  prisma: PrismaClient;
  verifyToken: TokenVerifier;
  storage: DocumentStorage;
  orchestrator: Orchestrator;
}

type Access = EndpointContract["access"];

/** Everything here is already verified. Handlers never read headers themselves. */
export interface EndpointContext<C extends EndpointContract> extends ValidatedInput<C> {
  requestId: string;
  /** From the verified access token. */
  user: C["access"] extends "public" ? undefined : AuthUser;
  /** The user is a member of this workspace. Scope every query to it. Always in lower case. */
  workspaceId: C["access"] extends "workspace" ? string : undefined;
  /** Empty unless the contract is multipart. */
  files: UploadedFile[];
  /** Aborted when the client disconnects before it has its answer. For long work only. */
  signal: AbortSignal;
}

type Result<C extends EndpointContract> = C["response"] extends z.ZodType
  ? z.output<C["response"]>
  : undefined;

export type EndpointHandler<C extends EndpointContract> = (
  context: EndpointContext<C>,
) => Result<C> | Promise<Result<C>>;

const BEARER = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i;

async function authorize(req: Request, access: Access, backend: Backend | undefined) {
  if (access === "public") return { user: undefined, workspaceId: undefined };
  if (!backend) {
    throw new AppError("NOT_CONFIGURED", "Sign-in is not set up on this server");
  }

  const token = BEARER.exec(req.get("authorization") ?? "")?.[1];
  if (!token) throw new AppError("UNAUTHENTICATED", "Sign in to continue");
  const user = await backend.verifyToken(token);
  if (access === "user") return { user, workspaceId: undefined };

  const header = IdSchema.safeParse(req.get(WORKSPACE_HEADER));
  if (!header.success) {
    throw new AppError("WORKSPACE_REQUIRED", `Send a workspace UUID in the ${WORKSPACE_HEADER} header`);
  }
  // PostgreSQL ignores the letter casing of a UUID, but lock keys, derived IDs and storage paths
  // are text. One spelling from here on keeps them the same for every request.
  const workspaceId = header.data.toLowerCase();
  // The same answer for "not a member" and "does not exist", so IDs cannot be probed.
  if (!(await isWorkspaceMember(backend.prisma, workspaceId, user.id))) {
    throw new AppError("FORBIDDEN", "You do not have access to this workspace");
  }
  return { user, workspaceId };
}

/**
 * Aborted when the client goes away early. This watches the response, because the
 * request also closes normally, as soon as its body has been read.
 */
function disconnectSignal(res: Response): AbortSignal {
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableFinished) controller.abort(new Error("The client disconnected"));
  };
  if (res.closed) onClose();
  else res.once("close", onClose);
  return controller.signal;
}

/**
 * Mounts a handler for a shared contract. Access is checked first, then the input,
 * so an endpoint cannot be added without the protection its contract asks for.
 */
export function mountEndpoint<const C extends EndpointContract>(
  router: Router,
  backend: Backend | undefined,
  contract: C,
  handler: EndpointHandler<C>,
): void {
  const method = contract.method.toLowerCase() as "get" | "post" | "patch" | "delete";
  router[method](contract.path, async (req, res) => {
    const signal = disconnectSignal(res);
    const access = await authorize(req, contract.access, backend);
    const input = parseRequest(contract, req);
    // Only after the access check, so strangers cannot make the server read files.
    const files = contract.requestType === "multipart" ? await readUploadedFiles(req) : [];
    let result: Result<C>;
    try {
      result = await handler({
        ...input,
        ...access,
        files,
        signal,
        requestId: res.locals.requestId,
      } as EndpointContext<C>);
    } catch (error) {
      // The work stopped because nobody is waiting for it. Any other error is real.
      if (signal.aborted && error === signal.reason) return;
      throw error;
    }

    res.setHeader("Cache-Control", "no-store");
    res.status(contract.successStatus);
    if (contract.successStatus === 204) res.end();
    else res.json(result);
  });
}
