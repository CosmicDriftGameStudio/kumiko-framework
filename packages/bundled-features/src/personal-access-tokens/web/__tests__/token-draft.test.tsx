import { describe, expect, test } from "bun:test";
import { grantsOf } from "../token-create-screen.tsx";

describe("grantsOf", () => {
  const scopes = [
    { name: "incidents", labelKey: "i", levels: [] },
    { name: "monitors", labelKey: "m", levels: [] },
    { name: "team", labelKey: "t", levels: [] },
  ];

  test("sends one grant per chosen area and never 'none'", () => {
    expect(grantsOf(scopes, { incidents: "write", monitors: "none" })).toEqual(["incidents:write"]);
  });
});
