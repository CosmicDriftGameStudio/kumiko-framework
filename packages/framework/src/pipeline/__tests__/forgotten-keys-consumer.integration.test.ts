import { afterEach, describe, expect, test } from "bun:test";
import {
  probeWriteHandler,
  runJob,
  setupTestStackForSuite,
  storedEvents,
  subjectKeysForEachTest,
  userOfNewTenant,
  writtenAt,
} from "@cosmicdrift/kumiko-testing/helpers";
import { drainEventConsumers, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { configurePiiSubjectKms, InMemoryKmsAdapter, type SubjectId } from "../../crypto/index.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createTenantDb } from "../../db/tenant-db.ts";
import { createEntity, createTextField, defineFeature } from "../../engine/index.ts";
import { SOFT_DELETE_CLEANUP_JOB } from "../../engine/soft-delete-cleanup.ts";
import type { SessionUser } from "../../engine/types/index.ts";
import { append, deleteSnapshotsOfAggregate, snapshotsTable } from "../../event-store/index.ts";
import { saveSnapshot } from "../../event-store/snapshot.ts";
import { createFilesFeature, fileRefEntity, fileRefsTable } from "../../files/index.ts";
import { resetPiiSubjectKmsForTests } from "../../internal/testing.ts";
import { createEventDispatcher, getConsumerState } from "../event-dispatcher.ts";
import {
  createForgottenKeysEventConsumer,
  FORGOTTEN_KEYS_CONSUMER_NAME,
} from "../forgotten-keys-consumer.ts";

const letterEntity = createEntity({
  name: "letter",
  table: "read_forgotten_keys_letters",
  keyDiesWithRow: true,
  fields: {
    author: createTextField({ personal: "self", find: "none" }),
    body: createTextField({ personal: { of: "id" }, find: "none" }),
    readerId: createTextField({ personal: false, reason: "technical_reference" }),
    readerNote: createTextField({ personal: { of: "readerId" }, find: "none" }),
    tenantNote: createTextField({ personal: "tenant", find: "none" }),
  },
});
const letters = createEventStoreExecutor(buildEntityTable(letterEntity), letterEntity, {
  entityName: "letter",
});

// A contact and its tickets are encrypted under the same key, user:<contact id>.
const contactEntity = createEntity({
  name: "contact",
  table: "read_forgotten_keys_contacts",
  softDelete: true,
  fields: { name: createTextField({ personal: "self", find: "none" }) },
});
const contacts = createEventStoreExecutor(buildEntityTable(contactEntity), contactEntity, {
  entityName: "contact",
});
const ticketEntity = createEntity({
  name: "ticket",
  table: "read_forgotten_keys_tickets",
  fields: {
    contactId: createTextField({ personal: false, reason: "technical_reference" }),
    title: createTextField({ personal: { of: "contactId" }, find: "none" }),
  },
});
const tickets = createEventStoreExecutor(buildEntityTable(ticketEntity), ticketEntity, {
  entityName: "ticket",
});
const fileRefs = createEventStoreExecutor(fileRefsTable, fileRefEntity, { entityName: "fileRef" });

const lettersFeature = defineFeature("letters", (r) => {
  r.entity(letterEntity);
  r.entity(contactEntity);
  r.entity(ticketEntity);
  r.writeHandler({
    ...probeWriteHandler(
      "forget-and-fail",
      z.object({ id: z.string() }),
      async (ctx, { id }, user) => {
        const forgotten = await letters.forget({ id }, user, ctx.db);
        expect(forgotten.isSuccess).toBe(true);
        throw new Error("the write fails after the forget");
      },
    ),
    agent: { expose: false, risk: "high" },
  });
});

const features = () => [createFilesFeature(), lettersFeature];
const ownerOfTrash = userOfNewTenant();
const live = setupTestStackForSuite(() => ({
  features: features(),
  jobs: {
    scheduleCronJobs: false,
    consumerLane: "worker",
    getActiveTenantIds: async () => [ownerOfTrash.tenantId],
  },
}));
const beforeUpgrade = setupTestStackForSuite(() => ({ features: features() }));
const withoutSystemHooks = setupTestStackForSuite(() => ({
  features: features(),
  systemHooks: [],
}));
const keys = subjectKeysForEachTest();

const tenantDb = (stack: TestStack, user: SessionUser) =>
  createTenantDb({ db: stack.db, tenantId: user.tenantId });

async function idOf(created: ReturnType<typeof letters.create>): Promise<string> {
  const result = await created;
  if (!result.isSuccess) throw new Error(result.error.message);
  return String(result.data.id);
}

const writeLetter = (stack: TestStack, user: SessionUser, id?: string) =>
  idOf(
    letters.create(
      {
        ...(id && { id }),
        author: "Ada",
        body: "Dear Grace",
        readerId: user.id,
        readerNote: "read twice",
        tenantNote: "archive",
      },
      user,
      tenantDb(stack, user),
    ),
  );

const uploadFile = (user: SessionUser, fileName: string, id?: string) =>
  idOf(
    fileRefs.create(
      {
        ...(id && { id }),
        storageKey: `${user.tenantId}/${fileName}`,
        fileName,
        mimeType: "application/pdf",
        size: 1,
      },
      user,
      tenantDb(live, user),
    ),
  );

async function forgetLetter(stack: TestStack, user: SessionUser, id: string): Promise<void> {
  expect((await letters.forget({ id }, user, tenantDb(stack, user))).isSuccess).toBe(true);
}

const ofAuthor = (id: string): SubjectId => ({ kind: "user", userId: id });
const ofLetter = (id: string): SubjectId => ({ kind: "record", entity: "letter", id });
const ownKeyStates = (id: string) =>
  Promise.all([keys.keyState(ofAuthor(id)), keys.keyState(ofLetter(id))]);
const drain = () => drainEventConsumers(live, [FORGOTTEN_KEYS_CONSUMER_NAME]);

afterEach(() => resetPiiSubjectKmsForTests());

test.each([
  ["no systemHooks option", live],
  ["an empty systemHooks list", withoutSystemHooks],
])("a stack with %s destroys the keys of a forgotten row", async (_, stack) => {
  const user = userOfNewTenant();
  const id = await writeLetter(stack, user);
  await forgetLetter(stack, user, id);

  await drainEventConsumers(stack, [FORGOTTEN_KEYS_CONSUMER_NAME]);

  expect(await ownKeyStates(id)).toEqual(["erased", "erased"]);
});

describe("after a row was forgotten", () => {
  test("its own keys are destroyed, those of its reader, its tenant and other rows stay", async () => {
    const user = userOfNewTenant();
    const forgotten = await writeLetter(live, user);
    const kept = await writeLetter(live, user);
    await forgetLetter(live, user, forgotten);
    expect(await ownKeyStates(forgotten)).toEqual(["usable", "usable"]);

    await drain();

    expect(await ownKeyStates(forgotten)).toEqual(["erased", "erased"]);
    expect(await ownKeyStates(kept)).toEqual(["usable", "usable"]);
    expect(await keys.keyState(ofAuthor(user.id))).toBe("usable");
    expect(await keys.keyState({ kind: "tenant", tenantId: user.tenantId })).toBe("usable");
  });

  test("the name of a forgotten file is unreadable, a deleted file can still be restored", async () => {
    const user = userOfNewTenant();
    const forgotten = await uploadFile(user, "ada-diagnosis.pdf");
    const deleted = await uploadFile(user, "grace-invoice.pdf");
    await fileRefs.forget({ id: forgotten }, user, tenantDb(live, user));
    await fileRefs.delete({ id: deleted }, user, tenantDb(live, user));

    await drain();

    expect(await keys.keyState(ofAuthor(forgotten))).toBe("erased");
    expect(await keys.keyState(ofAuthor(deleted))).toBe("usable");
  });
});

test("a snapshot of the forgotten row goes with its keys, that of another row stays", async () => {
  const user = userOfNewTenant();
  const forgotten = await writeLetter(live, user);
  const kept = await writeLetter(live, user);
  for (const aggregateId of [forgotten, kept]) {
    await saveSnapshot(live.db, {
      aggregateId,
      aggregateType: "letter",
      tenantId: user.tenantId,
      version: 1,
      state: { author: "Ada" },
    });
  }
  await forgetLetter(live, user, forgotten);

  await drain();

  const snapshots = await selectMany(live.db, snapshotsTable, { tenantId: user.tenantId });
  expect(snapshots.map(({ aggregateId }) => aggregateId)).toEqual([kept]);
});

test("a tenant's db handle cannot delete the snapshots of another tenant", async () => {
  const [user, other] = [userOfNewTenant(), userOfNewTenant()];
  const aggregateId = await writeLetter(live, other);
  const stream = { tenantId: other.tenantId, aggregateType: "letter", aggregateId };
  await saveSnapshot(live.db, { ...stream, version: 1, state: { author: "Ada" } });
  const snapshots = () => selectMany(live.db, snapshotsTable, { aggregateId });

  await expect(deleteSnapshotsOfAggregate(tenantDb(live, user), stream)).rejects.toThrow(
    `cannot delete snapshots of tenant ${other.tenantId}`,
  );
  expect(await snapshots()).toHaveLength(1);
  await deleteSnapshotsOfAggregate(tenantDb(live, other), stream);
  expect(await snapshots()).toEqual([]);
});

describe("the tickets of a forgotten contact, which does not declare keyDiesWithRow, stay usable", () => {
  const newTicket = (user: SessionUser, contactId: string, title: string) =>
    idOf(tickets.create({ contactId, title }, user, tenantDb(live, user)));

  async function expectTicketsUsable(user: SessionUser, contactId: string, ticketId: string) {
    const titleOf = async (id: string) =>
      (await tickets.detail({ id }, user, tenantDb(live, user)))?.["title"];
    expect(await titleOf(ticketId)).toBe("Heating is cold");
    expect(await titleOf(await newTicket(user, contactId, "Still cold"))).toBe("Still cold");
  }

  async function contactWithTicket(user: SessionUser) {
    const contactId = await idOf(contacts.create({ name: "Ada" }, user, tenantDb(live, user)));
    return { contactId, ticketId: await newTicket(user, contactId, "Heating is cold") };
  }

  test("after a forget", async () => {
    const user = userOfNewTenant();
    const { contactId, ticketId } = await contactWithTicket(user);
    expect((await contacts.forget({ id: contactId }, user, tenantDb(live, user))).isSuccess).toBe(
      true,
    );

    await drain();

    await expectTicketsUsable(user, contactId, ticketId);
  });

  test("after the trash was emptied", async () => {
    const user = ownerOfTrash;
    const { contactId, ticketId } = await writtenAt(
      Temporal.Now.instant().subtract({ hours: 24 * 40 }),
      async () => {
        const written = await contactWithTicket(user);
        await contacts.delete({ id: written.contactId }, user, tenantDb(live, user));
        return written;
      },
    );

    await runJob(live, SOFT_DELETE_CLEANUP_JOB);
    const types = (await storedEvents(live.db, { aggregateId: contactId })).map((e) => e.type);
    expect(types.at(-1)).toBe("contact.forgotten");
    await drain();

    await expectTicketsUsable(user, contactId, ticketId);
  });
});

describe("the keys stay", () => {
  test("when the forget was rolled back", async () => {
    const user = userOfNewTenant();
    const id = await writeLetter(live, user);

    await live.http.writeErr("letters:write:forget-and-fail", { id }, user);
    await drain();

    expect(await ownKeyStates(id)).toEqual(["usable", "usable"]);
  });

  test("when the stream goes on after the forgotten event", async () => {
    const user = userOfNewTenant();
    const id = await writeLetter(live, user);
    await forgetLetter(live, user, id);
    const version = (await storedEvents(live.db, { aggregateId: id })).length;
    await append(live.db, {
      aggregateId: id,
      aggregateType: "letter",
      tenantId: user.tenantId,
      expectedVersion: version,
      type: "letter.created",
      eventVersion: 1,
      payload: {},
      metadata: { userId: user.id },
    });

    await drain();

    expect(await ownKeyStates(id)).toEqual(["usable", "usable"]);
  });

  test("as far as a row of another tenant with the same id shares them, until that row is forgotten", async () => {
    const [first, second, third] = [userOfNewTenant(), userOfNewTenant(), userOfNewTenant()];
    const id = await writeLetter(live, first);
    await forgetLetter(live, first, id);
    await writeLetter(live, second, id);
    await uploadFile(third, "grace-invoice.pdf", id);

    await drain();
    expect(await ownKeyStates(id)).toEqual(["usable", "usable"]);

    await forgetLetter(live, second, id);
    await drain();
    expect(await ownKeyStates(id)).toEqual(["usable", "erased"]);

    await fileRefs.forget({ id }, third, tenantDb(live, third));
    await drain();
    expect(await ownKeyStates(id)).toEqual(["erased", "erased"]);
  });
});

test("a key service that is down holds the event back until it answers again", async () => {
  class InterruptedKms extends InMemoryKmsAdapter {
    isDown = true;
    override async eraseKey(...args: Parameters<InMemoryKmsAdapter["eraseKey"]>): Promise<void> {
      if (this.isDown) throw new Error("key service unreachable");
      await super.eraseKey(...args);
    }
  }
  const kms = new InterruptedKms();
  configurePiiSubjectKms(kms);
  const user = userOfNewTenant();
  const id = await writeLetter(live, user);
  await forgetLetter(live, user, id);

  await expect(drain()).rejects.toThrow("the PII key store is unavailable");
  expect(await getConsumerState(live.db, FORGOTTEN_KEYS_CONSUMER_NAME)).toMatchObject({
    status: "idle",
    attempts: 0,
  });
  await kms.getKey(ofAuthor(id));

  kms.isDown = false;
  await drain();
  await expect(kms.getKey(ofAuthor(id))).rejects.toThrow();
  await expect(kms.getKey(ofLetter(id))).rejects.toThrow();
});

test("without a key service the events pass through", async () => {
  resetPiiSubjectKmsForTests();
  const user = userOfNewTenant();
  await forgetLetter(live, user, await writeLetter(live, user));

  await drain();
});

test("rows forgotten before the consumer existed are caught up in every tenant, and a repeat changes nothing", async () => {
  const [first, second] = [userOfNewTenant(), userOfNewTenant()];
  const forgotten = [
    await writeLetter(beforeUpgrade, first),
    await writeLetter(beforeUpgrade, second),
  ];
  const kept = await writeLetter(beforeUpgrade, first);
  await forgetLetter(beforeUpgrade, first, String(forgotten[0]));
  await forgetLetter(beforeUpgrade, second, String(forgotten[1]));

  const consumer = createForgottenKeysEventConsumer(beforeUpgrade.registry);
  const caughtUpBy = async (name: string) => {
    const dispatcher = createEventDispatcher({
      db: beforeUpgrade.db,
      consumers: [{ ...consumer, name }],
      context: beforeUpgrade.context,
    });
    await dispatcher.ensureRegistered();
    await drainEventConsumers({ db: beforeUpgrade.db, eventDispatcher: dispatcher }, [name]);
    for (const id of forgotten) expect(await ownKeyStates(id)).toEqual(["erased", "erased"]);
    expect(await ownKeyStates(kept)).toEqual(["usable", "usable"]);
  };
  await caughtUpBy(FORGOTTEN_KEYS_CONSUMER_NAME);
  await caughtUpBy(`${FORGOTTEN_KEYS_CONSUMER_NAME}:repeat`);
});
