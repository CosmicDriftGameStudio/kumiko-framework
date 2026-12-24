// ctx.crossTenantReads on handlers: only with a crossTenantReads or unsafeRaw grant, read-only
// over every tenant (incl. the events table), audited per report window, metered per call, and
// never inside an agent tool call, which may not leave its tenant in any other way either.
import { beforeEach, describe, expect, test } from "bun:test";
import { sharedWidgetTable, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import type { EscapeHatchUseEvent } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { runAsAgentToolCallEntry } from "../../api/request-context.ts";
import {
  createEntity,
  defineEntityCreateHandler,
  defineEntityDetailHandler,
  defineEntityListHandler,
  defineFeature,
  type HandlerContext,
  type SessionUser,
} from "../../engine/index.ts";
import { AccessDeniedError } from "../../errors/index.ts";
import { eventsTable } from "../../event-store/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { pipelineStage, plainText } from "./pipeline-stage.ts";

const GRANT_REASON = "cross-tenant overview probe reads widgets of every tenant";
const foreign = TestUsers.otherTenant;
const access = { roles: ["Admin"] };
const schema = z.object({});

function rawAccess({ db }: HandlerContext): string {
  try {
    db.unsafeRawAllTenants();
    return "open";
  } catch (error) {
    if (error instanceof AccessDeniedError) return error.code;
    throw error;
  }
}
async function readEverywhere(ctx: HandlerContext) {
  const raw = rawAccess(ctx);
  const own = await ctx.db.selectMany<{ name: string }>(sharedWidgetTable);
  const reads = ctx.crossTenantReads;
  if (!reads) return { raw, own: own.map(({ name }) => name), reads: null };
  const { tenantId } = foreign;
  const all = await reads.selectMany<{ name: string }>(sharedWidgetTable);
  const one = await reads.fetchOne<{ name: string }>(sharedWidgetTable, { tenantId });
  const count = await reads.count(sharedWidgetTable);
  const [counted] = await reads.aggregate(sharedWidgetTable, { measure: { fn: "count" } });
  const events = await reads.selectMany<{ tenantId: string }>(eventsTable, { tenantId });
  return {
    raw,
    own: own.map(({ name }) => name),
    reads: {
      all: all.map(({ name }) => name).toSorted(),
      foreign: one?.name,
      count,
      aggregate: counted?.value,
      foreignEventTenants: events.map((event) => event.tenantId),
    },
  };
}

const readsFeature = defineFeature("reads", (r) => {
  r.queryHandler({
    name: "granted",
    schema,
    access,
    escapeHatch: { reason: GRANT_REASON, grants: ["crossTenantReads"] },
    handler: (_query, ctx) => readEverywhere(ctx),
  });
  r.queryHandler({
    name: "implied",
    schema,
    access,
    escapeHatch: { reason: GRANT_REASON, grants: ["unsafeRaw"] },
    handler: (_query, ctx) => readEverywhere(ctx),
  });
  r.queryHandler({
    name: "delegating",
    schema,
    access,
    handler: (_query, ctx) => ctx.dispatch.query("reads:query:granted", {}),
  });
});

const fields = { label: plainText };
const catalogEntity = createEntity({
  name: "catalog",
  table: "reads_catalog",
  tenancy: "global",
  systemStream: true,
  fields,
});
const ledgerEntity = createEntity({ name: "ledger", table: "reads_ledger", fields });
const systemFeature = defineFeature("reads-system", (r) => {
  r.systemScope();
  r.entity(catalogEntity);
  r.entity(ledgerEntity);
  r.writeHandler(defineEntityCreateHandler("catalog", catalogEntity, { access }));
  r.queryHandler(defineEntityListHandler("catalog", catalogEntity, { access }));
  r.queryHandler(defineEntityListHandler("ledger", ledgerEntity, { access }));
  for (const name of ["ping", "catalog:usage-stats"]) {
    r.queryHandler({ name, schema, access, handler: async () => ({ ran: true }) });
  }
  r.queryHandler({
    ...defineEntityDetailHandler("catalog", catalogEntity, { access: { roles: ["SystemAdmin"] } }),
    escapeHatch: {
      reason: "test: convention-shaped query with an identity switch",
      grants: ["systemIdentity"],
    },
  });
});

const reported: EscapeHatchUseEvent[] = [];
const stage = pipelineStage({
  features: [readsFeature, systemFeature],
  extraContext: {
    _escapeHatchAuditSink: async (event: EscapeHatchUseEvent) => {
      reported.push(event);
    },
  },
});
const { stack } = stage;

// Equal reports are merged for a minute, so every test reads from a tenant of its own.
let own: SessionUser;
beforeEach(async () => {
  own = userOfNewTenant(["Admin", "SystemAdmin"]);
  await stage.appendWidget("own", own);
  await stage.appendWidget("foreign", foreign);
  reported.length = 0;
});
const reportedReads = () => reported.filter(({ kind }) => kind === "cross-tenant-read");
const meteredReads = () =>
  stage
    .metric("kumiko_escape_hatch_uses_total")
    .filter(({ labels }) => labels?.["kind"] === "cross-tenant-read");

test("a handler without an escapeHatch only sees its own rows", async () => {
  const seen = await stage.inQuery(readEverywhere, own);
  expect(seen).toEqual({ raw: "access_denied", own: ["own"], reads: null });
  expect(reported).toEqual([]);
});

test.each([
  ["granted", "granted", "access_denied"],
  ["implied", "implied", "open"],
  ["delegating", "granted", "access_denied"],
])(
  "%s reads every tenant, but nothing foreign in an agent tool call",
  async (name, handler, raw) => {
    const query = () => stack.dispatcher.query(`reads:query:${name}`, {}, own);

    const seenByAgent = await runAsAgentToolCallEntry(query);
    expect(seenByAgent).toEqual({ raw: "access_denied", own: ["own"], reads: null });
    expect(reported).toEqual([]);

    expect(await stack.http.queryOk<object>(`reads:query:${name}`, {}, own)).toEqual({
      raw,
      own: ["own"],
      reads: {
        all: ["foreign", "own"],
        foreign: "foreign",
        count: 2,
        aggregate: 2,
        foreignEventTenants: [foreign.tenantId],
      },
    });
    // Reads without a target merge into one report, while the meter counts every call.
    expect(reportedReads()).toMatchObject([
      {
        handler: `reads:query:${handler}`,
        reason: GRANT_REASON,
        tenantId: own.tenantId,
        actor: own.id,
      },
    ]);
    expect(meteredReads()).toHaveLength(5);
  },
);

describe("a system-scoped feature in an agent tool call", () => {
  const createShared = async (label: string) => {
    const created = await stack.dispatcher.write(
      "reads-system:write:catalog:create",
      { label },
      own,
    );
    if (!created.isSuccess) throw created.error;
    return created.data;
  };

  test("lists the shared rows of a global entity", async () => {
    await createShared("shared");
    const listed = await runAsAgentToolCallEntry(() =>
      stack.dispatcher.query("reads-system:query:catalog:list", {}, foreign),
    );
    expect(listed).toMatchObject({ rows: [{ label: "shared" }] });
  });

  const query = (name: string, payload = {}) =>
    stack.dispatcher.query(`reads-system:query:${name}`, payload, own);
  test.each<[string, () => Promise<unknown>]>([
    ["a query without an entity", () => query("ping")],
    ["a hand-written query on a global entity", () => query("catalog:usage-stats")],
    ["a convention query with an escapeHatch", () => query("catalog:detail", { id: generateId() })],
    ["a list of an entity that is not global", () => query("ledger:list")],
    ["a write on a global entity", () => createShared("by-agent")],
  ])("is denied %s, which others may call", async (_what, call) => {
    await expect(runAsAgentToolCallEntry(call)).rejects.toMatchObject({
      code: "access_denied",
      details: { reason: "agent.tool_not_allowed" },
    });
    await call();
  });
});
