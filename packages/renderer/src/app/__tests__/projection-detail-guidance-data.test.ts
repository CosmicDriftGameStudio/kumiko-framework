import { describe, expect, test } from "bun:test";
import {
  isRecordProgressArray,
  readSteps,
  serverText,
} from "../projection-detail-guidance-data.ts";
import { uniqueLabelKeys } from "../unique-label-keys.ts";

describe("readSteps", () => {
  test("a repeated id keeps the first step and drops the later ones", () => {
    const steps = readSteps([
      { id: "a", title: "First" },
      { id: "b", title: "Other" },
      { id: "a", title: "Duplicate" },
    ]);
    expect(steps.map((step) => [step.id, step.title])).toEqual([
      ["a", "First"],
      ["b", "Other"],
    ]);
  });
});

describe("server-sent i18n text", () => {
  test("readSteps keeps the step and detail i18n keys with params; serverText falls back to the literal", () => {
    const [step] = readSteps([
      {
        id: "a",
        title: "Literal",
        i18nKey: "k.title",
        detailI18nKey: "k.detail",
        params: { n: 2, bad: {} },
      },
    ]);
    expect(step?.params).toEqual({ n: 2 });
    const translate = (key: string, params?: Readonly<Record<string, unknown>>): string =>
      key === "k.title" ? `Title ${String(params?.["n"])}` : key;
    expect(serverText(translate, step?.title ?? "", step?.i18nKey, step?.params)).toBe("Title 2");
    expect(serverText(translate, "Fallback", step?.detailI18nKey, step?.params)).toBe("Fallback");
    expect(serverText(translate, "Plain", undefined, undefined)).toBe("Plain");
  });
});

describe("isRecordProgressArray", () => {
  const chain = (params: unknown): unknown => [
    {
      title: "Setup",
      currentIndex: 0,
      steps: [{ id: "a", label: "A", done: false, i18nKey: "k.a", params }],
    },
  ];

  test("accepts string and number params", () => {
    expect(isRecordProgressArray(chain({ name: "x", n: 2 }))).toBe(true);
  });

  test("rejects a param that would render as [object Object]", () => {
    expect(isRecordProgressArray(chain({ n: { a: 1 } }))).toBe(false);
  });
});

describe("uniqueLabelKeys", () => {
  test("repeated labels get distinct keys", () => {
    const keys = uniqueLabelKeys(["Home", "Orders", "Home"]);
    expect(new Set(keys).size).toBe(3);
  });
});
