import { describe, expect, test } from "bun:test";
import { dateVariableNames, isDateVariable } from "../date-variable-names.ts";

describe("dateVariableNames", () => {
  test("lists top-level date variables by name and date item fields of repeat variables as list.field", () => {
    const names = dateVariableNames({
      invoiceDate: { type: "date" },
      title: { type: "text" },
      lines: { type: "list", item: { servedOn: { type: "date" }, label: { type: "text" } } },
    });
    expect([...names].sort()).toEqual(["!lines.label", "invoiceDate", "lines.servedOn"]);
  });

  test("ignores malformed definitions", () => {
    expect(
      dateVariableNames({
        due: { type: "date" },
        lines: { type: "list", item: { due: { type: "date" } } },
        broken: "date",
        nothing: null,
      }),
    ).toEqual(["due", "lines.due"]);
  });
});

describe("isDateVariable", () => {
  const names = dateVariableNames({
    date: { type: "text" },
    items: { type: "list", item: { date: { type: "date" } } },
  });

  test("a date item field does not mark a top-level variable of the same name", () => {
    expect(isDateVariable(names, null, "date")).toBe(false);
    expect(isDateVariable(names, "items", "date")).toBe(true);
  });

  test("a top-level date variable stays a date inside a repeat row without a same-named item field", () => {
    const withGlobal = dateVariableNames({
      invoiceDate: { type: "date" },
      positions: { type: "list", item: { label: { type: "text" } } },
    });
    expect(isDateVariable(withGlobal, "positions", "invoiceDate")).toBe(true);
  });

  test("a same-named non-date item field shadows the top-level date variable inside its row", () => {
    const shadowed = dateVariableNames({
      invoiceDate: { type: "date" },
      positions: { type: "list", item: { invoiceDate: { type: "text" } } },
    });
    expect(isDateVariable(shadowed, "positions", "invoiceDate")).toBe(false);
    expect(isDateVariable(shadowed, null, "invoiceDate")).toBe(true);
  });

  test("without a variable schema every variable may be a date", () => {
    expect(isDateVariable(undefined, null, "anything")).toBe(true);
  });
});
