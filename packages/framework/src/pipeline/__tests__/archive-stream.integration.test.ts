// archiveStream (Marten-aligned).
//
// Marten's session.Events.ArchiveStream(id): the stream becomes read-only,
// loads return an empty slice, further appends throw. Restoring un-archives.
// Kumiko carries this as a sparse kumiko_archived_streams table so active
// streams never pay for extra metadata writes.

import { afterEach, describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { resetEventStore } from "@cosmicdrift/kumiko-testing/stack";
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

const byAdmin = { access: { roles: ["Admin"] } };
const openAccess = { openToAll: { reason: "test handler callable by any signed-in test user" } };
const idPayload = z.object({ id: z.uuid() });
const granted = {
  escapeHatch: {
    reason: "test fixture archives and restores streams",
    grants: ["streamArchive"],
  },
} as const;
const okId = (id: string) => ({ isSuccess: true as const, data: { id } });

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
    ...byAdmin,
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
      return okId(event.payload.id);
    },
    ...byAdmin,
  });

  r.writeHandler({
    name: "item:archive",
    schema: z.object({
      id: z.uuid(),
      reason: z.string().optional(),
      expectedVersion: z.number().int().optional(),
      blindArchiveReason: z.string().optional(),
    }),
    ...granted,
    handler: async (event, ctx) => {
      const { id, reason, expectedVersion, blindArchiveReason } = event.payload;
      await ctx.events.archive(id, {
        aggregateType: "arch-item",
        reason,
        ...(expectedVersion !== undefined
          ? { expectedVersion }
          : { blindArchiveReason: blindArchiveReason ?? "test fixture archives blind" }),
      });
      return okId(id);
    },
    ...byAdmin,
  });

  r.writeHandler({
    name: "item:restore",
    schema: idPayload,
    ...granted,
    handler: async (event, ctx) => {
      await ctx.events.restore(event.payload.id);
      return okId(event.payload.id);
    },
    ...byAdmin,
  });

  r.writeHandler({
    name: "item:archive-ungranted",
    schema: idPayload,
    handler: async (event, ctx) => {
      await ctx.events.archive(event.payload.id, {
        aggregateType: "arch-item",
        blindArchiveReason: "test fixture without the grant",
      });
      return okId(event.payload.id);
    },
    ...byAdmin,
  });

  r.writeHandler({
    name: "item:restore-ungranted",
    schema: idPayload,
    handler: async (event, ctx) => {
      await ctx.events.restore(event.payload.id);
      return okId(event.payload.id);
    },
    ...byAdmin,
  });

  r.writeHandler({
    name: "item:update",
    schema: z.object({ id: z.uuid(), label: z.string() }),
    handler: async (event, ctx) => {
      const change = { id: event.payload.id, changes: { label: event.payload.label } };
      return executor.update(change, event.user, ctx.db, { skipOptimisticLock: true });
    },
    ...byAdmin,
  });

  r.writeHandler({
    name: "item:delete",
    schema: idPayload,
    handler: async (event, ctx) => executor.delete({ id: event.payload.id }, event.user, ctx.db),
    ...byAdmin,
    agent: { risk: "high" },
  });

  r.queryHandler({
    name: "item:events",
    schema: idPayload,
    handler: async (query, ctx) => ctx.events.load(query.payload.id),
    access: openAccess,
  });

  r.queryHandler({
    name: "item:is-archived",
    schema: idPayload,
    handler: async (query, ctx) => ctx.events.isArchived(query.payload.id),
    access: openAccess,
  });
});

type ErrorBody = { error: { code: string; details: Record<string, unknown> } };

const admin = TestUsers.admin;
const auditEvents: EscapeHatchUseEvent[] = [];

const stack = setupTestStackForSuite(() => ({
  features: [archFeature],
  systemHooks: [],
  extraContext: {
    _escapeHatchAuditSink: async (event: EscapeHatchUseEvent) => {
      auditEvents.push(event);
    },
  },
}));

afterEach(async () => {
  auditEvents.length = 0;
  await resetEventStore(stack, ["read_arch_items"]);
});

const run = (name: string, payload: object) =>
  stack.http.writeOk(`archtest:write:item:${name}`, payload, admin);
const send = (name: string, payload: object) =>
  stack.http.write(`archtest:write:item:${name}`, payload, admin);
const ask = <T>(name: string, id: string) =>
  stack.http.queryOk<T>(`archtest:query:item:${name}`, { id }, admin);

async function createItem(label: string): Promise<string> {
  const command = "archtest:write:item:create";
  return (await stack.http.writeOk<{ id: string }>(command, { label }, admin)).id;
}

const isArchived = (id: string) => isStreamArchived(stack.db, admin.tenantId, id);
const rawEvents = (id: string) =>
  loadAggregateRaw(stack.db, id, admin.tenantId, { includeArchived: true });
const rawTypes = async (id: string) => (await rawEvents(id)).map((e) => e.type);

describe("archiveStream — Marten ArchiveStream equivalent", () => {
  test("archived stream returns empty from ctx.events.load", async () => {
    const id = await createItem("alpha");
    await run("relabel", { id, label: "beta" });
    expect((await ask<unknown[]>("events", id)).length).toBe(2);

    await run("archive", { id, reason: "cleanup" });

    expect(await ask("events", id)).toEqual([]);
    expect(await ask("is-archived", id)).toBe(true);
    // The low-level loader with includeArchived surfaces the events for ops.
    expect(await rawEvents(id)).toHaveLength(2);
  });

  test("appendEvent on an archived stream is rejected with ArchivedStreamError", async () => {
    const id = await createItem("before-archive");
    await run("archive", { id });

    // The handler surfaces ArchivedStreamError as a masked 500, so the proof is structural.
    const res = await send("relabel", { id, label: "too-late" });
    expect(res.status).toBe(500);

    const types = await rawTypes(id);
    expect(types).toContain("arch-item.created");
    expect(types).not.toContain("archtest:event:label-changed");
  });

  test("restoreStream reopens the stream for writes and reads", async () => {
    const id = await createItem("phoenix");
    await run("archive", { id });
    expect(await isArchived(id)).toBe(true);

    await run("restore", { id });
    expect(await isArchived(id)).toBe(false);

    // Writes go through again and keep the version lineage.
    await run("relabel", { id, label: "reborn" });
    const events = await loadAggregateRaw(stack.db, id, admin.tenantId);
    expect(events.map((e) => e.version)).toEqual([1, 2]);
  });

  test("archive is idempotent — repeated archive calls do not throw", async () => {
    const id = await createItem("repeat");

    await run("archive", { id, reason: "first" });
    await run("archive", { id, reason: "second" });

    expect(await isArchived(id)).toBe(true);
  });

  test("ArchivedStreamError carries aggregateId + tenantId", () => {
    const err = new ArchivedStreamError(admin.tenantId, "agg-1");
    expect(err.aggregateId).toBe("agg-1");
    expect(err.tenantId).toBe(admin.tenantId);
    expect(err.name).toBe("ArchivedStreamError");
  });

  // The CRUD executor appends without consulting the archive flag, so it needs its own guard.
  describe("CRUD writes honour the archive guard", () => {
    test.each<[string, object, string, string]>([
      ["update", { label: "too-late" }, "before-archive", "arch-item.updated"],
      ["delete", {}, "keep-me", "arch-item.deleted"],
    ])(
      "executor.%s on an archived stream is rejected, no event lands",
      async (verb, extra, label, forbidden) => {
        const id = await createItem(label);
        await run("archive", { id });

        const res = await send(verb, { id, ...extra });
        expect(res.status).toBe(500);

        expect(await rawTypes(id)).not.toContain(forbidden);
      },
    );

    test("restoreStream re-opens the stream for CRUD updates", async () => {
      const id = await createItem("v1");
      await run("archive", { id });
      await run("restore", { id });

      await run("update", { id, label: "v2" });
      const raw = await loadAggregateRaw(stack.db, id, admin.tenantId);
      expect(raw.map((e) => e.type)).toEqual(["arch-item.created", "arch-item.updated"]);
    });
  });

  describe("archiving states its expectation, needs the grant and leaves a trace", () => {
    test("a pinned archive fails with version_conflict after a parallel append", async () => {
      const id = await createItem("pinned");
      await run("relabel", { id, label: "moved-on" });

      const res = await send("archive", { id, expectedVersion: 1 });
      expect(res.status).toBe(409);
      const body = (await res.json()) as ErrorBody;
      expect(body.error.code).toBe("version_conflict");
      expect(body.error.details).toMatchObject({ expectedVersion: 1, currentVersion: 2 });
      expect(await isArchived(id)).toBe(false);
    });

    test("a pinned archive at the current version archives", async () => {
      const id = await createItem("current");
      await run("archive", { id, expectedVersion: 1 });
      expect(await isArchived(id)).toBe(true);
    });

    test("a blind archive without a usable reason is rejected", async () => {
      const id = await createItem("blind");
      for (const blindArchiveReason of ["", "todo"]) {
        const res = await send("archive", { id, blindArchiveReason });
        expect(res.status).toBe(500);
      }
      expect(await isArchived(id)).toBe(false);
    });

    test("a blind archive with a reason archives as before", async () => {
      const id = await createItem("blind-ok");
      const blindArchiveReason = "stream is retired whatever was appended meanwhile";
      await run("archive", { id, blindArchiveReason });
      expect(await isArchived(id)).toBe(true);
    });

    test("archive and restore without the streamArchive grant are denied", async () => {
      const id = await createItem("ungranted");
      const errorCode = async (name: string) =>
        ((await (await send(name, { id })).json()) as ErrorBody).error.code;

      expect(await errorCode("archive-ungranted")).toBe("access_denied");
      expect(await isArchived(id)).toBe(false);

      await run("archive", { id });
      expect(await errorCode("restore-ungranted")).toBe("access_denied");
      expect(await isArchived(id)).toBe(true);
    });

    test("archive and restore with the grant report to the escape-hatch audit", async () => {
      const id = await createItem("audited");
      await run("archive", { id });
      await run("restore", { id });

      expect(auditEvents.map((e) => e.kind)).toEqual(["stream-archive", "stream-restore"]);
      expect(auditEvents[0]).toMatchObject({
        handler: "archtest:write:item:archive",
        tenantId: admin.tenantId,
        target: { id, tenantId: admin.tenantId },
      });
    });
  });
});
