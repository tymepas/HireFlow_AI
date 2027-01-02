const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** Any of these would override the settings made here, in the driver or in the Prisma CLI. */
const TLS_PARAMETERS = [
  "ssl",
  "sslmode",
  "sslnegotiation",
  "sslaccept",
  "sslcert",
  "sslidentity",
  "sslkey",
  "sslpassword",
  "sslrootcert",
  "uselibpqcompat",
];

export interface ConnectionOptions {
  caCertificate?: string | undefined;
  /** Leave undefined when it is not known. That is treated as strictly as production. */
  nodeEnv: string | undefined;
}

/**
 * Decides how a connection is secured, or throws before one is opened. Remote
 * connections always use TLS. The server may go unverified only in development and
 * test, and only when the URL does not ask for verification.
 */
function securityFor(databaseUrl: string, { caCertificate, nodeEnv }: ConnectionOptions) {
  const url = new URL(databaseUrl);
  const { searchParams } = url;
  // A `host` parameter replaces the host in the URL.
  const isLocal = [url.hostname, ...searchParams.getAll("host")].every((host) =>
    LOCAL_HOSTS.has(host),
  );
  const asksToVerify =
    searchParams.getAll("sslmode").some((mode) => mode.startsWith("verify-")) ||
    searchParams.has("sslrootcert") ||
    searchParams.getAll("sslaccept").includes("strict");
  const isDevelopment = nodeEnv === "development" || nodeEnv === "test";
  const mustVerify = asksToVerify || nodeEnv === "production" || !(isLocal || isDevelopment);

  for (const key of TLS_PARAMETERS) searchParams.delete(key);
  if (mustVerify && !caCertificate) {
    throw new Error(
      asksToVerify
        ? "DATABASE_URL asks to verify the server, but DATABASE_CA_CERT is not set"
        : "DATABASE_CA_CERT is required, unless NODE_ENV is development or test",
    );
  }
  if (isLocal && !mustVerify) return { url, tls: "off" as const };
  return caCertificate
    ? { url, tls: "verified" as const, caCertificate }
    : { url, tls: "unverified" as const };
}

/** Settings for the `pg` driver. With a certificate, it also checks the host name. */
export function connectionConfig(databaseUrl: string, options: ConnectionOptions) {
  const security = securityFor(databaseUrl, options);
  const ssl =
    security.tls === "off"
      ? false
      : security.tls === "verified"
        ? { ca: security.caCertificate, rejectUnauthorized: true }
        : { rejectUnauthorized: false };
  return { connectionString: security.url.toString(), ssl };
}

/**
 * The same rules for the Prisma CLI, which has its own engine and parameters. It
 * accepts `sslmode=verify-full` and then trusts any server: only `sslaccept=strict`
 * verifies. It reads the certificate from a file, which `saveCertificate` must create.
 */
export function cliDatabaseUrl(
  databaseUrl: string,
  options: ConnectionOptions,
  saveCertificate: (certificate: string) => string,
) {
  const security = securityFor(databaseUrl, options);
  const { searchParams } = security.url;
  searchParams.set("sslmode", security.tls === "off" ? "disable" : "require");
  if (security.tls === "verified") {
    searchParams.set("sslaccept", "strict");
    searchParams.set("sslcert", saveCertificate(security.caCertificate));
  }
  return security.url.toString();
}
