import { z } from "zod";
import { boundedText, IdSchema, TimestampsSchema } from "./common.js";

export const WorkspaceSchema = z.object({
  id: IdSchema,
  name: boundedText(120),
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(60),
  ...TimestampsSchema.shape,
});
export type Workspace = z.infer<typeof WorkspaceSchema>;
