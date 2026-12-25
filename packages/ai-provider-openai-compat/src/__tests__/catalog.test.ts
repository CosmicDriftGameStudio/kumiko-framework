import { describe, expect, test } from "bun:test";
import { textProfileOfRecord } from "../capabilities.ts";
import { parseModelListing } from "../catalog.ts";

describe("model listing context length", () => {
  const records = parseModelListing({
    data: [
      { id: "a", context_length: 131072, top_provider: { max_completion_tokens: 8192 } },
      { id: "b" },
      { id: "c", context_length: null },
    ],
  });

  test("reads context_length into the record", () => {
    expect(records.map((record) => record.contextLength)).toEqual([131072, undefined, undefined]);
  });

  test("the capabilities carry the context window only when the listing reported it", () => {
    const [reported, unreported] = records;
    if (reported === undefined || unreported === undefined) throw new Error("records missing");
    expect(textProfileOfRecord(reported).capabilities.contextWindowTokens).toBe(131072);
    expect("contextWindowTokens" in textProfileOfRecord(unreported).capabilities).toBe(false);
  });
});
