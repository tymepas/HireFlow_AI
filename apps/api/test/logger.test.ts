import { expect, it } from "vitest";
import { createLogger } from "../src/config/logger.js";

it("redacts credentials and candidate fields", () => {
  let output = "";
  const logger = createLogger({ NODE_ENV: "test" }, { write: (line) => void (output += line) });
  logger.info({
    requestId: "visible",
    apiKey: "hidden-1",
    candidate: { email: "hidden-2", displayName: "hidden-3" },
    req: { headers: { authorization: "hidden-4" } },
  });
  expect(output).toContain("visible");
  expect(output).not.toContain("hidden");
});
