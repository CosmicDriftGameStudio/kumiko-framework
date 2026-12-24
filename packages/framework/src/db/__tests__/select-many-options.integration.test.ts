// TenantDb.selectMany options against a real Postgres: distinctOn picks the newest row per key
// inside the caller's scope, and `fields` leaves an unselected column out of the statement.

import { expect, test } from "bun:test";
import { subjectKeysForEachTest } from "@cosmicdrift/kumiko-testing/helpers";
import { isPiiCiphertext } from "../../crypto/index.ts";
import {
  createEntity,
  createNumberField,
  createTextField,
  type SessionUser,
  SYSTEM_TENANT_ID,
} from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { dbStage, entityStore, plainText, requiredText, tenantDbOf } from "./db-stage.ts";

const docEntity = createEntity({
  name: "doc",
  systemRowsReadable: true,
  fields: { key: requiredText, revision: createNumberField({ required: true }) },
});
const contactEntity = createEntity({
  name: "contact",
  fields: {
    email: createTextField({ required: true, personal: "self", find: "none" }),
    label: plainText,
  },
});

const { admin, otherTenant } = TestUsers;
const system: SessionUser = { ...admin, tenantId: SYSTEM_TENANT_ID };
const stage = dbStage({ entities: [docEntity, contactEntity] });
const docs = entityStore(stage, docEntity);
const contacts = entityStore(stage, contactEntity);
subjectKeysForEachTest();

const newestPerKey = (user: SessionUser, where = {}) =>
  tenantDbOf(stage.db, user).selectMany(docs.table, where, {
    distinctOn: ["key"],
    orderBy: [{ col: "key" }, { col: "revision", direction: "desc" }],
    fields: ["key", "revision"],
  });

test("distinctOn returns the highest revision per key of the caller's tenant only", async () => {
  for (const revision of [1, 3, 2]) await docs.add({ key: "a", revision });
  for (const revision of [5, 4]) await docs.add({ key: "b", revision });
  await docs.add({ key: "a", revision: 99 }, otherTenant);
  await docs.add({ key: "c", revision: 7 }, otherTenant);

  expect(await newestPerKey(admin)).toEqual([
    { key: "a", revision: 3 },
    { key: "b", revision: 5 },
  ]);
  expect(await newestPerKey(otherTenant)).toEqual([
    { key: "a", revision: 99 },
    { key: "c", revision: 7 },
  ]);
});

test("readable system rows take part in distinctOn, a tenant filter drops them", async () => {
  await docs.add({ key: "a", revision: 9 }, system);
  await docs.add({ key: "a", revision: 3 });
  expect(await newestPerKey(admin)).toEqual([{ key: "a", revision: 9 }]);
  const { tenantId } = admin;
  expect(await newestPerKey(admin, { tenantId })).toEqual([{ key: "a", revision: 3 }]);
});

test("fields leaves an encrypted column out, an unknown field throws", async () => {
  const id = await contacts.add({ email: "marc@example.com", label: "boss" });
  const tdb = tenantDbOf(stage.db, admin);
  const [full] = await tdb.selectMany<Record<string, unknown>>(contacts.table);
  expect(isPiiCiphertext(full?.["email"])).toBe(true);

  const fields = ["id", "label"];
  expect(await tdb.selectMany(contacts.table, undefined, { fields })).toEqual([
    { id, label: "boss" },
  ]);
  const unknown = tdb.selectMany(contacts.table, undefined, { fields: ["id", "nope"] });
  await expect(unknown).rejects.toThrow(/"nope" is not a column/);
});
