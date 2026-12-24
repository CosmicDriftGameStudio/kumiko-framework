// Crypto-shredding: personal fields are encrypted with their subject's key in event and row, so
// erasing the key makes every copy unreadable without touching the immutable log. Rows written
// before the KMS existed hold plaintext; no later write may carry that plaintext into the log.

import { beforeEach, describe, expect, test } from "bun:test";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  InMemoryKmsAdapter,
  PII_CIPHERTEXT_PREFIX,
  PII_ERASED_SENTINEL,
} from "../../crypto/index.ts";
import { createEntity, createTextField } from "../../engine/index.ts";
import { FrameworkReasons } from "../../errors/index.ts";
import { loadEventsAfterVersion } from "../../event-store/event-store.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { applyEntityEvent } from "../apply-entity-event.ts";
import { WritePurposes } from "../event-store-executor.ts";
import { buildExecutorContext } from "../event-store-executor-context.ts";
import { truncateTablesRestartIdentity } from "../queries/test-stack.ts";
import { tableToMeta } from "../table-push.ts";
import { withExecutorManagedWrites } from "../tenant-db.ts";
import { dbStage, encryptedText, entityStore, plainText, refused, written } from "./db-stage.ts";

const ownEmail = createTextField({ required: true, personal: "self", find: "none" });
const letterEntity = createEntity({
  name: "esExecPii",
  fields: {
    email: ownEmail,
    note: createTextField({ personal: { of: "authorId", whenAbsent: "tenant" }, find: "none" }),
    authorId: plainText,
    plain: plainText,
  },
});
const accountEntity = createEntity({
  name: "esExecPiiSoft",
  fields: {
    email: ownEmail,
    secretNote: encryptedText,
    ownerId: plainText,
    ownerSecret: createTextField({ encrypted: true, personal: { of: "ownerId" }, find: "none" }),
  },
  softDelete: true,
});

const stage = dbStage({ entities: [letterEntity, accountEntity] });
const kms = new InMemoryKmsAdapter();
const encryption = createTestEnvelopeCipher();
const letters = entityStore(stage, letterEntity, { kms });
const accounts = entityStore(stage, accountEntity, { encryption, kms });
const accountsBeforeKms = entityStore(stage, accountEntity, { encryption });

const { admin } = TestUsers;
const erase = (userId: string) => kms.eraseKey({ kind: "user", userId });
const cipherPrefix = (userId: string) => `${PII_CIPHERTEXT_PREFIX}user:${userId}:`;
// For objects read just for the one check: Bun writes a matcher into the compared object.
const cipherOf = (userId: string) =>
  expect.stringMatching(new RegExp(`^${RegExp.escape(cipherPrefix(userId))}`));

describe("subject encryption", () => {
  test("row and event hold ciphertext, the caller reads plaintext", async () => {
    const plain = { email: "pii@test.de", plain: "visible" };
    const { id, data } = await written(letters.create(plain));

    const stored = { email: cipherOf(id), plain: "visible" };
    expect(await letters.rows()).toMatchObject([stored]);
    expect(await letters.events()).toMatchObject([{ payload: stored }]);
    expect(data).toMatchObject(plain);
    expect(await letters.detail({ id })).toMatchObject(plain);
    expect((await letters.list({})).rows).toMatchObject([plain]);
  });

  test("an update finds the subject in the row when the changes do not name it", async () => {
    const id = await letters.add({ email: "owner@test.de", note: "v1", authorId: admin.id });

    const updated = await written(letters.update({ id, version: 1, changes: { note: "v2" } }));

    expect(updated.data["note"]).toBe("v2");
    expect(await letters.rows()).toMatchObject([{ note: cipherOf(admin.id) }]);
  });

  test("after the key is erased reads show the sentinel, also after a replay", async () => {
    const { id, event: answered } = await written(letters.create({ email: "forget@test.de" }));
    // The answer carries plaintext, so a replay must start from the stored event.
    expect(answered?.payload).toMatchObject({ email: "forget@test.de" });
    const [before] = await letters.rows();
    const events = await letters.events();

    await erase(id);

    expect(await letters.detail({ id })).toMatchObject({ email: PII_ERASED_SENTINEL });
    expect(await letters.events()).toEqual(events);

    await truncateTablesRestartIdentity(stage.db, [tableToMeta(letters.table).tableName]);
    const [stored] = await loadEventsAfterVersion(stage.db, id, admin.tenantId, 0);
    if (!stored) throw new Error("no stored event");
    const applied = await applyEntityEvent(
      stored,
      letters.table,
      letterEntity,
      withExecutorManagedWrites(stage.db),
    );

    expect(applied.kind).toBe("applied");
    expect(before?.["email"]).toStartWith(cipherPrefix(id));
    expect(await letters.rows()).toMatchObject([{ id, email: before?.["email"] }]);
    expect(await letters.detail({ id })).toMatchObject({ email: PII_ERASED_SENTINEL });
  });

  test("without a KMS the row holds plaintext", async () => {
    await entityStore(stage, letterEntity).add({ email: "off@test.de" });

    expect(await letters.rows()).toMatchObject([{ email: "off@test.de" }]);
  });
});

describe("stored previous of a row with subject fields", () => {
  const secrets = { email: "acc@test.de", secretNote: "acc-note", ownerSecret: "acc-owner-secret" };
  const values = { ...secrets, ownerId: admin.id };

  /** What the one event of that verb stored; no plaintext of the row may be in it. */
  async function storedPayload(verb: string) {
    const [event, ...others] = await accounts.events({ type: `esExecPiiSoft.${verb}` });
    if (!event || others.length > 0) throw new Error(`expected exactly one ${verb} event`);
    const serialized = JSON.stringify(event.payload);
    for (const plain of Object.values(secrets)) expect(serialized).not.toContain(plain);
    return event.payload as { changes?: unknown; previous: Record<string, unknown> };
  }

  test.each([
    ["written before the KMS", accountsBeforeKms],
    ["already encrypted, without wrapping it twice", accounts],
  ])("restore stores ciphertext for a row %s", async (_, origin) => {
    const id = await origin.add(values);
    await written(origin.delete({ id }));

    const restored = await written(accounts.restore({ id }));

    expect(restored.data).toMatchObject(values);
    expect(restored.previous).toMatchObject(values);
    const { previous } = await storedPayload("restored");
    expect(previous["email"]).toStartWith(cipherPrefix(id));
    expect(previous["ownerSecret"]).toStartWith(cipherPrefix(admin.id));
    const reader = buildExecutorContext(accounts.table, accountEntity, {
      entityName: "esExecPiiSoft",
      encryption,
      kms,
    });
    expect(await reader.decryptForRead(previous)).toMatchObject(values);
  });

  test("forget stores neither a personal field nor ciphertext", async () => {
    const id = await accounts.add(values);
    await written(accounts.forget({ id }));

    const { previous } = await storedPayload("forgotten");
    expect(previous).toMatchObject({ id, isDeleted: false });
    for (const field of Object.keys(secrets)) expect(previous).not.toHaveProperty(field);
    expect(JSON.stringify(previous)).not.toContain(PII_CIPHERTEXT_PREFIX);
  });

  test("restore of an encrypted row whose subject was erased stores the sentinel", async () => {
    const id = await accounts.add(values);
    await written(accounts.delete({ id }));
    await erase(id);

    await written(accounts.restore({ id }));

    expect((await storedPayload("restored")).previous["email"]).toBe(PII_ERASED_SENTINEL);
  });

  // The row still holds plaintext, but there is no key left to encrypt it for the log.
  describe.each([
    ["had a key", (userId: string) => kms.createKey({ kind: "user", userId })],
    ["never had one", async () => {}],
  ])("plaintext row of an erased subject that %s", (_, prepareKey) => {
    let id: string;

    beforeEach(async () => {
      id = await accountsBeforeKms.add(values);
      await prepareKey(id);
      await erase(id);
    });

    async function expectRestoreRefused() {
      expect(await refused(accounts.restore({ id }))).toMatchObject({
        details: { reason: FrameworkReasons.subjectErased },
      });
      expect(await accounts.rows()).toMatchObject([{ id, isDeleted: true }]);
      expect(await accounts.events({ type: "esExecPiiSoft.restored" })).toEqual([]);
    }

    test("restore is refused after a delete from before the KMS", async () => {
      await written(accountsBeforeKms.delete({ id }));
      await expectRestoreRefused();
    });

    test.each([
      ["a plain", {}],
      ["an erasure", { writePurpose: WritePurposes.erasure }],
    ])("%s delete stores no personal field and restore stays refused", async (_kind, options) => {
      await written(accounts.delete({ id }, options));

      expect((await storedPayload("deleted")).previous).not.toHaveProperty("email");
      await expectRestoreRefused();
    });

    test("an update needs the erasure purpose and then stores the sentinel", async () => {
      const input = { id, changes: { email: "after-erasure@test.de" } };

      await expect(accounts.update(input, { skipOptimisticLock: true })).rejects.toMatchObject({
        details: { reason: FrameworkReasons.subjectErased },
      });
      expect(await accounts.events({ type: "esExecPiiSoft.updated" })).toEqual([]);
      await written(
        accounts.update(input, { skipOptimisticLock: true, writePurpose: WritePurposes.erasure }),
      );

      expect((await storedPayload("updated")).previous["email"]).toBe(PII_ERASED_SENTINEL);
    });

    test("an erasure update keeps other subjects' fields encrypted", async () => {
      await written(
        accounts.update(
          { id, changes: { ownerSecret: "owner-secret-after" } },
          { skipOptimisticLock: true, writePurpose: WritePurposes.erasure },
        ),
      );

      expect((await storedPayload("updated")).changes).toEqual({ ownerSecret: cipherOf(admin.id) });
    });

    test("forget removes the row and stores no personal field", async () => {
      await written(accounts.forget({ id }));

      expect(await accounts.rows()).toEqual([]);
      expect((await storedPayload("forgotten")).previous).not.toHaveProperty("email");
    });
  });
});
