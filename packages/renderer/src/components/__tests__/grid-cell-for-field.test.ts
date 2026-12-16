import { describe, expect, test } from "bun:test";
import type { EditFieldViewModel } from "../../headless/index.ts";
import { fieldCellWidth } from "../grid-cell-for-field.tsx";

function field(type: string): EditFieldViewModel {
  return {
    field: "f",
    label: "F",
    type,
    value: undefined,
    visible: true,
    readOnly: false,
    required: false,
  };
}

describe("fieldCellWidth", () => {
  test("boolean fields get the toggle width", () => {
    expect(fieldCellWidth(field("boolean"))).toBe("toggle");
  });

  test("number and select keep their own widths", () => {
    expect(fieldCellWidth(field("number"))).toBe("number");
    expect(fieldCellWidth(field("select"))).toBe("select");
  });

  test("a multiSelect shown as checkboxes takes its own row, the dropdown stays an input", () => {
    expect(fieldCellWidth({ ...field("multiSelect"), display: "checkboxes" })).toBe("full");
    expect(fieldCellWidth(field("multiSelect"))).toBe("select");
  });
});
