import type { NextConfig } from "next";
import { assertNoSecretsInPublicEnv } from "./src/lib/public-env";

assertNoSecretsInPublicEnv(process.env);

const nextConfig: NextConfig = {
  poweredByHeader: false,
};

export default nextConfig;
