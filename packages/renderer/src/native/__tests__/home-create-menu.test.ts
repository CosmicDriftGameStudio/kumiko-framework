import { describe, expect, test } from "bun:test";
import { createFabTargetsOf, createMenuButtonOf } from "../home-create-menu.ts";
import type { HomeListTarget } from "../home-lists.ts";

function target(name: string, screenId: string, label: string, createCap?: string): HomeListTarget {
  return {
    entry: { qualifiedName: `ops:nav:${name}`, label: name, screen: `ops:screen:${name}` },
    query: "q",
    basePayload: {},
    searchable: false,
    columns: [],
    entityName: undefined,
    creates: [{ screenId, label, ...(createCap !== undefined && { createCap }) }],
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

describe("createMenuButtonOf with caps", () => {
  test("an entry whose cap is full is disabled, in the floating button's targets too", () => {
    const button = createMenuButtonOf(
      [
        target("Monitors", "monitor-edit", "New monitor", "monitors"),
        target("Notes", "note-edit", "New note"),
      ],
      (key) => key,
      "Create",
      () => {},
      () => undefined,
      (cap) => (cap === "monitors" ? "Limit reached" : undefined),
    );
    expect(button?.menu?.map((entry) => [entry.label, entry.disabled, entry.subtitle])).toEqual([
      ["New monitor", true, "Limit reached"],
      ["New note", undefined, undefined],
    ]);
    expect(createFabTargetsOf(button).map((fab) => fab.disabled)).toEqual([true, undefined]);
  });
});
