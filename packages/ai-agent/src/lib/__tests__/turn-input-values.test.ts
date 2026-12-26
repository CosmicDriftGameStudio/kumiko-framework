import { describe, expect, test } from "bun:test";
import { formPrefillValues, inputValues, proposedFieldValues } from "../turn-input-values.ts";

test("formPrefillValues keeps the rows of a list and reads primitives as text", () => {
  const rows = [{ componentId: "c-1", state: "down" }];
  expect(formPrefillValues({ title: "Down", count: 2, rows, nested: { a: 1 } })).toEqual({
    title: "Down",
    count: "2",
    rows,
  });
});

describe("inputValues", () => {
  test("stringifies string/number/boolean fields", () => {
    expect(inputValues({ name: "task", count: 3, done: false })).toEqual({
      name: "task",
      count: "3",
      done: "false",
    });
  });

  test("drops object/array/null/undefined fields instead of stringifying them into noise", () => {
    expect(
      inputValues({ id: "1", nested: { a: 1 }, tags: ["x"], missing: null, absent: undefined }),
    ).toEqual({ id: "1" });
  });

  test("empty input maps to an empty object", () => {
    expect(inputValues({})).toEqual({});
  });
});

describe("proposedFieldValues", () => {
  test("lifts an update's changes next to its id and version", () => {
    expect(proposedFieldValues({ id: "r1", version: 2, changes: { status: "active" } })).toEqual({
      id: "r1",
      version: 2,
      status: "active",
    });
  });

  test("changes cannot replace the top-level id or version", () => {
    expect(
      proposedFieldValues({
        id: "r1",
        version: 2,
        changes: { id: "r2", version: 9, status: "active" },
      }),
    ).toEqual({ id: "r1", version: 2, status: "active" });
  });

  test("a top-level field beside changes is dropped, the update schema strips it", () => {
    expect(
      proposedFieldValues({ id: "r1", version: 2, price: 100, changes: { status: "active" } }),
    ).toEqual({ id: "r1", version: 2, status: "active" });
  });

  test("on a collision the value in changes wins, since that is the one the update writes", () => {
    expect(
      proposedFieldValues({ id: "r1", version: 2, status: "draft", changes: { status: "active" } }),
    ).toEqual({ id: "r1", version: 2, status: "active" });
  });

  test("a create input with an object field named changes keeps all its fields", () => {
    const input = { amount: 100, recipient: "acme", changes: { note: "x" } };
    expect(proposedFieldValues(input)).toBe(input);
  });

  test("an input without a changes object stays as it is", () => {
    const input = { name: "x", changes: ["a"] };
    expect(proposedFieldValues(input)).toBe(input);
  });
});
