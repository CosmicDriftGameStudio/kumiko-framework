import { describe, expect, test } from "bun:test";
import { findAgentDocGaps } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { aiProviderOpenAICompatFeature } from "../feature.ts";

describe("ai-provider-openai-compat agent-manifest doc coverage", () => {
  test("aiProviderOpenAICompatFeature exposes 0 doc gaps", () => {
    expect(findAgentDocGaps([aiProviderOpenAICompatFeature])).toEqual([]);
  });
});
