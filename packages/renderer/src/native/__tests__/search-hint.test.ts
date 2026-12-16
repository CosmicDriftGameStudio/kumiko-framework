import { describe, expect, test } from "bun:test";
import { searchHintOf } from "../header-spec.ts";

describe("searchHintOf", () => {
  test("drops trailing dots and ellipsis characters", () => {
    expect(searchHintOf("Search...")).toBe("Search");
    expect(searchHintOf("Suchen…")).toBe("Suchen");
    expect(searchHintOf("Suchen.…. ")).toBe("Suchen.…. ");
    expect(searchHintOf("Suchen.…")).toBe("Suchen");
  });

  test("keeps inner dots and text without a trailing ellipsis", () => {
    expect(searchHintOf("Find a.b")).toBe("Find a.b");
    expect(searchHintOf("Find a.b c")).toBe("Find a.b c");
    expect(searchHintOf("")).toBe("");
    expect(searchHintOf("...")).toBe("");
  });

  test("handles long dot runs in linear time", () => {
    expect(searchHintOf(`${".".repeat(200_000)}x`)).toBe(`${".".repeat(200_000)}x`);
  });
});
