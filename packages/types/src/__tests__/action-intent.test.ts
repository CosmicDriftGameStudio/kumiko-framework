import { describe, expect, test } from "bun:test";
import { ACTION_INTENTS, resolveActionIntent } from "../action-intent.ts";

describe("resolveActionIntent", () => {
  test("a declared intent wins over style and id", () => {
    expect(resolveActionIntent({ id: "delete", style: "danger", intent: "neutral" })).toBe(
      "neutral",
    );
    expect(resolveActionIntent({ id: "whatever", intent: "complete" })).toBe("complete");
  });

  test("style danger resolves to destructive without a declared intent", () => {
    expect(resolveActionIntent({ id: "archive", style: "danger" })).toBe("destructive");
  });

  test("the id derives the default", () => {
    expect(resolveActionIntent({ id: "create" })).toBe("create");
    expect(resolveActionIntent({ id: "new" })).toBe("create");
    expect(resolveActionIntent({ id: "approve" })).toBe("complete");
    expect(resolveActionIntent({ id: "delete" })).toBe("destructive");
  });

  test("kebab segments resolve verb-prefixed and verb-suffixed ids", () => {
    expect(resolveActionIntent({ id: "add-item" })).toBe("create");
    expect(resolveActionIntent({ id: "order-close" })).toBe("complete");
  });

  test("an unknown id is neutral", () => {
    expect(resolveActionIntent({ id: "pause" })).toBe("neutral");
    expect(resolveActionIntent({ id: "", style: "primary" })).toBe("neutral");
  });

  test("every intent is a distinct member of the vocabulary", () => {
    expect(new Set(ACTION_INTENTS).size).toBe(ACTION_INTENTS.length);
  });
});
