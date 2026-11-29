// @runtime test
// Feature shorts are recorded, not tested: TTS calls plus hundreds of frame screenshots take minutes
// per clip, and they need ffmpeg and OPENROUTER_API_KEY. Own port so a recording can run next to the
// normal e2e. Record with `bun run shorts [short-id ...]`.
import { defineAppE2eConfig } from "@cosmicdrift/kumiko-testing/e2e";
import type { PlaywrightTestConfig } from "@playwright/test";
import { E2E_PORTS } from "../../../../e2e/e2e-ports";

const SHORTS_PORT = E2E_PORTS["framework/use-all-bundled-shorts"];
const RECORDING_TIMEOUT_MS = 15 * 60_000;

const config = defineAppE2eConfig({
  serverCommand: "cd ../.. && bun run e2e/shorts/server.ts",
  port: SHORTS_PORT,
  testDir: ".",
  // Not *.spec.ts: the sample's regular e2e run must never pick the recording up.
  testMatch: "shorts.record.ts",
});

// One recording at a time: parallel browsers would drop frames.
const recordingConfig: PlaywrightTestConfig = {
  ...config,
  workers: 1,
  timeout: RECORDING_TIMEOUT_MS,
};

export default recordingConfig;
