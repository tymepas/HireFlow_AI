/** The project reference in https://<ref>.supabase.co, or null for anything else. */
export const projectRefFromUrl = (supabaseUrl: string): string | null =>
  /^([a-z0-9]{20})\.supabase\.co$/.exec(new URL(supabaseUrl).hostname)?.[1] ?? null;

/** The project a Supabase connection string points at: pooler user or direct host. */
export function projectRefFromDatabaseUrl(databaseUrl: string): string | null {
  const { hostname, username } = new URL(databaseUrl);
  if (hostname.endsWith(".pooler.supabase.com")) {
    return /\.([a-z0-9]{20})$/.exec(decodeURIComponent(username))?.[1] ?? null;
  }
  return /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(hostname)?.[1] ?? null;
}
