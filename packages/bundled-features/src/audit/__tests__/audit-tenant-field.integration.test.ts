// A payload field under the tenant's key is readable in the audit log for that tenant only.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createFileField,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import {
  createFilesFeature,
  createInMemoryFileProvider,
} from "@cosmicdrift/kumiko-framework/files";
import {
  colleagueOf,
  patchFileInstanceofForBunTest,
  resetPiiSubjectKmsForTests,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { REDACTED_PII_PLACEHOLDER } from "../../shared/index.ts";
import { AuditQueries } from "../web/constants.ts";
import { auditSuite } from "./audit-stage.ts";

const EVENT = "shredder:event:shredded";
const REASON = "wrong upload for Mrs. Example";

const shredderFeature = defineFeature("shredder", (r) => {
  r.defineEvent("shredded", z.object({ reason: z.string() }), {
    piiFields: { reason: { personal: "tenant" } },
  });
  r.writeHandler({
    name: "shred",
    schema: z.object({ id: z.uuid(), reason: z.string() }),
    access: { roles: ["TenantAdmin", "Admin"] },
    handler: async ({ payload: { id, reason } }, ctx) => {
      await ctx.events.unsafeAppend({
        aggregateId: id,
        aggregateType: "shredding",
        type: EVENT,
        payload: { reason },
        expectedVersion: 0,
      });
      return { isSuccess: true as const, data: { id } };
    },
  });
});

const leaseFeature = defineFeature("leases", (r) => {
  const label = createTextField({
    searchable: true,
    personal: false,
    reason: "test_fixture",
  });
  const lease = createEntity({
    name: "lease",
    table: "audit_leases",
    fields: { label, scan: createFileField() },
  });
  const access = { roles: ["Admin"] };
  r.crud(lease, { write: { access }, read: { access } });
});

beforeAll(() => configurePiiSubjectKms(new InMemoryKmsAdapter()));
afterAll(resetPiiSubjectKmsForTests);

patchFileInstanceofForBunTest();
const { stack, as } = auditSuite({
  features: [shredderFeature, createFilesFeature(), leaseFeature],
  files: { storageProvider: createInMemoryFileProvider() },
});

describe("audit log and tenant-keyed payload fields", () => {
  test("shows the clear text to the tenant's admin, stores none, and hides it from others", async () => {
    const admin = as();
    const id = crypto.randomUUID();
    await stack.http.writeOk("shredder:write:shred", { id, reason: REASON }, admin.user);

    const stored = await selectMany<{ payload: unknown }>(stack.db, eventsTable, { type: EVENT });
    expect(stored).toHaveLength(1);
    expect(JSON.stringify(stored[0]?.payload)).not.toContain(REASON);

    const [row] = (await admin.list({ aggregateId: id })).rows;
    expect(row?.payload).toEqual({ reason: REASON });
    const details = await admin.read<{ payload: unknown }>(AuditQueries.details, { id: row?.id });
    expect(details.payload).toEqual({ reason: REASON });

    const operator = as(userOfNewTenant(["SystemAdmin"]));
    const [foreign] = (await operator.listAllTenants({ aggregateId: id })).rows;
    expect(foreign?.payload).toEqual({ reason: REDACTED_PII_PLACEHOLDER });
  });
});

describe("audit detail of a file deleted for good", () => {
  test("shows the reason, and names the record only to a caller who may read it", async () => {
    const admin = as(userOfNewTenant(["Admin"]));
    const form = new FormData();
    form.append("entityType", "lease");
    form.append("fieldName", "scan");
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    form.append("file", new File([png], "scan.png", { type: "image/png" }));
    const upload = await stack.app.request("/api/files", {
      method: "POST",
      headers: { Authorization: `Bearer ${await stack.jwt.sign(admin.user)}` },
      body: form,
    });
    const file: { id: string } = await upload.json();
    const { id } = await stack.http.writeOk<{ id: string }>(
      "leases:write:lease:create",
      { label: "Lease Lindenstraße", scan: file.id },
      admin.user,
    );
    await stack.http.writeOk(
      "leases:write:lease:update",
      { id, version: 1, changes: { scan: null } },
      admin.user,
    );
    await stack.http.writeOk(
      "files:write:purge-file",
      { fileRefId: file.id, reason: REASON },
      admin.user,
    );

    const [event] = (await admin.list({ eventType: "files:event:file-purged" })).rows;
    const detail = (user = admin.user) =>
      stack.http.queryOk<Record<string, unknown>>(AuditQueries.details, { id: event?.id }, user);
    expect(await detail()).toMatchObject({
      recordEntityType: "lease",
      recordTitle: "Lease Lindenstraße",
      reason: REASON,
      purgedFile: {
        size: png.length,
        insertedAt: expect.any(String),
        deletedAt: expect.any(String),
      },
    });
    expect(Bun.inspect(await detail())).not.toContain("scan.png");
    expect(await detail(colleagueOf(admin.user, ["TenantAdmin"]))).toMatchObject({
      recordEntityType: "lease",
      recordTitle: null,
      reason: REASON,
    });

    // Reads every tenant's trail and may read leases, but only those of its own tenant.
    const operator = as(userOfNewTenant(["SystemAdmin", "Admin"]));
    expect(await operator.read(AuditQueries.detailsAllTenants, { id: event?.id })).toMatchObject({
      recordEntityType: "lease",
      recordTitle: null,
    });
  });
});
