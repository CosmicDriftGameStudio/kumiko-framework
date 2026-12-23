import { describe, expect, test } from "bun:test";
import { createRegistry, defineFeature } from "../index.ts";
import type { ValidationError } from "../validation.ts";
import { runValidation } from "../validation.ts";
import { textEntity } from "./boot-fixtures.ts";

type Handler = (data: Record<string, unknown>) => ValidationError[] | null;

const required =
  (field: string, error = "required"): Handler =>
  (data) =>
    data[field] ? null : [{ field, error }];
const rejecting =
  (field: string): Handler =>
  (data) =>
    data[field] ? [{ field, error: `bad_${field}` }] : null;
const validating = (name: string, target: string, ...handlers: Handler[]) =>
  defineFeature(name, (r) => {
    for (const handler of handlers) r.hook({ type: "validation", target, handler });
  });

describe("validation hooks", () => {
  test("r.hook registers validation hook", () => {
    const feature = defineFeature("test", (r) => {
      r.entity(textEntity("user", ["email"], "Users"));
      r.hook({ type: "validation", target: "user:create", handler: required("email") });
    });

    expect(Object.keys(feature.hooks?.["validation"] ?? {})).toEqual(["user:create"]);
  });

  test("two validation hooks on one target both run", () => {
    const registry = createRegistry([
      validating("test", "user:update", rejecting("a"), rejecting("b")),
    ]);
    const run = (data: Record<string, unknown>) =>
      runValidation(registry, "test:write:user:update", data);
    expect(run({ a: 1 })).toEqual([{ field: "a", error: "bad_a" }]);
    expect(run({ b: 1 })).toEqual([{ field: "b", error: "bad_b" }]);
    expect(run({})).toBeNull();
  });

  test("runValidation returns null when valid", () => {
    const registry = createRegistry([validating("test", "user:create", () => null)]);
    const result = runValidation(registry, "test:write:user:create", { email: "a@b.de" });
    expect(result).toBeNull();
  });

  test("runValidation returns errors when invalid", () => {
    const registry = createRegistry([validating("test", "user:create", required("email"))]);
    const result = runValidation(registry, "test:write:user:create", {});
    expect(result).toEqual([{ field: "email", error: "required" }]);
  });

  test("runValidation scoped to feature", () => {
    const registry = createRegistry([
      validating("a", "task:create", required("name")),
      validating("b", "task:create", required("age")),
    ]);
    const resultA = runValidation(registry, "a:write:task:create", {});
    expect(resultA).toEqual([{ field: "name", error: "required" }]);

    const resultB = runValidation(registry, "b:write:task:create", {});
    expect(resultB).toEqual([{ field: "age", error: "required" }]);
  });

  test("runValidation returns null for unknown hook", () => {
    const registry = createRegistry([defineFeature("test", () => {})]);
    expect(runValidation(registry, "test:write:nonexistent", {})).toBeNull();
  });
});
