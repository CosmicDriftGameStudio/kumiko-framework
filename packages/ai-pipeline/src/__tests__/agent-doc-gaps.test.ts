import { describe, expect, test } from "bun:test";
import { resolveRegisteredAgentExposure } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { findAgentDocGaps } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { createAiPipelineFeature } from "../feature.ts";

describe("ai-pipeline agent-manifest doc coverage", () => {
  test("createAiPipelineFeature([]) exposes 0 doc gaps", () => {
    const gaps = findAgentDocGaps([createAiPipelineFeature([])]);
    expect(gaps).toEqual([]);
  });

  test("live-effect writes are high risk, draft stays mid risk", () => {
    const feature = createAiPipelineFeature([]);
    for (const name of ["delete-golden", "set-policy", "activate", "rollback"]) {
      expect(resolveRegisteredAgentExposure(feature.writeHandlers[name], "write").risk).toBe(
        "high",
      );
    }
    expect(resolveRegisteredAgentExposure(feature.writeHandlers["draft"], "write").risk).toBe(
      "mid",
    );
  });
});
