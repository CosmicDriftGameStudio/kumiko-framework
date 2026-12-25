import { describe, expect, test } from "bun:test";
import { genericSuggestion } from "../agent-suggestion.ts";

describe("genericSuggestion", () => {
  test("sends exactly the question the chip shows", () => {
    const suggestion = genericSuggestion((key) => `translated:${key}`);

    expect(suggestion).toEqual({
      label: "translated:ai-agent:ui.suggestionGeneric",
      prompt: "translated:ai-agent:ui.suggestionGeneric",
    });
  });
});
