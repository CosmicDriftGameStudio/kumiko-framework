// Two writers want the same version or the same id: exactly one wins, the loser gets a
// version_conflict with the real stream version, in code and over HTTP, and nothing is torn.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  createTestEnvelopeCipher,
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createEntity, defineFeature } from "../../engine/index.ts";
import { append } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { buildEventMetadata } from "../event-store-executor-context.ts";
import {
  encryptedText,
  entityStore,
  inTransaction,
  loserCodes,
  plainText,
  refused,
  written,
} from "./db-stage.ts";

const vaultEntity = createEntity({
  name: "vault",
  fields: { title: plainText, secret: encryptedText },
  softDelete: true,
});
const stack = setupTestStackForSuite(() => ({ features: [vaultFeature], systemHooks: [] }));
emptyStackBeforeEachTest(stack);

type RaceStep = "encrypt" | "decrypt";
let competingAppend: { readonly step: RaceStep; readonly run: () => Promise<unknown> } | undefined;
beforeEach(() => {
  competingAppend = undefined;
});

async function runCompetingAppendAt(step: RaceStep): Promise<void> {
  const race = competingAppend;
  if (race?.step !== step) return;
  competingAppend = undefined;
  await race.run();
}

const cipher = createTestEnvelopeCipher();
const vaults = entityStore(stack, vaultEntity, {
  // A write between the verb's stream-version read and its append is a deterministic lost race.
  // Update and restore encrypt `previous` in that window; delete keeps `previous` in plaintext,
  // so its only crypto call there is the snapshot decrypt.
  encryption: {
    decrypt: async (stored, scope) => {
      await runCompetingAppendAt("decrypt");
      return cipher.decrypt(stored, scope);
    },
    encrypt: async (plaintext, scope) => {
      await runCompetingAppendAt("encrypt");
      return cipher.encrypt(plaintext, scope);
    },
  },
});

const vaultFeature = defineFeature("vchttp", (r) => {
  r.entity(vaultEntity);
  r.writeHandler({
    name: "vault:update",
    schema: z.object({
      id: z.uuid(),
      version: z.number(),
      changes: z.record(z.string(), z.string()),
    }),
    handler: (event, ctx) => vaults.as(event.user, ctx.db).update(event.payload),
    access: { roles: ["Admin"] },
  });
});

const { admin, otherTenant } = TestUsers;

/** Lets another writer append to the stream while the next verb is at `step`. */
function armCompetingAppend(aggregateId: string, expectedVersion: number, step: RaceStep) {
  const run = () =>
    append(stack.db, {
      aggregateId,
      aggregateType: "vault",
      tenantId: admin.tenantId,
      expectedVersion,
      type: "vault.competing",
      payload: {},
      metadata: buildEventMetadata(admin),
    });
  competingAppend = { step, run };
}

const conflictOf = (entityId: string, expectedVersion: number, currentVersion: number) => ({
  code: "version_conflict",
  details: { entityId, expectedVersion, currentVersion },
});

describe("the loser learns the real stream version", () => {
  test("an update without a version is a version_conflict", async () => {
    const id = await vaults.add({ title: "noversion" });
    const unversioned = vaults.update({ id, changes: { title: "changed" } });
    expect((await refused(unversioned)).code).toBe("version_conflict");
  });

  test("update losing the append race", async () => {
    const id = await vaults.add({ secret: "s" });
    armCompetingAppend(id, 1, "encrypt");
    const lost = vaults.update({ id, version: 1, changes: { secret: "changed" } });
    expect(await refused(lost)).toMatchObject(conflictOf(id, 1, 2));
  });

  test("delete losing the append race", async () => {
    const id = await vaults.add({ secret: "s" });
    armCompetingAppend(id, 1, "decrypt");
    expect(await refused(vaults.delete({ id }))).toMatchObject(conflictOf(id, 1, 2));
  });

  test("restore losing the append race", async () => {
    const id = await vaults.add({ secret: "s" });
    await written(vaults.delete({ id }));
    armCompetingAppend(id, 2, "encrypt");
    expect(await refused(vaults.restore({ id }))).toMatchObject(conflictOf(id, 2, 3));
  });

  test("over HTTP a stale version and a lost race are a 409 with both versions", async () => {
    const updateOverHttp = async (id: string, changes: Record<string, string>) => {
      const payload = { id, version: 1, changes };
      const response = await stack.http.write("vchttp:write:vault:update", payload, admin);
      return { status: response.status, body: await response.json() };
    };
    const staleId = await vaults.add({ title: "v1" });
    expect(await updateOverHttp(staleId, { title: "v2" })).toMatchObject({ status: 200 });
    const racedId = await vaults.add({ secret: "s1" });

    expect(await updateOverHttp(staleId, { title: "stale" })).toMatchObject({
      status: 409,
      body: { error: conflictOf(staleId, 1, 2) },
    });
    armCompetingAppend(racedId, 1, "encrypt");
    expect(await updateOverHttp(racedId, { secret: "s2" })).toMatchObject({
      status: 409,
      body: { error: conflictOf(racedId, 1, 2) },
    });
  });
});

describe("create with an id that is taken", () => {
  test("by a live row is a version_conflict at version 0", async () => {
    const id = await vaults.add({ title: "first" });

    // The native outbox reads these details to tell a lost answer from a real conflict.
    expect(await refused(vaults.create({ id, title: "second" }))).toMatchObject({
      code: "version_conflict",
      details: { entityId: id, expectedVersion: 0 },
    });

    expect(await vaults.rows()).toMatchObject([{ title: "first" }]);
  });

  test("by a soft-deleted row is a version_conflict and resurrects nothing", async () => {
    const id = await vaults.add({ title: "gone" });
    await written(vaults.delete({ id }));

    expect((await refused(vaults.create({ id, title: "back" }))).code).toBe("version_conflict");

    expect(await vaults.rows()).toMatchObject([{ title: "gone", isDeleted: true }]);
  });

  // The event log is tenant-scoped and would let the other tenant open its own stream at the same
  // id, but the projection's primary key is shared across tenants, so the insert fails.
  test("by another tenant is a unique_violation that does not name that tenant", async () => {
    const id = await vaults.add({ title: "tenant-a" });

    const error = await refused(vaults.as(otherTenant).create({ id, title: "tenant-b" }));

    expect(error.code).toBe("unique_violation");
    expect(JSON.stringify(error.details)).not.toContain(admin.tenantId);
    expect(await vaults.rows()).toMatchObject([{ title: "tenant-a", tenantId: admin.tenantId }]);
  });
});

// Every race ends with reads on the shared pool: a losing write provokes a real 23505, which must
// not poison a pooled connection.
describe("two concurrent writers", () => {
  test("updating the same version: one wins, one gets version_conflict", async () => {
    const id = await vaults.add({ title: "race" });
    const race = (title: string) => vaults.update({ id, version: 1, changes: { title } });

    const results = await Promise.all([race("a"), race("b")]);

    expect(loserCodes(results)).toEqual(["version_conflict"]);
    expect(await vaults.rows()).toMatchObject([{ version: 2 }]);
  });

  // Bun.SQL poisons the whole begin() block once a statement in it errors. Without runInSavepoint
  // in event-store-executor-write.ts the loser's transaction() rejects with the raw PostgresError.
  test("creating the same id, each in its own transaction: one wins, one conflicts", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const race = (title: string) =>
      inTransaction(stack.db, admin, (tx) => vaults.as(admin, tx).create({ id, title }));

    const results = await Promise.all([race("a"), race("b")]);

    expect(loserCodes(results)).toEqual(["version_conflict"]);
    expect(await vaults.rows()).toMatchObject([{ id, version: 1 }]);
  });
});
