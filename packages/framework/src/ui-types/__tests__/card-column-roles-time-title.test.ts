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
  test("the first timestamp, date or locatedTimestamp column is the default time", () => {
    const columns = [
      { field: "name" },
      { field: "n", type: "number" },
      { field: "when", type: "date" },
      { field: "later", type: "timestamp" },
    ];
    expect(cardColumnRoles(columns).time?.field).toBe("when");
    expect(
      cardColumnRoles([{ field: "t" }, { field: "l", type: "locatedTimestamp" }]).time?.field,
    ).toBe("l");
  });

  test("a relativeTime renderer marks a time column", () => {
    const columns = [{ field: "name" }, { field: "ago", renderer: { format: "relativeTime" } }];
    expect(cardColumnRoles(columns).time?.field).toBe("ago");
  });

  test("an explicit cardTime wins over the default", () => {
    const columns = [
      { field: "name" },
      { field: "created", type: "timestamp" },
      { field: "due", type: "date", cardTime: true },
    ];
    expect(cardColumnRoles(columns).time?.field).toBe("due");
  });

  test("the time column also stays in meta so the web card is unchanged", () => {
    const columns = [{ field: "name" }, { field: "created", type: "timestamp" }];
    const roles = cardColumnRoles(columns);
    expect(roles.time?.field).toBe("created");
    expect(roles.meta.map((c) => c.field)).toEqual(["created"]);
  });

  test("a narrow-hidden time column and a list without one give undefined", () => {
    const hidden = [{ field: "name" }, { field: "created", type: "timestamp", hideOnNarrow: true }];
    expect(cardColumnRoles(hidden).time).toBeUndefined();
    expect(cardColumnRoles([{ field: "name" }, { field: "x" }]).time).toBeUndefined();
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
