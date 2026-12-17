import { describe, expect, test } from "bun:test";
import { shareStructure } from "../share-structure.ts";

type Page = { rows: { id: string; title: string; tags?: string[] }[]; total: number };

const page = (): Page => ({
  rows: [
    { id: "a", title: "A", tags: ["x"] },
    { id: "b", title: "B", tags: [] },
    { id: "c", title: "C" },
  ],
  total: 3,
});

describe("shareStructure", () => {
  test("an equal answer returns the old reference", () => {
    const previous = page();
    expect(shareStructure(previous, page())).toBe(previous);
  });

  test("one changed row keeps the identity of every other row and of the unchanged branches", () => {
    const previous = page();
    const next = page();
    next.rows[1] = { id: "b", title: "B2", tags: [] };
    const shared = shareStructure(previous, next) as Page;
    expect(shared).not.toBe(previous);
    expect(shared.rows[0]).toBe(previous.rows[0]);
    expect(shared.rows[1]).not.toBe(previous.rows[1]);
    expect(shared.rows[2]).toBe(previous.rows[2]);
    expect(shared.rows[1]?.tags).toBe(previous.rows[1]?.tags);
    expect(shared).toEqual(next);
  });

  test("an inserted row does not cost the other rows their identity", () => {
    const previous = page();
    const next = page();
    next.rows.splice(1, 0, { id: "new", title: "N" });
    next.total = 4;
    const shared = shareStructure(previous, next) as Page;
    expect(shared.rows.map((row) => row.id)).toEqual(["a", "new", "b", "c"]);
    expect(shared.rows[0]).toBe(previous.rows[0]);
    expect(shared.rows[2]).toBe(previous.rows[1]);
    expect(shared.rows[3]).toBe(previous.rows[2]);
  });

  test("a removed row is the only difference: the rest keeps identity, the array is new", () => {
    const previous = page();
    const next = page();
    next.rows.pop();
    const shared = shareStructure(previous, next) as Page;
    expect(shared.rows).not.toBe(previous.rows);
    expect(shared.rows[0]).toBe(previous.rows[0]);
    expect(shared.rows[1]).toBe(previous.rows[1]);
  });

  test("reordered rows with the same content give a new array of the old rows", () => {
    const previous = page();
    const next = { ...page(), rows: page().rows.reverse() };
    const shared = shareStructure(previous, next) as Page;
    expect(shared.rows).not.toBe(previous.rows);
    expect(shared.rows[0]).toBe(previous.rows[2]);
  });

  test("arrays without unique ids are compared by position", () => {
    const previous = { list: [{ id: 1 }, { id: 1 }, [1, 2]] };
    const same = shareStructure(previous, { list: [{ id: 1 }, { id: 1 }, [1, 2]] });
    expect(same).toBe(previous);
    const changed = shareStructure(previous, { list: [{ id: 1 }, { id: 1 }, [1, 3]] }) as {
      list: unknown[];
    };
    expect(changed.list[0]).toBe(previous.list[0]);
    expect(changed.list[2]).not.toBe(previous.list[2]);
  });

  test("nested objects share unchanged subtrees", () => {
    const previous = { a: { b: { c: [1, 2, { d: 1 }] }, e: "x" }, f: null };
    const next = { a: { b: { c: [1, 2, { d: 1 }] }, e: "y" }, f: null };
    const shared = shareStructure(previous, next) as typeof previous;
    expect(shared).not.toBe(previous);
    expect(shared.a.b).toBe(previous.a.b);
  });

  test("a key that appears or disappears is a change", () => {
    expect(shareStructure({ a: 1 }, { a: 1, b: 2 })).toEqual({ a: 1, b: 2 });
    const previous = { a: 1, b: 2 };
    expect(shareStructure(previous, { a: 1 })).not.toBe(previous);
  });

  test("non-JSON values are compared by identity", () => {
    const previous = { at: new Date(0), fn: () => 1 };
    const sameValueNewDate = { at: new Date(0), fn: previous.fn };
    const shared = shareStructure(previous, sameValueNewDate) as typeof previous;
    expect(shared).not.toBe(previous);
    expect(shared.at).toBe(sameValueNewDate.at);
    expect(shared.fn).toBe(previous.fn);

    const date = new Date(5);
    expect(shareStructure({ at: date }, { at: date })).toStrictEqual({ at: date });
    expect(Object.is(shareStructure(Number.NaN, Number.NaN), Number.NaN)).toBe(true);
  });

  test("different kinds and primitives return the new value", () => {
    expect(shareStructure([1], { 0: 1 })).toEqual({ 0: 1 });
    expect(shareStructure(undefined, { a: 1 })).toEqual({ a: 1 });
    expect(shareStructure("a", "b")).toBe("b");
    expect(shareStructure(null, null)).toBeNull();
  });

  test("a JSON key named __proto__ stays an own property", () => {
    const next = JSON.parse('{"__proto__":{"x":1},"y":1}');
    const shared = shareStructure({ y: 2 }, next);
    expect(Object.getPrototypeOf(shared)).toBe(Object.prototype);
    expect(Object.hasOwn(shared as object, "__proto__")).toBe(true);
  });
});
