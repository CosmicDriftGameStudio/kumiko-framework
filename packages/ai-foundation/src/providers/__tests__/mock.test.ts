// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// Mock-Provider — its own test, both to lock the recording behavior
// (subsequent feature tests rely on it) and as a worked example for what a
// scripted feature test will look like.

import { describe, expect, test } from "bun:test";
import { createMockProvider, MockProviderHttpError } from "../mock.ts";
import { classifyProviderFailure } from "../provider-failure.ts";
import type { ChatRequest, ChatResponse } from "../types.ts";

const SAMPLE_REQUEST: ChatRequest = {
  cacheable: [{ role: "system", content: "you are a helpful assistant" }],
  messages: [{ role: "user", content: "create a ticket for the broken printer" }],
};

const SAMPLE_RESPONSE: ChatResponse = {
  text: "Here is the ticket:",
  toolCalls: [
    {
      name: "create_ticket",
      input: {
        tickets: [{ title: "Broken printer", priority: "high" }],
      },
    },
  ],
  usage: { inputTokens: 50, outputTokens: 30 },
  stopReason: "tool_use",
};

describe("createMockProvider — chat()", () => {
  test("returns the queued response and records the request", async () => {
    const provider = createMockProvider();
    provider.script(SAMPLE_RESPONSE);

    const response = await provider.chat(SAMPLE_REQUEST);

    expect(response).toEqual(SAMPLE_RESPONSE);
    expect(provider.requests).toHaveLength(1);
    expect(provider.requests[0]).toBe(SAMPLE_REQUEST);
  });

  test("scripted responses pop in FIFO order", async () => {
    const provider = createMockProvider();
    provider.script({ ...SAMPLE_RESPONSE, text: "first" });
    provider.script({ ...SAMPLE_RESPONSE, text: "second" });

    const r1 = await provider.chat(SAMPLE_REQUEST);
    const r2 = await provider.chat(SAMPLE_REQUEST);

    expect(r1.text).toBe("first");
    expect(r2.text).toBe("second");
  });

  test("falls back to the default response when nothing is queued", async () => {
    const provider = createMockProvider();
    const r = await provider.chat(SAMPLE_REQUEST);
    expect(r.text).toContain("mock response");
  });

  test("config.defaultResponse overrides the built-in fallback", async () => {
    const custom: ChatResponse = {
      text: "custom-fallback",
      toolCalls: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    };
    const provider = createMockProvider({ defaultResponse: custom });
    const r = await provider.chat(SAMPLE_REQUEST);
    expect(r.text).toBe("custom-fallback");
  });

  test("reset() clears both the queue and the recorded requests", async () => {
    const provider = createMockProvider();
    provider.script(SAMPLE_RESPONSE);
    await provider.chat(SAMPLE_REQUEST);
    expect(provider.requests).toHaveLength(1);

    provider.reset();
    expect(provider.requests).toHaveLength(0);

    // Queue cleared too — falls back to default now.
    const r = await provider.chat(SAMPLE_REQUEST);
    expect(r.text).toContain("mock response");
  });

  test("requests getter returns a clone — external mutation does not corrupt internal state", async () => {
    // Regression-guard: the getter used to return the live array, so a
    // caller that did `(provider.requests as ChatRequest[]).push(...)` —
    // or `.length = 0` via a non-readonly cast — could silently
    // corrupt the recording bookkeeping that other tests rely on.
    // Clone-on-read closes that hole.
    const provider = createMockProvider();
    provider.script(SAMPLE_RESPONSE);
    await provider.chat(SAMPLE_REQUEST);

    const snapshot = provider.requests as ChatRequest[];
    expect(snapshot).toHaveLength(1);

    // Mutate the snapshot — internal state must NOT change.
    snapshot.push(SAMPLE_REQUEST);
    snapshot.push(SAMPLE_REQUEST);
    expect(snapshot).toHaveLength(3);
    expect(provider.requests).toHaveLength(1);
  });
});

describe("createMockProvider — chatStream()", () => {
  test("emits text deltas in chunks, then a done event with the full response", async () => {
    const provider = createMockProvider();
    provider.script({ ...SAMPLE_RESPONSE, text: "x".repeat(100) });

    const stream = provider.chatStream?.(SAMPLE_REQUEST);
    if (!stream) throw new Error("expected chatStream");

    const events: string[] = [];
    let finalText = "";
    for await (const ev of stream) {
      events.push(ev.kind);
      if (ev.kind === "text") finalText += ev.text;
      if (ev.kind === "done") finalText = ev.response.text;
    }

    // 100 chars at 32-byte chunks → 4 text chunks (32+32+32+4) + 3 tool
    // events (start/delta/end) + 1 done = 8 events.
    expect(events).toContain("text");
    expect(events.at(-1)).toBe("done");
    expect(finalText).toBe("x".repeat(100));
  });

  test("emits tool-call lifecycle events when the response carries toolCalls", async () => {
    const provider = createMockProvider();
    provider.script(SAMPLE_RESPONSE);

    const stream = provider.chatStream?.(SAMPLE_REQUEST);
    if (!stream) throw new Error("expected chatStream");

    const kinds: string[] = [];
    for await (const ev of stream) kinds.push(ev.kind);

    // Sequence: text*, tool-call-start, tool-call-delta, tool-call-end, done.
    expect(kinds).toContain("tool-call-start");
    expect(kinds).toContain("tool-call-delta");
    expect(kinds).toContain("tool-call-end");
    expect(kinds.at(-1)).toBe("done");
  });

  test("records the streamed request the same way as chat()", async () => {
    const provider = createMockProvider();
    provider.script(SAMPLE_RESPONSE);

    const stream = provider.chatStream?.(SAMPLE_REQUEST);
    if (!stream) throw new Error("expected chatStream");
    for await (const _ of stream) {
      // Drain.
    }

    expect(provider.requests).toHaveLength(1);
    expect(provider.requests[0]).toBe(SAMPLE_REQUEST);
  });
});

describe("createMockProvider — scriptToolCall convenience helper", () => {
  test("queues a tool_use response with provider-generated id", async () => {
    const provider = createMockProvider();
    provider.scriptToolCall("update_ticket", { updates: [{ status: "open" }] });

    const response = await provider.chat(SAMPLE_REQUEST);
    expect(response.text).toBe("");
    expect(response.stopReason).toBe("tool_use");
    expect(response.toolCalls).toHaveLength(1);
    expect(response.toolCalls[0]?.name).toBe("update_ticket");
    expect(response.toolCalls[0]?.input).toEqual({ updates: [{ status: "open" }] });
    expect(response.toolCalls[0]?.id).toMatch(/^toolu_mock_\d+$/);
  });

  test("monotonic id sequence across multiple scriptToolCall() calls", async () => {
    const provider = createMockProvider();
    provider.scriptToolCall("first", {});
    provider.scriptToolCall("second", {});

    const r1 = await provider.chat(SAMPLE_REQUEST);
    const r2 = await provider.chat(SAMPLE_REQUEST);
    expect(r1.toolCalls[0]?.id).not.toBe(r2.toolCalls[0]?.id);
    expect(r1.toolCalls[0]?.id).toMatch(/^toolu_mock_1$/);
    expect(r2.toolCalls[0]?.id).toMatch(/^toolu_mock_2$/);
  });

  test("reset() also clears the tool-call-id sequence", async () => {
    const provider = createMockProvider();
    provider.scriptToolCall("first", {});
    await provider.chat(SAMPLE_REQUEST);
    provider.reset();
    provider.scriptToolCall("after-reset", {});

    const r = await provider.chat(SAMPLE_REQUEST);
    expect(r.toolCalls[0]?.id).toMatch(/^toolu_mock_1$/);
  });
});

describe("createMockProvider — scriptError convenience helper", () => {
  test("scriptError('refusal') yields stopReason=refusal with empty content", async () => {
    const provider = createMockProvider();
    provider.scriptError("refusal");

    const r = await provider.chat(SAMPLE_REQUEST);
    expect(r.text).toBe("");
    expect(r.toolCalls).toEqual([]);
    expect(r.stopReason).toBe("refusal");
  });

  test("scriptError('error') and scriptError('max_tokens') are passed through", async () => {
    const provider = createMockProvider();
    provider.scriptError("error");
    provider.scriptError("max_tokens");

    expect((await provider.chat(SAMPLE_REQUEST)).stopReason).toBe("error");
    expect((await provider.chat(SAMPLE_REQUEST)).stopReason).toBe("max_tokens");
  });
});

describe("createMockProvider — assertLastRequestCached helper", () => {
  test("finds text when cacheable[i].content is a string", async () => {
    const provider = createMockProvider();
    provider.script(SAMPLE_RESPONSE);
    await provider.chat({
      cacheable: [{ role: "system", content: "the handbook is here — section:user" }],
      messages: [{ role: "user", content: "go" }],
    });
    expect(() => provider.assertLastRequestCached("section:user")).not.toThrow();
  });

  test("finds text when cacheable[i].content is a ContentBlock array", async () => {
    const provider = createMockProvider();
    provider.script(SAMPLE_RESPONSE);
    await provider.chat({
      cacheable: [
        {
          role: "system",
          content: [
            { type: "text", text: "first block" },
            { type: "text", text: "second block with handbook-marker" },
          ],
        },
      ],
      messages: [{ role: "user", content: "go" }],
    });
    expect(() => provider.assertLastRequestCached("handbook-marker")).not.toThrow();
  });

  test("throws a clear message when the text is not in cacheable", async () => {
    const provider = createMockProvider();
    provider.script(SAMPLE_RESPONSE);
    await provider.chat({
      cacheable: [{ role: "system", content: "irrelevant prefix" }],
      messages: [{ role: "user", content: "go" }],
    });
    expect(() => provider.assertLastRequestCached("missing-snippet")).toThrow(
      /text not found in last request's cacheable block/,
    );
  });

  test("throws when no requests were recorded", () => {
    const provider = createMockProvider();
    expect(() => provider.assertLastRequestCached("anything")).toThrow(
      /no recorded requests — provider was never called/,
    );
  });
});

function plainRequest(content: ChatRequest["messages"][number]["content"]): ChatRequest {
  return { cacheable: [], messages: [{ role: "user", content }] };
}

function nextTick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

const TRIAGE_TOOL = {
  name: "triage_message",
  description: "Triage a message",
  inputSchema: { type: "object" },
};

const DEFAULT_TEXT = "default answer";

describe("createMockProvider — conditions, failures, hold", () => {
  const answer = (text: string): ChatResponse => ({
    text,
    toolCalls: [],
    usage: { inputTokens: 0, outputTokens: 0 },
    stopReason: "end_turn",
  });

  test("a conditioned answer goes to the request that offers the tool, the plain one to the other", async () => {
    const provider = createMockProvider();
    provider.script(answer("triage"), { when: { toolOffered: "triage_message" } });
    provider.script(answer("plain"));

    const withoutTools = await provider.chat(plainRequest("hi"));
    const withTool = await provider.chat({ ...plainRequest("hi"), tools: [TRIAGE_TOOL] });

    expect(withoutTools.text).toBe("plain");
    expect(withTool.text).toBe("triage");
  });

  test("requestIncludes finds text inside a tool_result block", async () => {
    const provider = createMockProvider({ defaultResponse: answer(DEFAULT_TEXT) });
    provider.script(answer("hit"), { when: { requestIncludes: "marker-42" } });

    const miss = await provider.chat(plainRequest("nothing here"));
    const hit = await provider.chat(
      plainRequest([{ type: "tool_result", toolUseId: "t1", content: "marker-42" }]),
    );

    expect(miss.text).toBe(DEFAULT_TEXT);
    expect(hit.text).toBe("hit");
  });

  test("scriptFailure throws an error classified as unavailable", async () => {
    const provider = createMockProvider();
    provider.scriptFailure(503);

    const caught = await provider.chat(plainRequest("hi")).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(MockProviderHttpError);
    expect(classifyProviderFailure(caught).failureClass).toBe("unavailable");
  });

  test("holdAnswers keeps the answer back until releaseAnswers", async () => {
    const provider = createMockProvider();
    provider.holdAnswers();
    let settled = false;
    const pending = provider.chat(plainRequest("hi")).then(() => {
      settled = true;
    });

    await nextTick();
    expect(settled).toBe(false);
    expect(provider.requests).toHaveLength(1);

    provider.releaseAnswers();
    await pending;
    expect(settled).toBe(true);
  });

  test("reset releases held answers and drops conditioned entries", async () => {
    const provider = createMockProvider({ defaultResponse: answer(DEFAULT_TEXT) });
    provider.holdAnswers();
    provider.script(answer("conditioned"), { when: { requestIncludes: "marker" } });
    const pending = provider.chat(plainRequest("hi"));
    await nextTick();

    provider.reset();

    expect((await pending).text).toBe(DEFAULT_TEXT);
    expect((await provider.chat(plainRequest("marker"))).text).toBe(DEFAULT_TEXT);
  });
});
