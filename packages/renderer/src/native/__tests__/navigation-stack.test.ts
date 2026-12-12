import { describe, expect, test } from "bun:test";
import {
  detailStackOfNarrow,
  narrowStackOfDetail,
  type StackRoute,
  topScreenOf,
} from "../navigation-stack.ts";
import { HOME_SCREEN_ID } from "../shell-shared.ts";

const screenRoute = (key: string, screenId: string): StackRoute => ({
  key,
  name: "screen",
  params: { screenId },
});
const home = screenRoute("h", HOME_SCREEN_ID);
const rowDetail: StackRoute = { key: "rd", name: "rowDetail", params: { detailKey: "k" } };

describe("narrow to wide", () => {
  test("the detail stack starts at the first page after the start page and keeps keys and the pages above", () => {
    const stack = [home, screenRoute("a", "tickets"), rowDetail, screenRoute("b", "notes")];
    expect(detailStackOfNarrow(stack)).toEqual(stack.slice(1));
  });

  test("a start page alone has nothing to carry", () => {
    expect(detailStackOfNarrow([home])).toBeUndefined();
  });
});

describe("wide to narrow", () => {
  test("the start page goes under the detail stack", () => {
    const detail = [screenRoute("a", "tickets"), rowDetail];
    const narrow = narrowStackOfDetail(detail);
    expect(narrow.slice(1)).toEqual(detail);
    expect(narrow[0]).toMatchObject({ name: "screen", params: { screenId: HOME_SCREEN_ID } });
  });

  test("a stack that already starts with the start page gets none added", () => {
    const narrow = narrowStackOfDetail([home, screenRoute("a", "tickets")]);
    expect(narrow.map((route) => route.key)).toEqual(["h", "a"]);
    expect(narrowStackOfDetail(narrowStackOfDetail([screenRoute("a", "tickets")]))).toHaveLength(2);
  });
});

describe("top screen", () => {
  test("skips the detail pages of a record", () => {
    expect(topScreenOf([screenRoute("a", "tickets"), rowDetail])?.screenId).toBe("tickets");
  });
});
