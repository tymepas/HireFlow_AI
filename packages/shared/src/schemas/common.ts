import { z } from "zod";

/** Stable identifier used by every persisted entity. */
export const IdSchema = z.uuid();
export type Id = z.infer<typeof IdSchema>;

/** ISO 8601 UTC timestamp, for example `2027-01-02T09:30:00.000Z`. */
export const TimestampSchema = z.iso.datetime();

export const TimestampsSchema = z.object({
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});

/** Trimmed, non-empty text with an explicit upper bound. */
export const boundedText = (max: number) => z.string().trim().min(1).max(max);

export const PaginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: IdSchema.optional(),
});
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

export const pageOf = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: IdSchema.nullable() });
