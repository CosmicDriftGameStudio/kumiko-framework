import { describe, expect, it } from "bun:test";
import { agentCapAmount, tokenUsageAmount } from "../cap.ts";

describe("tokenUsageAmount", () => {
  it("counts input, output and both cache token kinds", () => {
    expect(
      tokenUsageAmount({
        inputTokens: 10,
        outputTokens: 5,
        cacheCreationInputTokens: 100,
        cacheReadInputTokens: 1000,
      }),
    ).toBe(1115);
  });

  it("treats missing cache counts as zero", () => {
    expect(tokenUsageAmount({ inputTokens: 10, outputTokens: 5 })).toBe(15);
  });
});

describe("agentCapAmount", () => {
  it("counts newly cached tokens but not cache reads", () => {
    expect(
      agentCapAmount({
        inputTokens: 10,
        outputTokens: 5,
        cacheCreationInputTokens: 100,
        cacheReadInputTokens: 1000,
      }),
    ).toBe(115);
  });
});
