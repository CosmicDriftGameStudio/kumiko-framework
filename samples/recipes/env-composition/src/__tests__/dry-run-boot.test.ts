import { describe, expect, spyOn, test } from "bun:test";
import { join } from "node:path";
import type { KumikoBootError } from "@cosmicdrift/kumiko-framework/env";
import { runProdApp } from "@cosmicdrift/kumiko-server-runtime";
import { composeAppEnv, createEnvCompositionFeatures } from "../env";

const serverEntry = join(import.meta.dir, "..", "..", "bin", "server.ts");

const completeValues = {
  DATABASE_URL: "postgres://app@127.0.0.1:1/app",
  REDIS_URL: "redis://127.0.0.1:1",
  JWT_SECRET: "j".repeat(32),
  KUMIKO_SECRETS_MASTER_KEY_V1: Buffer.alloc(32, 7).toString("base64"),
  DEMO_ADMIN_EMAIL: "admin@example.com",
  DEMO_SYSADMIN_EMAIL: "root@example.com",
  APP_PUBLIC_URL: "https://app.example.com",
};

// The child gets only these variables, never the test runner's env, so a
// DATABASE_URL on the CI host cannot leak into the "empty env" case.
async function runBootDryRun(variables: Readonly<Record<string, string>>) {
  const child = Bun.spawn([process.execPath, "--no-env-file", serverEntry], {
    env: { PATH: process.env["PATH"] ?? "", KUMIKO_DRY_RUN_ENV: "boot", ...variables },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode };
}

// Same wiring as bin/server.ts, run in-process: exit codes and the leak checks need a real process
// (a logger can bypass the spies), the rest of the contract needs no further `bun` start.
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

function requiredVariableNames(): readonly string[] {
  const { schema } = composeAppEnv();
  return Object.entries(schema.shape)
    .filter(([, field]) => !field.safeParse(undefined).success)
    .map(([name]) => name);
}

describe("KUMIKO_DRY_RUN_ENV=boot", () => {
  test("real subprocess: exits 0 on an empty env and lists every required variable as missing", async () => {
    const { stdout, exitCode } = await runBootDryRun({});

    expect(exitCode).toBe(0);
    const required = requiredVariableNames();
    expect(required).toContain("DATABASE_URL");
    for (const name of [...required, "JWT_SECRET"]) {
      expect(stdout).toMatch(new RegExp(`^\\s+${name}\\s+\\S+\\s+required\\s+missing$`, "m"));
    }
    expect(stdout).toContain("Feature wiring was NOT validated");
  });

  test("real subprocess: exits 1 on an invalid value and never prints it", async () => {
    const endpoint = "http://s3.leak-check.example.com";
    const { stdout, stderr, exitCode } = await runBootDryRun({
      NODE_ENV: "production",
      S3_ENDPOINT: endpoint,
    });

    expect(exitCode).toBe(1);
    expect(stdout).toMatch(/S3_ENDPOINT\s+file-provider-s3-env\s+optional\s+invalid/);
    expect(`${stdout}${stderr}`).not.toContain("leak-check");
  });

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

  test("real subprocess: prints no value even when every variable is invalid", async () => {
    const { schema } = composeAppEnv();
    const leaking = Object.fromEntries(
      Object.keys(schema.shape).map((name) => [name, `LEAK_${name}`]),
    );
    const { stdout, stderr, exitCode } = await runBootDryRun(leaking);

    expect(exitCode).toBe(1);
    expect(stdout).toMatch(/S3_ENDPOINT\s+file-provider-s3-env\s+optional\s+invalid/);
    expect(`${stdout}${stderr}`).not.toContain("LEAK_");
  });
});
