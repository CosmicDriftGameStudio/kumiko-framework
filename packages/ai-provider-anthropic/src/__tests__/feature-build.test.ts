// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// build()-path tests for the anthropic llmProvider-plugin. build reads
// nothing from the context and takes the resolved route — minimal real objects suffice (NOT a
// dispatcher fake; build isn't a handler). Mirrors the pattern
// of the other adapter tests.

import { describe, expect, test } from "bun:test";
import type { LLMProviderPlugin, ProviderRoute } from "@cosmicdrift/kumiko-ai-foundation";
import { aiProviderAnthropicFeature } from "../feature.ts";

type BuildCtx = Parameters<LLMProviderPlugin["build"]>[0];

function isLLMProviderPlugin(value: unknown): value is LLMProviderPlugin {
  return (
    typeof value === "object" &&
    value !== null &&
    "build" in value &&
    typeof value.build === "function"
  );
}

function plugin(): LLMProviderPlugin {
  const usage = aiProviderAnthropicFeature.extensionUsages.find(
    (u) => u.extensionName === "llmProvider" && u.entityName === "anthropic",
  );
  if (!usage || !isLLMProviderPlugin(usage.options)) {
    throw new Error("anthropic llmProvider plugin not registered with a build()");
  }
  return usage.options;
}

const TENANT_ROUTE: ProviderRoute = {
  apiKey: "sk-ant-test-key",
  endpoint: undefined,
  source: "tenant",
};

const ctx = {} as unknown as BuildCtx; // @cast-boundary the adapter does not read the context
const SCOPE = { tenantId: "t1", connectionId: "c1", catalog: undefined };
const OVERRIDES = { model: "claude-sonnet-4-6", connectionId: "c1" };

describe("ai-provider-anthropic — plugin.build()", () => {
  test("builds the anthropic LLMProvider from the route", async () => {
    // happy-dom (test preload) defines window; the Anthropic SDK then
    // refuses to construct (browser-credential guard). Hide it briefly.
    const hiddenWindow: unknown = Reflect.get(globalThis, "window");
    Reflect.deleteProperty(globalThis, "window");
    try {
      const provider = await plugin().build(ctx, "tenant-1", OVERRIDES, TENANT_ROUTE);
      expect(provider.id).toBe("anthropic");
      expect(typeof provider.chat).toBe("function");
    } finally {
      Reflect.set(globalThis, "window", hiddenWindow);
    }
  });

  test("builds the model named in the overrides", async () => {
    const hiddenWindow: unknown = Reflect.get(globalThis, "window");
    const originalFetch = globalThis.fetch;
    let sentModel: unknown;
    Reflect.deleteProperty(globalThis, "window");
    globalThis.fetch = (async (_input, init) => {
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      sentModel =
        body !== null && typeof body === "object" ? Reflect.get(body, "model") : undefined;
      return Response.json({
        id: "msg-test",
        type: "message",
        role: "assistant",
        model: "claude-opus-4-7",
        content: [{ type: "text", text: "ok" }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      });
    }) as typeof fetch;
    try {
      const provider = await plugin().build(
        ctx,
        "t1",
        { ...OVERRIDES, model: "claude-opus-4-7" },
        TENANT_ROUTE,
      );
      await provider.chat({ cacheable: [], messages: [{ role: "user", content: "hi" }] });
      expect(sentModel).toBe("claude-opus-4-7");
    } finally {
      globalThis.fetch = originalFetch;
      Reflect.set(globalThis, "window", hiddenWindow);
    }
  });

  test("capabilitiesFor knows listed models and returns undefined for the rest", async () => {
    expect((await plugin().capabilitiesFor(ctx, SCOPE, "claude-sonnet-4-6"))?.efforts).toContain(
      "high",
    );
    expect(await plugin().capabilitiesFor(ctx, SCOPE, "claude-unlisted-9")).toBeUndefined();
    expect(await plugin().modelsFor(ctx, SCOPE)).toContain("claude-sonnet-4-6");
    expect(plugin().defaultModel).toBe("claude-sonnet-4-6");
  });

  test("sends the route's key with the request", async () => {
    const hiddenWindow: unknown = Reflect.get(globalThis, "window");
    const originalFetch = globalThis.fetch;
    const sentApiKeys: (string | null)[] = [];
    Reflect.deleteProperty(globalThis, "window");
    globalThis.fetch = (async (_input, init) => {
      const headers = init?.headers;
      sentApiKeys.push(headers instanceof Headers ? headers.get("x-api-key") : null);
      return Response.json({
        id: "msg-test",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-4-6",
        content: [{ type: "text", text: "ok" }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      });
    }) as typeof fetch;
    try {
      const provider = await plugin().build(ctx, "t1", OVERRIDES, TENANT_ROUTE);
      await provider.chat({ cacheable: [], messages: [{ role: "user", content: "hi" }] });
      expect(sentApiKeys).toEqual(["sk-ant-test-key"]);
    } finally {
      globalThis.fetch = originalFetch;
      Reflect.set(globalThis, "window", hiddenWindow);
    }
  });
});
