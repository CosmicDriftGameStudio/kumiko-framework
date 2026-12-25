import { describe, expect, test } from "bun:test";
import { cardColumnRoles } from "../card-column-roles.ts";

describe("cardColumnRoles cardTitle", () => {
  test("an explicit cardTitle wins over highlighted and the heuristic", () => {
    const columns = [
      { field: "a" },
      { field: "b", highlighted: true },
      { field: "c", cardTitle: true },
    ];
    expect(cardColumnRoles(columns).title?.field).toBe("c");
  });

  test("a narrow-hidden cardTitle column is not the title", () => {
    const columns = [{ field: "a" }, { field: "b", cardTitle: true, hideOnNarrow: true }];
    expect(cardColumnRoles(columns).title?.field).toBe("a");
  });
});

describe("cardColumnRoles time", () => {
  test("a date or relative time column is a meta line, not the time at the edge", () => {
    const columns = [
      { field: "name" },
      { field: "when", type: "date" },
      { field: "created", type: "timestamp" },
      { field: "ago", renderer: { format: "relativeTime" } },
    ];
    const roles = cardColumnRoles(columns);
    expect(roles.time).toBeUndefined();
    expect(roles.meta.map((c) => c.field)).toEqual(["when", "created", "ago"]);
  });

  test("the declared cardTime column is the time and also stays in meta", () => {
    const columns = [
      { field: "name" },
      { field: "created", type: "timestamp" },
      { field: "due", type: "date", cardTime: true },
    ];
    const roles = cardColumnRoles(columns);
    expect(roles.time?.field).toBe("due");
    expect(roles.meta.map((c) => c.field)).toEqual(["created", "due"]);
  });

  test("a narrow-hidden cardTime column gives no time", () => {
    const columns = [{ field: "name" }, { field: "due", cardTime: true, hideOnNarrow: true }];
    expect(cardColumnRoles(columns).time).toBeUndefined();
  });
});

describe("cardColumnRoles symbol", () => {
  test("the cardSymbol column is the symbol role and stays in the meta lines", () => {
    const columns = [
      { field: "name" },
      { field: "os", cardSymbol: { iOS: "iphone" } },
      { field: "seen" },
    ];
    const roles = cardColumnRoles(columns);
    expect(roles.symbol?.field).toBe("os");
    expect(roles.meta.map((col) => col.field)).toEqual(["os", "seen"]);
  });

  test("without a cardSymbol column there is no symbol role", () => {
    expect(cardColumnRoles([{ field: "a" }, { field: "b" }]).symbol).toBeUndefined();
  });
});
