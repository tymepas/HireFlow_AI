import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "prisma/config";
import { cliDatabaseUrl } from "./src/config/database-connection.js";

// Prisma 7 does not read .env files. Use the same root file as the API.
const envFile = fileURLToPath(new URL("../../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

function saveCertificate(certificate: string): string {
  const folder = mkdtempSync(join(tmpdir(), "hireflow-db-"));
  process.on("exit", () => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, "ca.pem");
  writeFileSync(file, certificate);
  return file;
}

// These never connect, so they work without a database or a certificate.
const isOffline = ["generate", "validate", "format"].includes(process.argv[2] ?? "");
const { DATABASE_URL, DATABASE_CA_CERT, NODE_ENV } = process.env;
const url =
  DATABASE_URL && !isOffline
    ? cliDatabaseUrl(
        DATABASE_URL,
        { caCertificate: DATABASE_CA_CERT, nodeEnv: NODE_ENV },
        saveCertificate,
      )
    : undefined;

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  ...(url ? { datasource: { url } } : {}),
});
