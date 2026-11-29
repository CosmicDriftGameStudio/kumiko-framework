// @runtime test
// Usage: bun run shorts [short-id ...]; no id records every short.
import { join } from "node:path";
import { downloadShortAssets, moveShortSubtitlesToTop } from "@cosmicdrift/kumiko-testing/video";
import { SHORT_LIST } from "./index.ts";

const ids = process.argv.slice(2);
const shortsDir = import.meta.dir;

await downloadShortAssets(
  shortsDir,
  SHORT_LIST.map((short) => short.id),
);

const proc = Bun.spawn(
  [
    "bunx",
    "--bun",
    "playwright",
    "test",
    "--config=e2e/shorts/playwright.config.ts",
    "e2e/shorts/shorts.record.ts",
  ],
  {
    cwd: join(shortsDir, "../.."),
    stdio: ["inherit", "inherit", "inherit"],
    env: { ...process.env, ...(ids.length > 0 && { VIDEO_ONLY: ids.join(",") }) },
  },
);
const exitCode = await proc.exited;
moveShortSubtitlesToTop(shortsDir);
process.exit(exitCode);
