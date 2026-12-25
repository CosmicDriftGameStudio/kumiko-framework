import { describe, expect, test } from "bun:test";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { type AiCallReadRow, toAiCallRow } from "../query-ai-calls.ts";

const baseRow: AiCallReadRow = {
  id: "11111111-1111-4111-8111-111111111111",
  runId: "run-1",
  handlerName: "ai-foundation:provider-factory",
  providerId: "openrouter",
  requestedModel: null,
  respondedModel: null,
  model: "gpt-x",
  promptVersion: "v1",
  stopReason: "end_turn",
  requestedEffort: null,
  appliedEffort: null,
  inputTokens: 132,
  outputTokens: 40,
  cacheCreationInputTokens: null,
  cacheReadInputTokens: null,
  requestedMaxTokens: null,
  appliedMaxTokens: null,
  usageEstimated: null,
  streamed: null,
  reportedCostUsd: null,
  costUsd: null,
  createdAt: Temporal.Instant.from("2026-11-21T10:00:00Z"),
};

describe("toAiCallRow input tokens", () => {
  test("total input adds cache reads and writes, cached is their sum", () => {
    const row = toAiCallRow({
      ...baseRow,
      cacheReadInputTokens: 12_989,
      cacheCreationInputTokens: 11,
    });
    expect(row.inputTokens).toBe(132);
    expect(row.cachedInputTokens).toBe(13_000);
    expect(row.totalInputTokens).toBe(13_132);
  });

  test("without cache fields the cached share is 0 and total equals inputTokens", () => {
    const row = toAiCallRow(baseRow);
    expect(row.cachedInputTokens).toBe(0);
    expect(row.totalInputTokens).toBe(132);
  });

  test("unknown input tokens stay null", () => {
    const row = toAiCallRow({ ...baseRow, inputTokens: null, cacheReadInputTokens: 5 });
    expect(row.totalInputTokens).toBeNull();
    expect(row.cachedInputTokens).toBeNull();
  });
});
