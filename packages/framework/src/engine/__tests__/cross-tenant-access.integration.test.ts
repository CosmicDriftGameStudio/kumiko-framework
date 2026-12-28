// Rows of another tenant are out of reach for generated handlers and pipeline read steps until
// the handler declares an escapeHatch; then the use is reported and the row stays its tenant's.

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import type { EscapeHatchUseEvent } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { entityOverHttp } from "../../__tests__/framework-stage.ts";
import { runAsAgentToolCallEntry } from "../../api/request-context.ts";
import {
  entityStore,
  labelTable,
  requiredText,
  seedRowPerTenant,
} from "../../db/__tests__/db-stage.ts";
import { selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import { eventsTable } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import {
  createEntity,
  defineEntityCreateHandler,
  defineEntityDeleteHandler,
  defineEntityListHandler,
  defineEntityRestoreHandler,
  defineEntityUpdateHandler,
  defineFeature,
  defineQueryHandler,
  defineWriteHandler,
  from,
  SYSTEM_TENANT_ID,
  stepsPipeline,
} from "../index.ts";

const { admin, otherTenant, systemAdmin } = TestUsers;

// The rule of SystemAdmin is tenant-scoped: the escapeHatch has to satisfy it for a foreign row.
const thingEntity = createEntity({
  name: "thing",
  softDelete: true,
  fields: { label: requiredText },
  access: { write: { Admin: "all", SystemAdmin: from("user:tenantId", "tenantId") } },
});
const globalThingEntity = createEntity({
  name: "globalthing",
  tenancy: "global",
  systemStream: true,
  fields: { label: requiredText },
  access: { write: { Admin: "all", SystemAdmin: "all" } },
});
const readItems = labelTable("store_step_items");

const reason = "operator works across tenants in this test";
const both = { access: { roles: ["Admin", "SystemAdmin"] } };
const operator = { access: { roles: ["SystemAdmin"] }, escapeHatch: { reason } };

const plainFeature = defineFeature("plain", (r) => {
  r.entity(thingEntity);
  r.entity(globalThingEntity);
  r.writeHandler(defineEntityCreateHandler("thing", thingEntity, both));
  r.writeHandler(defineEntityUpdateHandler("thing", thingEntity, both));
  r.writeHandler(defineEntityDeleteHandler("thing", thingEntity, both));
  r.writeHandler(defineEntityRestoreHandler("thing", thingEntity, both));
  r.queryHandler(defineEntityListHandler("thing", thingEntity, both));
  r.writeHandler(defineEntityCreateHandler("globalthing", globalThingEntity, both));
});

const operatorFeature = defineFeature("operator", (r) => {
  r.requires({ features: ["plain"] });
  r.writeHandler(defineEntityUpdateHandler("thing", thingEntity, operator));
  r.writeHandler(defineEntityDeleteHandler("thing", thingEntity, operator));
  r.writeHandler(defineEntityRestoreHandler("thing", thingEntity, operator));
  r.queryHandler(defineEntityListHandler("thing", thingEntity, operator));
  r.writeHandler(defineEntityUpdateHandler("globalthing", globalThingEntity, operator));
  // ctx.crossTenantReads is there without a guard because of the grant; the type says so.
  r.queryHandler(
    defineQueryHandler({
      name: "thing-count",
      schema: z.object({}),
      access: { roles: ["Admin"] },
      escapeHatch: { reason, grants: ["crossTenantReads"] },
      handler: async (_query, ctx) => ({
        count: await ctx.crossTenantReads.count(buildEntityTable(thingEntity)),
      }),
    }),
  );
});

/** Write handlers that answer with the labels a read step found. */
function readSteps(
  suffix: string,
  options: { readonly unsafeAllTenants?: { readonly reason: string } },
  grant: { readonly escapeHatch?: { reason: string; grants: readonly ["unsafeRaw"] } },
) {
  const listSchema = z.object({});
  const getSchema = z.object({ label: z.string() });
  const access = { roles: ["Admin"] };
  const list = defineWriteHandler({
    name: `list${suffix}`,
    schema: listSchema,
    access,
    ...grant,
    perform: stepsPipeline<z.infer<typeof listSchema>>(({ r }) => [
      r.step.read.findMany("items", { table: readItems, ...options }),
      r.step.return(({ steps }) => ({ isSuccess: true, data: steps["items"] })),
    ]),
  });
  const get = defineWriteHandler({
    name: `get${suffix}`,
    schema: getSchema,
    access,
    ...grant,
    perform: stepsPipeline<z.infer<typeof getSchema>>(({ event, r }) => [
      r.step.read.findOne("item", {
        table: readItems,
        where: () => ({ label: event.payload.label }),
        ...options,
      }),
      r.step.return(({ steps }) => ({ isSuccess: true, data: [steps["item"]] })),
    ]),
  });
  return { list, get };
}
const unsafeAllTenants = { reason };
const stepsFeature = defineFeature("steps", (r) => {
  r.requires.projection("store_step_items");
  for (const { list, get } of [
    readSteps("", {}, {}),
    readSteps("-undeclared", { unsafeAllTenants }, {}),
    readSteps("-escaped", { unsafeAllTenants }, { escapeHatch: { reason, grants: ["unsafeRaw"] } }),
  ]) {
    r.writeHandler(list);
    r.writeHandler(get);
  }
});

// Equal uses of one handler by one user are reported once a minute: only one test per handler
// can expect a report.
const reports: EscapeHatchUseEvent[] = [];
const stack = setupTestStackForSuite(() => ({
  features: [plainFeature, operatorFeature, stepsFeature],
  extraContext: {
    _escapeHatchAuditSink: async (event: EscapeHatchUseEvent) => {
      reports.push(event);
    },
  },
}));
emptyStackBeforeEachTest(stack);
beforeEach(() => {
  reports.length = 0;
});

const plainThings = entityOverHttp(stack, "plain", "thing");
const operatorThings = entityOverHttp(stack, "operator", "thing");
const storedThings = entityStore(stack, thingEntity);

const labelsOf = (rows: readonly Record<string, unknown>[]) =>
  rows.map((row) => row["label"]).sort();
const eventsOf = async (aggregateId: string) => {
  type Row = { type: string; tenantId: string; createdBy: string };
  const orderBy = { col: "id", direction: "asc" } as const;
  const events = await selectMany<Row>(stack.db, eventsTable, { aggregateId }, { orderBy });
  return events.map(({ type, tenantId, createdBy }) => [type, tenantId, createdBy]);
};

describe("a generated handler without escapeHatch", () => {
  test.each([
    ["Admin", admin],
    ["SystemAdmin", systemAdmin],
  ])("does not find a foreign row to change, delete or restore: %s", async (_role, user) => {
    const thing = await plainThings.create({ label: "foreign" }, otherTenant);
    const { id } = thing;
    const change = { ...thing, changes: { label: "changed" } };

    expect(await plainThings.outcome("update", change, user)).toBe("404 thing_not_found");
    expect(await plainThings.outcome("delete", { id }, user)).toBe("404 thing_not_found");
    const untouched = { id, label: "foreign", isDeleted: false };
    expect(await storedThings.rows()).toEqual([expect.objectContaining(untouched)]);

    // The same calls from the tenant of the row go through.
    expect(await plainThings.outcome("update", change, otherTenant)).toBe("200");
    expect(await plainThings.outcome("delete", { id }, otherTenant)).toBe("200");
    const deleted = { id, label: "changed", isDeleted: true };
    expect(await plainThings.outcome("restore", { id }, user)).toBe("404 thing_not_found");
    expect(await storedThings.rows()).toEqual([expect.objectContaining(deleted)]);
    expect(await plainThings.outcome("restore", { id }, otherTenant)).toBe("200");
    expect(await storedThings.rows()).toEqual([
      expect.objectContaining({ ...deleted, isDeleted: false }),
    ]);
  });

  test("lists only rows of the own tenant", async () => {
    await plainThings.create({ label: "own" });
    await plainThings.create({ label: "foreign" }, otherTenant);
    expect(labelsOf((await plainThings.list(systemAdmin)).rows)).toEqual(["own"]);
  });
});

describe("a generated handler with escapeHatch", () => {
  const report = (
    handler: string,
    target?: { readonly id: string; readonly tenantId: string },
  ) => ({
    handler,
    kind: "acknowledge-cross-tenant" as const,
    reason,
    tenantId: systemAdmin.tenantId,
    actor: systemAdmin.id,
    ...(target && { target }),
  });

  test("changes, deletes and restores a foreign row, which stays with its tenant", async () => {
    const { tenantId } = otherTenant;
    const thing = await plainThings.create({ label: "foreign" }, otherTenant);
    const { id } = thing;
    expect(await operatorThings.update(thing, { label: "touched" }, systemAdmin)).toMatchObject({
      label: "touched",
    });
    await operatorThings.delete(id, systemAdmin);
    expect(await storedThings.rows()).toEqual([expect.objectContaining({ isDeleted: true })]);
    await operatorThings.restore(id, systemAdmin);
    expect(await storedThings.rows()).toEqual([
      expect.objectContaining({ id, tenantId, label: "touched", isDeleted: false }),
    ]);
    expect(await eventsOf(id)).toEqual([
      ["thing.created", tenantId, otherTenant.id],
      ["thing.updated", tenantId, systemAdmin.id],
      ["thing.deleted", tenantId, systemAdmin.id],
      ["thing.restored", tenantId, systemAdmin.id],
    ]);
    const target = { id, tenantId };
    expect(reports).toEqual([
      report("operator:write:thing:update", target),
      report("operator:write:thing:delete", target),
      report("operator:write:thing:restore", target),
    ]);
  });

  test("lists rows of every tenant", async () => {
    await plainThings.create({ label: "own" });
    await plainThings.create({ label: "foreign" }, otherTenant);
    const { rows } = await operatorThings.list(systemAdmin);
    expect(labelsOf(rows)).toEqual(["foreign", "own"]);
    expect(reports).toEqual([report("operator:query:thing:list")]);
  });

  test("is refused to an agent acting for the same user", async () => {
    const call = () => stack.dispatcher.query("operator:query:thing:list", {}, systemAdmin);
    await expect(runAsAgentToolCallEntry(call)).rejects.toMatchObject({ code: "access_denied" });
    expect(await call()).toMatchObject({ rows: [] });
  });

  test("still refuses a role it does not name", async () => {
    const thing = await plainThings.create({ label: "foreign" }, otherTenant);
    const request = { ...thing, changes: { label: "nope" } };
    expect(await operatorThings.outcome("update", request, admin)).toBe("403 access_denied");
    expect(await storedThings.rows()).toEqual([expect.objectContaining({ label: "foreign" })]);
  });

  test("leaves the stream of a systemStream entity with the system tenant", async () => {
    const created = await entityOverHttp(stack, "plain", "globalthing").create({ label: "all" });
    const operatorGlobals = entityOverHttp(stack, "operator", "globalthing");
    await operatorGlobals.update(created, { label: "touched" }, systemAdmin);
    expect(await eventsOf(created.id)).toEqual([
      ["globalthing.created", SYSTEM_TENANT_ID, admin.id],
      ["globalthing.updated", SYSTEM_TENANT_ID, systemAdmin.id],
    ]);
  });
});

describe("ctx.crossTenantReads", () => {
  const count = "operator:query:thing-count";
  beforeEach(async () => {
    await plainThings.create({ label: "own" });
    await plainThings.create({ label: "foreign" }, otherTenant);
  });

  test("is refused to an agent before the handler runs", async () => {
    await expect(
      runAsAgentToolCallEntry(() => stack.dispatcher.query(count, {}, admin)),
    ).rejects.toMatchObject({ code: "access_denied" });
    expect(reports).toEqual([]);
  });

  test("counts the rows of every tenant and is reported once", async () => {
    expect(await stack.http.queryOk<unknown>(count, {}, admin)).toEqual({ count: 2 });
    expect(reports).toEqual([
      expect.objectContaining({ handler: count, kind: "cross-tenant-read" }),
    ]);
  });
});

describe("the read steps of a pipeline", () => {
  beforeAll(async () => {
    await unsafePushTables(stack.db, { readItems });
    await seedRowPerTenant(stack.db, readItems);
  });
  type Found = readonly ({ readonly label: string } | null)[];
  const found = async (handler: string, payload = {}) => {
    const rows = await stack.http.writeOk<Found>(`steps:write:${handler}`, payload, admin);
    return rows.map((row) => row?.label ?? null).sort();
  };

  test("find rows of the own tenant and of the system", async () => {
    expect(await found("list")).toEqual(["own", "system"]);
    expect(await found("get", { label: "own" })).toEqual(["own"]);
    expect(await found("get", { label: "foreign" })).toEqual([null]);
    expect(reports).toEqual([]);
  });

  test.each([
    ["list-undeclared", {}],
    ["get-undeclared", { label: "foreign" }],
  ])("%s: unsafeAllTenants alone is refused and not reported", async (handler, payload) => {
    const error = await stack.http.writeErr(`steps:write:${handler}`, payload, admin);
    expect(error).toMatchObject({ httpStatus: 403, code: "access_denied" });
    expect(reports).toEqual([]);
  });

  test.each([
    ["list-escaped", {}, ["foreign", "own", "system"]],
    ["get-escaped", { label: "foreign" }, ["foreign"]],
  ])("%s: with an escapeHatch it reads every tenant", async (handler, payload, labels) => {
    expect(await found(handler, payload)).toEqual(labels);
    expect(reports).toEqual([
      {
        handler: `steps:write:${handler}`,
        kind: "unsafe-raw",
        reason,
        tenantId: admin.tenantId,
        actor: admin.id,
      },
    ]);
  });
});
