import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

let client: SupabaseClient | null = null;

/**
 * The browser client, used for sign-in only. All data goes through the HireFlow
 * API. Supabase keeps the session in local storage and refreshes it before it
 * expires. Null when this deployment has no Supabase settings.
 */
export function getSupabase(): SupabaseClient | null {
  if (!url || !publishableKey) return null;
  client ??= createClient(url, publishableKey, { auth: { detectSessionInUrl: false } });
  return client;
}
