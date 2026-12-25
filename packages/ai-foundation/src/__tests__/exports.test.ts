// Top-level barrel test — proves `kumiko-ai-foundation` resolves to a
// real `src/index.ts` and re-exports the public surface every consumer
// will import. Catches the regression where package.json's `exports`
// field points at a non-existent file (silent until first consumer
// imports → "Cannot find module" at runtime).
//
// Foundation barrel is intentionally small: feature + factory + the
// LLMProvider-contract + the mock-provider for unit tests. Concrete provider implementations
// (createAnthropicProvider, createOpenAICompatProvider) live in
// `kumiko-ai-provider-anthropic` / `kumiko-ai-provider-openai-compat`
// and are NOT re-exported here — that's the whole point of the
// plugin-split.

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as foundation from "../index.ts";
import * as web from "../web.ts";

const packageRoot = join(import.meta.dir, "..", "..");
const manifest: {
  exports: Record<string, { types: string; default: string }>;
  publishConfig: { exports: Record<string, { types: string; default: string }> };
} = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8"));

// The workspace resolves `exports`; consumers get `publishConfig.exports`, so a
// typo or a moved file only shows after publish unless both sides are pinned.
describe("kumiko-ai-foundation package.json exports", () => {
  test.each(Object.entries(manifest.exports))(
    "subpath %s has a source file and a matching published entry",
    (subpath, source) => {
      const srcPath = source.default;
      expect(existsSync(join(packageRoot, srcPath))).toBe(true);
      const published = manifest.publishConfig.exports[subpath];
      const distBase = srcPath.replace(/^\.\/src\//, "./dist/").replace(/\.ts$/, "");
      expect(published).toEqual({ types: `${distBase}.d.ts`, default: `${distBase}.js` });
    },
  );

  test("publishConfig.exports has no subpath that exports lacks", () => {
    expect(Object.keys(manifest.publishConfig.exports).sort()).toEqual(
      Object.keys(manifest.exports).sort(),
    );
  });
});

describe("kumiko-ai-foundation top-level barrel", () => {
  test("re-exports the feature + provider-factory", () => {
    expect(foundation.aiFoundationFeature).toMatchObject({ name: "ai-foundation" });
    expect(typeof foundation.createLLMProviderForTenant).toBe("function");
  });

  test("re-exports the per-step resolution + provider-catalog surface", () => {
    expect(typeof foundation.resolveProviderForModelSettings).toBe("function");
    expect(typeof foundation.llmProviderCatalog).toBe("function");
    expect(typeof foundation.assertKnownModelSettings).toBe("function");
  });

  test("re-exports the platform-budget i18n keys the client maps errors with", () => {
    expect(foundation.AiFoundationI18nKeys.platformKeyNotInTier).toBe(
      "ai-foundation:errors.platform-key-not-in-tier",
    );
    expect(foundation.AiFoundationI18nKeys.platformKeyNotInTierLocked).toBe(
      "ai-foundation:errors.platform-key-not-in-tier-locked",
    );
  });

  test("re-exports the connection data-policy surface adapters and feature gates use", () => {
    expect(foundation.DEFAULT_EU_ZDR_ENDPOINTS).toEqual(["https://eu.openrouter.ai"]);
    expect(typeof foundation.isEuZdrEndpoint).toBe("function");
    expect(typeof foundation.refuseUnroutableEuZdrRequest).toBe("function");
    expect(foundation.providerRoutingSchema.safeParse({ zdr: true }).success).toBe(true);
  });

  test("re-exports the standard-model screen ids and connection error reasons from the barrel and the web slice", () => {
    for (const source of [foundation, web]) {
      expect(source.STANDARD_MODELS_SCREEN_ID).toBe("standard-models");
      expect(source.PLATFORM_STANDARD_MODELS_SCREEN_ID).toBe("platform-standard-models");
      expect(source.PLATFORM_STANDARD_MODELS_NAV_QN).toBe(
        "ai-foundation:nav:platform-standard-models",
      );
      expect(source.PLATFORM_STANDARD_MODELS_SCREEN_QN).toBe(
        "ai-foundation:screen:platform-standard-models",
      );
      expect(source.CONNECTION_ERROR_REASONS).toContain("euZdrEndpointNotAllowed");
    }
  });

  test("re-exports the mock-provider (test helper, no SDK dep)", () => {
    expect(typeof foundation.createMockProvider).toBe("function");
  });

  test("re-exports the transcribe-provider factory + mock (V2)", () => {
    expect(typeof foundation.createTranscribeProviderForTenant).toBe("function");
    expect(typeof foundation.createMockTranscribeProvider).toBe("function");
  });

  test("re-exports the speech-provider factory + mock", () => {
    expect(typeof foundation.createSpeechProviderForTenant).toBe("function");
    expect(typeof foundation.createMockSpeechProvider).toBe("function");
  });

  test("re-exports the data fence for untrusted prompt input", () => {
    expect(typeof foundation.fenceAsData).toBe("function");
  });

  test("does NOT re-export concrete provider implementations (they live in plugin packages)", () => {
    // These were previously re-exported — the plugin-split moves them
    // out of the foundation. Catch any accidental re-introduction.
    expect((foundation as Record<string, unknown>)["createAnthropicProvider"]).toBeUndefined();
    expect((foundation as Record<string, unknown>)["createOpenAICompatProvider"]).toBeUndefined();
  });

  test("a mock-provider built via the top-level barrel actually answers", async () => {
    // End-to-end smoke: the import chain works AND the chained call
    // produces the documented contract. If the barrel is broken at
    // any hop, this test fails with a different error than just
    // "missing function" — pinpoints whether it's the export or the
    // runtime.
    const provider = foundation.createMockProvider();
    provider.script({
      text: "ok",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    });
    const response = await provider.chat({
      cacheable: [],
      messages: [{ role: "user", content: "ping" }],
    });
    expect(response.text).toBe("ok");
  });
});
