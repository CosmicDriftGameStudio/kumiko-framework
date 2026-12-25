// @runtime test
import { defineAppE2eConfig } from "@cosmicdrift/kumiko-testing/e2e";

export default defineAppE2eConfig({
  port: 4192,
  testDir: ".",
  // Fake mic/camera so the voice and photo shots hold a real stream headless.
  permissions: ["camera", "microphone"],
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
  // Creating a provider connection fetches its model listing; the fake net answers it offline.
  serverCommand: "cd .. && bun run --preload ./e2e/_helpers/fake-provider-net.ts e2e/server.ts",
  env: { FILE_STORAGE_PROVIDER: "inmemory" },
  projects: [
    // A device project named like a matrix viewport captures its own emulated phone.
    {
      name: "mobile",
      testMatch: /screenshots\.spec\.ts$/,
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
  ],
});
