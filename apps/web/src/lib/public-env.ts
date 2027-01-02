/** True for a Supabase secret key, in the new or the legacy format. */
function isSecretKey(value: string): boolean {
  if (value.startsWith("sb_secret_")) return true;
  const payload = value.split(".")[1];
  if (!value.startsWith("eyJ") || !payload) return false;
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString()).role === "service_role";
  } catch {
    return false;
  }
}

/** Stops the build when a server key is about to be published to every visitor. */
export function assertNoSecretsInPublicEnv(env: Record<string, string | undefined>): void {
  for (const [name, value] of Object.entries(env)) {
    if (name.startsWith("NEXT_PUBLIC_") && value && isSecretKey(value.trim())) {
      throw new Error(`${name} holds a Supabase secret key. Use the publishable key instead.`);
    }
  }
}
