// archiveStream (Marten-aligned).
//
// Marten's session.Events.ArchiveStream(id): the stream becomes read-only,
// loads return an empty slice, further appends throw. Restoring un-archives.
// Kumiko carries this as a sparse kumiko_archived_streams table so active
// streams never pay for extra metadata writes.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import {
  resetEventStore,
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import type { EscapeHatchUseEvent } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { createEntity, createTextField, defineFeature } from "../../engine/index.ts";
import { ArchivedStreamError } from "../../event-store/errors.ts";
import { isStreamArchived, loadAggregate as loadAggregateRaw } from "../../event-store/index.ts";

import { TestUsers } from "../../seeding/seed-users.ts";

const itemEntity = createEntity({
  name: "arch-item",
  table: "read_arch_items",
  fields: { label: createTextField({ personal: false, reason: "test_fixture", required: true }) },
});
const itemTable = buildEntityTable(itemEntity);

const archFeature = defineFeature("archtest", (r) => {
  r.entity(itemEntity);

  const labelChanged = r.defineEvent("label-changed", z.object({ label: z.string() }), {
    piiFields: "none",
  });

  const executor = createEventStoreExecutor(itemTable, itemEntity, {
    entityName: "arch-item",
  });

  r.writeHandler({
    name: "item:create",
    schema: z.object({ label: z.string() }),
    handler: async (event, ctx) => executor.create(event.payload, event.user, ctx.db),
    access: { roles: ["Admin"] },
  });

  r.writeHandler({
    name: "item:relabel",
    schema: z.object({ id: z.uuid(), label: z.string() }),
    handler: async (event, ctx) => {
      await ctx.events.unsafeAppend({
        aggregateId: event.payload.id,
        blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
        aggregateType: "arch-item",
        type: labelChanged.name,
        payload: { label: event.payload.label },
      });
      return { isSuccess: true as const, data: { id: event.payload.id } };
    },
    access: { roles: ["Admin"] },
  });

  r.writeHandler({
    name: "item:archive",
    schema: z.object({
      id: z.uuid(),
      reason: z.string().optional(),
      expectedVersion: z.number().int().optional(),
      blindArchiveReason: z.string().optional(),
    }),
    escapeHatch: {
      reason: "test fixture archives and restores streams",
      grants: ["streamArchive"],
    },
    handler: async (event, ctx) => {
      const { expectedVersion, blindArchiveReason } = event.payload;
      await ctx.events.archive(event.payload.id, {
        aggregateType: "arch-item",
        reason: event.payload.reason,
        ...(expectedVersion !== undefined
          ? { expectedVersion }
          : { blindArchiveReason: blindArchiveReason ?? "test fixture archives blind" }),
      });
      return { isSuccess: true as const, data: { id: event.payload.id } };
    },
    access: { roles: ["Admin"] },
  });

  r.writeHandler({
    name: "item:restore",
    schema: z.object({ id: z.uuid() }),
    escapeHatch: {
      reason: "test fixture archives and restores streams",
      grants: ["streamArchive"],
    },
    handler: async (event, ctx) => {
      await ctx.events.restore(event.payload.id);
      return { isSuccess: true as const, data: { id: event.payload.id } };
    },
    access: { roles: ["Admin"] },
  });

  r.writeHandler({
    name: "item:archive-ungranted",
    schema: z.object({ id: z.uuid() }),
    handler: async (event, ctx) => {
      await ctx.events.archive(event.payload.id, {
        aggregateType: "arch-item",
        blindArchiveReason: "test fixture without the grant",
      });
      return { isSuccess: true as const, data: { id: event.payload.id } };
    },
    access: { roles: ["Admin"] },
  });

  r.writeHandler({
    name: "item:restore-ungranted",
    schema: z.object({ id: z.uuid() }),
    handler: async (event, ctx) => {
      await ctx.events.restore(event.payload.id);
      return { isSuccess: true as const, data: { id: event.payload.id } };
    },
    access: { roles: ["Admin"] },
  });

  r.writeHandler({
    name: "item:update",
    schema: z.object({ id: z.uuid(), label: z.string() }),
    handler: async (event, ctx) =>
      executor.update(
        { id: event.payload.id, changes: { label: event.payload.label } },
        event.user,
        ctx.db,
        { skipOptimisticLock: true },
      ),
    access: { roles: ["Admin"] },
  });

  r.writeHandler({
    name: "item:delete",
    schema: z.object({ id: z.uuid() }),
    handler: async (event, ctx) => executor.delete({ id: event.payload.id }, event.user, ctx.db),
    access: { roles: ["Admin"] },
    agent: { risk: "high" },
  });

  r.queryHandler({
    name: "item:events",
    schema: z.object({ id: z.uuid() }),
    handler: async (query, ctx) => ctx.events.load(query.payload.id),
    access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
  });

  r.queryHandler({
    name: "item:is-archived",
    schema: z.object({ id: z.uuid() }),
    handler: async (query, ctx) => ctx.events.isArchived(query.payload.id),
    access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
  });
});

type ErrorBody = { error: { code: string; details: Record<string, unknown> } };

let stack: TestStack;
const admin = TestUsers.admin;
const auditEvents: EscapeHatchUseEvent[] = [];

beforeAll(async () => {
  stack = await setupTestStack({
    features: [archFeature],
    systemHooks: [],
    extraContext: {
      _escapeHatchAuditSink: async (event: EscapeHatchUseEvent) => {
        auditEvents.push(event);
      },
    },
  });
  await unsafeCreateEntityTable(stack.db, itemEntity, "arch-item");
});

afterAll(async () => {
  await stack.cleanup();
});

afterEach(async () => {
  auditEvents.length = 0;
  await resetEventStore(stack, ["read_arch_items"]);
});

describe("archiveStream — Marten ArchiveStream equivalent", () => {
  test("archived stream returns empty from ctx.events.load", async () => {
    const { id } = await stack.http.writeOk<{ id: string }>(
      "archtest:write:item:create",
      { label: "alpha" },
      admin,
    );
    await stack.http.writeOk("archtest:write:item:relabel", { id, label: "beta" }, admin);

    // Pre-archive: two events visible.
    const before = await stack.http.queryOk<unknown[]>("archtest:query:item:events", { id }, admin);
    expect(before.length).toBe(2);

    await stack.http.writeOk("archtest:write:item:archive", { id, reason: "cleanup" }, admin);

    // Post-archive: empty slice by default.
    const after = await stack.http.queryOk<unknown[]>("archtest:query:item:events", { id }, admin);
    expect(after).toEqual([]);

    // Archive flag is visible.
    const archived = await stack.http.queryOk<boolean>(
      "archtest:query:item:is-archived",
      { id },
      admin,
    );
    expect(archived).toBe(true);

    // Low-level loader with includeArchived surfaces the events for ops.
    const raw = await loadAggregateRaw(stack.db, id, admin.tenantId, {
      includeArchived: true,
    });
    expect(raw).toHaveLength(2);
  });

  test("appendEvent on an archived stream is rejected with ArchivedStreamError", async () => {
    const { id } = await stack.http.writeOk<{ id: string }>(
      "archtest:write:item:create",
      { label: "before-archive" },
      admin,
    );
    await stack.http.writeOk("archtest:write:item:archive", { id }, admin);

    // Writing through the handler surfaces the ArchivedStreamError as a
    // 500 (InternalError path) — the framework treats archive violations
    // as logic errors, not user-input errors. The detail message is
    // masked in the HTTP response (don't leak internals), so the proof
    // is structural: 500 status + no event landed on disk.
    const res = await stack.http.write(
      "archtest:write:item:relabel",
      { id, label: "too-late" },
      admin,
    );
    expect(res.status).toBe(500);

    // Sanity: the failed write did not land on disk.
    const raw = await loadAggregateRaw(stack.db, id, admin.tenantId, {
      includeArchived: true,
    });
    const types = raw.map((e) => e.type);
    expect(types).toContain("arch-item.created");
    expect(types).not.toContain("archtest:event:label-changed");
  });

  test("restoreStream reopens the stream for writes and reads", async () => {
    const { id } = await stack.http.writeOk<{ id: string }>(
      "archtest:write:item:create",
      { label: "phoenix" },
      admin,
    );
    await stack.http.writeOk("archtest:write:item:archive", { id }, admin);
    expect(await isStreamArchived(stack.db, admin.tenantId, id)).toBe(true);

    await stack.http.writeOk("archtest:write:item:restore", { id }, admin);
    expect(await isStreamArchived(stack.db, admin.tenantId, id)).toBe(false);

    // Writes go through again AND keep the correct version lineage —
    // the original "created" event is at version 1, so the post-restore
    // relabel lands at version 2.
    await stack.http.writeOk("archtest:write:item:relabel", { id, label: "reborn" }, admin);
    const events = await loadAggregateRaw(stack.db, id, admin.tenantId);
    expect(events.map((e) => e.version)).toEqual([1, 2]);
  });

  test("archive is idempotent — repeated archive calls do not throw", async () => {
    const { id } = await stack.http.writeOk<{ id: string }>(
      "archtest:write:item:create",
      { label: "repeat" },
      admin,
    );

    await stack.http.writeOk("archtest:write:item:archive", { id, reason: "first" }, admin);
    await stack.http.writeOk("archtest:write:item:archive", { id, reason: "second" }, admin);

    const archived = await isStreamArchived(stack.db, admin.tenantId, id);
    expect(archived).toBe(true);
  });

  test("ArchivedStreamError carries aggregateId + tenantId", () => {
    const err = new ArchivedStreamError(admin.tenantId, "agg-1");
    expect(err.aggregateId).toBe("agg-1");
    expect(err.tenantId).toBe(admin.tenantId);
    expect(err.name).toBe("ArchivedStreamError");
  });

  // The CRUD executor appends via append() + getStreamVersion(), neither of
  // which consults the archive flag. Without the executor-level guard a
  // PATCH/DELETE would silently land an event on an archived stream — the
  // read-only contract honoured by ctx.events.append would not extend to
  // entity-CRUD writes. These prove the guard closes that gap on both paths.
  describe("CRUD writes honour the archive guard", () => {
    test("executor.update on an archived stream is rejected, no event lands", async () => {
      const { id } = await stack.http.writeOk<{ id: string }>(
        "archtest:write:item:create",
        { label: "before-archive" },
        admin,
      );
      await stack.http.writeOk("archtest:write:item:archive", { id }, admin);

      const res = await stack.http.write(
        "archtest:write:item:update",
        { id, label: "too-late" },
        admin,
      );
      expect(res.status).toBe(500);

      const raw = await loadAggregateRaw(stack.db, id, admin.tenantId, { includeArchived: true });
      expect(raw.map((e) => e.type)).not.toContain("arch-item.updated");
    });

    test("executor.delete on an archived stream is rejected, no event lands", async () => {
      const { id } = await stack.http.writeOk<{ id: string }>(
        "archtest:write:item:create",
        { label: "keep-me" },
        admin,
      );
      await stack.http.writeOk("archtest:write:item:archive", { id }, admin);

      const res = await stack.http.write("archtest:write:item:delete", { id }, admin);
      expect(res.status).toBe(500);

      const raw = await loadAggregateRaw(stack.db, id, admin.tenantId, { includeArchived: true });
      expect(raw.map((e) => e.type)).not.toContain("arch-item.deleted");
    });

    test("restoreStream re-opens the stream for CRUD updates", async () => {
      const { id } = await stack.http.writeOk<{ id: string }>(
        "archtest:write:item:create",
        { label: "v1" },
        admin,
      );
      await stack.http.writeOk("archtest:write:item:archive", { id }, admin);
      await stack.http.writeOk("archtest:write:item:restore", { id }, admin);

      await stack.http.writeOk("archtest:write:item:update", { id, label: "v2" }, admin);
      const raw = await loadAggregateRaw(stack.db, id, admin.tenantId);
      expect(raw.map((e) => e.type)).toEqual(["arch-item.created", "arch-item.updated"]);
    });
  });

  describe("archiving states its expectation, needs the grant and leaves a trace", () => {
    async function createItem(label: string): Promise<string> {
      const { id } = await stack.http.writeOk<{ id: string }>(
        "archtest:write:item:create",
        { label },
        admin,
      );
      return id;
    }

    test("a pinned archive fails with version_conflict after a parallel append", async () => {
      const id = await createItem("pinned");
      await stack.http.writeOk("archtest:write:item:relabel", { id, label: "moved-on" }, admin);

      const res = await stack.http.write(
        "archtest:write:item:archive",
        { id, expectedVersion: 1 },
        admin,
      );
      expect(res.status).toBe(409);
      const body = (await res.json()) as ErrorBody;
      expect(body.error.code).toBe("version_conflict");
      expect(body.error.details).toMatchObject({ expectedVersion: 1, currentVersion: 2 });
      expect(await isStreamArchived(stack.db, admin.tenantId, id)).toBe(false);
    });

    test("a pinned archive at the current version archives", async () => {
      const id = await createItem("current");
      await stack.http.writeOk("archtest:write:item:archive", { id, expectedVersion: 1 }, admin);
      expect(await isStreamArchived(stack.db, admin.tenantId, id)).toBe(true);
    });

    test("a blind archive without a usable reason is rejected", async () => {
      const id = await createItem("blind");
      for (const blindArchiveReason of ["", "todo"]) {
        const res = await stack.http.write(
          "archtest:write:item:archive",
          { id, blindArchiveReason },
          admin,
        );
        expect(res.status).toBe(500);
      }
      expect(await isStreamArchived(stack.db, admin.tenantId, id)).toBe(false);
    });

    test("a blind archive with a reason archives as before", async () => {
      const id = await createItem("blind-ok");
      await stack.http.writeOk(
        "archtest:write:item:archive",
        { id, blindArchiveReason: "stream is retired whatever was appended meanwhile" },
        admin,
      );
      expect(await isStreamArchived(stack.db, admin.tenantId, id)).toBe(true);
    });

    test("archive and restore without the streamArchive grant are denied", async () => {
      const id = await createItem("ungranted");
      const archiveRes = await stack.http.write(
        "archtest:write:item:archive-ungranted",
        { id },
        admin,
      );
      expect(((await archiveRes.json()) as ErrorBody).error.code).toBe("access_denied");
      expect(await isStreamArchived(stack.db, admin.tenantId, id)).toBe(false);

      await stack.http.writeOk("archtest:write:item:archive", { id }, admin);
      const restoreRes = await stack.http.write(
        "archtest:write:item:restore-ungranted",
        { id },
        admin,
      );
      expect(((await restoreRes.json()) as ErrorBody).error.code).toBe("access_denied");
      expect(await isStreamArchived(stack.db, admin.tenantId, id)).toBe(true);
    });

    test("archive and restore with the grant report to the escape-hatch audit", async () => {
      const id = await createItem("audited");
      await stack.http.writeOk("archtest:write:item:archive", { id }, admin);
      await stack.http.writeOk("archtest:write:item:restore", { id }, admin);

      expect(auditEvents.map((e) => e.kind)).toEqual(["stream-archive", "stream-restore"]);
      expect(auditEvents[0]).toMatchObject({
        handler: "archtest:write:item:archive",
        tenantId: admin.tenantId,
        target: { id, tenantId: admin.tenantId },
      });
    });
  });
});
