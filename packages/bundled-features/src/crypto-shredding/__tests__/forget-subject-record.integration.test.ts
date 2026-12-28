// forget-subject for a single row (`personal: { of: "id" }`), and what a forget does to the rows
// and record keys that hang off the subject.

import { describe, expect, test } from "bun:test";
import {
  configureBlindIndexKey,
  PII_CIPHERTEXT_PREFIX,
  PII_ERASED_SENTINEL,
  subjectIdToKey,
} from "@cosmicdrift/kumiko-framework/crypto";
import { executeRawQuery } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { FrameworkReasons } from "@cosmicdrift/kumiko-framework/errors";
import { append } from "@cosmicdrift/kumiko-framework/event-store";
import { outcomeOf, seedRowViaEventStore, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import { createConfigFeature } from "../../config/index.ts";
import {
  createDataRetentionFeature,
  tenantRetentionOverrideTable,
} from "../../data-retention/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import {
  RECORD_ENTITY_NOT_REGISTERED,
  TARGET_RECORD_NOT_ADMIN_TENANT,
  TARGET_RECORD_RETENTION_BLOCK_DELETE,
} from "../constants.ts";
import {
  denied,
  dpo,
  foreignDpo,
  forgetSuite,
  forgotten,
  recordSubject,
  systemAdmin,
  userSubject,
} from "./forget-stage.ts";

const RETENTION_REFUSAL = `403 ${TARGET_RECORD_RETENTION_BLOCK_DELETE}`;

describe("forget-subject for one record", () => {
  const suite = forgetSuite();
  const { create, detail, eraseKeys, forget, keyState, rowCount } = suite;

  test("shreds the row in read model and events, not with a user of the same id", async () => {
    const body = "confidential support note";
    const id = await create("note", { body });
    const readBody = async () => (await detail("note", id))["body"];
    const subject = recordSubject("note", id);
    const subjectKey = `record:note:${id}`;

    await forget(userSubject(id));
    await eraseKeys();
    expect(await readBody()).toBe(body);

    expect(await forget(subject)).toBe(subjectKey);
    await eraseKeys();

    expect(await readBody()).toBe(PII_ERASED_SENTINEL);
    const stored = await suite.storedBody("note", id);
    expect(stored.ciphertext).toStartWith(`${PII_CIPHERTEXT_PREFIX}${subjectKey}:`);
    expect(stored.ciphertext).not.toContain(body);
    expect(stored.decrypted).toBe(PII_ERASED_SENTINEL);
    expect(await suite.auditTrail()).toEqual([forgotten(`user:${id}`), forgotten(subjectKey)]);
  });

  // Encrypting the new value needs the erased key: that is a conflict, not an unhandled 500.
  test("an update of the shredded row answers 409 instead of storing fresh plaintext", async () => {
    const id = await create("note", { body: "pre-shred content" });
    await forget(recordSubject("note", id));
    await eraseKeys();

    // The current stream version, so the 409 comes from the erased key, not a stale version.
    const version = (await storedEvents(suite.stack.db, { aggregateId: id })).at(-1)?.version ?? 0;
    const update = await suite.update("note", id, version, { body: "post-shred content" });

    expect(await outcomeOf(update)).toBe(`409 ${FrameworkReasons.subjectErased}`);
  });

  test.each<[string, SessionUser]>([
    ["the DPO", dpo],
    // The retention check also runs after the early return of the tenant check for SystemAdmins.
    ["a SystemAdmin", systemAdmin],
  ])("blockDelete retention wins over a forget by %s", async (_actor, actor) => {
    const body = "ledger entry naming a third party";
    const id = await create("held-note", { body });

    expect(await suite.refusal(recordSubject("held-note", id), actor)).toBe(RETENTION_REFUSAL);

    await eraseKeys();
    expect((await detail("held-note", id))["body"]).toBe(body);
    expect(await suite.auditTrail()).toEqual([
      denied("record", TARGET_RECORD_RETENTION_BLOCK_DELETE, actor),
    ]);
  });

  test.each([
    ["subscriber", { email: "reader@example.com" }, userSubject, 0],
    ["support-note", { body: "x" }, (id: string) => recordSubject("support-note", id), 0],
    ["note", { body: "x" }, (id: string) => recordSubject("note", id), 1],
  ])("%s: only forgetWithSubject removes the row", async (entity, fields, subjectOf, rowsLeft) => {
    const id = await create(entity, fields);
    expect(await rowCount(entity, id)).toBe(1);

    const subjectKey = await forget(subjectOf(id));

    expect(await rowCount(entity, id)).toBe(rowsLeft);
    await eraseKeys();
    expect(await keyState(subjectOf(id))).toBe("erased");
    expect(await suite.auditTrail()).toEqual([forgotten(subjectKey)]);
  });

  test("a SystemAdmin forgets a record whose row lives in another tenant", async () => {
    const id = await create("support-note", { body: "x" }, foreignDpo);
    expect(await rowCount("support-note", id)).toBe(1);

    await forget(recordSubject("support-note", id), systemAdmin);

    expect(await rowCount("support-note", id)).toBe(0);
  });

  test("forgetting a user keeps the key of a row they took over unless the app opted in", async () => {
    const owner = userSubject(crypto.randomUUID());
    const id = await create("slip", { name: "early name" });
    expect((await suite.update("slip", id, 1, { ownerId: owner.userId })).status).toBe(200);

    await forget(owner);
    await eraseKeys();

    expect(await keyState(recordSubject("slip", id))).toBe("usable");
  });
});

// Without the tenant feature the record check fails open, so refusals need an app that mounts it.
describe("forget-subject for one record, with tenants and their retention policies", () => {
  const suite = forgetSuite({
    features: [createConfigFeature(), createTenantFeature(), createDataRetentionFeature()],
  });
  const { create, forget, refusal, rowCount, stack } = suite;

  const openStream = (aggregateType: string, aggregateId: string, { tenantId, id }: SessionUser) =>
    append(stack.db, {
      tenantId,
      aggregateId,
      aggregateType,
      expectedVersion: 0,
      type: `${aggregateType}.created`,
      eventVersion: 1,
      payload: {},
      metadata: { userId: id },
    });

  const HOLDING_OVERRIDES = [
    ["a tenant override to blockDelete", { keepFor: "10y", strategy: "blockDelete" }],
    ["an unreadable tenant override", { keepFor: "10 years", strategy: "blockDelete" }],
  ] as const;
  const holdRowsOf = (entityName: string, override: object) =>
    seedRowViaEventStore(stack.db, tenantRetentionOverrideTable, {
      tenantId: dpo.tenantId,
      entityName,
      config: JSON.stringify(override),
      reason: "legal hold",
    });

  test("another tenant's DPO is refused and the row stays readable", async () => {
    const body = "tenant A confidential note";
    const id = await create("note", { body });

    const refused = await refusal(recordSubject("note", id), foreignDpo);

    expect(refused).toBe(`403 ${TARGET_RECORD_NOT_ADMIN_TENANT}`);
    await suite.eraseKeys();
    expect((await suite.detail("note", id))["body"]).toBe(body);
  });

  test("an unregistered entity is refused, not resolved into raw SQL", async () => {
    const subject = recordSubject("notARegisteredEntity", crypto.randomUUID());
    expect(await refusal(subject)).toBe(`403 ${RECORD_ENTITY_NOT_REGISTERED}`);
  });

  test("a hard-deleted row is still forgettable, by its own tenant's DPO only", async () => {
    const id = await create("note", { body: "deleted soon" });
    await executeRawQuery(stack.db, "DELETE FROM read_notes WHERE id = $1", [id]);
    expect(await rowCount("note", id)).toBe(0);
    const subject = recordSubject("note", id);

    expect(await refusal(subject, foreignDpo)).toBe(`403 ${TARGET_RECORD_NOT_ADMIN_TENANT}`);
    expect(await forget(subject)).toBe(`record:note:${id}`);
  });

  test("only the DPO of the tenant that wrote a custom aggregate may forget it", async () => {
    const id = crypto.randomUUID();
    await openStream("unregisteredSignal", id, dpo);
    const subject = recordSubject("unregisteredSignal", id);

    expect(await refusal(subject, foreignDpo)).toBe(`403 ${RECORD_ENTITY_NOT_REGISTERED}`);
    expect(await forget(subject)).toBe(`record:unregisteredSignal:${id}`);
  });

  // The unique index is per tenant, so nothing stops a second tenant from using the same id.
  test("an aggregate id with events in two tenants belongs provably to neither", async () => {
    const id = crypto.randomUUID();
    await openStream("unregisteredSignal", id, dpo);
    await openStream("unregisteredSignal", id, foreignDpo);
    const subject = recordSubject("unregisteredSignal", id);

    for (const actor of [foreignDpo, dpo]) {
      expect(await refusal(subject, actor)).toBe(`403 ${RECORD_ENTITY_NOT_REGISTERED}`);
    }
    expect(await suite.auditTrail()).toEqual([
      denied("record", RECORD_ENTITY_NOT_REGISTERED, foreignDpo),
      denied("record", RECORD_ENTITY_NOT_REGISTERED, dpo),
    ]);
  });

  test.each(HOLDING_OVERRIDES)(
    "%s refuses the shred of that entity only",
    async (_case, override) => {
      const id = await create("note", { body: "invoice text" });
      const unheldId = await create("support-note", { body: "not under hold" });
      await holdRowsOf("note", override);

      expect(await refusal(recordSubject("note", id))).toBe(RETENTION_REFUSAL);
      expect(await suite.auditTrail()).toEqual([
        denied("record", TARGET_RECORD_RETENTION_BLOCK_DELETE),
      ]);
      await forget(recordSubject("support-note", unheldId));
    },
  );

  test("without an override the shred goes through", async () => {
    const id = await create("note", { body: "invoice text" });
    expect(await forget(recordSubject("note", id))).toBe(`record:note:${id}`);
  });

  test.each(HOLDING_OVERRIDES)(
    "%s keeps a forgotten user's row, not the key",
    async (_case, override) => {
      const id = await create("subscriber", { email: "reader@example.com" });
      await holdRowsOf("subscriber", override);

      await forget(userSubject(id));

      expect(await rowCount("subscriber", id)).toBe(1);
      await suite.eraseKeys();
      expect(await suite.keyState(userSubject(id))).toBe("erased");
    },
  );
});

describe('forget-subject for fields that belong to the record itself (whenAbsent: "self")', () => {
  const suite = forgetSuite({ eraseOwnedRecordKeys: true });
  const { create, detail, eraseKeys, forget, idsWith, keyState } = suite;
  const owner = userSubject(crypto.randomUUID());

  test("an ownerless row loses those fields and their blind index, the rest stays", async () => {
    configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64"));
    const gone = { name: "gone name", code: "gone-code", note: "kept note" };
    const owned = { ownerId: owner.userId, name: "owned name", code: "owned-code" };
    const goneId = await create("slip", gone);
    const ownedId = await create("slip", owned);
    expect(await idsWith("slip", "code", "gone-code")).toEqual([goneId]);

    await forget(recordSubject("slip", goneId));
    await eraseKeys();

    expect(await detail("slip", goneId)).toMatchObject({
      name: PII_ERASED_SENTINEL,
      code: PII_ERASED_SENTINEL,
      note: "kept note",
    });
    expect(await idsWith("slip", "code", "gone-code")).toStrictEqual([]);
    expect(await detail("slip", ownedId)).toMatchObject(owned);
    expect(await idsWith("slip", "code", "owned-code")).toEqual([ownedId]);
  });

  test.each<[string, SessionUser]>([
    ["their own tenant", dpo],
    ["another tenant", foreignDpo],
  ])("forgetting a user erases the key of a row they took over in %s", async (_case, author) => {
    const id = await create("slip", { name: "early name", code: "early-code" }, author);
    const neverOwnedId = await create("slip", { name: "never owned" });
    const takeover = await suite.update("slip", id, 1, { ownerId: owner.userId }, author);
    expect(takeover.status).toBe(200);
    const record = recordSubject("slip", id);
    const events = await storedEvents(suite.stack.db, { aggregateId: id });
    expect(JSON.stringify(events.map((event) => event.payload))).toContain(
      `:${subjectIdToKey(record)}:`,
    );
    expect(await keyState(record)).toBe("usable");

    const userKey = await forget(owner);
    await eraseKeys();

    expect(await keyState(record)).toBe("erased");
    expect((await detail("slip", neverOwnedId))["name"]).toBe("never owned");
    // Each record key is announced in the tenant of its own row.
    const announcedIn = (await suite.auditTrail()).map(({ tenantId, payload }) => [
      payload["subjectKey"],
      tenantId,
    ]);
    expect(announcedIn.sort()).toEqual([
      [subjectIdToKey(record), author.tenantId],
      [userKey, dpo.tenantId],
    ]);
  });
});
