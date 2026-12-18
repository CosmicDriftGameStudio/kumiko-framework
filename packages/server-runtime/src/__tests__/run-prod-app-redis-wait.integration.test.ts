import { describe, expect, test } from "bun:test";
import { composeEnvSchema } from "@cosmicdrift/kumiko-framework/env";
import { runProdApp } from "../run-prod-app.ts";
import { widgetFeature } from "./run-prod-app-probe-features.ts";

describe("runProdApp — Redis readiness at boot", () => {
  test("boot aborts with a Redis message when Redis never becomes ready", async () => {
    const envSource = {
      ...process.env,
      DATABASE_URL: process.env["TEST_DATABASE_URL"] ?? "",
      REDIS_URL: "redis://127.0.0.1:1",
      JWT_SECRET: "test-runprod-secret-32-chars-min!!",
      PORT: "0",
    };
    await expect(
      runProdApp({
        rowLevelSecurity: "off",
        features: [widgetFeature],
        envSchema: composeEnvSchema({ features: [] }),
        envSource,
        autoListen: false,
        migrations: false,
        redisReadyTimeoutMs: 50,
      }),
    ).rejects.toThrow(/Redis not ready within 50ms/);
  });
});
