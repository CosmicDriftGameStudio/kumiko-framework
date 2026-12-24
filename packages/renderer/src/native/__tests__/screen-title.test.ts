import { expect, test } from "bun:test";
import { screenTitle } from "../screen-title.ts";

const menu = new Map([["task-edit", "tasks:nav.new"]]);
const noMenu = new Map<string, string>();
const texts: Record<string, string> = {
  "tasks:nav.new": "Neue Aufgabe",
  "screen:task-edit.title": "Aufgabe",
};
const t = (key: string): string => texts[key] ?? key;
const record = { screenId: "task-edit", entityId: "t1" };

test.each<[string, Parameters<typeof screenTitle>, string]>([
  [
    "a menu screen without a record: its menu label",
    [{ screenId: "task-edit" }, menu, t],
    "Neue Aufgabe",
  ],
  ["with a record: the screen's own title", [record, menu, t], "Aufgabe"],
  ["with a record and no own title: nothing", [record, menu, (key) => key], ""],
  ["outside the menu: its own title", [{ screenId: "task-edit" }, noMenu, t], "Aufgabe"],
  ["outside the menu without a title: its id", [{ screenId: "other" }, noMenu, t], "other"],
  [
    "a qualified id: the title of the short one",
    [{ screenId: "tasks:screen:task-edit" }, noMenu, t],
    "Aufgabe",
  ],
])("%s", (_name, [route, labels, translate], title) => {
  expect(screenTitle(route, labels, translate)).toBe(title);
});
