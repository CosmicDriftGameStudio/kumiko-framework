import { describe, expect, test } from "bun:test";
import { toPostgresArrayLiteral } from "../postgres-array-literal";

describe("toPostgresArrayLiteral", () => {
  test.each<[string, Parameters<typeof toPostgresArrayLiteral>[0], string]>([
    ["empty array", [], "{}"],
    ["quotes every element, joins with commas", ["a", "b,c"], '{"a","b,c"}'],
    ["escapes double quotes", ['say "hi"'], '{"say \\"hi\\""}'],
    ["escapes backslashes", ["back\\slash"], '{"back\\\\slash"}'],
    ["keeps braces inside quoted elements", ["{x}", "}{"], '{"{x}","}{"}'],
    ["null is NULL, the string NULL stays quoted", [null, "NULL"], '{NULL,"NULL"}'],
    ["unicode passes through", ["äöü", "日本", "😀"], '{"äöü","日本","😀"}'],
    ["a large bigint keeps its precision", [1, 9007199254740993n], '{"1","9007199254740993"}'],
  ])("%s", (_name, values, literal) => {
    expect(toPostgresArrayLiteral(values)).toBe(literal);
  });
});
