// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { describe, expect, test } from "bun:test";
import { createMockProvider } from "../mock.ts";
import {
  type AiCallSpendMeter,
  withAiCallSpendMeter,
  withScopedSpendMetering,
} from "../nested-spend-meter.ts";
import type { ChatRequest, ChatResponse, ChatStreamDelta, TokenUsage } from "../types.ts";

const REQUEST: ChatRequest = { cacheable: [], messages: [{ role: "user", content: "hi" }] };
const USAGE: TokenUsage = { inputTokens: 40, outputTokens: 10 };
const RESPONSE: ChatResponse = {
  text: "ok",
  toolCalls: [],
  usage: USAGE,
  stopReason: "end_turn",
};

function recordingMeter(options: { readonly refuse?: Error } = {}) {
  const events: string[] = [];
  const booked: TokenUsage[] = [];
  const meter: AiCallSpendMeter = {
    admit: async () => {
      events.push("admit");
      if (options.refuse) throw options.refuse;
      return {
        book: async (usage) => {
          events.push("book");
          booked.push(usage);
        },
        release: async () => {
          events.push("release");
        },
      };
    },
  };
  return { meter, events, booked };
}

function scriptedInner() {
  const inner = createMockProvider();
  inner.script(RESPONSE);
  return inner;
}

describe("withScopedSpendMetering", () => {
  test("outside a scope nothing is admitted or booked and the response passes through", async () => {
    const inner = scriptedInner();
    const response = await withScopedSpendMetering(inner).chat(REQUEST);
    expect(response).toEqual(RESPONSE);
    expect(inner.requests).toHaveLength(1);
  });

  test("inside a scope the call is admitted before the provider and its usage booked once", async () => {
    const inner = scriptedInner();
    const { meter, events, booked } = recordingMeter();
    const provider = withScopedSpendMetering(inner);

    const response = await withAiCallSpendMeter(meter, () => provider.chat(REQUEST));

    expect(response).toEqual(RESPONSE);
    expect(events).toEqual(["admit", "book"]);
    expect(booked).toEqual([USAGE]);
  });

  test("a hold ceiling reaches the provider and keeps a narrower ceiling of the request", async () => {
    const inner = createMockProvider();
    inner.script(RESPONSE);
    inner.script(RESPONSE);
    const meter: AiCallSpendMeter = {
      admit: async () => ({ maxTokensCeiling: 500, book: async () => {}, release: async () => {} }),
    };
    const provider = withScopedSpendMetering(inner);

    await withAiCallSpendMeter(meter, async () => {
      await provider.chat(REQUEST);
      await provider.chat({ ...REQUEST, maxTokensCeiling: 200 });
    });

    expect(inner.requests.map((request) => request.maxTokensCeiling)).toEqual([500, 200]);
  });

  test("a refusing admit reaches the caller and the provider is never called", async () => {
    const inner = scriptedInner();
    const { meter, booked } = recordingMeter({ refuse: new Error("cap exceeded") });
    const provider = withScopedSpendMetering(inner);

    await expect(withAiCallSpendMeter(meter, () => provider.chat(REQUEST))).rejects.toThrow(
      "cap exceeded",
    );
    expect(inner.requests).toHaveLength(0);
    expect(booked).toHaveLength(0);
  });

  test("a stream books the usage of its done delta once and passes every delta on", async () => {
    const inner = scriptedInner();
    const { meter, booked } = recordingMeter();
    const provider = withScopedSpendMetering(inner);

    const deltas = await withAiCallSpendMeter(meter, async () => {
      const seen: ChatStreamDelta[] = [];
      const stream = provider.chatStream?.(REQUEST);
      if (stream === undefined) throw new Error("provider has no chatStream");
      for await (const delta of stream) seen.push(delta);
      return seen;
    });

    const done = deltas.find((delta) => delta.kind === "done");
    expect(done).toBeDefined();
    expect(deltas.some((delta) => delta.kind === "text")).toBe(true);
    expect(booked).toEqual([USAGE]);
  });

  test("parallel scopes book only on their own meter", async () => {
    const first = recordingMeter();
    const second = recordingMeter();
    const inner = createMockProvider();
    inner.script(RESPONSE);
    inner.script(RESPONSE);
    const provider = withScopedSpendMetering(inner);
    const callAfterTick = async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      return provider.chat(REQUEST);
    };

    await Promise.all([
      withAiCallSpendMeter(first.meter, callAfterTick),
      withAiCallSpendMeter(second.meter, callAfterTick),
    ]);

    expect(first.booked).toEqual([USAGE]);
    expect(second.booked).toEqual([USAGE]);
  });

  test("a call after the scope ended is not metered", async () => {
    const inner = createMockProvider();
    inner.script(RESPONSE);
    inner.script(RESPONSE);
    const { meter, events } = recordingMeter();
    const provider = withScopedSpendMetering(inner);

    await withAiCallSpendMeter(meter, () => provider.chat(REQUEST));
    await provider.chat(REQUEST);

    expect(events).toEqual(["admit", "book"]);
  });
});
