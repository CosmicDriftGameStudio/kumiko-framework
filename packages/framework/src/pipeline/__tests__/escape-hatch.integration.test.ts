// A declared escapeHatch opens exactly one way around the tenant rules and every use of it is
// reported with handler, reason, tenant and actor; the same call without one is denied.
import { beforeEach, describe, expect, test } from "bun:test";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import type { EscapeHatchUseEvent } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import type { DbRunner } from "../../db/connection.ts";
import { defineUnmanagedTable } from "../../db/entity-table-meta.ts";
import { executeRawQuery } from "../../db/queries/raw-sql.ts";
import { createTenantDb } from "../../db/tenant-db.ts";
import {
  createSystemUser,
  defineFeature,
  type HandlerContext,
  type SessionUser,
} from "../../engine/index.ts";
import type { Logger } from "../../logging/types.ts";
import { ESCAPE_HATCH_USED_SIGNAL } from "../../observability/escape-hatch-report.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { pipelineStage, widgetExecutor } from "./pipeline-stage.ts";

const REASON = "escape hatch test uses a way around the tenant rules";
const access = { roles: ["User"] };
const schema = z.object({});

const id = {
  name: "id",
  pgType: "uuid",
  notNull: true,
  primaryKey: true,
  defaultSql: "gen_random_uuid()",
} as const;
const note = { name: "note", pgType: "text", notNull: true } as const;
const tenantId = { name: "tenant_id", pgType: "uuid", notNull: true } as const;
const globalTable = defineUnmanagedTable({
  tableName: "store_hatch_global_items",
  tenancy: "global",
  columns: [id, note],
});
const hookTable = defineUnmanagedTable({
  tableName: "store_hatch_hook_items",
  columns: [id, tenantId, note],
});

type SystemDb = NonNullable<HandlerContext["systemDb"]>;
type HookBody = (systemDb: SystemDb) => Promise<unknown>;
let inHook: { declared?: HookBody; undeclared?: HookBody } = {};

const readRaw = ({ db }: HandlerContext) =>
  executeRawQuery<{ one: number }>(db.unsafeRawAllTenants(), "SELECT 1 AS one");
const whoamiAs = ({ dispatch }: HandlerContext, user: SessionUser) =>
  dispatch.queryAs(user, "hatch:query:whoami", {});
const uses = {
  "unsafe-raw": { grants: ["unsafeRaw"], use: readRaw },
  "global-write": {
    grants: ["globalWrites"],
    use: ({ db }: HandlerContext) => db.global(globalTable).insertOne({ note: "hi" }),
  },
  "identity-switch": {
    grants: ["systemIdentity"],
    use: (ctx: HandlerContext, user: SessionUser) => whoamiAs(ctx, createSystemUser(user.tenantId)),
  },
  "self-switch": { grants: ["systemIdentity"], use: whoamiAs },
} as const;

const hatchFeature = defineFeature("hatch", (r) => {
  r.storeTable(globalTable, { reason: "test: cross-tenant store table for db.global()" });
  r.storeTable(hookTable, { reason: "test: cross-tenant row written from a hook" });
  r.queryHandler({
    name: "whoami",
    schema,
    access: { roles: ["system", "User"] },
    handler: async ({ user }) => user.id,
  });
  for (const [kind, { grants, use }] of Object.entries(uses)) {
    const handler = async ({ user }: { user: SessionUser }, ctx: HandlerContext) => ({
      isSuccess: true as const,
      data: await use(ctx, user),
    });
    const escapeHatch = { reason: REASON, grants };
    r.writeHandler({ name: `${kind}-declared`, schema, access, escapeHatch, handler });
    r.writeHandler({ name: `${kind}-undeclared`, schema, access, handler });
  }
  r.queryHandler({
    name: "unsafe-raw-declared",
    schema,
    access,
    escapeHatch: { reason: REASON, grants: ["unsafeRaw"] },
    handler: (_query, ctx) => readRaw(ctx),
  });
  r.queryHandler({
    name: "unsafe-raw-undeclared",
    schema,
    access,
    handler: (_query, ctx) => readRaw(ctx),
  });
  r.hook({
    type: "postSave",
    target: { allOf: "widget" },
    escapeHatch: { reason: REASON, grants: ["unsafeRaw"] },
    handler: async (_saved, { systemDb }) => {
      if (systemDb) await inHook.declared?.(systemDb);
    },
  });
  r.hook({
    type: "postSave",
    target: { allOf: "widget" },
    phase: "inTransaction",
    handler: async (_saved, { systemDb }) => {
      if (systemDb) await inHook.undeclared?.(systemDb);
    },
  });
});

const reported: EscapeHatchUseEvent[] = [];
const stage = pipelineStage({
  features: [hatchFeature],
  extraContext: {
    _escapeHatchAuditSink: async (event: EscapeHatchUseEvent) => {
      reported.push(event);
    },
  },
});
const { stack } = stage;

// Equal reports are merged for a minute, so every test acts in a tenant of its own.
let user: SessionUser;
beforeEach(() => {
  reported.length = 0;
  inHook = {};
  user = userOfNewTenant(["User"]);
});
const reportFrom = (
  handler: string,
  kind: EscapeHatchUseEvent["kind"],
  target?: EscapeHatchUseEvent["target"],
): EscapeHatchUseEvent => ({
  handler,
  kind,
  reason: REASON,
  tenantId: user.tenantId,
  actor: user.id,
  ...(target && { target }),
});

test.each<["unsafe-raw" | "global-write" | "identity-switch", () => EscapeHatchUseEvent["target"]]>(
  [
    ["unsafe-raw", () => undefined],
    ["global-write", () => ({ id: "store_hatch_global_items", tenantId: user.tenantId })],
    [
      "identity-switch",
      () => ({ id: createSystemUser(user.tenantId).id, tenantId: user.tenantId }),
    ],
  ],
)("%s needs a declaration and is reported once a minute", async (kind, target) => {
  const refused = await stack.http.writeErr(`hatch:write:${kind}-undeclared`, {}, user);
  expect(refused.code).toBe("access_denied");
  expect(reported).toEqual([]);
  expect(await stage.rows(globalTable)).toEqual([]);

  const declared = `hatch:write:${kind}-declared`;
  await stack.http.writeOk(declared, {}, user);
  await stack.http.writeOk(declared, {}, user);
  expect(reported).toEqual([reportFrom(declared, kind, target())]);
});

test("a declared use does what it says", async () => {
  const run = (kind: string) =>
    stack.http.writeOk<unknown>(`hatch:write:${kind}-declared`, {}, user);
  expect(await run("unsafe-raw")).toEqual([{ one: 1 }]);
  expect(await run("global-write")).toMatchObject({ id: expect.any(String), note: "hi" });
  expect(await run("identity-switch")).toBe(createSystemUser(user.tenantId).id);
});

test("acting as oneself is no identity switch", async () => {
  expect(await stack.http.writeOk<unknown>("hatch:write:self-switch-declared", {}, user)).toBe(
    user.id,
  );
  expect(reported).toEqual([]);
});

test("a query handler's unsafeRaw needs a declaration as well", async () => {
  const refused = await stack.http.queryErr("hatch:query:unsafe-raw-undeclared", {}, user);
  expect(refused.code).toBe("access_denied");
  const rows = await stack.http.queryOk<unknown>("hatch:query:unsafe-raw-declared", {}, user);
  expect(rows).toEqual([{ one: 1 }]);
});

test("systemDb.acknowledgeCrossTenant is reported", async () => {
  await stage.system.inQuery(
    async ({ systemDb }) => systemDb?.acknowledgeCrossTenant(REASON).tenantId,
    user,
  );
  expect(reported).toEqual([reportFrom("stage-system:query:run", "acknowledge-cross-tenant")]);
});

describe("a postSave hook in a system-scoped handler", () => {
  const foreignTenantId = testTenantId(2);
  const foreignRow = [{ tenantId: foreignTenantId, note: "from-hook" }];
  const insertRaw = (db: DbRunner) =>
    createTenantDb({
      db,
      tenantId: foreignTenantId,
      mode: "system",
      reason: "test builds the system-mode source of a hook's system db",
    }).insertOne(hookTable, { note: "from-hook" });
  const saveInSystemHandler = () =>
    stage.system.attempt(async ({ systemDb }, { tenantId: ownTenantId, ...rest }) => {
      if (!systemDb) throw new Error("expected ctx.systemDb on a systemScope() handler");
      const db = systemDb.assertTenantMatch(ownTenantId);
      return widgetExecutor.create({ name: "saved" }, { tenantId: ownTenantId, ...rest }, db);
    }, user);

  const rawWays: [string, (systemDb: SystemDb) => DbRunner][] = [
    ["unsafeRaw", (systemDb) => systemDb.unsafeRaw(REASON)],
    [
      "acknowledgeCrossTenant().unsafeRawAllTenants",
      (systemDb) => systemDb.acknowledgeCrossTenant(REASON).unsafeRawAllTenants(),
    ],
  ];
  test.each(rawWays)("may use systemDb.%s only by its own declaration", async (_way, rawOf) => {
    const body: HookBody = async (systemDb) => insertRaw(rawOf(systemDb));

    inHook = { undeclared: body };
    const refused = await saveInSystemHandler();
    expect((await refused.json()).error.code).toBe("access_denied");
    expect(await stage.rows(hookTable)).toEqual([]);
    expect(await stage.widgetNames()).toEqual([]);

    inHook = { declared: body };
    reported.length = 0;
    expect((await saveInSystemHandler()).status).toBe(200);
    expect(await stage.rows(hookTable)).toMatchObject(foreignRow);
    expect(reported.filter(({ kind }) => kind === "unsafe-raw")).toEqual([
      reportFrom("stage-system:write:run", "unsafe-raw"),
    ]);
  });

  test("writes typed rows of another tenant without a declaration", async () => {
    inHook = {
      undeclared: (systemDb) =>
        systemDb
          .acknowledgeCrossTenant(REASON)
          .insertOne(hookTable, { tenantId: foreignTenantId, note: "from-hook" }),
    };
    expect((await saveInSystemHandler()).status).toBe(200);
    expect(await stage.rows(hookTable)).toMatchObject(foreignRow);
  });
});

describe("without an audit sink", () => {
  const warnings: unknown[][] = [];
  const log: Logger = {
    info() {},
    debug() {},
    warn: (...args) => warnings.push(args),
    error() {},
    child: () => log,
  };
  const withoutSink = pipelineStage({ features: [hatchFeature], extraContext: { log } });

  test("a use is logged as a warning", async () => {
    await withoutSink.stack.http.writeOk("hatch:write:unsafe-raw-declared", {}, user);
    expect(warnings.filter(([message]) => message === ESCAPE_HATCH_USED_SIGNAL)).toEqual([
      [ESCAPE_HATCH_USED_SIGNAL, reportFrom("hatch:write:unsafe-raw-declared", "unsafe-raw")],
    ]);
  });
});
