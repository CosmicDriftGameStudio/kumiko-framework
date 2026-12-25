import { describe, expect, test } from "bun:test";
import { validStoredConversationId } from "../stored-conversation-id.ts";

describe("validStoredConversationId", () => {
  test("accepts a UUID", () => {
    const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
    expect(validStoredConversationId(id)).toBe(id);
  });

  test("drops null and non-UUID values", () => {
    expect(validStoredConversationId(null)).toBeNull();
    expect(validStoredConversationId("not-a-uuid")).toBeNull();
    expect(validStoredConversationId("")).toBeNull();
  });
});
