import { describe, expect, test } from "bun:test";
import { resolveRegisteredAgentExposure } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { findAgentDocGaps } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { aiExtractFeature } from "../feature.ts";

describe("ai-extract agent-manifest doc coverage", () => {
  test("aiExtractFeature exposes 0 doc gaps", () => {
    const gaps = findAgentDocGaps([aiExtractFeature]);
    expect(gaps).toEqual([]);
  });

  test("extract is mid risk", () => {
    expect(
      resolveRegisteredAgentExposure(aiExtractFeature.queryHandlers["extract"], "query").risk,
    ).toBe("mid");
  });
});
