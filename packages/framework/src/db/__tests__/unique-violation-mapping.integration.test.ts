// A unique index on the projection table, here (tenantId, email), is violated only by the
// projection write, after the event append. Every executor verb maps that to a 409
// unique_violation naming the entity and the constraint, never to a 500.

import { expect, test } from "bun:test";
import { createEntity } from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { dbStage, entityStore, inTransaction, refused, requiredText, written } from "./db-stage.ts";

const constraintName = "accounts_tenant_email_uniq";
const accountEntity = createEntity({
  name: "account",
  fields: { email: requiredText, displayName: requiredText },
  softDelete: true,
  indexes: [{ columns: ["tenantId", "email"], unique: true, name: constraintName }],
});
const stage = dbStage({ entities: [accountEntity] });
const accounts = entityStore(stage, accountEntity);

const email = "alice@example.com";
const EMAIL_TAKEN = {
  code: "unique_violation",
  httpStatus: 409,
  details: { entityName: "account", constraintName },
};

test("create with a taken email: 409, and only the first row stays", async () => {
  await accounts.add({ email, displayName: "First" });
  expect(await refused(accounts.create({ email, displayName: "Second" }))).toMatchObject(
    EMAIL_TAKEN,
  );
  expect(await accounts.rows()).toMatchObject([{ displayName: "First" }]);
  await accounts.add({ email, displayName: "Elsewhere" }, TestUsers.otherTenant);
});

test("update to a taken email: 409", async () => {
  await accounts.add({ email, displayName: "Alice" });
  const id = await accounts.add({ email: "bob@example.com", displayName: "Bob" });
  const update = accounts.update({ id, version: 1, changes: { email } });
  expect(await refused(update)).toMatchObject(EMAIL_TAKEN);
});

test("restore works alone and is a 409 once a live row took the email", async () => {
  const id = await accounts.add({ email, displayName: "Old" });
  await written(accounts.delete({ id }));
  await written(accounts.restore({ id }));
  expect(await accounts.rows({ id })).toMatchObject([{ isDeleted: false }]);

  await written(accounts.delete({ id }));
  await accounts.add({ email, displayName: "New" });
  expect(await refused(accounts.restore({ id }))).toMatchObject(EMAIL_TAKEN);
});

// Without a savepoint around the projection write the sibling would fail with a raw 25P02.
test("a sibling write in the same transaction survives the violation", async () => {
  await inTransaction(stage.db, TestUsers.admin, async (tx) => {
    const inTx = accounts.as(TestUsers.admin, tx);
    await written(inTx.create({ email, displayName: "A" }));
    expect(await refused(inTx.create({ email, displayName: "B" }))).toMatchObject(EMAIL_TAKEN);
    await written(inTx.create({ email: "fresh@example.com", displayName: "C" }));
  });
  const names = (await accounts.rows()).map((row) => row["displayName"]);
  expect(names.sort()).toEqual(["A", "C"]);
});
