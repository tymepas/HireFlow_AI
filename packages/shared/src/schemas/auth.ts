import { z } from "zod";
import { IdSchema } from "./common.js";
import { WorkspaceSchema } from "./workspace.js";

/** A person whose Supabase access token the API has verified. */
export const AuthUserSchema = z.object({
  id: IdSchema,
  email: z.email().nullable(),
});
export type AuthUser = z.infer<typeof AuthUserSchema>;

/** The signed-in user and the workspaces they belong to. */
export const CurrentUserSchema = z.object({
  user: AuthUserSchema,
  /** Empty when nobody has given this person access yet. Ordered by name. */
  workspaces: z.array(WorkspaceSchema),
});
export type CurrentUser = z.infer<typeof CurrentUserSchema>;
