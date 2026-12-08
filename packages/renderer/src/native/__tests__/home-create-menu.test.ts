import { describe, expect, test } from "bun:test";
import { createMenuButtonOf } from "../home-create-menu.ts";
import type { HomeListTarget } from "../home-lists.ts";

function target(name: string, screenId: string, label: string): HomeListTarget {
  return {
    entry: { qualifiedName: `ops:nav:${name}`, label: name, screen: `ops:screen:${name}` },
    query: "q",
    basePayload: {},
    searchable: false,
    columns: [],
    entityName: undefined,
    creates: [{ screenId, label }],
  } as unknown as HomeListTarget;
}

describe("createMenuButtonOf", () => {
  test("equal labels get their list's name as subtitle, unique ones stay plain", () => {
    const button = createMenuButtonOf(
      [
        target("Alarm rules", "alarm-rule-edit", "New rule"),
        target("Mail rules", "mail-rule-edit", "New rule"),
        target("Notes", "note-edit", "New note"),
      ],
      (key) => key,
      "Create",
      () => {},
    );
    expect(button?.menu?.map((entry) => [entry.label, entry.subtitle])).toEqual([
      ["New rule", "Alarm rules"],
      ["New rule", "Mail rules"],
      ["New note", undefined],
    ]);
  });
});
