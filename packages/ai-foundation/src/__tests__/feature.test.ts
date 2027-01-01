// feature.ts contract tests — pin the public surface of the
// Plugin-API-shaped ai-foundation. Provider-specific configs/secrets
// are tested in their own provider-feature
// (ai-provider-anthropic/__tests__, ai-provider-openai-compat/__tests__).
//
// Mirrors mail-foundation + file-foundation —
// the foundation declares an extension-point + a single selector
// config-key, nothing provider-concrete.

import { describe, expect, test } from "bun:test";
import { aiFoundationFeature } from "../feature.ts";

describe("aiFoundationFeature — shape", () => {
  test("has the expected name", () => {
    expect(aiFoundationFeature.name).toBe("ai-foundation");
  });

  test("declares config as a hard requirement (provider-selector lives there)", () => {
    expect(aiFoundationFeature.requires).toContain("config");
  });
});

describe("aiFoundationFeature — model catalog refresh jobs", () => {
  test("run in the maintenance window, the platform job also on boot", () => {
    const { jobs } = aiFoundationFeature;
    expect(jobs["refresh-model-catalogs"]?.trigger).toEqual({ maintenance: true });
    expect(jobs["refresh-platform-model-catalogs"]?.trigger).toEqual({ maintenance: true });
    expect(jobs["refresh-platform-model-catalogs"]?.runOnBoot).toBe(true);
  });
});

describe("aiFoundationFeature.exports — typed handles", () => {
  test("exposes the standard-model keys, no per-provider config", () => {
    const keys = aiFoundationFeature.exports.configKeys as Record<string, unknown>;
    for (const name of [
      "textConnection",
      "imageConnection",
      "transcriptionConnection",
      "speechConnection",
    ]) {
      expect(keys[name]).toMatchObject({ type: "text" });
    }
    for (const name of ["provider", "model", "endpoint", "apiKey"]) {
      expect(keys[name]).toBeUndefined();
    }
  });
});

describe("aiFoundationFeature — registers extension-point", () => {
  test("declares the 'llmProvider' extension-point that providers register against", () => {
    // No toMatchObject with expect.any: Bun writes the matcher into the shared feature object.
    expect(aiFoundationFeature.registrarExtensions["llmProvider"]?.onRegister).toBeFunction();
  });
});

describe("aiFoundationFeature configKeys — no auto-generated hub pages", () => {
  test("no ai-foundation key carries a mask: the screens are hand-built", () => {
    for (const key of Object.values(aiFoundationFeature.configKeys)) {
      expect(key.mask).toBeUndefined();
    }
  });
});

describe("aiFoundationFeature — ai-calls live signal", () => {
  test("the ai-calls query names the projection that fills the table it reads", () => {
    const source = aiFoundationFeature.queryHandlers["ai-calls"]?.liveSources?.[0];
    expect(source).toBe("ai-foundation:projection:ai-calls");
    const projectionName = source?.split(":projection:")[1] ?? "";
    expect(Object.keys(aiFoundationFeature.multiStreamProjections)).toContain(projectionName);
  });
});
