// The seed-mode boot guard reads process.env (not envSource) and must fire in the
// prod and worker entrypoints before any DB/Redis connection is attempted.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { SEED_MODE_ENV, SeedModeDisabledError } from "@cosmicdrift/kumiko-framework/event-store";
import { BOOT_ENV, bootProd, bootWorker } from "./boot-probe-fixture.ts";

const GUARDED_VARS = [SEED_MODE_ENV, "NODE_ENV"] as const;

describe("seed mode under NODE_ENV=production", () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const k of GUARDED_VARS) saved[k] = process.env[k];
    process.env[SEED_MODE_ENV] = "1";
    process.env["NODE_ENV"] = "production";
  });
  afterEach(() => {
    for (const k of GUARDED_VARS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  test.each([
    ["runProdApp", () => bootProd({}, BOOT_ENV)],
    ["runWorkerApp", () => bootWorker({}, BOOT_ENV)],
  ])("%s refuses to boot", async (_name, boot) => {
    await expect(boot()).rejects.toBeInstanceOf(SeedModeDisabledError);
  });
});
