import { describe, expect, test } from "bun:test";
import { readSignedCallbackParams } from "@cosmicdrift/kumiko-gaming-ads";

describe("readSignedCallbackParams", () => {
  test("splits at & and the first = of each part", () => {
    expect(readSignedCallbackParams("user_id=u1&custom_data=a=b")).toEqual(
      new Map([
        ["user_id", "u1"],
        ["custom_data", "a=b"],
      ]),
    );
  });

  test.each([
    ["a repeated name", "user_id=u1&user_id=u2"],
    ["a part without a name", "user_id=u1&=u2"],
    ["a part without =", "user_id=u1&u2"],
  ])("refuses %s", (_case, signedContent) => {
    expect(readSignedCallbackParams(signedContent)).toBeUndefined();
  });
});
