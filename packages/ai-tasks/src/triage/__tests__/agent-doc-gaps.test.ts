import { describe, expect, test } from "bun:test";
import { resolveRegisteredAgentExposure } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { findAgentDocGaps } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { aiTriageFeature } from "../feature.ts";

describe("ai-triage agent-manifest doc coverage", () => {
  test("aiTriageFeature exposes 0 doc gaps", () => {
    const gaps = findAgentDocGaps([aiTriageFeature]);
    expect(gaps).toEqual([]);
  });

  test("triage is mid risk", () => {
    expect(
      resolveRegisteredAgentExposure(aiTriageFeature.queryHandlers["triage"], "query").risk,
    ).toBe("mid");
  });
});
