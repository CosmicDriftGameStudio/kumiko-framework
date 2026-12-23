// The helpdesk was the contact feature before: its events, read tables, config values and
// notification preferences keep their contact names and are exported, erased and carried over.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import {
  buildEntityTable,
  createEventStoreExecutor,
  fetchOne,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  type SessionUser,
  SYSTEM_TENANT_ID,
  SYSTEM_USER_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { append, eventsTable, isStreamArchived } from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { runPiiEventBackfill } from "@cosmicdrift/kumiko-framework/migrations";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { createManualClock, resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import {
  dropTestDb,
  setupTestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { configValueEntity, configValuesTable } from "../../config/index.ts";
import { DeliveryHandlers, DeliveryQueries } from "../../delivery/index.ts";
import { upsertPreference } from "../../delivery/upsert-preference.ts";
import { noteEntryExecutor, noteEntryTable } from "../../notes-history/executor.ts";
import { decryptStoredPii } from "../../shared/index.ts";
import { helpdeskReplyEntity, helpdeskRequestEntity } from "../entity.ts";
import { LEGACY_CONTACT_CONFIG_JOB } from "../legacy-contact-config.ts";
import { HelpdeskConfigKeys, HelpdeskHandlers, HelpdeskQueries } from "../web/constants.ts";
import { encryptPersonalData, helpdeskStage } from "./helpdesk-test-stack.ts";

const REQUEST = "contact-request";
const REPLY = "contact-reply";

// The former feature's definitions, rebuilt to write events and rows the way it did.
function formerEntities(tablePrefix: "read" | "scratch") {
  const define = <E extends typeof helpdeskRequestEntity | typeof helpdeskReplyEntity>(
    base: E,
    name: string,
    tableName: string,
  ) => {
    const entity = { ...base, table: `${tablePrefix}_${tableName}`, name };
    const table = buildEntityTable(entity);
    const executor = createEventStoreExecutor(table, entity, { entityName: name });
    return { entity, name, table, executor };
  };
  return {
    request: define(helpdeskRequestEntity, REQUEST, "contact_requests"),
    reply: define(helpdeskReplyEntity, REPLY, "contact_replies"),
  };
}

const clockStart = getTemporal().Now.instant();

// Production form: apps dropped the read tables, only the events remain. The scratch tables take
// the rows the executors write, so read_contact_* never exist in that database.
describe.each([
  ["with the former read tables", "read", false],
  ["without the read tables, encrypted", "scratch", true],
] as const)("former contact data %s", (_form, tablePrefix, encrypted) => {
  const clock = createManualClock(clockStart);
  const app = helpdeskStage({}, { clock, jobConsumer: true, encrypted });
  const former = formerEntities(tablePrefix);
  // A note body is erased by shredding its key, so without a KMS it stays readable.
  const erasedNote = (body: string) => (encrypted ? PII_ERASED_SENTINEL : body);
  let reporter: SessionUser;

  beforeAll(async () => {
    for (const { entity, name } of [former.request, former.reply]) {
      await unsafeCreateEntityTable(app.stack.db, entity, name);
    }
  });
  beforeEach(async () => {
    await resetTestTables(app.stack.db, [former.request.table, former.reply.table]);
    reporter = await app.seedReporter("gone@example.com");
  });

  async function writeRequest(
    subject: string,
    sender: { readonly reporterUserId?: string; readonly email: string },
    submittedAt = clockStart,
  ): Promise<string> {
    const fields = { kind: "question", status: "open", source: "website", name: "Rita Reporter" };
    const created = await former.request.executor.create(
      { ...fields, subject, message: `${subject} message`, submittedAt, ...sender },
      TestUsers.systemAdmin,
      app.systemDb(),
    );
    if (!created.isSuccess) throw new Error(`former request failed: ${created.error.code}`);
    return String(created.data["id"]);
  }

  async function writeReply(requestId: string, sentAt = clockStart): Promise<void> {
    const author = { authorUserId: TestUsers.systemAdmin.id, authorName: "Support" };
    const created = await former.reply.executor.create(
      { requestId, message: "Answered before the rename", channels: "email", sentAt, ...author },
      TestUsers.systemAdmin,
      app.systemDb(),
    );
    if (!created.isSuccess) throw new Error(`former reply failed: ${created.error.code}`);
  }

  const signedIn = () => ({ reporterUserId: reporter.id, email: "other@example.com" });
  const anonymous = { email: "gone@example.com" };
  const stranger = { email: "stranger@example.com" };

  const exported = () => app.exportedRows(reporter.id, REQUEST);
  const exportedSubjects = async () => (await exported()).map((row) => row["subject"]).sort();
  const isArchived = (id: string) => isStreamArchived(app.stack.db, SYSTEM_TENANT_ID, id);

  // The add-note handler refuses hosts that are no longer registered entities, so notes written
  // while the contact feature existed are seeded through the executor.
  async function writeNote(entityId: string, body: string): Promise<string> {
    const note = { entityType: REQUEST, entityId, body, authorId: app.admin.id, authorName: null };
    const created = await noteEntryExecutor.create(note, app.admin, app.systemDb());
    if (!created.isSuccess) throw new Error(`former note failed: ${created.error.code}`);
    return String(created.data.id);
  }

  async function noteBody(id: string): Promise<string> {
    const row = await fetchOne<{ body: string }>(app.stack.db, noteEntryTable, { id });
    if (!row) throw new Error("note row missing");
    return decryptStoredPii(row.body, "body", "legacy-contact-test");
  }

  test("the export contains the user's requests with replies, nobody else's", async () => {
    await writeReply(await writeRequest("Filed while signed in", signedIn()));
    await writeRequest("Filed anonymously", anonymous);
    await writeRequest("Someone else", stranger);
    const otherUser = { reporterUserId: crypto.randomUUID(), ...anonymous };
    await writeRequest("Someone else signed in with the same address", otherUser);

    expect(await exportedSubjects()).toEqual(["Filed anonymously", "Filed while signed in"]);
    const answered = (await exported()).find((row) => row["subject"] === "Filed while signed in");
    expect(JSON.stringify(answered?.["replies"])).toContain("Answered before the rename");
  });

  test("forgetting the user archives their requests and keeps foreign ones", async () => {
    const signedInId = await writeRequest("Filed while signed in", signedIn());
    await writeReply(signedInId);
    const anonymousId = await writeRequest("Filed anonymously", anonymous);
    const strangerId = await writeRequest("Someone else", stranger);
    const noteId = await writeNote(signedInId, "Call back on Monday.");
    expect(await noteBody(noteId)).toBe("Call back on Monday.");

    await app.forgetUser(reporter.id, app);
    expect(await isArchived(signedInId)).toBe(true);
    expect(await isArchived(anonymousId)).toBe(true);
    expect(await isArchived(strangerId)).toBe(false);
    expect(await exported()).toEqual([]);
    expect(await noteBody(noteId)).toBe(erasedNote("Call back on Monday."));
  });

  test("a user with only an anonymous request is matched by the verified email", async () => {
    const id = await writeRequest("Filed anonymously", anonymous);
    expect(await exported()).toHaveLength(1);
    await app.forgetUser(reporter.id, app);
    expect(await isArchived(id)).toBe(true);
    expect(await exported()).toEqual([]);
  });

  test("the retention job removes only requests older than the keep period", async () => {
    const longAgo = clockStart.subtract({ hours: 800 * 24 });
    const oldId = await writeRequest("Old request", signedIn(), longAgo);
    await writeReply(oldId, longAgo);
    const freshId = await writeRequest("Fresh request", signedIn());
    const noteId = await writeNote(oldId, "Old note body.");

    await app.runJob("helpdesk:job:legacy-contact-retention");
    expect(await isArchived(oldId)).toBe(true);
    expect(await isArchived(freshId)).toBe(false);
    expect(await exportedSubjects()).toEqual(["Fresh request"]);
    expect(await noteBody(noteId)).toBe(erasedNote("Old note body."));
  });
});

describe("settings stored under the contact names", () => {
  const app = helpdeskStage({}, { jobConsumer: true });
  const job = `helpdesk:job:${LEGACY_CONTACT_CONFIG_JOB}`;
  const formerReplyTo = "contact:config:reply-to";
  const { replyTo, telegramChat } = HelpdeskConfigKeys;
  const configExecutor = createEventStoreExecutor(configValuesTable, configValueEntity, {
    entityName: "config-value",
  });

  // Through the event path with every column including the NULL one, as the former feature did.
  async function storeFormerConfig(key: string, value: string): Promise<void> {
    const created = await configExecutor.create(
      { key, value: JSON.stringify(value), tenantId: SYSTEM_TENANT_ID, userId: null },
      TestUsers.systemAdmin,
      app.systemDb(),
    );
    if (!created.isSuccess) throw new Error(`former config failed: ${created.error.code}`);
  }

  async function storedValue(key: string): Promise<unknown> {
    const [row] = await selectMany(app.stack.db, configValuesTable, { key });
    return typeof row?.["value"] === "string" ? JSON.parse(row["value"]) : undefined;
  }

  test("config values are carried over once", async () => {
    await storeFormerConfig(formerReplyTo, "support@example.com");
    await storeFormerConfig("contact:config:telegram-chat", "-1001234567890");
    await app.runJob(job);
    expect(await storedValue(replyTo)).toBe("support@example.com");
    expect(await storedValue(telegramChat)).toBe("-1001234567890");
    expect(await storedValue(formerReplyTo)).toBe("support@example.com");

    const eventCount = async () => (await selectMany(app.stack.db, eventsTable, {})).length;
    const eventsAfterFirstRun = await eventCount();
    await app.runJob(job);
    expect(await eventCount()).toBe(eventsAfterFirstRun);
  });

  test("a helpdesk value that is already set is not overwritten", async () => {
    await storeFormerConfig(formerReplyTo, "former@example.com");
    await app.setConfig(replyTo, "current@example.com");
    await app.runJob(job);
    expect(await storedValue(replyTo)).toBe("current@example.com");
  });

  test("a value the helpdesk key rejects fails the job with a readable error", async () => {
    await storeFormerConfig(formerReplyTo, "not an address");
    const failure = await app.runJob(job).then(
      () => undefined,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    expect(failure).toContain(job);
    expect(failure).not.toContain("[object Object]");
    expect(await storedValue(replyTo)).toBeUndefined();
  });

  test("a notification preference applies to the helpdesk notification", async () => {
    const { tenantId, id: userId } = app.admin;
    const mail = { channel: "email", notificationType: "helpdesk:notify:new-request" };
    const stored = await upsertPreference(
      createTenantDb({ db: app.stack.db, tenantId }),
      app.admin,
      { ...mail, tenantId, userId, notificationType: "contact:notify:new-request", enabled: false },
    );
    expect(stored.isSuccess).toBe(true);

    const mailPreferences = async () => {
      const { rows } = await app.stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
        DeliveryQueries.preferences,
        {},
        app.admin,
      );
      return rows
        .filter((row) => row["channel"] === "email")
        .map((row) => [row["notificationType"], row["enabled"]]);
    };
    expect(await mailPreferences()).toEqual([[mail.notificationType, false]]);
    const enabled = { ...mail, enabled: true };
    await app.stack.http.writeOk(DeliveryHandlers.setPreference, enabled, app.admin);
    expect(await mailPreferences()).toEqual([[mail.notificationType, true]]);
  });
});

describe("the helpdesk boots on a database with former contact events and read table", () => {
  const dbName = `kumiko_helpdesk_former_${generateId().slice(-8)}`;
  const former = formerEntities("read").request;
  const requestPayload = { kind: "question", subject: "From before the rename", status: "open" };
  const formerTypes = [`${REPLY}.created`, `${REQUEST}.created`];

  async function seed(): Promise<void> {
    const before = await setupTestStack({ features: [], dbName, persistentDb: true });
    const requestId = generateId();
    const replyPayload = { requestId, message: "Answered before the rename" };
    try {
      for (const [aggregateId, aggregateType, payload] of [
        [requestId, REQUEST, requestPayload],
        [generateId(), REPLY, replyPayload],
      ] as const) {
        await append(before.db, {
          aggregateId,
          aggregateType,
          tenantId: SYSTEM_TENANT_ID,
          expectedVersion: 0,
          type: `${aggregateType}.created`,
          payload,
          metadata: { userId: SYSTEM_USER_ID },
        });
      }
      await unsafeCreateEntityTable(before.db, former.entity, former.name);
    } finally {
      await before.cleanup();
    }
  }

  const app = helpdeskStage({}, { existingDatabase: { dbName, seed } });
  afterAll(async () => {
    const baseUrl = process.env["TEST_DATABASE_URL"];
    if (baseUrl !== undefined) await dropTestDb(baseUrl, dbName);
  });

  const formerEvents = async () =>
    (await selectMany(app.stack.db, eventsTable, {})).filter((row) =>
      formerTypes.includes(String(row["type"])),
    );

  async function expectFormerDataUntouched(): Promise<void> {
    expect((await formerEvents()).map((row) => row["type"]).sort()).toEqual(formerTypes);
    expect(await selectMany(app.stack.db, former.table, {})).toEqual([]);
  }

  test("the former events and read table survived the boot untouched and inert", async () => {
    await expectFormerDataUntouched();
  });

  test("a request goes from submit to done and survives a projection rebuild", async () => {
    const { db, registry, http } = app.stack;
    const id = await app.submitted();
    const list = await http.queryOk<{ rows: readonly { id: string }[] }>(
      HelpdeskQueries.requestList,
      {},
      app.admin,
    );
    expect(list.rows.map((row) => row.id)).toEqual([id]);
    expect((await app.requestDetail(id))["id"]).toBe(id);
    await app.reply(id, "Use Settings > Export.");
    expect(await app.replies()).toHaveLength(1);
    await http.writeOk(HelpdeskHandlers.markDone, { id }, app.admin);
    const done = await app.requests();
    expect(done.map((row) => [row["id"], row["status"]])).toEqual([[id, "done"]]);

    const projection = [...registry.getAllProjections().keys()].find(
      (name) => name.startsWith("helpdesk:") && name.includes("helpdesk-request"),
    );
    if (projection === undefined) throw new Error("helpdesk request projection not registered");
    await rebuildProjection(projection, { db, registry });
    expect((await app.requests()).map((row) => [row["id"], row["status"]])).toEqual([[id, "done"]]);
    await expectFormerDataUntouched();
  });

  test("the boot-time PII backfill skips the former event types", async () => {
    encryptPersonalData();
    const result = await runPiiEventBackfill(app.stack.db, app.stack.registry);
    expect(result).toMatchObject({ status: "ran", failures: [] });
    const requests = (await formerEvents()).filter((row) => row["type"] === `${REQUEST}.created`);
    expect(requests.map((row) => row["payload"])).toEqual([requestPayload]);
  });
});
