// ctx.events.archive makes a stream read-only: loads come back empty, every further write is
// refused, restore reopens it. Ops still reach the events through includeArchived.

import { beforeEach, describe, expect, test } from "bun:test";
import { outcomeOf, probeWriteHandler, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import type { EscapeHatchUseEvent } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { createEntity, defineFeature } from "../../engine/index.ts";
import { ArchivedStreamError } from "../../event-store/errors.ts";
import { isStreamArchived, loadAggregate } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { pipelineStage, plainText } from "./pipeline-stage.ts";

const { admin } = TestUsers;
const access = { roles: ["Admin"] };
const CREATED = "arch-item.created";
const UPDATED = "arch-item.updated";
const RELABELED = "archtest:event:relabeled";

const itemEntity = createEntity({
  name: "arch-item",
  table: "read_arch_items",
  fields: { label: plainText },
});

const idPayload = z.object({ id: z.uuid() });
const archivePayload = idPayload.extend({
  expectedVersion: z.number().int().optional(),
  blindArchiveReason: z.string().optional(),
});

const archiveHandler = (name: string) =>
  probeWriteHandler(
    name,
    archivePayload,
    async (ctx, { id, expectedVersion, blindArchiveReason = "test fixture archives blind" }) => {
      const expectation =
        expectedVersion === undefined ? { blindArchiveReason } : { expectedVersion };
      const reason = "cleanup";
      await ctx.events.archive(id, { aggregateType: "arch-item", reason, ...expectation });
    },
    access.roles,
  );
const restoreHandler = (name: string) =>
  probeWriteHandler(name, idPayload, (ctx, { id }) => ctx.events.restore(id), access.roles);

const feature = defineFeature("archtest", (r) => {
  r.crud(itemEntity, { write: { access }, read: { access } });
  r.defineEvent("relabeled", z.object({}), { piiFields: "none" });
  const escapeHatch = {
    reason: "test fixture archives and restores streams",
    grants: ["streamArchive"],
  } as const;
  r.writeHandler({ ...archiveHandler("archive"), escapeHatch });
  r.writeHandler({ ...restoreHandler("restore"), escapeHatch });
  r.writeHandler(archiveHandler("archive-ungranted"));
  r.writeHandler(restoreHandler("restore-ungranted"));
  r.writeHandler(
    probeWriteHandler(
      "relabel",
      idPayload,
      (ctx, { id }) =>
        ctx.events.unsafeAppend({
          aggregateId: id,
          blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
          aggregateType: "arch-item",
          type: RELABELED,
          payload: {},
        }),
      access.roles,
    ),
  );
  r.queryHandler({
    name: "stream",
    schema: idPayload,
    handler: async ({ payload }, ctx) => ({
      events: (await ctx.events.load(payload.id)).length,
      archived: await ctx.events.isArchived(payload.id),
    }),
    access,
  });
});

const audited: EscapeHatchUseEvent[] = [];
const stage = pipelineStage({
  features: [feature],
  extraContext: {
    _escapeHatchAuditSink: async (event: EscapeHatchUseEvent) => {
      audited.push(event);
    },
  },
});
const { stack } = stage;

let id: string;
beforeEach(async () => {
  const values = { label: "first" };
  ({ id } = await stack.http.writeOk<{ id: string }>(
    "archtest:write:arch-item:create",
    values,
    admin,
  ));
  audited.length = 0;
});

const send = (command: string, payload: object = {}) =>
  stack.http.write(`archtest:write:${command}`, { id, ...payload }, admin);
const outcome = async (command: string, payload?: object) =>
  outcomeOf(await send(command, payload));
const update = () => outcome("arch-item:update", { version: 1, changes: { label: "second" } });
const isArchived = () => isStreamArchived(stage.db, admin.tenantId, id);
const storedTypes = async () => (await storedEvents(stage.db, {})).map(({ type }) => type);

describe("an archived stream", () => {
  test("loads empty, only includeArchived still finds its events", async () => {
    const stream = () => stack.http.queryOk("archtest:query:stream", { id }, admin);
    await send("relabel");
    expect(await stream()).toEqual({ events: 2, archived: false });

    expect(await outcome("archive")).toBe("200");
    expect(await stream()).toEqual({ events: 0, archived: true });
    const all = await loadAggregate(stage.db, id, admin.tenantId, { includeArchived: true });
    expect(all).toHaveLength(2);
  });

  // The CRUD executor appends without consulting the archive flag, so it needs its own guard.
  test.each([
    ["ctx.events.unsafeAppend", "relabel", {}],
    ["an executor update", "arch-item:update", { version: 1, changes: { label: "too-late" } }],
    ["an executor delete", "arch-item:delete", {}],
  ])("refuses %s, no event lands", async (_name, command, payload) => {
    await send("archive");
    expect((await send(command, payload)).status).toBe(500);
    expect(await storedTypes()).toEqual([CREATED]);
  });

  test("takes appends and CRUD updates again after restore, in one version lineage", async () => {
    await send("archive");
    expect(await isArchived()).toBe(true);
    expect(await outcome("restore")).toBe("200");
    expect(await isArchived()).toBe(false);

    expect(await update()).toBe("200");
    expect(await outcome("relabel")).toBe("200");
    const events = await loadAggregate(stage.db, id, admin.tenantId);
    expect(events.map(({ type, version }) => [type, version])).toEqual([
      [CREATED, 1],
      [UPDATED, 2],
      [RELABELED, 3],
    ]);
  });

  test("can be archived again", async () => {
    expect([await outcome("archive"), await outcome("archive")]).toEqual(["200", "200"]);
    expect(await isArchived()).toBe(true);
  });

  test("ArchivedStreamError carries aggregateId and tenantId", () => {
    const { name, aggregateId, tenantId } = new ArchivedStreamError(admin.tenantId, "agg-1");
    expect({ name, aggregateId, tenantId }).toEqual({
      name: "ArchivedStreamError",
      aggregateId: "agg-1",
      tenantId: admin.tenantId,
    });
  });
});

describe("archiving states its expectation, needs the grant and leaves a trace", () => {
  test("a pinned archive fails with version_conflict after a parallel append", async () => {
    await send("relabel");
    const response = await send("archive", { expectedVersion: 1 });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: "version_conflict", details: { expectedVersion: 1, currentVersion: 2 } },
    });
    expect(await isArchived()).toBe(false);
  });

  test.each([
    ["pinned to the current version", { expectedVersion: 1 }, "200", true],
    ["blind with a reason", { blindArchiveReason: "retired whatever was appended" }, "200", true],
    ["blind with an empty reason", { blindArchiveReason: "" }, "500 internal_error", false],
    ["blind with a stub reason", { blindArchiveReason: "todo" }, "500 internal_error", false],
  ])("%s", async (_name, expectation, expected, archived) => {
    expect(await outcome("archive", expectation)).toBe(expected);
    expect(await isArchived()).toBe(archived);
  });

  test("archive and restore without the streamArchive grant are denied", async () => {
    const codeOf = async (command: string) => (await (await send(command)).json()).error.code;
    expect(await codeOf("archive-ungranted")).toBe("access_denied");
    expect(await isArchived()).toBe(false);

    await send("archive");
    expect(await codeOf("restore-ungranted")).toBe("access_denied");
    expect(await isArchived()).toBe(true);
  });

  test("archive and restore with the grant report to the escape-hatch audit", async () => {
    await send("archive");
    await send("restore");
    const { tenantId } = admin;
    const target = { id, tenantId };
    expect(audited).toMatchObject([
      { kind: "stream-archive", handler: "archtest:write:archive", tenantId, target },
      { kind: "stream-restore", handler: "archtest:write:restore", tenantId, target: { id } },
    ]);
  });
});
