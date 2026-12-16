import { describe, expect, test } from "bun:test";
import { assertValidStoreName, isValidStoreName } from "./file-store-name";

describe("isValidStoreName", () => {
  test.each(["queue.json", "photo-1_a.jpg", "_x", "a"])("accepts %s", (name) => {
    expect(isValidStoreName(name)).toBe(true);
  });

  test.each(["", ".hidden", "..", ".", "a/b", "../a", "a\\b", "/abs", "a b", "ä.txt", "a\0b"])(
    "rejects %j",
    (name) => {
      expect(isValidStoreName(name)).toBe(false);
    },
  );

  test("rejects names beyond the length limit", () => {
    expect(isValidStoreName("a".repeat(200))).toBe(true);
    expect(isValidStoreName("a".repeat(201))).toBe(false);
  });

  test("assert throws for an invalid name only", () => {
    expect(() => assertValidStoreName("ok.json")).not.toThrow();
    expect(() => assertValidStoreName("../x")).toThrow("Invalid file store name");
  });
});
