// @runtime test
import { defineAppE2eConfig } from "@cosmicdrift/kumiko-testing/e2e";

// The AI settings screenshots run against a server whose provider network is faked.
export default defineAppE2eConfig({
  port: 4191,
  testDir: ".",
  testMatch: "ai-settings.screenshots.spec.ts",
  serverCommand: "cd .. && bun run --preload ./e2e/_helpers/fake-provider-net.ts e2e/server.ts",
  env: { FILE_STORAGE_PROVIDER: "inmemory" },
});
