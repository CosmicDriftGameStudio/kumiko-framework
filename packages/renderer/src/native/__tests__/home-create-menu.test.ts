import { describe, expect, test } from "bun:test";
import {
  createButtonFromEntries,
  createFabTargetsOf,
  createMenuButtonOf,
} from "../home-create-menu.ts";
import type { HomeListTarget } from "../home-lists.ts";

function target(name: string, label: string, createCap?: string): HomeListTarget {
  const create = { screenId: `${name}-edit`, label };
  return {
    entry: { qualifiedName: `ops:nav:${name}`, label: name, screen: `ops:screen:${name}` },
    query: "q",
    basePayload: {},
    searchable: false,
    columns: [],
    entityName: undefined,
    creates: [createCap === undefined ? create : { ...create, createCap }],
  } as unknown as HomeListTarget;
}

type Row = [label: string, disabled: true | undefined, subtitle: string | undefined];
test.each<[string, HomeListTarget[], Row[]]>([
  [
    "equal labels get their list's name as subtitle, unique ones stay plain",
    [target("Alarms", "New rule"), target("Mails", "New rule"), target("Notes", "New note")],
    [
      ["New rule", undefined, "Alarms"],
      ["New rule", undefined, "Mails"],
      ["New note", undefined, undefined],
    ],
  ],
  [
    "a blocked entry with an equal label names its list and the reason",
    [target("Alarms", "New rule", "full"), target("Mails", "New rule", "free")],
    [
      ["New rule", true, "Alarms · Limit reached"],
      ["New rule", undefined, "Mails"],
    ],
  ],
  [
    "a blocked entry with its own label names the reason only",
    [target("Monitors", "New monitor", "full"), target("Notes", "New note")],
    [
      ["New monitor", true, "Limit reached"],
      ["New note", undefined, undefined],
    ],
  ],
])("the plus menu: %s, the floating button too", (_name, targets, rows) => {
  const button = createMenuButtonOf(
    targets,
    (key) => key,
    "Create",
    () => {},
    () => undefined,
    (cap) => (cap === "full" ? "Limit reached" : undefined),
  );
  const menu = button?.menu?.map(({ label, disabled, subtitle }) => [label, disabled, subtitle]);
  expect(menu).toEqual(rows);
  const locked = createFabTargetsOf(button).map((fab) => fab.disabled);
  expect(locked).toEqual(rows.map(([, disabled]) => disabled));
});

describe("createButtonFromEntries", () => {
  function buttonOf(...entries: Parameters<typeof createButtonFromEntries>[0]) {
    const opened: string[] = [];
    const open = (screenId: string) => void opened.push(screenId);
    return { opened, button: createButtonFromEntries(entries, (key) => `t:${key}`, "New", open) };
  }

  test("an empty list shows no plus", () => {
    expect(buttonOf().button).toBeUndefined();
  });

  test("one entry opens its screen on the first tap, in the header and the floating button", () => {
    const { button, opened } = buttonOf({ screenId: "new-report", label: "report.new" });
    expect(button?.menu).toBeUndefined();
    expect(button?.label).toBe("t:report.new");
    button?.onPress();
    const fabs = createFabTargetsOf(button);
    expect(fabs).toHaveLength(1);
    fabs[0]?.onPress();
    expect(opened).toEqual(["new-report", "new-report"]);
  });

  test("several entries become a menu in the given order", () => {
    const camera = { screenId: "a", label: "A", iconKey: "camera" };
    const { button, opened } = buttonOf(camera, { screenId: "b", label: "B" });
    expect(button?.menu?.map((entry) => entry.label)).toEqual(["t:A", "t:B"]);
    expect(button?.menu?.[0]?.iconKey).toBe("camera");
    button?.menu?.[1]?.onPress();
    expect(opened).toEqual(["b"]);
  });
});
