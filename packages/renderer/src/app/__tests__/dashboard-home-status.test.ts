import { describe, expect, test } from "bun:test";
import { homeStatusOf } from "../dashboard-home-status.ts";

describe("homeStatusOf", () => {
  test("is ok without anything to report", () => {
    expect(
      homeStatusOf([
        { value: 0, tone: "negative", label: "failed" },
        { value: 5, tone: undefined, label: "open" },
        { value: undefined, tone: "warn", label: "loading" },
      ]),
    ).toEqual({ tone: "ok", parts: [] });
  });

  test("negative beats warn and the parts keep the panel order", () => {
    expect(
      homeStatusOf([
        { value: 3, tone: "warn", label: "late" },
        { value: 2, tone: "negative", label: "failed" },
        { value: 4, tone: "positive", label: "done" },
      ]),
    ).toEqual({ tone: "negative", parts: ["3 late", "2 failed"] });
  });

  test("warn alone gives warn", () => {
    expect(homeStatusOf([{ value: 1, tone: "warn", label: "late" }])).toEqual({
      tone: "warn",
      parts: ["1 late"],
    });
  });
});

describe("homeStatusOf labels that state the count", () => {
  test("a label with its own number stands alone, a plain one gets the number in front", () => {
    expect(
      homeStatusOf([
        { value: 1, tone: "negative", label: "1 Vorfall offen", labelHasCount: true },
        { value: 2, tone: "warn", label: "late" },
      ]).parts,
    ).toEqual(["1 Vorfall offen", "2 late"]);
  });
});
