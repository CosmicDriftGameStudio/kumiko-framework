// Pins what executor.list()/detail() return per field type, and that EntityRow<E> says exactly
// that. The runtime assertions are the source of truth: when the read path (coerceRow,
// rehydrateCompoundTypes, decryptForRead) changes shape, they fail; when EntityRow drifts from it,
// the type assertions fail at compile time.

import { describe, expect, expectTypeOf, test } from "bun:test";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { InMemoryKmsAdapter } from "../../crypto/index.ts";
import {
  createBigIntField,
  createBooleanField,
  createDateField,
  createDecimalField,
  createEmbeddedField,
  createEmbeddedListField,
  createEntity,
  createFilesField,
  createImageField,
  createImagesField,
  createJsonbField,
  createLocatedTimestampField,
  createLongTextField,
  createMoneyField,
  createMultiSelectField,
  createNumberField,
  createSelectField,
  createTextField,
  createTimestampField,
  createTzField,
  from,
} from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import type { EventStoreExecutor } from "../event-store-executor.ts";
import type { LocatedTimestampRead } from "../located-timestamp.ts";
import type { MoneyRead } from "../money.ts";
import type { EntityRow } from "../table-builder.ts";
import { dbStage, entityStore, plainText, requiredText, written } from "./db-stage.ts";

// Money, encrypted text and located timestamp have multi-word names on purpose: "price" is the same
// in snake and camel case and stays green when a read looks up the wrong spelling.
const fields = {
  ownerId: requiredText,
  note: plainText,
  billingIban: createTextField({
    personal: false,
    reason: "test_fixture",
    encrypted: true,
    required: true,
  }),
  email: createTextField({ personal: "self", find: "none" }),
  story: createLongTextField({ required: true, personal: false, reason: "test_fixture" }),
  done: createBooleanField({ default: false }),
  flag: createBooleanField(),
  qty: createNumberField({ required: true }),
  rate: createDecimalField({ precision: 10, scale: 2, required: true }),
  big: createBigIntField({ required: true }),
  grossTotal: createMoneyField({ required: true }),
  tipTotal: createMoneyField(),
  optTotal: createMoneyField(),
  day: createDateField({ required: true }),
  optDay: createDateField(),
  at: createTimestampField({ required: true }),
  lastSeen: createLocatedTimestampField({ required: true }),
  optSeen: createLocatedTimestampField(),
  zone: createTzField({ required: true }),
  status: createSelectField({ options: ["open", "closed"], required: true }),
  tags: createMultiSelectField({ options: ["a", "b"] }),
  owner: { type: "reference", entity: "user" },
  owners: { type: "reference", entity: "user", multiple: true },
  cover: createImageField(),
  gallery: createImagesField(),
  docs: createFilesField(),
  meta: createJsonbField(),
  address: createEmbeddedField({ street: { type: "text" } }),
  lines: createEmbeddedListField({ label: { type: "text" } }),
} as const;
const shapeEntity = createEntity({ name: "shape", softDelete: true, fields });
// A read rule other than "all" sends list() and detail() through hand-written SQL, whose rows
// arrive in snake case and with every value still in its column form.
const ownedShapeEntity = createEntity({
  name: "ownedShape",
  softDelete: true,
  fields,
  access: { read: { Admin: from("user:id", "ownerId") } },
});
const plainEntity = createEntity({ name: "plainShape", fields: { title: requiredText } });

const stage = dbStage({ entities: [shapeEntity, ownedShapeEntity] });
const crypto = { encryption: createTestEnvelopeCipher(), kms: new InMemoryKmsAdapter() };
const shapes = entityStore(stage, shapeEntity, crypto);
const ownedShapes = entityStore(stage, ownedShapeEntity, crypto);
const { admin } = TestUsers;

const input = {
  ownerId: admin.id,
  billingIban: "DE44500105175407324931",
  email: "a@b.c",
  story: "long",
  qty: 3,
  rate: 1.25,
  big: 9,
  grossTotal: { amount: 13685, currency: "EUR" },
  tipTotal: { amount: 4250, currency: "USD" },
  day: Temporal.PlainDate.from("2026-01-02"),
  at: Temporal.Instant.from("2026-01-02T03:04:05Z"),
  lastSeen: { at: "2026-01-02T03:04:05", tz: "Europe/Berlin" },
  zone: "Europe/Berlin",
  status: "open",
  tags: ["a"],
  owners: [],
  gallery: [],
  docs: [],
  meta: { k: 1 },
  address: { street: "Main" },
  lines: [{ label: "l" }],
};

describe("row shape", () => {
  // The strict comparison also pins what is absent: an unset optTotal or optSeen, and the column
  // pairs grossTotalCurrency, lastSeenUtc and lastSeenTz behind money and located timestamps.
  test.each([
    ["everybody", shapes],
    ["owners only", ownedShapes],
  ])("detail() and list() of an entity readable by %s", async (_label, store) => {
    const id = await store.add(input);

    const row = await store.detail({ id });

    if (!row) throw new Error("detail returned null");
    const { insertedAt, day, at, ...values } = row;
    expect(values).toStrictEqual({
      id,
      tenantId: admin.tenantId,
      version: 1,
      modifiedAt: null,
      insertedById: admin.id,
      modifiedById: null,
      isDeleted: false,
      deletedAt: null,
      deletedById: null,
      ownerId: admin.id,
      note: null,
      billingIban: "DE44500105175407324931",
      email: "a@b.c",
      story: "long",
      done: false,
      flag: false,
      qty: 3,
      rate: 1.25,
      big: 9,
      grossTotal: { amount: 13685, currency: "EUR" },
      tipTotal: { amount: 4250, currency: "USD" },
      optDay: null,
      lastSeen: { at: "2026-01-02T03:04:05", tz: "Europe/Berlin", utc: "2026-01-02T02:04:05Z" },
      zone: "Europe/Berlin",
      status: "open",
      tags: ["a"],
      owner: null,
      owners: [],
      cover: null,
      gallery: [],
      docs: [],
      meta: { k: 1 },
      address: { street: "Main" },
      lines: [{ label: "l" }],
    });
    expect(insertedAt).toBeInstanceOf(Temporal.Instant);
    expect(day).toBeInstanceOf(Temporal.PlainDate);
    expect(at).toBeInstanceOf(Temporal.Instant);
    expect([String(day), String(at)]).toEqual(["2026-01-02", "2026-01-02T03:04:05Z"]);
    expect((await store.list({ limit: 50 })).rows).toStrictEqual([row]);
  });

  // Restore used to put the raw bigint minor units into `previous`, which JSON cannot carry.
  test("delete and restore store the same money in previous", async () => {
    const id = await shapes.add(input);
    await written(shapes.delete({ id }));
    await written(shapes.restore({ id }));

    for (const type of ["shape.deleted", "shape.restored"]) {
      const [event] = await shapes.events({ type });
      expect(event?.payload).toMatchObject({ previous: { grossTotal: input.grossTotal } });
      expect(event?.payload["previous"]).not.toHaveProperty("grossTotalCurrency");
    }
  });
});

describe("row type", () => {
  test("EntityRow<E> states exactly that", () => {
    type ShapeRow = EntityRow<typeof shapeEntity>;
    expectTypeOf(shapes.executor.detail).returns.resolves.toEqualTypeOf<ShapeRow | null>();
    expectTypeOf<ShapeRow["id"]>().toEqualTypeOf<string>();
    expectTypeOf<ShapeRow["version"]>().toEqualTypeOf<number>();
    expectTypeOf<ShapeRow["insertedAt"]>().toEqualTypeOf<Temporal.Instant>();
    expectTypeOf<ShapeRow["modifiedAt"]>().toEqualTypeOf<Temporal.Instant | null>();
    expectTypeOf<ShapeRow["ownerId"]>().toEqualTypeOf<string>();
    expectTypeOf<ShapeRow["note"]>().toEqualTypeOf<string | null>();
    expectTypeOf<ShapeRow["billingIban"]>().toEqualTypeOf<string>();
    expectTypeOf<ShapeRow["story"]>().toEqualTypeOf<string>();
    expectTypeOf<ShapeRow["done"]>().toEqualTypeOf<boolean>();
    expectTypeOf<ShapeRow["flag"]>().toEqualTypeOf<boolean>();
    expectTypeOf<ShapeRow["qty"]>().toEqualTypeOf<number>();
    expectTypeOf<ShapeRow["rate"]>().toEqualTypeOf<number>();
    expectTypeOf<ShapeRow["grossTotal"]>().toEqualTypeOf<MoneyRead>();
    expectTypeOf<ShapeRow["optTotal"]>().toEqualTypeOf<MoneyRead | undefined>();
    expectTypeOf<ShapeRow["lastSeen"]>().toEqualTypeOf<LocatedTimestampRead>();
    expectTypeOf<ShapeRow["optSeen"]>().toEqualTypeOf<LocatedTimestampRead | undefined>();
    expectTypeOf<ShapeRow["day"]>().toEqualTypeOf<Temporal.PlainDate>();
    expectTypeOf<ShapeRow["optDay"]>().toEqualTypeOf<Temporal.PlainDate | null>();
    expectTypeOf<ShapeRow["at"]>().toEqualTypeOf<Temporal.Instant>();
    expectTypeOf<ShapeRow["zone"]>().toEqualTypeOf<string>();
    expectTypeOf<ShapeRow["status"]>().toEqualTypeOf<string>();
    expectTypeOf<ShapeRow["tags"]>().toEqualTypeOf<readonly string[]>();
    expectTypeOf<ShapeRow["owner"]>().toEqualTypeOf<string | null>();
    expectTypeOf<ShapeRow["owners"]>().toEqualTypeOf<readonly string[]>();
    expectTypeOf<ShapeRow["cover"]>().toEqualTypeOf<string | null>();
    expectTypeOf<ShapeRow["gallery"]>().toEqualTypeOf<readonly string[]>();
    expectTypeOf<ShapeRow["docs"]>().toEqualTypeOf<readonly string[]>();
    expectTypeOf<ShapeRow["big"]>().toBeUnknown();
    expectTypeOf<ShapeRow["meta"]>().toBeUnknown();
    // createEntity widens softDelete to boolean, so the keys are only surely present at runtime.
    expectTypeOf<ShapeRow["isDeleted"]>().toEqualTypeOf<boolean | undefined>();
    // The column pairs behind money and located timestamps are not row keys.
    // @ts-expect-error -- folded into `grossTotal`
    expectTypeOf<ShapeRow["grossTotalCurrency"]>();
    // @ts-expect-error -- folded into `lastSeen`
    expectTypeOf<ShapeRow["lastSeenUtc"]>();
    expectTypeOf<EntityRow>().toEqualTypeOf<Record<string, unknown>>();
  });

  test("a typed executor is assignable to the untyped EventStoreExecutor", () => {
    const typed = entityStore(stage, plainEntity).executor;
    expectTypeOf(typed.detail).returns.resolves.toEqualTypeOf<EntityRow<
      typeof plainEntity
    > | null>();
    const untyped: EventStoreExecutor = typed;
    expect(untyped).toBe(typed);
  });
});
