// Scrubs that rewrite stored events for personal data crypto-shredding cannot reach: chosen
// payload fields (with a rebuild of the read models they feed) and chosen header keys.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
  storedEvents,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  decryptPiiFieldValues,
  encryptPiiValueForSubject,
  InMemoryKmsAdapter,
  PiiCiphertextCorruptError,
} from "../../crypto/index.ts";
import { PII_ERASED_SENTINEL } from "../../crypto/pii-field-encryption.ts";
import { table as pgTable, uuid as pgUuid } from "../../db/dialect.ts";
import { asRawClient } from "../../db/query.ts";
import { defineFeature } from "../../engine/define-feature.ts";
import {
  createDateField,
  createEntity,
  createNumberField,
  createReferenceField,
  createTextField,
} from "../../engine/factories.ts";
import { append, loadAggregate } from "../../event-store/index.ts";
import {
  createRebuildDeadLetterTable,
  recordRebuildDeadLetters,
} from "../../event-store/rebuild-dead-letter.ts";
import { loadLatestSnapshot, saveSnapshot } from "../../event-store/snapshot.ts";
import {
  createUpcasterDeadLetterTable,
  recordUpcasterDeadLetter,
} from "../../event-store/upcaster-dead-letter.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { scrubEventHeaderKeys } from "../event-header-scrub.ts";
import { type ScrubEventPayloadOptions, scrubEventPayloadFields } from "../event-payload-scrub.ts";
import { listPendingRebuildRows } from "../pending-rebuilds.ts";

const { user } = TestUsers;
const REASON = "legacy plaintext notes copied from mails before the field was declared personal";
const testFixture = { personal: false, reason: "test_fixture" } as const;
const access = { roles: ["User"] };

const contactEntity = createEntity({
  name: "contact",
  table: "scrub_contacts",
  fields: {
    name: createTextField({ ...testFixture, required: true }),
    note: createTextField(testFixture),
    score: createNumberField(testFixture),
    birthday: createDateField(testFixture),
    manager: createReferenceField({ ...testFixture, entity: "contact" }),
  },
  verbs: { flagged: {} },
});

const appointmentEntity = createEntity({
  name: "appointment",
  table: "scrub_appointments",
  fields: { day: createDateField({ ...testFixture, required: true }) },
});

const rebuildProbeTable = pgTable("read_scrub_rebuild_probe", {
  id: pgUuid("id").primaryKey(),
  tenantId: pgUuid("tenant_id").notNull(),
});

let failProbeApply = false;

const scrubFeature = defineFeature("scrub", (r) => {
  r.multiStreamProjection({
    name: "rebuild-probe",
    table: rebuildProbeTable,
    apply: {
      "contact.created": async () => {
        if (failProbeApply) throw new Error("probe apply failure (test)");
      },
    },
  });
  r.crud(appointmentEntity, { write: { access }, read: { access } });
  r.crud(contactEntity, { write: { access }, read: { access } });
});

const stack = setupTestStackForSuite(() => ({ features: [scrubFeature] }));
emptyStackBeforeEachTest(stack);
beforeEach(async () => {
  failProbeApply = false;
  await asRawClient(stack.db).unsafe(`DROP TABLE IF EXISTS "kumiko_pending_rebuilds"`);
});

/** Appends the first event of a new stream, past the handlers, like an old release did. */
async function appendEvent(
  type: string,
  payload: Record<string, unknown>,
  headers?: Record<string, string>,
): Promise<string> {
  const aggregateId = crypto.randomUUID();
  await append(stack.db, {
    aggregateId,
    aggregateType: "contact",
    tenantId: user.tenantId,
    expectedVersion: 0,
    type,
    payload,
    metadata: { userId: user.id, ...(headers && { headers }) },
  });
  return aggregateId;
}

describe("scrubEventPayloadFields", () => {
  async function createContact(
    fields: Record<string, unknown>,
  ): Promise<{ id: string; version: number }> {
    const { data } = await stack.http.writeOk<{ data: { id: string; version: number } }>(
      "scrub:write:contact:create",
      { name: "Ada", ...fields },
      user,
    );
    return data;
  }

  async function listedNote(id: string): Promise<string | null | undefined> {
    const page = await stack.http.queryOk<{ rows: { id: string; note: string | null }[] }>(
      "scrub:query:contact:list",
      { limit: 50 },
      user,
    );
    return page.rows.find((row) => row.id === id)?.note;
  }

  async function storedPayloads(aggregateId: string) {
    return (await storedEvents(stack.db, { aggregateId })).map(({ payload }) => payload);
  }

  const scrub = (options: Partial<ScrubEventPayloadOptions> = {}) =>
    scrubEventPayloadFields(stack.db, stack.registry, {
      eventType: "contact.created",
      fields: ["note"],
      reason: REASON,
      ...options,
    });

  const isLeak = (value: unknown) => typeof value === "string" && value.startsWith("leak");

  test("erases only the matching values in the events and in the rebuilt read model", async () => {
    const leaked = await createContact({ note: "leak: ada@example.com" });
    const kept = await createContact({ note: "call back on monday" });

    const result = await scrub({ shouldScrub: isLeak });

    expect(result.scrubbedEvents).toBe(1);
    expect(result.rebuild?.failed).toEqual([]);
    expect((await storedPayloads(leaked.id))[0]?.["note"]).toBe(PII_ERASED_SENTINEL);
    expect(await listedNote(leaked.id)).toBe(PII_ERASED_SENTINEL);
    expect(await listedNote(kept.id)).toBe("call back on monday");
  });

  test("reaches the changes of an update event and leaves its previous values alone", async () => {
    const { id, version } = await createContact({ note: "first note" });
    const changes = { note: "leak: cleo@example.com" };
    await stack.http.writeOk("scrub:write:contact:update", { id, version, changes }, user);

    await scrub({ eventType: "contact.updated", shouldScrub: isLeak });

    expect((await storedPayloads(id))[1]).toMatchObject({
      changes: { note: PII_ERASED_SENTINEL },
      previous: { note: "first note" },
    });
    expect(await listedNote(id)).toBe(PII_ERASED_SENTINEL);
  });

  test("a declared verb event is scrubbed in changes, previous stays", async () => {
    const previous = { note: "kept" };
    const id = await appendEvent("contact.flagged", { changes: { note: "leak: x" }, previous });

    const result = await scrub({ eventType: "contact.flagged", shouldScrub: isLeak });

    expect(result.scrubbedEvents).toBe(1);
    expect(await storedPayloads(id)).toEqual([
      { changes: { note: PII_ERASED_SENTINEL }, previous },
    ]);
  });

  test("dryRun counts the matches and writes nothing", async () => {
    const note = "leak: dan@example.com";
    const { id } = await createContact({ note });

    const result = await scrub({ dryRun: true, shouldScrub: (value) => value === note });

    expect(result).toMatchObject({ scrubbedEvents: 1, rebuild: null });
    expect((await storedPayloads(id))[0]?.["note"]).toBe(note);
    expect(await listedNote(id)).toBe(note);
  });

  test("a non-text field is nulled so the typed column still rebuilds", async () => {
    const { id } = await createContact({ note: "n", score: 42 });

    const result = await scrub({ fields: ["score"], shouldScrub: (value) => value === 42 });

    expect(result.scrubbedEvents).toBe(1);
    expect(result.rebuild?.failed).toEqual([]);
    expect((await storedPayloads(id))[0]?.["score"]).toBeNull();
  });

  test("date and reference values are nulled too, not given the text placeholder", async () => {
    const manager = await createContact({ note: "n" });
    const { id } = await createContact({ birthday: "1990-05-17", manager: manager.id });

    const result = await scrub({
      fields: ["birthday", "manager"],
      shouldScrub: (_value, candidate) => candidate.aggregateId === id,
    });

    expect(result.scrubbedFields).toBe(2);
    expect(result.rebuild?.failed).toEqual([]);
    expect((await storedPayloads(id))[0]).toMatchObject({ birthday: null, manager: null });
  });

  test("a required non-text field is refused before any event is touched", () => {
    expect(() => scrub({ eventType: "appointment.created", fields: ["day"] })).toThrow(
      /required date field/,
    );
  });

  test("a placeholder reason is refused before anything is read", () => {
    expect(() => scrub({ reason: "todo" })).toThrow(/scrubEventPayloadFields.*reason/);
  });

  test("pages through the matches across several transactions with a small batchSize", async () => {
    const ids: string[] = [];
    for (const note of ["leak one", "leak two", "leak three"]) {
      ids.push((await createContact({ note })).id);
    }

    const result = await scrub({ batchSize: 1, shouldScrub: isLeak });

    expect(result).toMatchObject({ scrubbedEvents: 3, scannedEvents: 3 });
    for (const id of ids) {
      expect((await storedPayloads(id))[0]?.["note"]).toBe(PII_ERASED_SENTINEL);
    }
  });

  test("drops snapshots of scrubbed aggregates: the next load serves no old values", async () => {
    const note = "leak: sam@example.com";
    const { id, version } = await createContact({ note });
    await saveSnapshot(stack.db, {
      aggregateId: id,
      tenantId: user.tenantId,
      aggregateType: "contact",
      version,
      state: { note },
    });

    const result = await scrub();

    expect(result.deletedSnapshots).toBe(1);
    expect(await loadLatestSnapshot(stack.db, id, user.tenantId)).toBeNull();
  });

  test("blanks the dead-letter payload copies of the scrubbed aggregate, keeps rows", async () => {
    const { id } = await createContact({ note: "leak: kim@example.com" });
    const [event] = await loadAggregate(stack.db, id, user.tenantId);
    if (event === undefined) throw new Error("expected the created event");
    const error = new Error("boom");
    await createRebuildDeadLetterTable(stack.db);
    await createUpcasterDeadLetterTable(stack.db);
    await recordRebuildDeadLetters(stack.db, "p", [{ event, error }]);
    await recordUpcasterDeadLetter(stack.db, { event, fromVersion: 1, targetVersion: 2, error });

    await scrub();

    const deadLetters = (columns: string, table: string) =>
      asRawClient(stack.db).unsafe(`SELECT ${columns} FROM "${table}" WHERE "aggregate_id" = $1`, [
        id,
      ]);
    expect(await deadLetters(`"payload", "event_id"`, "kumiko_rebuild_dead_letters")).toEqual([
      { payload: {}, event_id: event.id },
    ]);
    expect(await deadLetters(`"original_payload"`, "kumiko_upcaster_dead_letters")).toEqual([
      { original_payload: {} },
    ]);
  });

  test("an event type that is not a lifecycle event is scrubbed on the whole payload", async () => {
    const id = await appendEvent("scrub.note-recorded", { note: "leak: flat payload" });

    const result = await scrub({ eventType: "scrub.note-recorded" });

    expect(result.scrubbedEvents).toBe(1);
    expect(await storedPayloads(id)).toEqual([{ note: PII_ERASED_SENTINEL }]);
  });

  test("shouldScrub can wipe exactly the values whose ciphertext no longer decrypts", async () => {
    const kms = new InMemoryKmsAdapter();
    const subject = { kind: "user" as const, userId: crypto.randomUUID() };
    const kmsCtx = { requestId: "event-payload-scrub-test" };
    await kms.createKey(subject);
    const intact = await encryptPiiValueForSubject(kms, subject, "secret", kmsCtx, "note");
    const damaged = `${intact.slice(0, -8)}AAAAAAAA`;
    const damagedId = await appendEvent("scrub.secret-recorded", { note: damaged });
    const intactId = await appendEvent("scrub.secret-recorded", { note: intact });

    const result = await scrub({
      eventType: "scrub.secret-recorded",
      shouldScrub: async (value) => {
        try {
          await decryptPiiFieldValues({ note: value }, ["note"], kms, kmsCtx);
          return false;
        } catch (e) {
          if (e instanceof PiiCiphertextCorruptError) return true;
          throw e;
        }
      },
    });

    expect(result.scrubbedEvents).toBe(1);
    expect(await storedPayloads(damagedId)).toEqual([{ note: PII_ERASED_SENTINEL }]);
    expect(await storedPayloads(intactId)).toEqual([{ note: intact }]);
  });

  test("a failing rebuild is reported, tables stay queued under the scrub id", async () => {
    await createContact({ note: "leak: vic@example.com" });
    failProbeApply = true;

    const result = await scrub();

    expect(result.scrubbedEvents).toBe(1);
    expect(result.rebuild?.failed.map(({ projection }) => projection)).toEqual([
      "scrub:projection:rebuild-probe",
    ]);
    expect(await listPendingRebuildRows(stack.db)).toEqual([
      {
        tableName: "read_scrub_rebuild_probe",
        migrationId: expect.stringMatching(/^event-scrub:/),
      },
    ]);
  });
});

describe("scrubEventHeaderKeys", () => {
  const RAW_PAYLOAD = '{"email":"ada@example.com"}';

  async function headersOf(aggregateId: string) {
    const [event] = await loadAggregate(stack.db, aggregateId, user.tenantId);
    return event?.metadata.headers;
  }

  const scrubHeaders = (options: { reason?: string; dryRun?: boolean } = {}) =>
    scrubEventHeaderKeys(stack.db, {
      eventTypes: ["probe.hit"],
      keys: ["rawPayload"],
      reason: REASON,
      ...options,
    });

  test("removes the key from matching event types only, keeps the other headers", async () => {
    const headers = { providerEventId: "evt_1", rawPayload: RAW_PAYLOAD };
    const hit = await appendEvent("probe.hit", {}, headers);
    const otherType = await appendEvent("probe.other", {}, { rawPayload: "kept" });

    expect(await scrubHeaders({ dryRun: true })).toEqual({ removedKeys: 1 });
    expect(await headersOf(hit)).toEqual(headers);

    expect(await scrubHeaders()).toEqual({ removedKeys: 1 });
    expect(await headersOf(hit)).toEqual({ providerEventId: "evt_1" });
    expect(await headersOf(otherType)).toEqual({ rawPayload: "kept" });
  });

  test("refuses a placeholder reason", () => {
    expect(() => scrubHeaders({ reason: "todo" })).toThrow(/scrubEventHeaderKeys.*reason/);
  });
});
