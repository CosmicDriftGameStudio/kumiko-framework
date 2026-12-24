import { describe, expect, test } from "bun:test";
import { composeEnvSchema, KumikoBootError, parseEnv } from "@cosmicdrift/kumiko-framework/env";
import * as z from "zod";
import { type FrameworkCoreEnv, frameworkCoreEnvSchema } from "../env-schema.ts";

const MINIMAL = {
  DATABASE_URL: "postgres://localhost:5432/db",
  REDIS_URL: "redis://localhost:6379",
};

function bootErrorOf(run: () => void): KumikoBootError {
  try {
    run();
  } catch (error) {
    if (error instanceof KumikoBootError) return error;
    throw error;
  }
  throw new Error("expected a KumikoBootError, nothing was thrown");
}

describe("frameworkCoreEnvSchema", () => {
  test("accepts the two required values, fills PORT and leaves the rest undefined", () => {
    const env = parseEnv(frameworkCoreEnvSchema, MINIMAL);
    expect(env).toMatchObject({ ...MINIMAL, PORT: "3000" });
    expect(env.KUMIKO_INSTANCE_ID).toBeUndefined();
    expect(env.KUMIKO_SKIP_ES_OPS).toBeUndefined();
  });

  test("names every missing required value at once, but not PORT", () => {
    const { errors } = bootErrorOf(() => parseEnv(frameworkCoreEnvSchema, {}));
    const names = errors.map((error) => error.name);
    expect(names).toEqual(expect.arrayContaining(["DATABASE_URL", "REDIS_URL"]));
    expect(names).not.toContain("PORT");
  });

  test.each([
    ["DATABASE_URL", "https://example.com/db"],
    ["REDIS_URL", "https://example.com/cache"],
    ["PORT", "not-a-port"],
  ])("rejects %s=%s as invalid", (name, value) => {
    const env = { ...MINIMAL, [name]: value };
    const { errors } = bootErrorOf(() => parseEnv(frameworkCoreEnvSchema, env));
    expect(errors.find((error) => error.name === name)?.kind).toBe("invalid");
  });

  test.each([
    ["DATABASE_URL", "postgres://localhost:5432/db"],
    ["DATABASE_URL", "postgresql://localhost:5432/db"],
    ["REDIS_URL", "redis://localhost:6379"],
    ["REDIS_URL", "rediss://localhost:6379"],
    // The runtime only checks for "1" and ignores every other value.
    ["KUMIKO_SKIP_ES_OPS", "true"],
  ])("accepts %s=%s", (name, value) => {
    const env = parseEnv(frameworkCoreEnvSchema, { ...MINIMAL, [name]: value });
    expect(env).toHaveProperty(name, value);
  });

  test("an app-wide schema names the source of every value", () => {
    const { schema, sources } = composeEnvSchema({
      core: frameworkCoreEnvSchema,
      features: [],
      extend: z.object({ STUDIO_ADMIN_EMAIL: z.email() }),
    });
    expect(sources).toMatchObject({
      DATABASE_URL: "framework-core",
      PORT: "framework-core",
      STUDIO_ADMIN_EMAIL: "app",
    });
    const report = bootErrorOf(() => parseEnv(schema, {}, { sources })).format();
    expect(report).toContain("✗ DATABASE_URL (framework-core, required, missing)");
    expect(report).toContain("✗ REDIS_URL (framework-core, required, missing)");
    expect(report).toContain("✗ STUDIO_ADMIN_EMAIL (app, required, missing)");
  });

  // Fails in the typecheck when the inferred type changes.
  test("FrameworkCoreEnv has these fields", () => {
    const env: FrameworkCoreEnv = {
      PORT: "3000",
      DATABASE_URL: "postgres://localhost/x",
      REDIS_URL: "redis://localhost",
      KUMIKO_INSTANCE_ID: "pod-7",
      KUMIKO_SKIP_ES_OPS: "1",
    };
    expect(env.PORT).toBe("3000");
  });
});
