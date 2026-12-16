import { describe, expect, test } from "bun:test";
import {
  createButtonFromEntries,
  createFabTargetsOf,
  createMenuButtonOf,
} from "../home-create-menu.ts";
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
  test("a blocked entry with an equal label names its list and the reason", () => {
    const button = createMenuButtonOf(
      [
        target("Alarm rules", "alarm-rule-edit", "New rule", "alarms"),
        target("Mail rules", "mail-rule-edit", "New rule"),
      ],
      (key) => key,
      "Create",
      () => {},
      () => undefined,
      (cap) => (cap === "alarms" ? "Limit reached" : undefined),
    );
    expect(button?.menu?.map((entry) => [entry.disabled, entry.subtitle])).toEqual([
      [true, "Alarm rules · Limit reached"],
      [undefined, "Mail rules"],
    ]);
  });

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

describe("createButtonFromEntries", () => {
  const translate = (key: string): string => `t:${key}`;

  test("an empty list shows no plus", () => {
    expect(createButtonFromEntries([], translate, "New", () => {})).toBeUndefined();
  });

  test("one entry opens its screen on the first tap, in the header and the floating button", () => {
    const opened: string[] = [];
    const button = createButtonFromEntries(
      [{ screenId: "new-report", label: "report.new" }],
      translate,
      "New",
      (screenId) => opened.push(screenId),
    );
    expect(button?.menu).toBeUndefined();
    expect(button?.label).toBe("t:report.new");
    button?.onPress();
    const [only, ...rest] = createFabTargetsOf(button);
    expect(rest).toHaveLength(0);
    only?.onPress();
    expect(opened).toEqual(["new-report", "new-report"]);
  });

  test("several entries become a menu in the given order", () => {
    const opened: string[] = [];
    const button = createButtonFromEntries(
      [
        { screenId: "a", label: "A", iconKey: "camera" },
        { screenId: "b", label: "B" },
      ],
      translate,
      "New",
      (screenId) => opened.push(screenId),
    );
    expect(button?.menu?.map((entry) => entry.label)).toEqual(["t:A", "t:B"]);
    expect(button?.menu?.[0]?.iconKey).toBe("camera");
    button?.menu?.[1]?.onPress();
    expect(opened).toEqual(["b"]);
  });
});
