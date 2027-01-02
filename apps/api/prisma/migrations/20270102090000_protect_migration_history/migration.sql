-- Prisma creates its history table itself, so no migration had protected it, and
-- Supabase gives its public API roles every privilege on new tables. HireFlow
-- connects as the owner of the table, which row level security does not limit.
DO $$
DECLARE
  api_role TEXT;
BEGIN
  -- A shadow database, used by `prisma migrate dev`, has no history table.
  IF to_regclass('public._prisma_migrations') IS NULL THEN
    RETURN;
  END IF;

  ALTER TABLE public."_prisma_migrations" ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON TABLE public."_prisma_migrations" FROM PUBLIC;

  -- These roles exist only on Supabase. Row level security does not cover TRUNCATE.
  FOR api_role IN
    SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated')
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE public."_prisma_migrations" FROM %I', api_role);
  END LOOP;
END;
$$;
