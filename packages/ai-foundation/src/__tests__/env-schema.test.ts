import { describe, expect, it } from "bun:test";
import { type KumikoBootError, parseEnv } from "@cosmicdrift/kumiko-framework/env";
import { aiFoundationEnvSchema, aiFoundationFeature } from "../feature.ts";

describe("aiFoundationEnvSchema", () => {
  it("attaches the schema via r.envSchema() on aiFoundationFeature", () => {
    expect(aiFoundationFeature.envSchema).toBe(aiFoundationEnvSchema);
  });

  it("accepts a list of allowed private endpoints and an unset one", () => {
    expect(
      parseEnv(aiFoundationEnvSchema, {
        KUMIKO_AI_ALLOWED_PRIVATE_ENDPOINTS: "http://10.0.0.5:11434, https://llm.lan:8443",
      }).KUMIKO_AI_ALLOWED_PRIVATE_ENDPOINTS,
    ).toBe("http://10.0.0.5:11434, https://llm.lan:8443");
    expect(parseEnv(aiFoundationEnvSchema, {}).KUMIKO_AI_ALLOWED_PRIVATE_ENDPOINTS).toBeUndefined();
  });

  it("names the variable and the position of a bad entry, never the entry itself", () => {
    try {
      parseEnv(aiFoundationEnvSchema, {
        KUMIKO_AI_ALLOWED_PRIVATE_ENDPOINTS: "http://10.0.0.5:11434,http://admin:hunter2@10.0.0.6",
      });
      throw new Error("should have thrown");
    } catch (err) {
      const errors = (err as KumikoBootError).errors;
      const bad = errors.find((e) => e.name === "KUMIKO_AI_ALLOWED_PRIVATE_ENDPOINTS");
      expect(bad?.kind).toBe("invalid");
      expect(bad?.message).toContain("entry 2");
      expect(JSON.stringify(errors)).not.toContain("hunter2");
      expect((err as Error).message).not.toContain("hunter2");
    }
  });
});
