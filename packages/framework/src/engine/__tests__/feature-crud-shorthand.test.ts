import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import { defineFeature } from "../define-feature.ts";
import { createEntity, createTextField } from "../factories.ts";
import { ANY_USER } from "./_schema-fixtures.ts";
import { stubQuery, stubWrite } from "./boot-fixtures.ts";

const taskEntity = createEntity({
  name: "task",
  table: "crud_shorthand_tasks",
  fields: { title: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
  softDelete: true,
});
const write = { access: { roles: ["Manager"] } } as const;
const read = { access: ANY_USER } as const;

describe("r.crud", () => {
  const operator = { roles: ["Operator"] } as const;
  const auditor = { roles: ["Auditor"] } as const;

  // Write verbs never fall back to the broader read.access.
  test.each([
    [
      "without verbAccess the verbs keep write/read access",
      {},
      { delete: write.access, restore: write.access, list: ANY_USER },
    ],
    [
      "verbAccess overrides the named verbs only",
      { verbAccess: { delete: operator, restore: operator, list: auditor } },
      { delete: operator, restore: operator, list: auditor },
    ],
  ])("registers entity and CRUD handlers: %s", (_case, options, expected) => {
    const feature = defineFeature("tasks", (r) => {
      r.crud(taskEntity, { write, read, ...options });
    });
    const accessOf = (handlers: Readonly<Record<string, { readonly access?: unknown }>> = {}) =>
      Object.fromEntries(Object.entries(handlers).map(([name, { access }]) => [name, access]));

    expect(Object.keys(feature.entities ?? {})).toEqual(["task"]);
    expect(accessOf(feature.writeHandlers)).toEqual({
      "task:create": write.access,
      "task:update": write.access,
      "task:delete": expected.delete,
      "task:restore": expected.restore,
    });
    expect(accessOf(feature.queryHandlers)).toEqual({
      "task:list": expected.list,
      "task:detail": ANY_USER,
    });
  });
});

test.each<[string, (r: FeatureRegistrar<"dup">) => void, RegExp]>([
  [
    "a custom query named like an r.crud handler",
    (r) => {
      r.crud(taskEntity, { write, read });
      r.queryHandler(stubQuery("task:detail", { result: null }));
    },
    /Feature "dup" registers the query handler "task:detail" twice\. r\.crud\(\) for "task" already registers that name; use a distinct name or drop the "detail" verb from r\.crud\./,
  ],
  [
    "r.crud after a custom write handler of the same name",
    (r) => {
      r.entity(taskEntity);
      r.writeHandler(stubWrite("task:create", { access: { roles: ["Admin"] } }));
      r.crud(taskEntity, { write, read });
    },
    /registers the write handler "task:create" twice/,
  ],
  [
    "a plain duplicate custom name",
    (r) => {
      r.queryHandler(stubQuery("lookup", { result: null }));
      r.queryHandler(stubQuery("lookup", { result: null }));
    },
    /Feature "dup" registers the query handler "lookup" twice\. Use a distinct name\./,
  ],
])("duplicate handler names: %s throws", (_case, setup, message) => {
  expect(() => defineFeature("dup", setup)).toThrow(message);
});
