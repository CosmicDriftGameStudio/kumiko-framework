import { describe, expect, test } from "bun:test";

const { mainActionLabelOf } = await import("../main-action-label.ts");

const context = { title: "Wartung planen", saveLabel: "Speichern" };

describe("mainActionLabelOf", () => {
  test("a label that repeats the title becomes Save, ignoring case and spaces", () => {
    expect(mainActionLabelOf({ label: "Wartung planen" }, context)).toBe("Speichern");
    expect(mainActionLabelOf({ label: "  wartung PLANEN " }, context)).toBe("Speichern");
  });

  test("a different label stays", () => {
    expect(mainActionLabelOf({ label: "Planen" }, context)).toBe("Planen");
  });

  test("a destructive action keeps its label even when it repeats the title", () => {
    expect(mainActionLabelOf({ label: "Wartung planen", destructive: true }, context)).toBe(
      "Wartung planen",
    );
  });
});
