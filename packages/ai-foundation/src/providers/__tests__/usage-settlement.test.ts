import { describe, expect, test } from "bun:test";
import type { ChatRequest, ChatResponse } from "../types.ts";
import {
  createUsageTracker,
  estimateInputTokens,
  isUsageBearingError,
} from "../usage-settlement.ts";

const request: ChatRequest = { cacheable: [], messages: [{ role: "user", content: "hi" }] };
// {"cacheable":[],"messages":[{"role":"user","content":"hi"}]} = 60 chars
const REQUEST_ESTIMATE = 15;

const response: ChatResponse = {
  text: "ok",
  toolCalls: [],
  usage: { inputTokens: 7, outputTokens: 3 },
  stopReason: "end_turn",
};

describe("isUsageBearingError", () => {
  test("accepts an Error carrying finite token counts", () => {
    const error = Object.assign(new Error("x"), { usage: { inputTokens: 1, outputTokens: 2 } });
    expect(isUsageBearingError(error)).toBe(true);
  });

  test.each([
    ["a plain error", new Error("x")],
    ["a non-error", { usage: { inputTokens: 1, outputTokens: 2 } }],
    [
      "non-numeric counts",
      Object.assign(new Error("x"), { usage: { inputTokens: "1", outputTokens: 2 } }),
    ],
    [
      "non-finite counts",
      Object.assign(new Error("x"), { usage: { inputTokens: Number.NaN, outputTokens: 2 } }),
    ],
  ])("rejects %s", (_name, value) => {
    expect(isUsageBearingError(value)).toBe(false);
  });
});

describe("createUsageTracker", () => {
  test("streamed non-ASCII output is estimated at one token per character, like the input", () => {
    const tracker = createUsageTracker(request);
    tracker.observe({ kind: "text", text: "あ".repeat(40) });
    tracker.observe({ kind: "text", text: "x".repeat(40) });
    expect(tracker.settle({ kind: "aborted" })?.usage.outputTokens).toBe(50);
  });

  test("an aborted stream keeps the reasoning tokens the provider reported", () => {
    const tracker = createUsageTracker(request);
    tracker.observe({
      kind: "usage",
      usage: { inputTokens: 100, outputTokens: 20, reasoningTokens: 15 },
    });
    expect(tracker.settle({ kind: "aborted" })?.usage.reasoningTokens).toBe(15);
  });

  test("hides usage deltas from the consumer and forwards everything else", () => {
    const tracker = createUsageTracker(request);
    expect(tracker.observe({ kind: "usage", usage: { inputTokens: 1, outputTokens: 1 } })).toBe(
      false,
    );
    expect(tracker.observe({ kind: "text", text: "a" })).toBe(true);
    expect(tracker.observe({ kind: "tool-call-end" })).toBe(true);
  });

  test("done settles to the response usage, exact", () => {
    const tracker = createUsageTracker(request);
    expect(tracker.settle({ kind: "done", response })).toEqual({
      usage: response.usage,
      estimated: false,
    });
  });

  test("an error carrying usage settles to it, exact, even without any delta", () => {
    const error = Object.assign(new Error("x"), { usage: { inputTokens: 4, outputTokens: 5 } });
    expect(createUsageTracker(request).settle({ kind: "error", error })).toEqual({
      usage: { inputTokens: 4, outputTokens: 5 },
      estimated: false,
    });
  });

  test("failing before the request left settles to nothing", () => {
    const tracker = createUsageTracker(request);
    expect(tracker.settle({ kind: "error", error: new Error("refused") })).toBeUndefined();
  });

  test.each([
    ["a consumer that leaves before the first byte", { kind: "aborted" } as const],
    [
      "a deadline",
      {
        kind: "error",
        error: Object.assign(new Error("deadline"), { name: "TimeoutError" }),
      } as const,
    ],
    [
      "an abort wrapped in another error",
      {
        kind: "error",
        error: new Error("wrapped", {
          cause: Object.assign(new Error("gone"), { name: "AbortError" }),
        }),
      } as const,
    ],
  ])("%s was sent, so the estimated input is spent", (_label, outcome) => {
    const tracker = createUsageTracker(request);
    expect(tracker.settle(outcome)).toEqual({
      usage: { inputTokens: REQUEST_ESTIMATE, outputTokens: 0 },
      estimated: true,
    });
  });

  test("the last cumulative usage wins, cache fields kept, exact when output is not exceeded", () => {
    const tracker = createUsageTracker(request);
    tracker.observe({
      kind: "usage",
      usage: { inputTokens: 100, outputTokens: 1, cacheReadInputTokens: 50 },
    });
    tracker.observe({
      kind: "usage",
      usage: { inputTokens: 100, outputTokens: 30, cacheReadInputTokens: 50 },
    });
    tracker.observe({ kind: "text", text: "short" });
    expect(tracker.settle({ kind: "aborted" })).toEqual({
      usage: { inputTokens: 100, outputTokens: 30, cacheReadInputTokens: 50 },
      estimated: false,
    });
  });

  test("streamed text beyond the reported output raises the output and marks it estimated", () => {
    const tracker = createUsageTracker(request);
    tracker.observe({ kind: "usage", usage: { inputTokens: 100, outputTokens: 2 } });
    tracker.observe({ kind: "text", text: "x".repeat(40) });
    expect(tracker.settle({ kind: "aborted" })).toEqual({
      usage: { inputTokens: 100, outputTokens: 10 },
      estimated: true,
    });
  });

  test("without any usage delta both sides are estimated; tool-call chars count as output", () => {
    const tracker = createUsageTracker(request);
    tracker.observe({ kind: "tool-call-start", name: "tool" });
    tracker.observe({ kind: "tool-call-delta", inputDelta: '{"a":1}' });
    expect(tracker.settle({ kind: "error", error: new Error("dropped") })).toEqual({
      usage: { inputTokens: REQUEST_ESTIMATE, outputTokens: 3 },
      estimated: true,
    });
  });
});

describe("estimateInputTokens", () => {
  const oneMegabyteBase64 = Buffer.alloc(1024 * 1024, 7).toString("base64");

  test("counts a 1 MB image at a fixed amount, not by its base64 length", () => {
    const estimate = estimateInputTokens({
      cacheable: [],
      messages: [
        {
          role: "user",
          content: [{ type: "image", data: oneMegabyteBase64, mimeType: "image/png" }],
        },
      ],
    });
    expect(estimate).toBeGreaterThan(1000);
    expect(estimate).toBeLessThan(5000);
  });

  const pdfWithPages = (pages: number): string =>
    Buffer.from(
      Array.from({ length: pages }, (_, i) => `${i + 1} 0 obj\n<< /Type /Page >>\nendobj\n`).join(
        "",
      ),
    ).toString("base64");
  const pdfEstimate = (data: string): number =>
    estimateInputTokens({
      cacheable: [],
      messages: [
        { role: "user", content: [{ type: "document", data, mimeType: "application/pdf" }] },
      ],
    });

  test("counts a PDF per page, not by its base64 length", () => {
    expect(pdfEstimate(pdfWithPages(50))).toBeGreaterThanOrEqual(50 * 1500);
    expect(pdfEstimate(pdfWithPages(50))).toBeLessThan(50 * 5000);
  });

  test("a large scanned PDF with few visible pages counts those pages, not its size", () => {
    const scan = Buffer.concat([
      Buffer.from(pdfWithPages(3), "base64"),
      Buffer.alloc(2 * 1024 * 1024),
    ]).toString("base64");
    const estimate = pdfEstimate(scan);
    expect(estimate).toBeGreaterThanOrEqual(3 * 3000);
    expect(estimate).toBeLessThan(3 * 3000 + 500);
  });

  test("a visible page next to a compressed object stream still counts the rest by size", () => {
    const mixed = Buffer.concat([
      Buffer.from("1 0 obj\n<< /Type /Page >>\nendobj\n2 0 obj\n<< /Type /ObjStm >>\nstream\n"),
      Buffer.alloc(2 * 1024 * 1024),
    ]).toString("base64");
    expect(pdfEstimate(mixed)).toBeGreaterThan(3000);
    expect(pdfEstimate(mixed)).toBeGreaterThanOrEqual(20 * 3000);
  });

  test("a hex-escaped /Obj#53tm name still counts as an object stream", () => {
    const escaped = Buffer.concat([
      Buffer.from(
        "1 0 obj\n<< /Type /Pages /Count 1 >>\nendobj\n2 0 obj\n<< /Type /Obj#53tm >>\nstream\n",
      ),
      Buffer.alloc(2 * 1024 * 1024),
    ]).toString("base64");
    expect(pdfEstimate(escaped)).toBeGreaterThanOrEqual(21 * 3000);
  });

  test("an unreferenced decoy /Pages /Count 1 beside a large object stream keeps the size floor", () => {
    const decoy = Buffer.concat([
      Buffer.from(
        "1 0 obj\n<< /Type /Pages /Count 1 >>\nendobj\n2 0 obj\n<< /Type /ObjStm >>\nstream\n",
      ),
      Buffer.alloc(2 * 1024 * 1024),
    ]).toString("base64");
    expect(pdfEstimate(decoy)).toBeGreaterThanOrEqual(21 * 3000);
  });

  test("a PDF nested deeper than the scanner tracks keeps the size floor", () => {
    const deep = Buffer.concat([
      Buffer.from(`<< /Type /Pages /Count 1 ${"<< ".repeat(100)}${">> ".repeat(100)} >>\n`),
      Buffer.alloc(2 * 1024 * 1024),
    ]).toString("base64");
    expect(pdfEstimate(deep)).toBeGreaterThanOrEqual(21 * 3000);
  });

  test("a PDF larger than the scanned prefix keeps the size floor", () => {
    const huge = Buffer.concat([
      Buffer.from("<< /Type /Pages /Count 1 >>\n"),
      Buffer.alloc(33 * 1024 * 1024),
    ]).toString("base64");
    expect(pdfEstimate(huge)).toBeGreaterThanOrEqual(100 * 3000);
  });

  test("a small optimized PDF with an object stream still counts its declared pages", () => {
    const small = Buffer.concat([
      Buffer.from(
        "1 0 obj\n<< /Type /Pages /Count 3 >>\nendobj\n2 0 obj\n<< /Type /ObjStm >>\nstream\n",
      ),
      Buffer.alloc(50 * 1024),
    ]).toString("base64");
    expect(pdfEstimate(small)).toBeGreaterThanOrEqual(3 * 3000);
    expect(pdfEstimate(small)).toBeLessThan(3 * 3000 + 500);
  });

  test("a decoy /Count 1 next to three visible pages does not lower the count", () => {
    const decoy = Buffer.from(
      "1 0 obj\n<< /Type /Pages /Count 1 >>\nendobj\n" +
        "2 0 obj\n<< /Type /Page >>\nendobj\n3 0 obj\n<< /Type /Page >>\nendobj\n" +
        "4 0 obj\n<< /Type /Page >>\nendobj\n",
    ).toString("base64");
    expect(pdfEstimate(decoy)).toBeGreaterThanOrEqual(3 * 3000);
    expect(pdfEstimate(decoy)).toBeLessThan(3 * 3000 + 500);
  });

  test("does not mistake /Pages tree nodes for pages", () => {
    const tree = Buffer.from("1 0 obj\n<< /Type /Pages >>\nendobj\n").toString("base64");
    expect(pdfEstimate(tree)).toBeLessThan(5000);
  });

  test("falls back to size when the page objects sit in compressed streams", () => {
    expect(pdfEstimate(oneMegabyteBase64)).toBeGreaterThanOrEqual(10 * 1500);
  });

  test("caps a huge PDF without visible pages at the provider page limit", () => {
    const huge = Buffer.alloc(20 * 1024 * 1024).toString("base64");
    const estimate = pdfEstimate(huge);
    expect(estimate).toBeGreaterThanOrEqual(100 * 3000);
    expect(estimate).toBeLessThan(100 * 3000 + 500);
  });

  test("uses the /Pages /Count when compressed streams hide the page objects", () => {
    const tree = Buffer.from("1 0 obj\n<< /Type /Pages /Count 7 /Kids [2 0 R] >>\nendobj\n");
    const estimate = pdfEstimate(tree.toString("base64"));
    expect(estimate).toBeGreaterThanOrEqual(7 * 3000);
    expect(estimate).toBeLessThan(7 * 3000 + 500);
  });

  test("counts an image in the cacheable messages at a fixed amount too", () => {
    const estimate = estimateInputTokens({
      cacheable: [
        {
          role: "user",
          content: [{ type: "image", data: oneMegabyteBase64, mimeType: "image/png" }],
        },
      ],
      messages: [],
    });
    expect(estimate).toBeGreaterThan(1000);
    expect(estimate).toBeLessThan(5000);
  });

  test("leaves text-only requests unchanged", () => {
    expect(estimateInputTokens(request)).toBe(REQUEST_ESTIMATE);
  });
});
