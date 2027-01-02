import { z } from "zod";

/** `.env` files commonly contain `KEY=`. Treat that as "not set". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

const origins = z
  .string()
  .default("http://localhost:3000")
  .transform((value) => value.split(",").map((origin) => origin.trim()).filter(Boolean))
  .pipe(
    z
      .array(
        z.url({ protocol: /^https?$/ }).refine((value) => URL.canParse(value) && new URL(value).origin === value, {
          message: "Use a bare origin such as https://app.example.com, without a path or slash",
        }),
      )
      .min(1),
  );

export const EnvSchema = z
  .object({
    /** No default: an environment that was never named gets the strict database rules. */
    NODE_ENV: optional(z.enum(["development", "test", "production"])),
    PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
    CORS_ORIGINS: origins,
    AI_MODE: z.enum(["mock", "live"]).default("mock"),
    ANTHROPIC_API_KEY: optional(z.string()),
    ANTHROPIC_MODEL: optional(z.string()),
    DATABASE_URL: optional(z.url({ protocol: /^postgres(ql)?$/ })),
    DATABASE_CA_CERT: optional(z.string().includes("BEGIN CERTIFICATE")),
    SUPABASE_URL: optional(z.url({ protocol: /^https?$/ })),
    SUPABASE_SERVICE_ROLE_KEY: optional(z.string()),
  })
  .superRefine((env, ctx) => {
    const requireKeys = (keys: (keyof typeof env)[], reason: string) => {
      for (const key of keys) {
        if (!env[key]) ctx.addIssue({ code: "custom", path: [key], message: reason });
      }
    };
    if (env.AI_MODE === "live") {
      requireKeys(["ANTHROPIC_API_KEY", "ANTHROPIC_MODEL"], "Required when AI_MODE=live");
    }
    if (env.NODE_ENV === "production") {
      requireKeys(
        ["DATABASE_URL", "DATABASE_CA_CERT", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"],
        "Required in production",
      );
    }
  });

export type Env = z.infer<typeof EnvSchema>;
