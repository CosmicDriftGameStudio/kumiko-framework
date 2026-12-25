import { describe, expect, test } from "bun:test";
import {
  createNavigationBuffer,
  entriesDownTo,
  mergeSearchParams,
  type PlanRoute,
  planNavigation,
} from "../navigation-plan.ts";

const menu: PlanRoute = { key: "k-menu", target: { screenId: "home" } };
const list: PlanRoute = { key: "k-list", target: { screenId: "incidents" } };
const form: PlanRoute = { key: "k-form", target: { screenId: "incident-new" } };

describe("entriesDownTo", () => {
  test("counts every stack entry between the current one and the target, also one a plan skips", () => {
    expect(entriesDownTo(["k-menu", "k-list", "k-detail", "k-form"], "k-form", "k-list")).toBe(2);
    expect(entriesDownTo(["k-menu", "k-list", "k-form"], "k-form", "k-list")).toBe(1);
  });

  test("an unknown entry leaves the count to the plan", () => {
    expect(entriesDownTo(["k-menu", "k-list"], "k-gone", "k-list")).toBeUndefined();
  });
});

describe("planNavigation", () => {
  test("a target below the current entry is popped to, counting the entries in between", () => {
    expect(planNavigation([menu, list, form], "k-form", { screenId: "incidents" }, false)).toEqual({
      kind: "pop",
      count: 1,
      targetKey: "k-list",
    });
    expect(planNavigation([menu, list, form], "k-form", { screenId: "home" }, true)).toEqual({
      kind: "pop",
      count: 2,
      targetKey: "k-menu",
    });
  });

  test("the nearest match wins and workspace and entity must match too", () => {
    const first: PlanRoute = { key: "a", target: { screenId: "detail", entityId: "1" } };
    const second: PlanRoute = { key: "b", target: { screenId: "detail", entityId: "2" } };
    expect(
      planNavigation([first, second, form], "k-form", { screenId: "detail", entityId: "1" }, false),
    ).toEqual({ kind: "pop", count: 2, targetKey: "a" });
    expect(
      planNavigation([first, form], "k-form", { screenId: "detail", entityId: "9" }, false),
    ).toEqual({ kind: "push" });
  });

  test("a form without its target in the stack is replaced, another page is pushed on", () => {
    expect(planNavigation([menu, list, form], "k-form", { screenId: "other" }, true)).toEqual({
      kind: "replace",
    });
    expect(planNavigation([menu, list], "k-list", { screenId: "other" }, false)).toEqual({
      kind: "push",
    });
  });
});

describe("mergeSearchParams", () => {
  test("sets keys, keeps the rest and null removes a key", () => {
    expect(mergeSearchParams({ a: "1", b: "2" }, { b: null, c: "3" })).toEqual({ a: "1", c: "3" });
  });
});

describe("navigation buffer", () => {
  const flushed = () => new Promise<void>((resolve) => queueMicrotask(resolve));

  test("search params set in the same tick go to the queued target, not the current entry", async () => {
    const executed: unknown[] = [];
    const buffer = createNavigationBuffer<{
      screenId: string;
      searchParams?: Record<string, string>;
    }>((navigation) => executed.push(navigation));
    buffer.queue("push", { screenId: "form", searchParams: { keep: "1", drop: "x" } });
    expect(buffer.mergeSearchParams({ incidentId: "7", drop: null })).toBe(true);
    expect(executed).toStrictEqual([]);
    await flushed();
    expect(executed).toEqual([
      { kind: "push", target: { screenId: "form", searchParams: { keep: "1", incidentId: "7" } } },
    ]);
    expect(buffer.mergeSearchParams({ late: "1" })).toBe(false);
  });

  test("a second navigation runs the first one before it", async () => {
    const executed: string[] = [];
    const buffer = createNavigationBuffer<{ screenId: string }>((navigation) =>
      executed.push(navigation.target.screenId),
    );
    buffer.queue("push", { screenId: "one" });
    buffer.queue("replace", { screenId: "two" });
    expect(executed).toEqual(["one"]);
    await flushed();
    expect(executed).toEqual(["one", "two"]);
  });
});
