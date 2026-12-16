import { describe, expect, test } from "bun:test";
import { findSearchHits, type TokenReader } from "../handlers/token-access.query.ts";

describe("findSearchHits", () => {
  test("walks at most a few pages of an endless token list", async () => {
    let reads = 0;
    const readTokens: TokenReader = async () => {
      reads++;
      return {
        rows: [{ id: `token-${reads}`, name: "n", prefix: "p" }],
        nextCursor: `page-${reads}`,
      };
    };
    const hits = await findSearchHits(readTokens, "n");
    expect(reads).toBe(20);
    expect(hits.size).toBe(20);
  });

  test("stops at the last page and collects every hit", async () => {
    const readTokens: TokenReader = async (payload) =>
      payload["cursor"] === undefined
        ? { rows: [{ id: "a", name: "n", prefix: "p" }], nextCursor: "next" }
        : { rows: [{ id: "b", name: "n", prefix: "p" }], nextCursor: null };
    expect([...(await findSearchHits(readTokens, "n"))].sort()).toEqual(["a", "b"]);
  });
});
