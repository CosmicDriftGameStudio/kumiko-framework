// A default app never configures billing, so booting it must not load the Stripe SDK, the Mollie
// client or the payment provider runtimes. They cost hundreds of files per cold start.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const ENTRIES = {
  "server-runtime index": join(import.meta.dir, "..", "index.ts"),
  "dev-server compose-security-stack": join(
    import.meta.dir,
    "..",
    "..",
    "..",
    "dev-server",
    "src",
    "compose-security-stack.ts",
  ),
};

const HEAVY_MODULE_MARKERS = [
  "/node_modules/stripe/",
  "/mollie-api-typescript/",
  "/boot-options/billing-option.ts",
  "/subscription-stripe/feature.ts",
  "/subscription-stripe/runtime.ts",
  "/subscription-stripe/plugin-methods.ts",
  "/subscription-stripe/verify-webhook.ts",
  "/subscription-mollie/",
  "/subscription-paddle/feature.ts",
  "/subscription-paddle/runtime.ts",
  "/subscription-paddle/client.ts",
  "/subscription-paddle/verify-webhook.ts",
  "/billing-foundation/feature.ts",
  "/billing-foundation/index.ts",
];

function loadedModules(entry: string): string[] {
  const script = `
    await import(${JSON.stringify(entry)});
    console.log(JSON.stringify(Object.keys(require.cache)));
  `;
  const proc = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe" });
  // The message carries stderr: a moved entry file or a load error then names itself.
  expect({ exitCode: proc.exitCode, stderr: proc.stderr.toString() }).toEqual({
    exitCode: 0,
    stderr: expect.any(String),
  });
  const parsed: unknown = JSON.parse(proc.stdout.toString());
  return Array.isArray(parsed) ? parsed.map(String) : [];
}

describe("boot module graph", () => {
  test.each(Object.entries(ENTRIES))("%s loads no payment provider modules", (_name, entry) => {
    const modules = loadedModules(entry);
    expect(modules.length).toBeGreaterThan(0);
    for (const marker of HEAVY_MODULE_MARKERS) {
      expect(modules.filter((path) => path.includes(marker))).toEqual([]);
    }
  });
});
