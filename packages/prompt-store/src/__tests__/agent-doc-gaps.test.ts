import { describe, expect, test } from "bun:test";
import { resolveRegisteredAgentExposure } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { findAgentDocGaps } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { promptStoreFeature } from "../feature.ts";

describe("prompt-store agent-manifest doc coverage", () => {
  test("promptStoreFeature exposes 0 doc gaps", () => {
    const gaps = findAgentDocGaps([promptStoreFeature]);
    expect(gaps).toEqual([]);
  });

  test("edit and revert are both high risk", () => {
    expect(
      resolveRegisteredAgentExposure(promptStoreFeature.writeHandlers["edit"], "write").risk,
    ).toBe("high");
    expect(
      resolveRegisteredAgentExposure(promptStoreFeature.writeHandlers["revert"], "write").risk,
    ).toBe("high");
  });
});
