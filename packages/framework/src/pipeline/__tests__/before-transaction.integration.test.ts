// beforeTransaction over real HTTP: the phase runs after the gates and before the transaction, its
// data reaches the handler as event.prepared, and its release runs whenever the transaction does
// not commit.

import { beforeEach, describe, expect, test } from "bun:test";
import { resetTestTables, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type { NotifyFactory } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { hasOutsideTransactionDb, requireOutsideTransactionDb } from "../../db/tenant-db.ts";
import { runInOwnTransaction } from "../../db/tenant-db-scoped-rebind.ts";
import {
  createEntity,
  createTextField,
  defineFeature,
  defineWriteHandler,
} from "../../engine/index.ts";

import { UnprocessableError, writeFailure } from "../../errors/index.ts";
import { eventsTable } from "../../event-store/index.ts";
import { createTestUser, testTenantId } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";

const noteEntity = createEntity({
  name: "note",
  table: "before_tx_notes",
  fields: { title: createTextField({ required: true, personal: false, reason: "test_fixture" }) },
});
const noteTable = buildEntityTable(noteEntity);
const noteExecutor = createEventStoreExecutor(noteTable, noteEntity, { entityName: "note" });

const FEATURE = "before-tx";
const command = (name: string) => `${FEATURE}:write:${name}`;
const PREPARE_OK = command("prepare-ok");

const beforeCalls: string[] = [];
const generatedIds: { readonly phase: string; readonly handler: string }[] = [];
const handlerCalls: string[] = [];
const releaseCalls: string[] = [];
const reservationOutsideHandles: boolean[] = [];
const reservationOutsideReads: number[] = [];

// The phase contexts no longer type these surfaces; the runtime still has to deny them, so the
// probes reach them by path instead of through the type.
async function callAbsentSurface(
  ctx: object,
  path: readonly [string, ...string[]],
  ...args: readonly unknown[]
): Promise<void> {
  let owner: unknown = ctx;
  let surface: unknown = ctx;
  for (const key of path) {
    if (typeof surface !== "object" && typeof surface !== "function") break;
    if (surface === null) break;
    owner = surface;
    surface = Reflect.get(surface, key);
  }
  if (typeof surface !== "function") {
    throw new Error(`ctx.${path.join(".")} is not a function on this context`);
  }
  await surface.apply(owner, args);
}
const DENIED_SURFACES = [
  "writeAs",
  "scheduleAfterCommit",
  "scheduleAfterRollback",
  "notify",
  "jobRunner",
] as const;
// The denial names the namespaced path of the surface the handler reached for.
const SURFACE_PATHS: Record<(typeof DENIED_SURFACES)[number], string> = {
  writeAs: "dispatch.writeAs",
  scheduleAfterCommit: "lifecycle.afterCommit",
  scheduleAfterRollback: "lifecycle.afterRollback",
  notify: "notify",
  jobRunner: "services.jobRunner",
};
const deniedSurfacePayload = z.object({ surface: z.enum(DENIED_SURFACES) });

const notifyFactory: NotifyFactory = () => async () => ({ kind: "dispatched", deliveries: [] });

const titlePayload = z.object({ title: z.string(), failInHandler: z.boolean().optional() });
const forTenantPayload = z.object({ targetTenant: z.number(), write: z.boolean() });
const adminTitle = { schema: titlePayload, access: { roles: ["Admin"] } } as const;
const ok = () => ({ isSuccess: true as const, data: {} });
const phaseOk = async () => ({ isSuccess: true as const, data: undefined });
const reject = (reason: string) => writeFailure(new UnprocessableError(reason));
const recording = (name: string) => async () => {
  handlerCalls.push(name);
  return ok();
};
const recordingOrRejecting =
  (name: string) => async (event: { payload: { failInHandler?: boolean | undefined } }) => {
    handlerCalls.push(name);
    return event.payload.failInHandler ? reject("handler_rejected") : ok();
  };

const beforeTxFeature = defineFeature(FEATURE, (r) => {
  r.entity(noteEntity);

  r.writeHandler({
    name: "plain-create",
    ...adminTitle,
    handler: async (event, ctx) => {
      const created = await noteExecutor.create({ title: event.payload.title }, ctx.user, ctx.db);
      return created.isSuccess ? ok() : created;
    },
  });

  r.writeHandler(
    defineWriteHandler({
      name: "prepare-ok",
      ...adminTitle,
      beforeTransaction: async (event) => {
        const { title } = event.payload;
        beforeCalls.push(title);
        return {
          isSuccess: true as const,
          data: { token: `prepared-${title}` },
          release: async () => {
            releaseCalls.push(title);
          },
        };
      },
      handler: async (event, ctx) => {
        const { token } = event.prepared;
        handlerCalls.push(token);
        const created = await noteExecutor.create({ title: token }, ctx.user, ctx.db);
        if (!created.isSuccess) return created;
        if (event.payload.failInHandler) return reject("handler_rejected");
        return { isSuccess: true as const, data: { token } };
      },
    }),
  );

  r.writeHandler(
    defineWriteHandler({
      name: "prepare-for-tenant",
      schema: forTenantPayload,
      access: { roles: ["Admin", "SystemAdmin"] },
      beforeTransaction: async (event, ctx) => {
        const target = ctx.tenants.writeTarget?.(testTenantId(event.payload.targetTenant));
        if (!target) throw new Error("forTenant is expected in the beforeTransaction phase");
        if (event.payload.write) {
          await noteExecutor.create({ title: "from-phase" }, ctx.user, target.db);
        }
        const rows = await selectMany<{ title: string }>(target.db, noteTable, {});
        return { isSuccess: true as const, data: { titles: rows.map((row) => row.title) } };
      },
      handler: async (event) => ({ isSuccess: true as const, data: event.prepared }),
    }),
  );

  r.writeHandler({
    name: "prepare-rejected",
    ...adminTitle,
    beforeTransaction: async () => reject("prepare_rejected"),
    handler: recording("prepare-rejected"),
  });

  r.writeHandler({
    name: "prepare-guarded",
    ...adminTitle,
    beforeTransaction: async (event) => {
      beforeCalls.push(event.payload.title);
      return phaseOk();
    },
    handler: async () => ok(),
  });

  r.writeHandler({
    name: "prepare-writes",
    ...adminTitle,
    beforeTransaction: async (event, ctx) => {
      const { title } = event.payload;
      await callAbsentSurface(ctx, ["dispatch", "write"], command("plain-create"), { title });
      return phaseOk();
    },
    handler: recording("prepare-writes"),
  });

  r.writeHandler({
    name: "before-outside-writes",
    ...adminTitle,
    beforeTransaction: async (event, ctx) => {
      await runInOwnTransaction(requireOutsideTransactionDb(ctx), (txDb) =>
        noteExecutor.create({ title: "recorded" }, event.user, txDb),
      );
      return phaseOk();
    },
    handler: recordingOrRejecting("before-outside-writes"),
  });

  r.writeHandler({
    name: "before-db-writes",
    ...adminTitle,
    beforeTransaction: async (event, ctx) => {
      await noteExecutor.create({ title: "through-db" }, event.user, ctx.db);
      return phaseOk();
    },
    handler: recording("before-db-writes"),
  });

  r.writeHandler({
    name: "reserve-writes",
    ...adminTitle,
    reserveBeforeTransaction: async (_event, ctx) => {
      const payload = { title: "sneaky" };
      await callAbsentSurface(ctx, ["dispatch", "write"], command("plain-create"), payload);
      return undefined;
    },
    handler: recording("reserve-writes"),
  });

  r.writeHandler({
    name: "reserve-appends",
    ...adminTitle,
    reserveBeforeTransaction: async (_event, ctx) => {
      await callAbsentSurface(ctx, ["events", "unsafeAppend"], {
        aggregateId: "00000000-0000-4000-8000-000000000001",
        aggregateType: "note",
        type: "note.created",
        payload: { title: "sneaky" },
      });
      return undefined;
    },
    handler: recording("reserve-appends"),
  });

  r.writeHandler({
    name: "reserve-outside",
    ...adminTitle,
    reserveBeforeTransaction: async (_event, ctx) => {
      reservationOutsideHandles.push(hasOutsideTransactionDb(ctx));
      const rows = await runInOwnTransaction(requireOutsideTransactionDb(ctx), (txDb) =>
        selectMany<{ title: string }>(txDb, noteTable, {}),
      );
      reservationOutsideReads.push(rows.length);
      return undefined;
    },
    handler: recording("reserve-outside"),
  });

  r.writeHandler({
    name: "reserve-outside-writes",
    ...adminTitle,
    reserveBeforeTransaction: async (event, ctx) => {
      await runInOwnTransaction(requireOutsideTransactionDb(ctx), (txDb) =>
        noteExecutor.create({ title: "reserved" }, event.user, txDb),
      );
      return undefined;
    },
    handler: recordingOrRejecting("reserve-outside-writes"),
  });

  r.writeHandler({
    name: "reserve-denied",
    schema: deniedSurfacePayload,
    access: { roles: ["Admin"] },
    reserveBeforeTransaction: async (event, ctx) => {
      switch (deniedSurfacePayload.parse(event.payload).surface) {
        case "writeAs": {
          const args = [event.user, command("plain-create"), { title: "sneaky" }] as const;
          await callAbsentSurface(ctx, ["dispatch", "writeAs"], ...args);
          break;
        }
        case "scheduleAfterCommit":
          await callAbsentSurface(ctx, ["lifecycle", "afterCommit"], async () => {});
          break;
        case "scheduleAfterRollback":
          await callAbsentSurface(ctx, ["lifecycle", "afterRollback"], async () => {});
          break;
        case "notify": {
          const message = { route: { email: "probe@example.com" } };
          await callAbsentSurface(ctx, ["notify"], "before-tx-probe", message);
          break;
        }
        case "jobRunner":
          await ctx.services.jobRunner?.dispatch?.(`${FEATURE}:job:probe`, {});
          break;
      }
      return undefined;
    },
    handler: recording("reserve-denied"),
  });

  r.job({ name: "probe", trigger: { manual: true }, retries: 0, handler: async () => {} });

  r.writeHandler(
    defineWriteHandler({
      name: "prepare-generated",
      schema: z.object({ id: z.string().default(() => generateId()) }),
      access: { roles: ["Admin"] },
      beforeTransaction: async (event) => ({
        isSuccess: true as const,
        data: { phaseId: event.payload.id },
      }),
      handler: async (event) => {
        generatedIds.push({ phase: event.prepared.phaseId, handler: event.payload.id });
        return ok();
      },
    }),
  );

  r.writeHandler({
    name: "nested-outer",
    ...adminTitle,
    handler: async (event, ctx) => {
      const { title } = event.payload;
      const created = await noteExecutor.create({ title }, ctx.user, ctx.db);
      if (!created.isSuccess) return created;
      return ctx.dispatch.write(PREPARE_OK, { title });
    },
  });
});

const userOf = (id: number, tenant: number, role: string) =>
  createTestUser({ id, tenantId: testTenantId(tenant), roles: [role] });
const admin = userOf(1, 9501, "Admin");
const viewer = userOf(2, 9501, "Viewer");
const systemAdmin = userOf(3, 9501, "SystemAdmin");
const FOREIGN_TENANT = 9502;
const foreignAdmin = userOf(4, FOREIGN_TENANT, "Admin");

const stack = setupTestStackForSuite(() => ({
  features: [beforeTxFeature],
  extraContext: { _notifyFactory: notifyFactory },
  jobs: {},
}));

beforeEach(async () => {
  await resetTestTables(stack.db, [noteTable, eventsTable]);
  beforeCalls.length = 0;
  generatedIds.length = 0;
  handlerCalls.length = 0;
  releaseCalls.length = 0;
  reservationOutsideHandles.length = 0;
  reservationOutsideReads.length = 0;
});

async function noteTitles(): Promise<string[]> {
  const rows = await selectMany<{ title: string }>(stack.db, noteTable, {});
  return rows.map((row) => row.title);
}

const writeError = (name: string, payload: object, user = admin) =>
  stack.http.writeErr(command(name), payload, user);

describe("beforeTransaction", () => {
  test("the prepared value reaches the handler, the write commits and nothing is released", async () => {
    const data = await stack.http.writeOk<{ token: string }>(PREPARE_OK, { title: "a" }, admin);

    expect(data.token).toBe("prepared-a");
    expect(beforeCalls).toEqual(["a"]);
    expect(handlerCalls).toEqual(["prepared-a"]);
    expect(await noteTitles()).toEqual(["prepared-a"]);
    expect(releaseCalls).toEqual([]);
  });

  test("a value the schema generates while parsing is the same in the phase and the handler", async () => {
    await stack.http.writeOk(command("prepare-generated"), {}, admin);

    expect(generatedIds).toHaveLength(1);
    expect(generatedIds[0]?.handler).toBe(generatedIds[0]?.phase);
  });

  test("a failure result rejects the write: handler never runs, nothing is written", async () => {
    const error = await writeError("prepare-rejected", { title: "x" });

    expect(error.details).toEqual({ reason: "prepare_rejected" });
    expect(handlerCalls).toEqual([]);
    expect(await noteTitles()).toEqual([]);
  });

  test("a caller without access never reaches the phase", async () => {
    const error = await writeError("prepare-guarded", { title: "denied" }, viewer);

    expect(error.httpStatus).toBe(403);
    expect(beforeCalls).toEqual([]);
  });

  test("a handler failure after the phase releases once and writes nothing", async () => {
    const error = await writeError("prepare-ok", { title: "b", failInHandler: true });

    expect(error.details).toEqual({ reason: "handler_rejected" });
    expect(releaseCalls).toEqual(["b"]);
    expect(await noteTitles()).toEqual([]);
  });

  test("a failing second command of a batch releases the first command's phase and writes nothing", async () => {
    const commands = [
      { type: PREPARE_OK, payload: { title: "first" } },
      { type: PREPARE_OK, payload: { title: "second", failInHandler: true } },
    ];
    const res = await stack.http.batch(commands, admin);

    expect(res.ok).toBe(false);
    expect(releaseCalls).toEqual(["second", "first"]);
    expect(await noteTitles()).toEqual([]);
  });

  test("a nested ctx.dispatch.write to a handler with the phase is rejected and rolls the outer write back", async () => {
    const error = await writeError("nested-outer", { title: "nested" });

    expect(error.httpStatus).toBe(500);
    expect(error.message).toContain("has a pre-transaction phase");
    expect(beforeCalls).toEqual([]);
    expect(await noteTitles()).toEqual([]);
  });

  test.each<[string, string]>([
    ["the phase", "prepare-writes"],
    ["a reservation", "reserve-writes"],
  ])("ctx.dispatch.write inside %s throws before the handler runs", async (_, name) => {
    const error = await writeError(name, { title: "sneaky" });

    expect(error.httpStatus).toBe(500);
    expect(error.message).toContain("ctx.dispatch.write is not available before the transaction");
    expect(handlerCalls).toEqual([]);
    expect(await noteTitles()).toEqual([]);
  });

  test("a SystemAdmin reads a foreign tenant's rows through forTenant in the phase", async () => {
    await stack.http.writeOk(command("plain-create"), { title: "foreign-row" }, foreignAdmin);

    const payload = { targetTenant: FOREIGN_TENANT, write: false };
    const data = await stack.http.writeOk(command("prepare-for-tenant"), payload, systemAdmin);

    expect(data).toMatchObject({ titles: ["foreign-row"] });
  });

  test.each<[string, typeof admin, number]>([
    ["a foreign tenant", systemAdmin, FOREIGN_TENANT],
    ["the own tenant", admin, 9501],
  ])("a write through the phase's forTenant db on %s throws", async (_, user, targetTenant) => {
    const error = await writeError("prepare-for-tenant", { targetTenant, write: true }, user);

    expect(error.httpStatus).toBe(500);
    expect(error.message).toContain("without an open transaction");
    expect(await noteTitles()).toEqual([]);
  });

  test("a non-SystemAdmin cannot reach a foreign tenant through forTenant in the phase", async () => {
    const payload = { targetTenant: FOREIGN_TENANT, write: true };
    const error = await writeError("prepare-for-tenant", payload);

    expect(error.httpStatus).toBe(403);
    expect(await noteTitles()).toEqual([]);
  });

  test("ctx.events.unsafeAppend inside a reservation throws and persists no event", async () => {
    const error = await writeError("reserve-appends", { title: "sneaky" });

    expect(error.httpStatus).toBe(500);
    expect(error.message).toContain(
      "ctx.events.unsafeAppend is not available before the transaction",
    );
    expect(handlerCalls).toEqual([]);
    expect(await selectMany(stack.db, eventsTable, {})).toEqual([]);
  });

  test.each([...DENIED_SURFACES])(
    "ctx.%s inside a reservation throws before the handler runs",
    async (surface) => {
      const error = await writeError("reserve-denied", { surface });

      expect(error.httpStatus).toBe(500);
      expect(error.message).toContain(
        `ctx.${SURFACE_PATHS[surface]} is not available before the transaction`,
      );
      expect(handlerCalls).toEqual([]);
    },
  );

  test("a reservation write through the outside-transaction db commits with the request", async () => {
    await stack.http.writeOk(command("reserve-outside-writes"), { title: "ok" }, admin);

    expect(await noteTitles()).toEqual(["reserved"]);
    expect(handlerCalls).toEqual(["reserve-outside-writes"]);
  });

  test.each<[string, string, string]>([
    ["reservation", "reserve-outside-writes", "reserved"],
    ["beforeTransaction", "before-outside-writes", "recorded"],
  ])("a %s write through the outside db survives a failing handler", async (_, name, kept) => {
    const error = await writeError(name, { title: "bad", failInHandler: true });

    expect(error.httpStatus).toBe(422);
    expect(handlerCalls).toEqual([name]);
    expect(await noteTitles()).toEqual([kept]);
  });

  test("a reservation keeps the outside-transaction handles and can read through them", async () => {
    await stack.http.writeOk(command("reserve-outside"), { title: "ok" }, admin);

    expect(reservationOutsideHandles).toEqual([true]);
    expect(reservationOutsideReads).toEqual([0]);
    expect(handlerCalls).toEqual(["reserve-outside"]);
  });

  test("a beforeTransaction write through ctx.db still throws and persists nothing", async () => {
    const error = await writeError("before-db-writes", { title: "x" });

    expect(error.httpStatus).toBe(500);
    expect(error.message).toContain("without an open transaction");
    expect(handlerCalls).toEqual([]);
    expect(await noteTitles()).toEqual([]);
  });
});
