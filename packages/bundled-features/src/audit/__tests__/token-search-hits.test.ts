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
    const { hits, truncated } = await findSearchHits(readTokens, "n");
    expect(reads).toBe(20);
    expect(hits.size).toBe(20);
    expect(truncated).toBe(true);
  });

  test("stops at the last page and collects every hit", async () => {
    const readTokens: TokenReader = async (payload) =>
      payload["cursor"] === undefined
        ? { rows: [{ id: "a", name: "n", prefix: "p" }], nextCursor: "next" }
        : { rows: [{ id: "b", name: "n", prefix: "p" }], nextCursor: null };
    const { hits, truncated } = await findSearchHits(readTokens, "n");
    expect([...hits].sort()).toEqual(["a", "b"]);
    expect(truncated).toBe(false);
  });

  test("a list that ends exactly at the page limit is not truncated", async () => {
    let reads = 0;
    const readTokens: TokenReader = async () => {
      reads++;
      return {
        rows: [{ id: `token-${reads}`, name: "n", prefix: "p" }],
        nextCursor: reads === 20 ? null : `page-${reads}`,
      };
    };
    const { truncated } = await findSearchHits(readTokens, "n");
    expect(truncated).toBe(false);
  });
});
