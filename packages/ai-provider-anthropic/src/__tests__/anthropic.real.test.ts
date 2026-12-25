// Anthropic-provider real-provider test.
//
// Tests the full SDK roundtrip through `createAnthropicProvider().chat()`
// → `Anthropic.messages.create()` → real Anthropic API → response. The unit
// tests in `anthropic.test.ts` only cover the pure helpers (buildParams/
// mapResponse/mapStopReason) — if the SDK changes its `MessageCreateParams`
// shape, our code would break silently. This test catches that.
//
// Gated via `requireRealProviders()`: needs `KUMIKO_REAL_PROVIDERS=1`, never
// runs in CI, an API key alone is not enough. Both tests use the provider
// default model (`claude-sonnet-4-6`, no `model:` set) with `max_tokens: 1024`
// — Sonnet 4.6 now gets adaptive thinking too, and thinking-tokens count
// against max_tokens, so a small cap like the old 80 could truncate before
// any answer text is emitted. We only verify the SDK pipeline (request
// build → send → response parse), not model quality.
//
// Run: bun run test:real -- packages/ai-provider-anthropic

import { describe, expect, test } from "bun:test";
import { requireRealProviders } from "@cosmicdrift/kumiko-testing/helpers";
import { createAnthropicProvider } from "../anthropic.ts";

requireRealProviders();

const apiKey = process.env["ANTHROPIC_API_KEY"];

function makeRealProvider(key: string) {
  return createAnthropicProvider({ apiKey: key });
}

describe("Anthropic provider — real SDK integration", () => {
  test("createAnthropicProvider().chat() roundtripped against real API", async () => {
    if (!apiKey) throw new Error("KUMIKO_REAL_PROVIDERS=1 requires ANTHROPIC_API_KEY to be set");

    const provider = makeRealProvider(apiKey);

    const response = await provider.chat({
      cacheable: [
        {
          role: "system",
          content: "You answer with exactly one word. No punctuation.",
        },
      ],
      messages: [
        {
          role: "user",
          content: "What color is the sky on a clear day? Reply with one word.",
        },
      ],
    });

    // Shape checks, not exact string, because LLM output is drift-able.
    expect(response.text.length).toBeGreaterThan(0);
    expect(response.text.length).toBeLessThan(50); // 1-word reply + maybe punctuation
    expect(response.toolCalls).toEqual([]);
    expect(response.stopReason).toMatch(/^(end_turn|max_tokens)$/);
    expect(response.usage.inputTokens).toBeGreaterThan(0);
    expect(response.usage.outputTokens).toBeGreaterThan(0);
  });

  test("streaming roundtrip emits text-deltas + done event", async () => {
    if (!apiKey) throw new Error("KUMIKO_REAL_PROVIDERS=1 requires ANTHROPIC_API_KEY to be set");

    const provider = makeRealProvider(apiKey);

    const stream = provider.chatStream?.({
      cacheable: [{ role: "system", content: "Reply in one sentence." }],
      messages: [{ role: "user", content: "Say hi." }],
    });
    if (!stream) throw new Error("expected streaming capability");

    const events: string[] = [];
    let finalText = "";
    for await (const ev of stream) {
      events.push(ev.kind);
      if (ev.kind === "done") finalText = ev.response.text;
    }

    expect(events).toContain("text");
    expect(events.at(-1)).toBe("done");
    expect(finalText.length).toBeGreaterThan(0);
  });
});
