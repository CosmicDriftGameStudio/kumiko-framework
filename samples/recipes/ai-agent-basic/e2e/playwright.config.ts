// @runtime test
import { defineAppE2eConfig } from "@cosmicdrift/kumiko-testing/e2e";

export default defineAppE2eConfig({
  port: 4190,
  testDir: ".",
  // Fake mic/camera so the push-to-talk shot can hold a real recording headless.
  permissions: ["camera", "microphone"],
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
  // Creating a provider connection fetches its model listing; the fake net answers it offline.
  serverCommand: "cd .. && bun run --preload ./e2e/_helpers/fake-provider-net.ts e2e/server.ts",
  env: { FILE_STORAGE_PROVIDER: "inmemory" },
});
