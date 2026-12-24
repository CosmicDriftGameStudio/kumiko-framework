// forget-subject over real HTTP, in an app without the tenant and user features.

import { describe, expect, test } from "bun:test";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
} from "@cosmicdrift/kumiko-framework/crypto";
import { executeRawQuery } from "@cosmicdrift/kumiko-framework/db";
import { getConsumerState, restartConsumer } from "@cosmicdrift/kumiko-framework/pipeline";
import {
  createInMemorySearchAdapter,
  type SearchAdapter,
} from "@cosmicdrift/kumiko-framework/search";
import {
  colleagueOf,
  resetPiiSubjectKmsForTests,
  waitFor,
} from "@cosmicdrift/kumiko-testing/helpers";
import { SUBJECT_KEY_ERASER_CONSUMER_NAME, TARGET_TENANT_NOT_ADMIN_TENANT } from "../constants.ts";
import {
  denied,
  dpo,
  foreignDpo,
  forgetSuite,
  forgotten,
  systemAdmin,
  tenantSubject,
  userSubject,
} from "./forget-stage.ts";

const {
  stack,
  createKey,
  forget,
  refusal,
  eraseKeys,
  keyState,
  auditTrail,
  create,
  update,
  idsWith,
  findable,
} = forgetSuite();

const subject = userSubject(crypto.randomUUID());
const foreignTenant = tenantSubject(foreignDpo.tenantId);

describe("forget-subject erases the key and records who asked", () => {
  test.each([
    // Fail-open on purpose: without the tenant feature no membership table exists to check against.
    ["a user, by the DPO", subject, `user:${subject.userId}`, dpo],
    ["the DPO's own tenant", tenantSubject(dpo.tenantId), `tenant:${dpo.tenantId}`, dpo],
    ["any tenant, by a SystemAdmin", foreignTenant, `tenant:${foreignDpo.tenantId}`, systemAdmin],
  ])("%s", async (_case, target, subjectKey, actor) => {
    await createKey(target);

    expect(await forget(target, actor)).toBe(subjectKey);

    await eraseKeys();
    expect(await keyState(target)).toBe("erased");
    expect(await auditTrail()).toEqual([forgotten(subjectKey, actor)]);
  });

  test("a repeated forget has nothing left to erase but is recorded again", async () => {
    await createKey(subject);

    await forget(subject);
    await forget(subject, dpo, "authority request #42 (repeat)");

    const subjectKey = `user:${subject.userId}`;
    expect(await auditTrail()).toEqual([
      forgotten(subjectKey),
      forgotten(subjectKey, dpo, "authority request #42 (repeat)"),
    ]);
  });
});

describe("forget-subject refuses", () => {
  // The audit event must survive the rollback of the refused transaction.
  test("another tenant's key to a DPO: it stays usable and the attempt is recorded", async () => {
    await createKey(foreignTenant);

    expect(await refusal(foreignTenant)).toBe(`403 ${TARGET_TENANT_NOT_ADMIN_TENANT}`);

    expect(await keyState(foreignTenant)).toBe("usable");
    expect(await auditTrail()).toEqual([denied("tenant", TARGET_TENANT_NOT_ADMIN_TENANT)]);
  });

  test("a plain member and a reason under 10 characters", async () => {
    expect(await refusal(subject, colleagueOf(dpo, ["Member"]))).toBe("403 access_denied");
    expect(await refusal(subject, dpo, "short")).toBe("400 validation_error");
  });

  test("everything while no KMS is configured", async () => {
    resetPiiSubjectKmsForTests();
    expect(await refusal(subject)).toBe("500 internal_error");
  });
});

class OutageKmsAdapter extends InMemoryKmsAdapter {
  unavailable = true;

  override async eraseKey(...args: Parameters<InMemoryKmsAdapter["eraseKey"]>): Promise<void> {
    if (this.unavailable) throw new Error("kms unavailable");
    await super.eraseKey(...args);
  }
}

test("a KMS outage keeps the key and parks the eraser until an operator restarts it", async () => {
  const kms = new OutageKmsAdapter();
  configurePiiSubjectKms(kms);
  await kms.createKey(subject);
  const eraserState = () => getConsumerState(stack.db, SUBJECT_KEY_ERASER_CONSUMER_NAME);

  await forget(subject);
  // Default maxAttempts of the event dispatcher.
  for (let pass = 0; pass < 10; pass++) await stack.eventDispatcher?.runOnce();

  const parked = await eraserState();
  expect(parked?.status).toBe("dead");
  // The configured KMS wraps adapter failures: the state names the outage, not the adapter text.
  expect(parked?.lastError).toContain("the PII key store is unavailable");
  expect(await keyState(subject)).toBe("usable");

  kms.unavailable = false;
  await restartConsumer(stack.db, SUBJECT_KEY_ERASER_CONSUMER_NAME);
  await stack.eventDispatcher?.runOnce();

  expect(await keyState(subject)).toBe("erased");
  expect((await eraserState())?.status).toBe("idle");
});

describe("forget-subject cleans up copies of the subject's data", () => {
  test.each([
    ["userNote", "UniqueUserOwnedNote1611", subject],
    ["tenantNote", "UniqueTenantOwnedNote1611", tenantSubject(dpo.tenantId)],
  ])("search documents: %s", async (field, text, target) => {
    const notes = { userNote: "irrelevant-user-note", tenantNote: "irrelevant-tenant-note" };
    const id = await create("message", { ownerId: subject.userId, ...notes, [field]: text });
    await stack.eventDispatcher?.runOnce();
    expect(await findable("message", id, text)).toBe(true);

    await forget(target);

    expect(await findable("message", id, text)).toBe(false);
  });

  test("a search document written again between forget and key erase", async () => {
    const userNote = "UniqueWindowNote2012";
    const id = await create("message", { ownerId: subject.userId, userNote });
    // Indexed now: still pending, the create would overwrite the document planted below.
    await stack.eventDispatcher?.runOnce();
    await forget(subject);
    // A write while the key still lives re-indexes the plaintext; simulated by indexing directly.
    await stack.search.index(dpo.tenantId, {
      entityType: "message",
      entityId: id,
      weight: 1,
      fields: { userNote },
    });
    expect(await findable("message", id, userNote)).toBe(true);

    await eraseKeys();

    expect(await findable("message", id, userNote)).toBe(false);
  });

  // The forget nulls blind indexes itself, but a write before the key erase computes them anew.
  test("a blind index written again between forget and key erase", async () => {
    configureBlindIndexKey(Buffer.alloc(32, 9).toString("base64"));
    const id = await create("slip", { ownerId: subject.userId, code: "first-code" });
    await forget(subject);
    expect((await update("slip", id, 1, { code: "late-code" })).status).toBe(200);
    expect(await idsWith("slip", "code", "late-code")).toEqual([id]);

    await eraseKeys();

    expect(await idsWith("slip", "code", "late-code")).toStrictEqual([]);
  });

  // Snapshots are rebuildable copies of the folded state and may hold decrypted values.
  test("snapshots of the subject's streams, and only those", async () => {
    const own = await create("slip", { ownerId: subject.userId, code: "snap-code" });
    const other = await create("slip", { ownerId: crypto.randomUUID(), code: "other-code" });
    await executeRawQuery(
      stack.db,
      `INSERT INTO kumiko_snapshots (aggregate_id, tenant_id, aggregate_type, version, state)
       SELECT aggregate_id, tenant_id, aggregate_type, 1, '{"code":"plain"}'::jsonb
         FROM kumiko_events WHERE aggregate_id IN ($1, $2)`,
      [own, other],
    );
    const snapshotOwners = async () =>
      (
        await executeRawQuery<{ aggregate_id: string }>(
          stack.db,
          "SELECT aggregate_id FROM kumiko_snapshots",
          [],
        )
      ).map((row) => row.aggregate_id);
    expect((await snapshotOwners()).sort()).toEqual([own, other].sort());

    await forget(subject);

    expect(await snapshotOwners()).toEqual([other]);
  });
});

describe("forget-subject while the search consumer writes a document it has decrypted", () => {
  const memory = createInMemorySearchAdapter();
  const reached = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  let removals = 0;
  const heldIndex: SearchAdapter = {
    configure: memory.configure,
    search: memory.search,
    index: async (tenantId, doc) => {
      reached.resolve();
      await released.promise;
      await memory.index(tenantId, doc);
    },
    remove: async (...target) => {
      removals += 1;
      await memory.remove(...target);
    },
  };
  const suite = forgetSuite({ extraContext: { searchAdapter: heldIndex } });
  const runConsumers = () => suite.stack.eventDispatcher?.runOnce();

  const someoneWaitsForALock = async () => {
    const waiting = await executeRawQuery(
      suite.stack.db,
      `SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      [],
    );
    return waiting.length > 0;
  };

  test("the document is gone once the key is erased", async () => {
    const userNote = "UniqueInFlightNote2312";
    await suite.create("message", { ownerId: subject.userId, userNote });
    const indexing = runConsumers();
    await reached.promise;
    await suite.forget(subject);
    const removalsOfTheForget = removals;

    const erasing = runConsumers();
    await waitFor(async () => removals > removalsOfTheForget || (await someoneWaitsForALock()));
    released.resolve();
    await Promise.all([indexing, erasing]);

    expect(await suite.keyState(subject)).toBe("erased");
    expect(await memory.search(dpo.tenantId, userNote, {})).toEqual([]);
  });
});
