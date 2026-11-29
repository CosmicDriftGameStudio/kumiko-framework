import { describe, expect, test } from "bun:test";
import { resolveSuccessFacts } from "../action-form-support.tsx";

const translate = (key: string): string => `t(${key})`;

describe("resolveSuccessFacts labelParams", () => {
  test("fills the label placeholders from result fields, typed ones formatted", () => {
    const facts = resolveSuccessFacts(
      [
        {
          field: "seats",
          label: "k.until",
          labelParams: { until: { field: "endsAt", type: "date" }, plan: "planName" },
        },
      ],
      { seats: 3, endsAt: "2026-12-31", planName: "Pro" },
      (key, params) => `${key}|${String(params?.["plan"])}|${String(params?.["until"])}`,
      "en-US",
    );
    expect(facts[0]?.label.startsWith("k.until|Pro|")).toBe(true);
    expect(facts[0]?.label).toContain("2026");
  });
});

describe("resolveSuccessFacts valueIsI18nKey", () => {
  test("translates the value when the fact declares an i18n key", () => {
    const facts = resolveSuccessFacts(
      [{ field: "reason", label: "k.reason", valueIsI18nKey: true }],
      { reason: "k.reason.loopback" },
      translate,
      "en-US",
    );
    expect(facts).toEqual([{ key: "0", label: "t(k.reason)", lines: ["t(k.reason.loopback)"] }]);
  });

  test("shows the raw value without the flag", () => {
    const facts = resolveSuccessFacts(
      [{ field: "reason", label: "k.reason" }],
      { reason: "k.reason.loopback" },
      translate,
      "en-US",
    );
    expect(facts).toEqual([{ key: "0", label: "t(k.reason)", lines: ["k.reason.loopback"] }]);
  });
});
