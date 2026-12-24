import { describe, expect, expectTypeOf, test } from "bun:test";
import type { LongTextFieldDef } from "@cosmicdrift/kumiko-types/fields";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import {
  createBooleanField,
  createEntity,
  createLocatedTimestampField,
  createLongTextField,
  createNumberField,
  createReferenceField,
  createSelectField,
  createTextField,
  createTimestampField,
  createTzField,
} from "../factories.ts";
import { textEntity } from "./boot-fixtures.ts";

const plain = { personal: false, reason: "test_fixture" } as const;
const stored = { allowPlaintext: "test_fixture" };
const text = {
  type: "text",
  required: false,
  maxLength: 200,
  searchable: false,
  sortable: false,
};
const longText = { type: "longText", required: false };
const timestamp = { type: "timestamp", required: false };
const located = { type: "locatedTimestamp", required: false };
const anonymize = () => "[ANONYMIZED]";

// Exact shapes: an extra flag (pii, lookupable, searchable) changes storage, so its absence counts.
test.each<[string, object, object]>([
  ["text", createTextField(plain), { ...text, ...stored }],
  [
    "text with overrides",
    createTextField({
      searchable: true,
      sortable: true,
      maxLength: 500,
      format: "email",
      ...plain,
    }),
    { ...text, ...stored, searchable: true, sortable: true, maxLength: 500, format: "email" },
  ],
  ["boolean", createBooleanField(), { type: "boolean", required: false, default: false }],
  [
    "select",
    createSelectField({ options: ["A", "B", "C"] }),
    { type: "select", required: false, options: ["A", "B", "C"] },
  ],
  ["number", createNumberField(), { type: "number", required: false }],
  [
    "number with a fixed unit",
    createNumberField({ unit: "km" }),
    { type: "number", required: false, unit: "km" },
  ],
  [
    "number with the unit in a sibling field",
    createNumberField({ unit: { field: "mileageUnit" } }),
    { type: "number", required: false, unit: { field: "mileageUnit" } },
  ],
  [
    "longText with overrides",
    createLongTextField({ maxLength: 1_000_000, encrypted: true, sensitive: true, ...plain }),
    { ...longText, ...stored, maxLength: 1_000_000, encrypted: true, sensitive: true },
  ],
  ["timestamp", createTimestampField(), timestamp],
  [
    "required timestamp",
    createTimestampField({ required: true }),
    { ...timestamp, required: true },
  ],
  [
    "timestamp with locatedBy",
    createTimestampField({ locatedBy: "myTz" }),
    { ...timestamp, locatedBy: "myTz" },
  ],
  [
    "sensitive timestamp",
    createTimestampField({ sensitive: true }),
    { ...timestamp, sensitive: true },
  ],
  ["tz", createTzField(), { type: "tz", required: false }],
  [
    "tz with overrides",
    createTzField({ required: true, access: { read: ["Admin"] } }),
    { type: "tz", required: true, access: { read: ["Admin"] } },
  ],
  // One field, not an at/tz pair: columns and API fields are derived from it.
  ["locatedTimestamp", createLocatedTimestampField(), located],
  [
    "locatedTimestamp with overrides",
    createLocatedTimestampField({
      required: true,
      sensitive: true,
      access: { read: ["Dispatcher"] },
    }),
    { ...located, required: true, sensitive: true, access: { read: ["Dispatcher"] } },
  ],
  [
    "reference",
    createReferenceField({ entity: "team" }),
    { type: "reference", entity: "team", required: false },
  ],
  [
    "reference with overrides",
    createReferenceField({
      entity: "member",
      personal: "ref",
      labelField: "name",
      multiple: true,
      required: true,
    }),
    {
      type: "reference",
      entity: "member",
      labelField: "name",
      multiple: true,
      required: true,
      subjectRef: true,
    },
  ],
  [
    "plaintext reference",
    createReferenceField({ entity: "team", ...plain }),
    { type: "reference", entity: "team", required: false, ...stored },
  ],
  [
    "reference to user",
    createReferenceField({ entity: "user" }),
    { type: "reference", entity: "user", required: false, subjectRef: true },
  ],
  [
    "reference to user:user",
    createReferenceField({ entity: "user:user" }),
    { type: "reference", entity: "user:user", required: false, subjectRef: true },
  ],

  [
    'text of the row itself, find: "exact"',
    createTextField({ personal: "self", find: "exact" }),
    { ...text, pii: true, lookupable: true },
  ],
  [
    'text of the row itself, find: "fuzzy"',
    createTextField({ personal: "self", find: "fuzzy" }),
    { ...text, pii: true, lookupable: true, searchable: true },
  ],
  [
    'text of the row itself, find: "none", other options kept',
    createTextField({ personal: "self", find: "none", anonymize, maxLength: 500 }),
    { ...text, pii: true, anonymize, maxLength: 500 },
  ],
  [
    'text of the row itself, find: "secret"',
    createTextField({ personal: "self", find: "secret" }),
    { ...text, pii: true, sensitive: true },
  ],
  [
    "text of the tenant",
    createTextField({ personal: "tenant", find: "exact" }),
    { ...text, tenantOwned: true, lookupable: true },
  ],
  [
    "text of another user",
    createTextField({ personal: { of: "ownerId" }, find: "exact" }),
    { ...text, userOwned: { ownerField: "ownerId" }, lookupable: true },
  ],
  [
    'text of another user, whenAbsent: "tenant"',
    createTextField({ personal: { of: "ownerId", whenAbsent: "tenant" }, find: "none" }),
    { ...text, userOwned: { ownerField: "ownerId", whenAbsent: "tenant" } },
  ],
  [
    'text of another user, whenAbsent: "self"',
    createTextField({ personal: { of: "ownerId", whenAbsent: "self" }, find: "none" }),
    { ...text, userOwned: { ownerField: "ownerId", whenAbsent: "self" } },
  ],
  ["text holding a user id", createTextField({ personal: "ref" }), { ...text, subjectRef: true }],
  [
    'longText of the row itself, find: "none"',
    createLongTextField({ personal: "self", find: "none" }),
    { ...longText, pii: true },
  ],
  [
    'longText of the row itself, find: "secret"',
    createLongTextField({ personal: "self", find: "secret" }),
    { ...longText, pii: true, sensitive: true },
  ],
  [
    'longText, find: "fuzzy": searchable without a blind-index lookup',
    createLongTextField({ personal: "tenant", find: "fuzzy" }),
    { ...longText, tenantOwned: true, searchable: true },
  ],
  [
    "timestamp of the row itself",
    createTimestampField({ personal: "self" }),
    { ...timestamp, pii: true },
  ],
  ["plaintext timestamp", createTimestampField(plain), { ...timestamp, ...stored }],
])("%s", (_case, field, expected) => {
  expect(field).toEqual(expected);
});

test("entities are hard-deleted unless softDelete is set", () => {
  const user = { name: "user", table: "Users", fields: {} };
  expect(createEntity(user).softDelete).toBe(false);
  expect(createEntity({ ...user, softDelete: true }).softDelete).toBe(true);
});

const noStance = /must declare an explicit personal-data stance/;

// Fail-closed twice: the compiler rejects a missing stance, the runtime gate catches untyped callers.
test.each<[string, () => object, RegExp]>([
  [
    "text without options",
    () =>
      // @ts-expect-error overrides (with a personal stance) are required
      createTextField(),
    noStance,
  ],
  [
    "text without `personal`",
    () =>
      // @ts-expect-error `personal` is required on the options object
      createTextField({ required: true }),
    /createTextField\(\.\.\.\) must declare an explicit personal-data stance/,
  ],
  [
    "text with null options from untyped JS",
    () => createTextField(null as unknown as Parameters<typeof createTextField>[0]),
    noStance,
  ],
  [
    "text with personal: null from untyped JS",
    () => createTextField({ personal: null } as unknown as Parameters<typeof createTextField>[0]),
    noStance,
  ],
  [
    "a named subject without `find`",
    () =>
      // @ts-expect-error `find` is required alongside a named subject
      createTextField({ personal: "self" }),
    noStance,
  ],
  [
    "personal: false without a reason",
    () =>
      // @ts-expect-error `reason` is required alongside `personal: false`
      createTextField({ personal: false }),
    noStance,
  ],
  [
    "longText without options",
    () =>
      // @ts-expect-error overrides (with a personal stance) are required
      createLongTextField(),
    noStance,
  ],
  [
    'longText with find: "exact", which only text supports',
    () =>
      createLongTextField({
        personal: "self",
        // @ts-expect-error "exact" is not a LongTextFindability
        find: "exact",
      }),
    noStance,
  ],
  [
    "whenAbsent on the row's own id, which is never absent",
    () => createTextField({ personal: { of: "id", whenAbsent: "tenant" }, find: "none" }),
    /whenAbsent/,
  ],
  [
    "a plaintext reference to the user entity",
    () => createReferenceField({ entity: "user:user", ...plain }),
    /not allowed for a reference to the user entity/,
  ],
])("%s throws", (_case, create, message) => {
  expect(create).toThrow(message);
});

test.each([
  "must declare an explicit personal-data stance",
  'personal: "self"',
  'personal: "tenant"',
  'personal: { of: "<ownerField>" }',
  'personal: "ref"',
  "personal: false, reason:",
])("the error for an invalid stance names `%s`", (hint) => {
  expect(() =>
    createTextField({
      // @ts-expect-error "yes" is not a valid personal stance
      personal: "yes",
    }),
  ).toThrow(hint);
});

describe("longText types", () => {
  test("required: true and the type name stay literals", () => {
    const field = createLongTextField({ required: true, ...plain });
    expect(field.required).toBe(true);
    expectTypeOf(field.required).toEqualTypeOf<true>();
    const type: LongTextFieldDef["type"] = "longText";
    expect(field.type).toBe(type);
  });

  // Only the type refuses these flags; at runtime the field is still created.
  test("sortable, searchable, filterable and format do not compile", () => {
    const fields = [
      // @ts-expect-error sortable is not allowed on longText
      createLongTextField({ sortable: true, ...plain }),
      // @ts-expect-error searchable is not allowed on longText
      createLongTextField({ searchable: true, ...plain }),
      // @ts-expect-error filterable is not allowed on longText
      createLongTextField({ filterable: true, ...plain }),
      // @ts-expect-error format is not allowed on longText
      createLongTextField({ format: "email", ...plain }),
    ];
    for (const field of fields) expect(field).toMatchObject(longText);
  });
});

describe("boot of references to the user entity", () => {
  const named = textEntity("user", ["name"]);
  const access = { roles: ["Admin"] };
  const crud = { write: { access }, read: { access } };
  const users = defineFeature("user", (r) => {
    r.crud(named, crud);
  });
  const booting = (approvedBy: ReturnType<typeof createReferenceField>) => () =>
    validateBoot([
      users,
      defineFeature("test", (r) => {
        r.requires({ features: ["user"] });
        r.crud({ ...named, name: "team" }, crud);
        r.entity(createEntity({ name: "note", fields: { approvedBy } }));
      }),
    ]);

  test("a hand-built plaintext one fails", () => {
    const reference = { type: "reference", entity: "user:user", required: false } as const;
    expect(booting({ ...reference, allowPlaintext: "is_business_data" })).toThrow(
      /personal: "ref"/,
    );
  });

  test.each([
    ["the factory's user reference", createReferenceField({ entity: "user:user" })],
    ["a plaintext reference to another entity", createReferenceField({ entity: "team", ...plain })],
  ])("%s boots", (_case, field) => {
    expect(booting(field)).not.toThrow();
  });
});
