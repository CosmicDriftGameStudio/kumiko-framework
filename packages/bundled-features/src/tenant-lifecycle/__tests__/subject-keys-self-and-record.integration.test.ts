// Self-PII fields sit under user:<rowId>, record-owned fields under record:<entity>:<rowId>. The
// tenant key and the member keys never reach them, yet their ciphertext stays in kumiko_events, so
// the subject-keys stage must erase those keys with the tenant.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  KeyErasedError,
} from "@cosmicdrift/kumiko-framework/crypto";
import { buildEntityTable, createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTenantDb,
  createTestEnvelopeCipher,
  resetPiiSubjectKmsForTests,
  resetTestTables,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { createComplianceProfilesFeature } from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { createTenantLifecycleFeature } from "../feature.ts";
import { driveDestructionToCompletion, seedDestroyingTenant } from "../testing.ts";

const enquiryEntity = createEntity({
  name: "destroyProbeEnquiry",
  table: "read_destroy_probe_enquiry",
  fields: {
    contact: createTextField({ personal: "self", find: "none" }),
  },
});
const noteEntity = createEntity({
  name: "destroyProbeNote",
  table: "read_destroy_probe_note",
  fields: {
    body: createTextField({ personal: { of: "id" }, find: "none" }),
  },
});
const enquiryTable = buildEntityTable(enquiryEntity);
const noteTable = buildEntityTable(noteEntity);

const probeFeature = defineFeature("destroy-probe", (r) => {
  const noCrudVerbs = { create: false, delete: false, detail: false, list: false } as const;
  const write = { access: { roles: ["Admin"] } };
  r.crud({ ...enquiryEntity, name: "enquiry" }, { verbs: noCrudVerbs, write });
  r.crud({ ...noteEntity, name: "note" }, { verbs: noCrudVerbs, write });
});

let stack: TestStack;
let kms: InMemoryKmsAdapter;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      probeFeature,
    ],
    extraContext: {
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    },
  });
  await unsafeCreateEntityTable(stack.db, enquiryEntity, "enquiry");
  await unsafeCreateEntityTable(stack.db, noteEntity, "note");
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetTestTables(stack.db, [
    tenantTable,
    tenantMembershipsTable,
    enquiryTable,
    noteTable,
    eventsTable,
  ]);
  kms = new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
});

async function createTenant(key: string): Promise<TenantId> {
  const created = await stack.http.writeOk<{ id: string }>(
    TenantHandlers.create,
    { key, name: `Tenant ${key}` },
    TestUsers.systemAdmin,
  );
  return created.id as TenantId;
}

async function seedRows(tenantId: TenantId): Promise<{ enquiryId: string; noteId: string }> {
  const user = { id: crypto.randomUUID(), tenantId, roles: ["Admin"] };
  const db = createTenantDb({
    db: stack.db,
    tenantId,
    mode: "system",
    reason: "test seeds rows with self and record keyed PII",
  });
  const enquiry = await createEventStoreExecutor(enquiryTable, enquiryEntity, {
    entityName: "enquiry",
  }).create({ contact: "buyer@example.com" }, user, db);
  const note = await createEventStoreExecutor(noteTable, noteEntity, {
    entityName: "note",
  }).create({ body: "private note" }, user, db);
  if (!enquiry.isSuccess || !note.isSuccess) throw new Error("seeding the probe rows failed");
  return { enquiryId: String(enquiry.data.id), noteId: String(note.data.id) };
}

describe("tenant-lifecycle :: subject-keys stage erases self and record keys of the tenant", () => {
  test("the keys of self-PII and record-owned rows are erased, those of another tenant stay", async () => {
    const doomed = await createTenant("doomed");
    const survivor = await createTenant("survivor");
    const doomedRows = await seedRows(doomed);
    const survivorRows = await seedRows(survivor);

    await seedDestroyingTenant(stack, doomed);
    expect(await driveDestructionToCompletion(stack, stack.db, doomed)).toBe("destroyed");

    await expect(kms.getKey({ kind: "user", userId: doomedRows.enquiryId })).rejects.toBeInstanceOf(
      KeyErasedError,
    );
    await expect(
      kms.getKey({ kind: "record", entity: "note", id: doomedRows.noteId }),
    ).rejects.toBeInstanceOf(KeyErasedError);
    expect(await kms.getKey({ kind: "user", userId: survivorRows.enquiryId })).toBeDefined();
    expect(
      await kms.getKey({ kind: "record", entity: "note", id: survivorRows.noteId }),
    ).toBeDefined();
  });
});
