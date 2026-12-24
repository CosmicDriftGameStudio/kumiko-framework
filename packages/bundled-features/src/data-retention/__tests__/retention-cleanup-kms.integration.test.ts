import { describe, expect, test } from "bun:test";
import {
  configuredPiiSubjectKms,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
} from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createTextField,
  defineFeature,
  type EntityDefinition,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { snapshotsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  createTenantDb,
  probeWriteHandler,
  storedEvents,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import {
  createNotesHistoryFeature,
  NotesHistoryHandlers,
  noteEntryExecutor,
} from "../../notes-history/index.ts";
import { decryptStoredPii } from "../../shared/index.ts";
import {
  ANONYMIZED,
  anonymized,
  businessText,
  daysFromNow,
  EXPIRED,
  FRESH,
  keptFor30Days,
  retentionSuite,
  skipsOf,
} from "./retention-stage.ts";

const ownNote = () => createTextField({ required: true, personal: { of: "id" }, find: "none" });
const optionalText = () => createTextField({ personal: false, reason: "technical_reference" });

const recordOwnedEntity = keptFor30Days("c9-record-owned", "hardDelete", { note: ownNote() });
const userOwnedEntity = keptFor30Days("c9-user-owned", "hardDelete", {
  ownerUserId: businessText(),
  note: createTextField({ required: true, personal: { of: "ownerUserId" }, find: "none" }),
});
const selfFallbackEntity = keptFor30Days("c9-self-fallback", "hardDelete", {
  ownerUserId: createTextField({ personal: "ref" }),
  note: createTextField({ personal: { of: "ownerUserId", whenAbsent: "self" }, find: "none" }),
});
const anonEntity = keptFor30Days("c9-anon-pii", "anonymize", { note: anonymized(ownNote()) });
const heldEntity = keptFor30Days("c9-block-anon", "blockDelete", {
  note: anonymized(ownNote()),
  amount: optionalText(),
});
// memo shares the row key, so erasing the key would wipe it.
const memoEntity = keptFor30Days("c9-anon-memo", "anonymize", {
  note: anonymized(ownNote()),
  memo: createTextField({ personal: { of: "id" }, find: "none" }),
});
const withOwnerEntity = keptFor30Days("c9-anon-owner", "anonymize", {
  ownerUserId: optionalText(),
  note: anonymized(ownNote()),
  ownerNote: anonymized(createTextField({ personal: { of: "ownerUserId" }, find: "none" })),
});
const selfEntity = keptFor30Days("c9-anon-self", "anonymize", {
  email: anonymized(createTextField({ personal: "self", find: "none" })),
});
const plainLabelEntity = keptFor30Days("c9-anon-plain", "anonymize", {
  note: anonymized(ownNote()),
  label: anonymized(optionalText()),
});
const deletedRowEntity = keptFor30Days(
  "c9-deleted-row",
  "blockDelete",
  {
    note: {
      ...createTextField({ personal: { of: "id" }, find: "none" }),
      anonymize: () => null,
    },
  },
  { softDelete: true, reference: "deletedAt" },
);
const scopedDocEntity = keptFor30Days("c9-scoped-doc", "hardDelete", { title: businessText() });
const globalDocEntity = keptFor30Days(
  "c9-global-doc",
  "hardDelete",
  { title: businessText() },
  { tenancy: "global", systemStream: true },
);

const { stack, as } = retentionSuite({
  features: [
    createNotesHistoryFeature({ parents: [scopedDocEntity.name, globalDocEntity.name] }),
    defineFeature("c9-fixtures", (r) => {
      for (const entity of [recordOwnedEntity, userOwnedEntity, selfFallbackEntity, anonEntity]) {
        r.entity(entity);
      }
      for (const entity of [heldEntity, memoEntity, withOwnerEntity, selfEntity]) r.entity(entity);
      for (const entity of [plainLabelEntity, deletedRowEntity, scopedDocEntity, globalDocEntity]) {
        r.entity(entity);
      }
      r.writeHandler(
        probeWriteHandler(
          "take-snapshot",
          z.object({ aggregateId: z.string(), aggregateType: z.string() }),
          (ctx, stream) => ctx.events.snapshot({ ...stream, version: 1, state: { note: "pii" } }),
        ),
      );
    }),
  ],
});
const { keyState } = subjectKeysForEachTest();

const recordKey = ({ name }: EntityDefinition, id: string) =>
  ({ kind: "record", entity: name, id }) as const;
const keyOfRow = (entity: EntityDefinition, id: string) => keyState(recordKey(entity, id));
const keyOfUser = (userId: string) => keyState({ kind: "user", userId });

const snapshotCount = async (aggregateId: string) =>
  (await selectMany(stack.db, snapshotsTable, { aggregateId })).length;
const takeSnapshot = ({ user }: ReturnType<typeof as>, { name }: EntityDefinition, id: string) =>
  stack.http.writeOk(
    "c9-fixtures:write:take-snapshot",
    { aggregateId: id, aggregateType: name },
    user,
  );

describe("anonymize destroys the row's own key", () => {
  test.each([
    ["anonymize", anonEntity, {}],
    ["blockDelete", heldEntity, { amount: "42.00" }],
  ])("%s: the old event is unreadable, other fields stay, a rerun is silent", async (...row) => {
    const [, entity, otherFields] = row;
    const { seed, cleanup, rows, eventCount } = as();
    const id = await seed(entity, { note: "secret", ...otherFields });
    const [created] = await storedEvents(stack.db, { aggregateId: id, version: 1 });
    const inEvent = created?.payload["note"];
    expect(isPiiCiphertext(inEvent)).toBe(true);
    const read = (value: unknown) => decryptStoredPii(String(value), "note", "test");
    expect(await read(inEvent)).toBe("secret");

    expect((await cleanup()).anonymized).toBe(1);

    expect(await keyOfRow(entity, id)).toBe("erased");
    expect(await read(inEvent)).toBe(PII_ERASED_SENTINEL);
    const [stored] = await rows(entity, { id });
    // The replacement value sits under the destroyed key too, so it reads back as erased.
    expect(await read(stored?.["note"])).toBe(PII_ERASED_SENTINEL);
    expect(stored).toMatchObject(otherFields);

    const eventsAfterFirst = await eventCount(entity);
    expect((await cleanup()).anonymized).toBe(0);
    expect(await eventCount(entity)).toBe(eventsAfterFirst);
  });

  test("a row whose key was already erased counts as done and appends no event", async () => {
    const { seed, cleanup, eventCount } = as();
    const id = await seed(anonEntity, { note: "secret" });
    await configuredPiiSubjectKms()?.eraseKey(recordKey(anonEntity, id), { requestId: "test" });
    expect(await keyOfRow(anonEntity, id)).toBe("erased");
    const eventsBefore = await eventCount(anonEntity);

    expect((await cleanup()).anonymized).toBe(0);
    expect(await eventCount(anonEntity)).toBe(eventsBefore);
  });

  test("a period from the deletion: the deleted row is blanked, a row in use is kept", async () => {
    const { seed, remove, cleanup, rows } = as();
    const deletedId = await seed(deletedRowEntity, { note: "secret" });
    const usedId = await seed(deletedRowEntity, { note: "still needed" });
    await remove(deletedRowEntity, deletedId);
    const later = { now: daysFromNow(EXPIRED) };

    expect((await cleanup(later)).anonymized).toBe(1);

    const deletedRows = await rows(deletedRowEntity, { id: deletedId });
    expect(deletedRows).toMatchObject([{ note: null, isDeleted: true }]);
    expect(await keyOfRow(deletedRowEntity, deletedId)).toBe("erased");
    expect(await keyOfRow(deletedRowEntity, usedId)).toBe("usable");
    expect((await cleanup(later)).anonymized).toBe(0);
  });

  test("snapshots of the row are deleted and a projection rebuild still completes", async () => {
    const tenant = as();
    const id = await tenant.seed(anonEntity, { note: "secret" });
    await takeSnapshot(tenant, anonEntity, id);
    expect(await snapshotCount(id)).toBe(1);

    await tenant.cleanup();
    expect(await snapshotCount(id)).toBe(0);

    const projection = [...stack.registry.getAllProjections().values()].find(
      ({ isImplicit, source }) => isImplicit === true && source === anonEntity.name,
    );
    if (!projection) throw new Error("implicit projection of c9-anon-pii not found");
    await rebuildProjection(projection.name, { db: stack.db, registry: stack.registry });
    expect(await tenant.rows(anonEntity)).toHaveLength(1);
  });

  test("a record-keyed field without anonymize keeps the key and is reported", async () => {
    const { seed, cleanup } = as();
    const id = await seed(memoEntity, { note: "secret", memo: "keep me" });

    const result = await cleanup();

    expect(result.anonymized).toBe(1);
    expect(skipsOf(result, memoEntity)).toEqual(["record_key_field_without_anonymize"]);
    expect(await keyOfRow(memoEntity, id)).toBe("usable");
  });

  test("a personal: self field never destroys the user key of the row id", async () => {
    const { seed, cleanup } = as();
    const id = await seed(selfEntity, { email: "a@example.com" });
    expect(await keyOfUser(id)).toBe("usable");

    expect((await cleanup()).anonymized).toBe(1);
    expect(await keyOfUser(id)).toBe("usable");
  });

  test("the key of the owning user in the same row stays", async () => {
    const { seed, cleanup } = as();
    const ownerUserId = generateId();
    const values = { ownerUserId, note: "secret", ownerNote: "owner secret" };
    const id = await seed(withOwnerEntity, values);
    expect(await keyOfUser(ownerUserId)).toBe("usable");

    expect((await cleanup()).anonymized).toBe(1);
    expect(await keyOfRow(withOwnerEntity, id)).toBe("erased");
    expect(await keyOfUser(ownerUserId)).toBe("usable");
  });

  test("a plaintext field changed afterwards is anonymized without the erased field", async () => {
    const { seed, update, cleanup, labels } = as();
    const id = await seed(plainLabelEntity, { note: "secret", label: "first" });
    expect((await cleanup()).anonymized).toBe(1);

    await update(plainLabelEntity, id, { label: "changed again" });
    expect(await labels(plainLabelEntity)).toEqual(["changed again"]);

    expect((await cleanup()).anonymized).toBe(1);
    expect(await labels(plainLabelEntity)).toEqual([ANONYMIZED]);
  });
});

describe("anonymize with a failing KMS", () => {
  class EraseThenFailKms extends InMemoryKmsAdapter {
    private failNextErase = true;

    override async eraseKey(...args: Parameters<InMemoryKmsAdapter["eraseKey"]>): Promise<void> {
      await super.eraseKey(...args);
      if (!this.failNextErase) return;
      this.failNextErase = false;
      throw new Error("kms connection lost after the erase");
    }
  }
  class UnreachableKms extends InMemoryKmsAdapter {
    override async eraseKey(): Promise<void> {
      throw new Error("kms unreachable");
    }
  }

  async function twoRowsUnder(kms: InMemoryKmsAdapter) {
    configurePiiSubjectKms(kms);
    const tenant = as();
    await tenant.seed(plainLabelEntity, { note: "one", label: "a" });
    await tenant.seed(plainLabelEntity, { note: "two", label: "b" });
    return tenant;
  }

  test("a failure after the erase leaves that row for the next run, not the others", async () => {
    const { cleanup, labels } = await twoRowsUnder(new EraseThenFailKms());

    expect((await cleanup()).anonymized).toBe(1);
    expect((await cleanup()).anonymized).toBe(1);
    expect(await labels(plainLabelEntity)).toEqual([ANONYMIZED, ANONYMIZED]);
    expect((await cleanup()).anonymized).toBe(0);
  });

  test("rows that keep failing are reported once per entity", async () => {
    const { cleanup } = await twoRowsUnder(new UnreachableKms());

    const result = await cleanup();

    expect(result.anonymized).toBe(0);
    expect(skipsOf(result, plainLabelEntity)).toEqual(["anonymize_failed"]);
  });
});

// The key of a referenced user may protect other live rows, so only the row's own key goes.
describe("hardDelete destroys the row's own key", () => {
  test("a record key is erased, the key of a referenced owner stays", async () => {
    const { seed, cleanup, rows } = as();
    const [owner, fallbackOwner] = [generateId(), generateId()];
    const recordOwned = await seed(recordOwnedEntity, { note: "pii" });
    await seed(userOwnedEntity, { ownerUserId: owner, note: "pii" });
    const ownerless = await seed(selfFallbackEntity, { ownerUserId: null, note: "pii" });
    await seed(selfFallbackEntity, { ownerUserId: fallbackOwner, note: "pii" });
    const keys = async () => ({
      recordOwned: await keyOfRow(recordOwnedEntity, recordOwned),
      ownerless: await keyOfRow(selfFallbackEntity, ownerless),
      owner: await keyOfUser(owner),
      fallbackOwner: await keyOfUser(fallbackOwner),
    });
    const owners = { owner: "usable", fallbackOwner: "usable" } as const;
    expect(await keys()).toEqual({ recordOwned: "usable", ownerless: "usable", ...owners });

    expect((await cleanup()).hardDeleted).toBe(4);

    for (const entity of [recordOwnedEntity, userOwnedEntity, selfFallbackEntity]) {
      expect(await rows(entity)).toEqual([]);
    }
    expect(await keys()).toEqual({ recordOwned: "erased", ownerless: "erased", ...owners });
  });

  test("the snapshots of the purged row go, those of a neighbour stay", async () => {
    const tenant = as();
    const purged = await tenant.seed(recordOwnedEntity, { note: "pii" });
    const neighbour = await tenant.seed(recordOwnedEntity, { note: "pii" }, 0);
    for (const id of [purged, neighbour]) await takeSnapshot(tenant, recordOwnedEntity, id);
    expect(await snapshotCount(purged)).toBe(1);

    expect((await tenant.cleanup()).hardDeleted).toBe(1);
    expect(await snapshotCount(purged)).toBe(0);
    expect(await snapshotCount(neighbour)).toBe(1);
  });
});

// Note bodies are keyed per note, so the parent's own key never reaches them.
describe("hardDelete takes the notes on the row along", () => {
  function noteWriter() {
    const writer = as(userOfNewTenant(["TenantMember", "SystemAdmin"]));
    const { user } = writer;
    return {
      ...writer,
      addNote: async ({ name }: EntityDefinition, entityId: string, body: string) => {
        const note = { entityType: name, entityId, body };
        return (await stack.http.writeOk<{ id: string }>(NotesHistoryHandlers.addNote, note, user))
          .id;
      },
      async bodyOf(id: string) {
        const tenantDb = createTenantDb({
          db: stack.db,
          tenantId: user.tenantId,
          mode: "system",
          reason: "test inspects note rows across tenants after retention",
        });
        return (await noteEntryExecutor.detail({ id }, user, tenantDb))?.["body"];
      },
    };
  }

  test("a tenant's row loses its note bodies, notes on other rows stay", async () => {
    const { seed, cleanup, addNote, bodyOf } = noteWriter();
    const expired = await seed(scopedDocEntity, { title: "old" });
    const live = await seed(scopedDocEntity, { title: "kept" }, FRESH);
    const onExpired = await addNote(scopedDocEntity, expired, "about the old doc");
    const onLive = await addNote(scopedDocEntity, live, "about the kept doc");

    expect((await cleanup()).hardDeleted).toBe(1);
    expect(await bodyOf(onExpired)).toBe(PII_ERASED_SENTINEL);
    expect(await bodyOf(onLive)).toBe("about the kept doc");
  });

  test("a global row swept in the system tenant takes notes of a customer tenant", async () => {
    const { seed, cleanup, addNote, bodyOf } = noteWriter();
    const expired = await seed(globalDocEntity, { title: "old" });
    const note = await addNote(globalDocEntity, expired, "operator note");

    expect((await cleanup({ tenantId: SYSTEM_TENANT_ID })).hardDeleted).toBe(1);
    expect(await bodyOf(note)).toBe(PII_ERASED_SENTINEL);
  });
});
