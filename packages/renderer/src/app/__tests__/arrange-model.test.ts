import { describe, expect, test } from "bun:test";
import { type ArrangeRow, arrangePositionOf, arrangeTargetAt } from "../arrange-model.ts";

const row = (id: string, parentId: string | null, top: number): ArrangeRow => ({
  id,
  parentId,
  top,
  height: 40,
});

// shop (open: web, pay) · portal (open: api, mail) · archive (folded)
const rows = [
  row("shop", null, 0),
  row("web", "shop", 40),
  row("pay", "shop", 80),
  row("portal", null, 120),
  row("api", "portal", 160),
  row("mail", "portal", 200),
  row("archive", null, 240),
];

describe("arrangeTargetAt", () => {
  test("a sub-row changes its order inside its group", () => {
    expect(arrangeTargetAt(rows, "mail", 165)).toEqual({ parentId: "portal", beforeId: "api" });
  });
  test("a sub-row dropped on the lower half of another group's last sub-row goes to its end", () => {
    expect(arrangeTargetAt(rows, "mail", 110)).toEqual({ parentId: "shop", beforeId: null });
  });
  test("a sub-row dropped on an open group's own row becomes its first", () => {
    expect(arrangeTargetAt(rows, "mail", 20)).toEqual({ parentId: "shop", beforeId: "web" });
  });
  test("a sub-row dropped on a folded group goes to its end", () => {
    expect(arrangeTargetAt(rows, "mail", 270)).toEqual({ parentId: "archive", beforeId: null });
  });
  test("above the first row a sub-row lands in the first group", () => {
    expect(arrangeTargetAt(rows, "mail", -30)).toEqual({ parentId: "shop", beforeId: "web" });
  });
  test("a group only changes its order, also over another group's sub-rows", () => {
    expect(arrangeTargetAt(rows, "archive", 50)).toEqual({ parentId: null, beforeId: "shop" });
    expect(arrangeTargetAt(rows, "archive", 100)).toEqual({ parentId: null, beforeId: "portal" });
    expect(arrangeTargetAt(rows, "shop", 400)).toEqual({ parentId: null, beforeId: null });
  });
  test("an unknown row has no target", () => {
    expect(arrangeTargetAt(rows, "gone", 50)).toBeUndefined();
  });
});

describe("arrangePositionOf", () => {
  test("names the next sibling, and none for the last one", () => {
    expect(arrangePositionOf(rows, "shop")).toEqual({ parentId: null, beforeId: "portal" });
    expect(arrangePositionOf(rows, "mail")).toEqual({ parentId: "portal", beforeId: null });
  });
});
