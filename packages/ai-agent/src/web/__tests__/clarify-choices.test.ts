import { describe, expect, test } from "bun:test";
import { uniqueClarifyChoices } from "../clarify-choices.ts";

describe("uniqueClarifyChoices", () => {
  test("string options become label-only choices", () => {
    expect(uniqueClarifyChoices(["Yes", "No"])).toEqual([{ label: "Yes" }, { label: "No" }]);
  });

  test("drops an option whose label is empty after stripping", () => {
    expect(uniqueClarifyChoices(["\u202E\u200B", "Keep"])).toEqual([{ label: "Keep" }]);
  });

  test("collapses options equal after stripping and keeps the first preview", () => {
    const choices = uniqueClarifyChoices([
      { label: "Pay", preview: "first" },
      { label: "P\u202Eay", preview: "second" },
    ]);
    expect(choices).toEqual([{ label: "Pay", preview: "first" }]);
  });

  test("drops a preview that is empty after stripping", () => {
    expect(uniqueClarifyChoices([{ label: "A", preview: "\u200B" }])).toEqual([{ label: "A" }]);
  });
});
