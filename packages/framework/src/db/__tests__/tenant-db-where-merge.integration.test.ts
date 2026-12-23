// Over HTTP: whatever tenantId a caller puts into a condition or a new TenantDb, a handler stays
// in the tenant of its user.

import { describe, expect, test } from "bun:test";
import {
  setupTestStackForSuite,
  updateRows,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import {
  createEntity,
  defineEntityCreateHandler,
  defineFeature,
  parseTenantId,
} from "../../engine/index.ts";
import { createTenantDb, scopeTenantDbToTenant, transaction } from "../index.ts";
import { runInSavepoint, selectMany } from "../query.ts";
import { buildEntityTable } from "../table-builder.ts";
import { requiredText } from "./db-stage.ts";

const noteEntity = createEntity({
  name: "note",
  table: "where_merge_notes",
  fields: { title: requiredText },
});
const noteTable = buildEntityTable(noteEntity);

const tenantId = z.string().transform((raw) => parseTenantId(raw) ?? z.NEVER);
const schema = z.object({ tenantId });
const access = { roles: ["User"] };
const unsafeRawHatch = (reason: string) => ({ grants: ["unsafeRaw"] as const, reason });

const callerTenant = defineFeature("caller-tenant", (r) => {
  r.entity(noteEntity);
  r.writeHandler(defineEntityCreateHandler("note", noteEntity, { access }));
  r.queryHandler({
    name: "titles",
    schema,
    access,
    handler: async ({ payload }, ctx) => {
      const rows = await selectMany(ctx.db, noteTable, { tenantId: payload.tenantId });
      return rows.map((row) => row["title"]);
    },
  });
  r.writeHandler({
    name: "retitle",
    schema,
    access,
    handler: async ({ payload }, ctx) => {
      const count = await updateRows(
        ctx.db,
        noteTable,
        { title: "retitled" },
        { tenantId: payload.tenantId },
        { projectionOnly: "primitive test of the TenantDb where-merge below the executor" },
      );
      return { isSuccess: true as const, data: { count } };
    },
  });

  r.queryHandler({
    name: "scope",
    schema,
    access,
    handler: async ({ payload }, ctx) => {
      scopeTenantDbToTenant(ctx.db, payload.tenantId);
      return { ok: true };
    },
  });
  r.queryHandler({
    name: "raw",
    schema,
    access,
    escapeHatch: unsafeRawHatch("test: public createTenantDb refuses an unsafeRaw runner"),
    handler: async ({ payload }, ctx) => {
      createTenantDb({ db: ctx.db.unsafeRawAllTenants(), tenantId: payload.tenantId });
      return { ok: true };
    },
  });
  r.queryHandler({
    name: "raw-transaction",
    schema,
    access,
    escapeHatch: unsafeRawHatch(
      "test: a transaction opened on an unsafeRaw runner stays unsafeRaw",
    ),
    handler: async ({ payload }, ctx) => {
      await transaction(ctx.db.unsafeRawAllTenants(), async (tx) => {
        createTenantDb({ db: tx, tenantId: payload.tenantId });
      });
      return { ok: true };
    },
  });
  r.writeHandler({
    name: "raw-savepoint",
    schema,
    access,
    escapeHatch: unsafeRawHatch("test: a savepoint opened on an unsafeRaw runner stays unsafeRaw"),
    handler: async ({ payload }, ctx) => {
      await runInSavepoint(ctx.db.unsafeRawAllTenants(), async (savepoint) => {
        createTenantDb({ db: savepoint, tenantId: payload.tenantId });
      });
      return { isSuccess: true as const, data: { ok: true } };
    },
  });
});

const callerTenantSystem = defineFeature("caller-tenant-system", (r) => {
  r.systemScope();
  r.queryHandler({
    name: "raw",
    schema,
    access,
    handler: async ({ payload }, ctx) => {
      if (!ctx.systemDb) throw new Error("systemScope handler without ctx.systemDb");
      createTenantDb({
        db: ctx.systemDb.unsafeRaw(
          "test: public createTenantDb refuses a systemDb unsafeRaw runner",
        ),
        tenantId: payload.tenantId,
      });
      return { ok: true };
    },
  });
});

const stack = setupTestStackForSuite(() => ({
  features: [callerTenant, callerTenantSystem],
  systemHooks: [],
}));

describe("a condition on another tenant", () => {
  async function twoUsersWithANote() {
    const [own, foreign] = [userOfNewTenant(["User"]), userOfNewTenant(["User"])];
    await stack.http.writeOk("caller-tenant:write:note:create", { title: "own-note" }, own);
    await stack.http.writeOk("caller-tenant:write:note:create", { title: "foreign-note" }, foreign);
    return { own, foreign };
  }

  test("reads the own rows and none of the other tenant", async () => {
    const { own, foreign } = await twoUsersWithANote();

    for (const { tenantId } of [own, foreign]) {
      expect(await stack.http.queryOk("caller-tenant:query:titles", { tenantId }, own)).toEqual([
        "own-note",
      ]);
    }
  });

  test("updates the own rows and none of the other tenant", async () => {
    const { own, foreign } = await twoUsersWithANote();
    const { tenantId } = foreign;

    await stack.http.writeOk("caller-tenant:write:retitle", { tenantId }, own);

    expect(await stack.http.queryOk("caller-tenant:query:titles", { tenantId }, foreign)).toEqual([
      "foreign-note",
    ]);
    expect(await stack.http.queryOk("caller-tenant:query:titles", { tenantId }, own)).toEqual([
      "retitled",
    ]);
  });
});

describe("a TenantDb for another tenant", () => {
  const user = userOfNewTenant(["User"]);
  const foreign = { tenantId: userOfNewTenant(["User"]).tenantId };

  test.each([
    ["scopeTenantDbToTenant", "caller-tenant:query:scope"],
    ["createTenantDb on an unsafeRaw runner", "caller-tenant:query:raw"],
    ["createTenantDb on a transaction of that runner", "caller-tenant:query:raw-transaction"],
    ["createTenantDb on ctx.systemDb.unsafeRaw()", "caller-tenant-system:query:raw"],
  ])("%s refuses it", async (_name, query) => {
    expect(await stack.http.queryErr(query, foreign, user)).toMatchObject({ httpStatus: 403 });
  });

  test("createTenantDb on a savepoint of an unsafeRaw runner refuses it", async () => {
    const error = await stack.http.writeErr("caller-tenant:write:raw-savepoint", foreign, user);
    expect(error).toMatchObject({ httpStatus: 403 });
  });

  test("scopeTenantDbToTenant takes the tenant the handle already has", async () => {
    const own = { tenantId: user.tenantId };
    expect(await stack.http.queryOk("caller-tenant:query:scope", own, user)).toEqual({ ok: true });
  });
});
