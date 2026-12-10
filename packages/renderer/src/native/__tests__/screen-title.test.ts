import { describe, expect, test } from "bun:test";
import { screenTitle } from "../screen-title.ts";

const labels = new Map([["task-edit", "tasks:nav.new"]]);
const texts: Record<string, string> = {
  "tasks:nav.new": "Neue Aufgabe",
  "screen:task-edit.title": "Aufgabe",
};
const t = (key: string): string => texts[key] ?? key;

describe("screenTitle", () => {
  test("a menu screen without a record shows its menu label", () => {
    expect(screenTitle({ screenId: "task-edit" }, labels, t)).toBe("Neue Aufgabe");
  });

  test("with a record id the create label gives way to the screen's own title", () => {
    expect(screenTitle({ screenId: "task-edit", entityId: "t1" }, labels, t)).toBe("Aufgabe");
  });

  test("with a record id and no own title the bar stays empty", () => {
    expect(screenTitle({ screenId: "task-edit", entityId: "t1" }, labels, (key) => key)).toBe("");
  });

  test("a screen outside the menu is named by its own title or its id", () => {
    expect(screenTitle({ screenId: "task-edit" }, new Map(), t)).toBe("Aufgabe");
    expect(screenTitle({ screenId: "other" }, new Map(), t)).toBe("other");
  });

  test("a qualified route id finds the title under the short id", () => {
    expect(screenTitle({ screenId: "tasks:screen:task-edit" }, new Map(), t)).toBe("Aufgabe");
  });
});
