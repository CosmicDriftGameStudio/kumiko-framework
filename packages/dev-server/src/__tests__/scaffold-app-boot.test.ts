// File contents cannot show a missing sessionStore provider, only booting the generated
// bin/main.ts can. Each boot is a cold `bun bin/main.ts` that transpiles the framework, so every
// test boots once and stays inside its own time budget.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { type ScaffoldStarter, scaffoldApp } from "../scaffold-app.ts";
import { devServers, runProcess } from "./dev-server-stage.ts";

const { folder } = devServers(afterAll);

const BOOT_ENV = {
  KUMIKO_DRY_RUN_ENV: "boot",
  JWT_SECRET: "x".repeat(48),
  KUMIKO_SECRETS_MASTER_KEY_V1: Buffer.alloc(32, 7).toString("base64"),
  DATABASE_URL: "postgres://dummy:dummy@127.0.0.1:1/dummy",
  REDIS_URL: "redis://127.0.0.1:1",
};

async function generatedApp(name: string, starter: ScaffoldStarter): Promise<string> {
  const destination = join(folder({}, { inRepo: true }), name);
  await scaffoldApp({ name, destination, starter });
  return destination;
}

const bootApp = (cwd: string, env: Record<string, string | undefined>) =>
  runProcess(["bun", "bin/main.ts"], { cwd, env: { ...env, ...BOOT_ENV } });

test("the default app boots without KMS values in the environment", async () => {
  const app = await generatedApp("boot-fixture", "demo");
  // An empty KMS value is invalid, only absence means plaintext. The prefixes also drop the
  // *_CIPHERTEXT twins and versions, which would switch the boot to the active KMS.
  const kmsPrefixes = ["PLATFORM_KEK", "SUBJECT_KEYS_DATABASE_URL", "KUMIKO_BLIND_INDEX_KEY"];
  const hostEnv = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !kmsPrefixes.some((prefix) => name.startsWith(prefix)),
    ),
  );

  const { stdout, stderr, code } = await bootApp(app, {
    ...hostEnv,
    DEMO_ADMIN_PASSWORD: "dummy-admin-password",
  });

  expect(code, `stdout:\n${stdout}\nstderr:\n${stderr}`).toBe(0);
  expect(`${stdout}${stderr}`).not.toContain("BOOT ABORTED");
  expect(stdout).toContain("boot validation OK");
});

describe("the blank app boots without DEMO_ADMIN_PASSWORD", () => {
  let app = "";
  beforeAll(async () => {
    app = await generatedApp("blank-boot", "blank");
  });

  test.each([
    ["without the bootstrap email", {}],
    ["with the bootstrap email", { KUMIKO_BOOTSTRAP_ADMIN_EMAIL: "creator@example.com" }],
  ])("%s", async (_variant, bootstrapEnv) => {
    // No process.env here: DEMO_ADMIN_PASSWORD of the host would hide a missing value.
    const { PATH = "", HOME = "" } = process.env;
    const { stdout, stderr, code } = await bootApp(app, { PATH, HOME, ...bootstrapEnv });

    expect(code, `stdout:\n${stdout}\nstderr:\n${stderr}`).toBe(0);
    expect(stdout).toContain("boot validation OK");
    expect(`${stdout}${stderr}`).not.toContain("required, missing");
  });
});
