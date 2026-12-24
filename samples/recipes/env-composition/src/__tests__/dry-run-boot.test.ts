import { describe, expect, spyOn, test } from "bun:test";
import type { KumikoBootError } from "@cosmicdrift/kumiko-framework/env";
import { runProdApp } from "@cosmicdrift/kumiko-server-runtime";
import { composeAppEnv, createEnvCompositionFeatures } from "../env";

const completeValues = {
  DATABASE_URL: "postgres://app@127.0.0.1:1/app",
  REDIS_URL: "redis://127.0.0.1:1",
  JWT_SECRET: "j".repeat(32),
  KUMIKO_SECRETS_MASTER_KEY_V1: Buffer.alloc(32, 7).toString("base64"),
  DEMO_ADMIN_EMAIL: "admin@example.com",
  DEMO_SYSADMIN_EMAIL: "root@example.com",
  APP_PUBLIC_URL: "https://app.example.com",
};

// Same wiring as bin/server.ts, run in-process: exit codes and the leak checks need a real process
// (a logger can bypass the spies) and sit in dry-run-boot.integration.test.ts.
async function runBootDryRunInProcess(variables: Readonly<Record<string, string>>) {
  const features = createEnvCompositionFeatures();
  const stdoutLines: string[] = [];
  const reportedErrors: KumikoBootError[] = [];
  const capture = (...args: unknown[]) => {
    stdoutLines.push(args.map(String).join(" "));
  };
  const spies = [
    spyOn(console, "log").mockImplementation(capture),
    spyOn(console, "warn").mockImplementation(capture),
    spyOn(console, "error").mockImplementation(capture),
    spyOn(process.stdout, "write").mockImplementation((chunk) => {
      capture(String(chunk));
      return true;
    }),
    spyOn(process.stderr, "write").mockImplementation((chunk) => {
      capture(String(chunk));
      return true;
    }),
  ];
  try {
    await runProdApp({
      features: [...features],
      envSchema: composeAppEnv(features),
      allowPlaintextPii: "env-composition recipe has no PII fields",
      autoListen: false,
      migrations: false,
      bootErrorReporter: (err) => {
        reportedErrors.push(err);
      },
      envSource: { KUMIKO_DRY_RUN_ENV: "boot", ...variables },
    });
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
  const reportedText = reportedErrors.map((err) => err.format()).join("\n");
  return { stdout: stdoutLines.join("\n"), reportedErrors, reportedText };
}

describe("KUMIKO_DRY_RUN_ENV=boot", () => {
  test("an empty env with NODE_ENV=production lists the missing variables without a boot error", async () => {
    const { stdout, reportedErrors } = await runBootDryRunInProcess({ NODE_ENV: "production" });

    expect(reportedErrors).toEqual([]);
    expect(stdout).toContain("Feature wiring was NOT validated");
  });

  test("validates the wiring once every required variable is set", async () => {
    const { stdout, reportedErrors } = await runBootDryRunInProcess(completeValues);

    expect(reportedErrors).toEqual([]);
    expect(stdout).toContain("All variables present.");
    expect(stdout).toContain("boot validation OK");
  });

  test("rejects a keyring the master-key provider cannot use", async () => {
    await expect(
      runBootDryRunInProcess({
        ...completeValues,
        KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "2",
      }),
    ).rejects.toThrow("currentVersion=2 not present in keyring");
  });
});
