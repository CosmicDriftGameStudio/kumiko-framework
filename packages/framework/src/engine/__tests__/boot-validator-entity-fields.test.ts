import { describe, expect, test } from "bun:test";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import {
  createDateField,
  createEntity,
  createSelectField,
  createTextField,
  createTimestampField,
  createTzField,
} from "../factories.ts";
import { rawBooting } from "./boot-fixtures.ts";
import { plaintextText } from "./plaintext-fields.ts";

type Fields = EntityDefinition["fields"];
type LockedWhen = EntityDefinition["lockedWhen"];

const entity = (fields: Fields, lockedWhen?: LockedWhen) =>
  rawBooting("test", (r) => {
    r.entity(
      createEntity({ name: "ticket", fields, ...(lockedWhen !== undefined && { lockedWhen }) }),
    );
  });

// A locatedBy that names no tz field would silently lose the time zone at runtime.
describe("validateBoot — locatedBy markers", () => {
  const pickupAt = createTimestampField({ locatedBy: "pickupTz" });

  test("a locatedBy naming a tz field and a pure UTC timestamp boot", () => {
    expect(entity({ pickupAt, pickupTz: createTzField() })).not.toThrow();
    const required = createTimestampField({ required: true });
    expect(entity({ createdAt: createTimestampField(), actualPickupAt: required })).not.toThrow();
  });

  test.each<[RegExp, Fields]>([
    [/no field with that name exists/, { pickupAt }],
    [/createLocatedTimestampField/, { pickupAt }],
    [/expected "tz"/, { pickupAt, pickupTz: plaintextText }],
  ])("%p: rejects %j", (message, fields) => {
    expect(entity(fields)).toThrow(message);
  });
});

describe("validateBoot — entity.lockedWhen", () => {
  const select = { options: ["open", "closed"] } as const;
  const status = createSelectField(select);

  test("a condition on an existing plaintext field and a boolean condition boot", () => {
    expect(entity({ status }, { field: "status", eq: "closed" })).not.toThrow();
    expect(entity({ status }, true)).not.toThrow();
  });

  test.each<[string, Fields]>([
    ["is not a field of the entity", { status }],
    ["is personal or encrypted", { lock: createTextField({ personal: "self", find: "none" }) }],
    [
      "is personal or encrypted",
      { lock: createTextField({ encrypted: true, personal: false, reason: "test_fixture" }) },
    ],
    [
      "has a read restriction",
      { lock: createSelectField({ ...select, access: { read: ["Admin"] } }) },
    ],
    ['has type "date"', { lock: createDateField({}) }],
  ])("a lockedWhen field that %s is rejected: %j", (reason, fields) => {
    expect(entity(fields, { field: "lock", eq: "x" })).toThrow(`lockedWhen field "lock" ${reason}`);
  });
});

describe("validateBoot — notBefore bounds", () => {
  const startsAt = createTimestampField();
  const endsAt = createTimestampField({ notBefore: "startsAt" });

  test("a notBefore naming another timestamp field boots", () => {
    expect(entity({ startsAt, endsAt })).not.toThrow();
  });

  test.each<[string, Fields]>([
    ["a missing field", { endsAt }],
    ["a field of another type", { startsAt: plaintextText, endsAt }],
    ["the field itself", { startsAt: createTimestampField({ notBefore: "startsAt" }) }],
    [
      "a located start",
      { tz: { type: "tz" }, startsAt: createTimestampField({ locatedBy: "tz" }), endsAt },
    ],
    [
      "a located end",
      {
        tz: { type: "tz" },
        startsAt,
        endsAt: createTimestampField({ locatedBy: "tz", notBefore: "startsAt" }),
      },
    ],
  ])("rejects %s", (_name, fields) => {
    expect(entity(fields)).toThrow(/not another timestamp field/);
  });
});
