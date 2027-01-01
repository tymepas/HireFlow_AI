// Proves that each app resolves the built @hireflow/shared package the way Node
// does in production, rather than through TypeScript or test-runner aliases.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

for (const app of ["api", "web"]) {
  const require = createRequire(new URL(`../apps/${app}/package.json`, import.meta.url));
  const load = (name) => import(pathToFileURL(require.resolve(name)).href);

  const shared = await load("@hireflow/shared");
  const fixtures = await load("@hireflow/shared/fixtures");

  shared.EvidenceLedgerSchema.parse(fixtures.ledgerFixture);
  assert.equal(shared.buildPath(shared.endpoints.getHealth), "/api/v1/health");
  console.log(`apps/${app}: @hireflow/shared resolves and validates its fixtures`);
}
