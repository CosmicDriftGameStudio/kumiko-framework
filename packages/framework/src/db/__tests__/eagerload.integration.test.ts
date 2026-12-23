// A list or detail hands on the rows behind its reference fields as `_refs`, and of those only what
// the viewer could read on the target itself. An unreadable target looks like a missing one.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  createTestEnvelopeCipher,
  resetPiiSubjectKmsForTests,
  seedRow,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { configurePiiSubjectKms } from "../../crypto/index.ts";
import {
  createEntity,
  createLocatedTimestampField,
  createMoneyField,
  createTextField,
  defineFeature,
  type EntityDefinition,
  from,
  type SessionUser,
} from "../../engine/index.ts";
import { createTestUser, TestUsers } from "../../seeding/seed-users.ts";
import {
  collectReferenceFields,
  type EagerLoadViewer,
  enrichRowWithReferences,
  enrichWithReferences,
} from "../eagerload.ts";
import {
  configureEntityFieldEncryption,
  resetEntityFieldEncryptionCacheForTests,
} from "../entity-field-encryption.ts";
import { CountingKmsAdapter } from "./counting-kms-adapter.ts";
import {
  dbStage,
  encryptedText,
  entityStore,
  plainText,
  requiredText,
  tenantDbOf,
} from "./db-stage.ts";

const authorEntity = createEntity({ name: "author", fields: { name: requiredText } });
const postEntity = createEntity({
  name: "post",
  fields: {
    title: plainText,
    author: { type: "reference", entity: "users:author" },
    tags: { type: "reference", entity: "author", multiple: true },
  },
});
const contactFields = {
  ownerId: plainText,
  email: createTextField({ required: true, personal: "tenant", find: "none" }),
  // Multi-word names: a raw SELECT * would hand these on as snake_case, and the blind-index column
  // (work_email_bidx) would leak next to them.
  workEmail: createTextField({ personal: "tenant", find: "exact" }),
  bankAccount: encryptedText,
  salaryBand: createTextField({
    personal: false,
    reason: "test_fixture",
    access: { read: ["SystemAdmin"] },
  }),
};
const contactEntity = createEntity({ name: "contact", fields: contactFields });
// An access.read map that narrows nobody must not count as a restriction.
const openContactEntity = createEntity({
  name: "openContact",
  fields: contactFields,
  access: { read: { Admin: "all", User: "all" } },
});
const ownedContactEntity = createEntity({
  name: "ownedContact",
  fields: contactFields,
  access: { read: { User: from("user:id", "ownerId") } },
});
const leadEntity = createEntity({
  name: "lead",
  fields: {
    contact: { type: "reference", entity: "contact" },
    openContact: { type: "reference", entity: "openContact" },
    ownedContact: { type: "reference", entity: "ownedContact" },
  },
});

const targets = [authorEntity, contactEntity, openContactEntity, ownedContactEntity];
const resolveTarget = (name: string) => targets.find((target) => target.name === name);
const stage = dbStage({ entities: targets });
const authors = entityStore(stage, authorEntity);
const contacts = entityStore(stage, contactEntity);
const { admin, otherTenant: otherAdmin, user } = TestUsers;

const kms = new CountingKmsAdapter();
beforeAll(() => {
  configureEntityFieldEncryption(createTestEnvelopeCipher());
  configurePiiSubjectKms(kms);
});
afterAll(() => {
  resetEntityFieldEncryptionCacheForTests();
  resetPiiSubjectKmsForTests();
});

const viewerOf = (viewer: SessionUser): EagerLoadViewer => ({
  user: viewer,
  parentVisibility: { entities: new Map() },
});

/** `_refs` of every row of `entity`, as `viewer` gets them. */
async function refsOf(
  entity: EntityDefinition,
  rows: readonly Record<string, unknown>[],
  viewer: SessionUser = user,
  resolve: (name: string) => EntityDefinition | undefined = resolveTarget,
) {
  const db = tenantDbOf(stage.db, viewer);
  const enriched = await enrichWithReferences(rows, entity, resolve, db, viewerOf(viewer));
  return enriched.map(({ _refs }) => _refs);
}

test("reference fields are collected without their feature prefix", () => {
  expect(collectReferenceFields(postEntity)).toEqual([
    { fieldName: "author", refEntityName: "author", multiple: false },
    { fieldName: "tags", refEntityName: "author", multiple: true },
  ]);
  expect(collectReferenceFields(authorEntity)).toEqual([]);
});

describe("which rows are attached", () => {
  const ADA = "11111111-1111-4111-8111-111111111111";
  const LINUS = "22222222-2222-4222-8222-222222222222";
  const FOREIGN = "33333333-3333-4333-8333-333333333333";
  const MISSING = "55555555-5555-4555-8555-555555555555";
  beforeEach(async () => {
    await authors.add({ id: ADA, name: "Ada" });
    await authors.add({ id: LINUS, name: "Linus" });
    await authors.add({ id: FOREIGN, name: "Foreign" }, otherAdmin);
  });

  test.each([
    ["one", { author: ADA }, { author: { name: "Ada" }, tags: [] }],
    ["none", { author: null, tags: null }, { author: undefined, tags: [] }],
    ["a missing row", { author: MISSING, tags: [MISSING] }, { author: undefined, tags: [] }],
    ["a foreign tenant's", { author: FOREIGN, tags: [FOREIGN] }, { author: undefined, tags: [] }],
    ["several, in order", { tags: [LINUS, ADA] }, { tags: [{ name: "Linus" }, { name: "Ada" }] }],
    ["several, one foreign", { tags: [ADA, FOREIGN] }, { tags: [{ name: "Ada" }] }],
    ["several, one malformed", { tags: [ADA, "not-a-uuid"] }, { tags: [{ name: "Ada" }] }],
  ])("%s", async (_label, row, refs) => {
    expect(await refsOf(postEntity, [row])).toMatchObject([refs]);
  });

  test("the foreign row is attached for its own tenant", async () => {
    const refs = await refsOf(postEntity, [{ author: FOREIGN }], otherAdmin);
    expect(refs).toMatchObject([{ author: { name: "Foreign" } }]);
  });

  test("an unknown target entity gives no row", async () => {
    const refs = await refsOf(postEntity, [{ author: ADA }], user, () => undefined);
    expect(refs).toEqual([{ author: undefined, tags: [] }]);
  });

  test("a detail row gets _refs too, a row without reference fields is copied as is", async () => {
    const db = tenantDbOf(stage.db, user);
    const viewer = viewerOf(user);
    const post = { id: "p1", author: ADA };
    const detail = await enrichRowWithReferences(post, postEntity, resolveTarget, db, viewer);
    expect(detail).toMatchObject({ ...post, _refs: { author: { name: "Ada" } } });

    const author = { id: "x1", name: "n" };
    const copies = await enrichWithReferences([author], authorEntity, resolveTarget, db, viewer);
    expect(copies).toEqual([author]);
  });
});

describe("what a row carries", () => {
  const values = {
    ownerId: user.id,
    email: "grace@acme.test",
    workEmail: "work@acme.test",
    bankAccount: "DE12345",
  };

  test.each([
    ["without a read rule", "contact", contactEntity],
    ["with a rule that narrows nobody", "openContact", openContactEntity],
    ["read by its owner", "ownedContact", ownedContactEntity],
  ])("a target %s is its decrypted detail row", async (_label, field, entity) => {
    const target = entityStore(stage, entity);
    const id = await target.add({ ...values, salaryBand: "B7" });
    const { salaryBand, ...readable } = (await target.as(user).detail({ id })) ?? {};
    expect(readable).toMatchObject(values);
    expect(salaryBand).toBe("B7");

    const [refs] = await refsOf(leadEntity, [{ [field]: id }]);

    // The whole row: no column name, no blind index and no field the viewer may not read.
    expect(refs).toEqual({ [field]: readable });
  });

  test("a target of another owner is not attached", async () => {
    const id = await entityStore(stage, ownedContactEntity).add(values);
    const colleague = createTestUser({ id: 72, roles: ["User"] });
    expect(await refsOf(leadEntity, [{ ownedContact: id }], colleague)).toEqual([{}]);
  });

  test("a target that cannot be decrypted is dropped, its siblings stay", async () => {
    const good = await contacts.add(values);
    const broken = "77777777-7777-4777-8777-777777777777";
    await seedRow(
      stage.db,
      contacts.table,
      { ...values, id: broken, tenantId: user.tenantId, bankAccount: "not-an-envelope" },
      { projectionOnly: "a row from before the field was encrypted" },
    );

    const [goodRefs, brokenRefs] = await refsOf(leadEntity, [
      { contact: good },
      { contact: broken },
    ]);

    expect(goodRefs).toMatchObject({ contact: values });
    expect(brokenRefs).toEqual({});
  });

  test("targets of one subject share a key lookup; a lost lookup costs one row", async () => {
    const emails = ["a@acme.test", "b@acme.test", "c@acme.test"];
    const ids: string[] = [];
    for (const email of emails) ids.push(await contacts.add({ email }));
    const leads = ids.map((contact) => ({ contact }));

    kms.keyLookups = 0;
    expect(await refsOf(leadEntity, leads)).toMatchObject(
      emails.map((email) => ({ contact: { email } })),
    );
    expect(kms.keyLookups).toBe(1);

    kms.keyLookups = 0;
    kms.isNextLookupLost = true;
    const refs = await refsOf(leadEntity, leads);
    expect(refs[0]).toEqual({});
    expect(refs.slice(1)).toMatchObject(emails.slice(1).map((email) => ({ contact: { email } })));
    expect(kms.keyLookups).toBe(2);
  });
});

describe("over HTTP", () => {
  const vehicleFields = {
    ownerId: plainText,
    price: createMoneyField(),
    listedAt: createLocatedTimestampField(),
    purchasePrice: createMoneyField({ access: { read: ["SystemAdmin"] } }),
  };
  const vehicleEntity = createEntity({ name: "vehicle", fields: vehicleFields });
  const ownedVehicleEntity = createEntity({
    name: "ownedVehicle",
    fields: vehicleFields,
    access: { read: { Admin: from("user:id", "ownerId") } },
  });
  const inquiryEntity = createEntity({
    name: "inquiry",
    fields: {
      vehicle: { type: "reference", entity: "vehicle" },
      ownedVehicle: { type: "reference", entity: "ownedVehicle" },
    },
  });
  const access = { roles: ["Admin"] };
  const feature = defineFeature("el", (r) => {
    for (const entity of [vehicleEntity, ownedVehicleEntity, inquiryEntity]) {
      r.crud(entity, { write: { access }, read: { access } });
    }
  });
  const stack = setupTestStackForSuite(() => ({ features: [feature] }));

  test("a vehicle in _refs is the vehicle's detail, amounts and times included", async () => {
    type Row = Record<string, unknown>;
    const price = { amount: 1_890_000, currency: "EUR" };
    const values = {
      ownerId: admin.id,
      price,
      listedAt: { at: "2026-01-02T03:04:05", tz: "Europe/Berlin" },
      purchasePrice: { amount: 1_500_000, currency: "CHF" },
    };
    const addWithDetail = async (name: string) => {
      const { id } = await stack.http.writeOk<{ id: string }>(
        `el:write:${name}:create`,
        values,
        admin,
      );
      return stack.http.queryOk<Row>(`el:query:${name}:detail`, { id }, admin);
    };
    const vehicle = await addWithDetail("vehicle");
    const ownedVehicle = await addWithDetail("owned-vehicle");
    const inquiry = { vehicle: vehicle["id"], ownedVehicle: ownedVehicle["id"] };
    await stack.http.writeOk("el:write:inquiry:create", inquiry, admin);

    const { rows } = await stack.http.queryOk<{ rows: Row[] }>("el:query:inquiry:list", {}, admin);

    expect(rows.map(({ _refs }) => _refs)).toEqual([{ vehicle, ownedVehicle }]);
    expect(vehicle["price"]).toEqual(price);
    const hidden = ["priceCurrency", "purchasePrice", "purchasePriceCurrency"];
    for (const key of hidden) expect(vehicle).not.toHaveProperty(key);

    // A handler result carrying _refs goes through JSON.stringify as is, before any serializer.
    const enriched = await enrichWithReferences(
      [{ vehicle: vehicle["id"] }],
      inquiryEntity,
      (name) => (name === "vehicle" ? vehicleEntity : undefined),
      tenantDbOf(stack.db, admin),
      viewerOf(admin),
    );
    expect(enriched).toMatchObject([{ _refs: { vehicle: { price } } }]);
    expect(JSON.parse(JSON.stringify(enriched))).toMatchObject([{ _refs: { vehicle } }]);
  });
});
