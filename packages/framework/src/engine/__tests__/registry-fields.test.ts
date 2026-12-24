import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import {
  createBooleanField,
  createEntity,
  createRegistry,
  createTextField,
  defineFeature,
} from "../index.ts";
import type { EntityDefinition } from "../types/fields.ts";
import { stubQuery, stubWrite, textEntity } from "./boot-fixtures.ts";

type Setup = (r: FeatureRegistrar<"hr">) => void;

const plain = { personal: false, reason: "test_fixture" } as const;
const entityOf = (name: string, fields: EntityDefinition["fields"]): EntityDefinition =>
  createEntity({ name, table: `${name}s`, fields });
const registryOf = (setup: Setup) => createRegistry([defineFeature("hr", setup)]);
const registryWith = (...entities: EntityDefinition[]) =>
  registryOf((r) => {
    for (const entity of entities) r.entity(entity);
  });

type ReferenceOptions = {
  labelField?: string;
  searchable?: true;
  sortable?: true;
  multiple?: true;
  optionsQuery?: string;
};
const reference = (entity: string, options: ReferenceOptions) => ({
  type: "reference" as const,
  entity,
  ...options,
});
const customer = textEntity("customer", ["name"], "Customers");
const contact = (find: "exact" | "fuzzy") =>
  entityOf("contact", { displayName: createTextField({ personal: "self", find }) });

describe("searchable and sortable fields", () => {
  // The search index and ORDER BY read the field getters; a reference resolves through its
  // target's label instead and must not leak into them.
  test("plain fields and references are listed apart", () => {
    const registry = registryWith(
      customer,
      entityOf("order", {
        note: createTextField({ searchable: true, ...plain }),
        code: createTextField({ sortable: true, ...plain }),
        title: createTextField({ searchable: true, sortable: true, ...plain }),
        internal: createTextField(plain),
        isPaid: createBooleanField(),
        buyerId: reference("customer", { labelField: "name", searchable: true }),
        payerId: reference("customer", { labelField: "name", sortable: true }),
      }),
    );
    const toCustomer = { targetEntityName: "customer", labelField: "name" };

    expect(registry.getSearchableFields("order")).toEqual(["note", "title"]);
    expect(registry.getSortableFields("order")).toEqual(["code", "title"]);
    expect(registry.getSearchableReferences("order")).toEqual([
      { fieldName: "buyerId", ...toCustomer },
    ]);
    expect(registry.getSortableReferences("order")).toEqual([
      { fieldName: "payerId", ...toCustomer },
    ]);
  });

  test("an unknown entity has none", () => {
    const registry = registryWith(customer);
    expect(registry.getSearchableFields("nonexistent")).toEqual([]);
    expect(registry.getSortableFields("nonexistent")).toEqual([]);
    expect(registry.getSearchableReferences("nonexistent")).toEqual([]);
    expect(registry.getSortableReferences("nonexistent")).toEqual([]);
  });

  test("a cross-feature reference resolves to its bare entity name", () => {
    const users = defineFeature("users", (r) => {
      r.entity(textEntity("user", ["email"], "Users"));
    });
    const crm = defineFeature("crm", (r) => {
      const ownerId = reference("users:user", { labelField: "email", sortable: true });
      r.entity(entityOf("ticket", { ownerId }));
    });
    expect(createRegistry([users, crm]).getSortableReferences("ticket")).toEqual([
      { fieldName: "ownerId", targetEntityName: "user", labelField: "email" },
    ]);
  });

  test("optionsQuery leaves search and sort on the labelField column", () => {
    const registry = registryOf((r) => {
      r.entity(customer);
      r.queryHandler(stubQuery("customer:options", { result: [] }));
      const customerId = reference("customer", {
        labelField: "name",
        optionsQuery: "hr:query:customer:options",
        searchable: true,
        sortable: true,
      });
      r.entity(entityOf("order", { customerId }));
    });
    const expected = [
      { fieldName: "customerId", targetEntityName: "customer", labelField: "name" },
    ];
    expect(registry.getSortableReferences("order")).toEqual(expected);
    expect(registry.getSearchableReferences("order")).toEqual(expected);
  });

  const encryptedCustomer = entityOf("customer", {
    name: createTextField({ ...plain, encrypted: true }),
  });
  test.each<[string, EntityDefinition, ReferenceOptions, RegExp]>([
    ["searchable without explicit labelField", customer, { searchable: true }, /labelField/],
    [
      "searchable combined with multiple",
      customer,
      { labelField: "name", searchable: true, multiple: true },
      /multiple/,
    ],
    [
      "searchable onto an encrypted labelField",
      encryptedCustomer,
      { labelField: "name", searchable: true },
      /encrypted\/PII/,
    ],
    [
      'searchable onto a PII labelField without find: "fuzzy" (no plaintext index)',
      contact("exact"),
      { labelField: "displayName", searchable: true },
      /encrypted\/PII/,
    ],
    ["sortable without explicit labelField", customer, { sortable: true }, /labelField/],
    ["sortable with labelField 'id'", customer, { labelField: "id", sortable: true }, /labelField/],
    [
      "sortable combined with multiple",
      customer,
      { labelField: "name", sortable: true, multiple: true },
      /multiple/,
    ],
  ])("a reference that is %s fails the boot", (_case, target, options, message) => {
    const order = entityOf("order", { targetId: reference(target.name, options) });
    expect(() => registryWith(target, order)).toThrow(message);
  });

  test('a searchable reference to a PII labelField with find: "fuzzy" boots', () => {
    const targetId = reference("contact", { labelField: "displayName", searchable: true });
    expect(() => registryWith(contact("fuzzy"), entityOf("order", { targetId }))).not.toThrow();
  });
});

describe("handlers of a feature with field access rules must be entity-mapped", () => {
  const salary =
    (access: Parameters<typeof createTextField>[0]["access"], ...writes: string[]): Setup =>
    (r) => {
      r.entity(entityOf("employee", { salary: createTextField({ access, ...plain }) }));
      for (const name of writes) r.writeHandler(stubWrite(name, { data: null }));
    };
  const unmapped = /hr:write:promote.*not mapped.*entity:verb/i;

  test.each<[string, Setup, RegExp]>([
    ["an unmapped write handler, role list", salary({ write: ["Admin"] }, "promote"), unmapped],
    [
      "an unmapped write handler, read map",
      salary({ read: { Admin: "all" } }, "promote"),
      unmapped,
    ],
    [
      "an unmapped write handler, write map",
      salary({ write: { Admin: "all" } }, "promote"),
      unmapped,
    ],
    [
      "a query on a misspelled entity",
      (r) => {
        salary({ read: ["Admin"] }, "employee:create")(r);
        r.queryHandler(stubQuery("emp:list", { result: [] }));
      },
      /emp:list.*entity-bound.*no matching entity/i,
    ],
  ])("%s is rejected", (_case, setup, message) => {
    expect(() => registryOf(setup)).toThrow(message);
  });

  test.each<[string, Setup]>([
    ["an unmapped handler without any rule", salary(undefined, "reset")],
    ["an unmapped handler, the map restricts nobody", salary({ write: {} }, "promote")],
    ["a mapped handler", salary({ write: ["Admin"] }, "employee:promote")],
    [
      "queries that declare an unfiltered result",
      (r) => {
        const unfilteredResult = { reason: "returns a fixed aggregate, no employee rows" };
        salary({ read: ["Admin"] }, "employee:create")(r);
        r.queryHandler({ ...stubQuery("dashboard", { result: { total: 42 } }), unfilteredResult });
        r.queryHandler({ ...stubQuery("orgChart", { result: [] }), unfilteredResult });
      },
    ],
  ])("%s is accepted", (_case, setup) => {
    expect(() => registryOf(setup)).not.toThrow();
  });
});

describe("custom queries in a feature with a writeOnly field", () => {
  type QueryExtras = { resultEntity?: string; unfilteredResult?: { reason: string } };
  const vault = (name: string, extras: QueryExtras) => () =>
    registryOf((r) => {
      const apiKey = createTextField({ personal: "tenant", find: "secret", writeOnly: true });
      r.entity(entityOf("secret", { apiKey }));
      r.queryHandler({ ...stubQuery(name), ...extras });
    });
  const countOnly = { reason: "returns only a count, never secret rows" };

  test.each<[string, string, QueryExtras, RegExp]>([
    ["no declaration", "overview", {}, /hr:query:overview.*declares no resultEntity/i],
    [
      "no declaration on an unmapped colon query",
      "report:overview",
      {},
      /hr:query:report:overview.*declares no resultEntity/i,
    ],
    [
      "a placeholder reason",
      "overview",
      { unfilteredResult: { reason: "todo" } },
      /unfilteredResult/,
    ],
    [
      "an unregistered resultEntity",
      "overview",
      { resultEntity: "ghost" },
      /resultEntity "ghost" is not a registered entity/,
    ],
    [
      "both declarations",
      "overview",
      { resultEntity: "secret", unfilteredResult: countOnly },
      /both resultEntity and unfilteredResult/,
    ],
  ])("%s fails the boot", (_case, name, extras, message) => {
    expect(vault(name, extras)).toThrow(message);
  });

  test.each<[string, string, QueryExtras]>([
    ["an entity-mapped colon query", "secret:overview", {}],
    ["resultEntity", "overview", { resultEntity: "secret" }],
  ])("%s boots", (_case, name, extras) => {
    expect(vault(name, extras)).not.toThrow();
  });
});
