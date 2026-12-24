// Who a job acts as. `hasAccess` has no system bypass: a job's own system user reaches a
// role-gated handler only through `runAs` roles, or as somebody else through a granted
// ctx.dispatch.writeAs/queryAs.

import { beforeEach, describe, expect, test } from "bun:test";
import { runJob, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { ROLES } from "../../auth/roles.ts";
import { selectMany } from "../../db/query.ts";
import {
  createSystemUser,
  defineFeature,
  type EscapeHatchUseEvent,
  type JobContext,
  type JobHandlerFn,
  SYSTEM_USER_ID,
} from "../../engine/index.ts";
import { eventsTable } from "../../event-store/index.ts";
import { flushEscapeHatchAudits } from "../../observability/escape-hatch-report.ts";
import { jobRunnerStage, manual } from "./job-runner-stage.ts";

const ADMIN_USER_ID = "11111111-1111-4111-8111-111111111111";
const INITIATOR_ID = "22222222-2222-4222-8222-222222222222";
const noteSchema = z.object({ noteId: z.string() });

const seen: unknown[] = [];
const audits: EscapeHatchUseEvent[] = [];
beforeEach(() => {
  seen.length = 0;
});

type Attempt = (ctx: JobContext, payload: Record<string, unknown>) => Promise<unknown>;

const recording =
  (attempt: Attempt): JobHandlerFn =>
  async (payload, ctx) => {
    seen.push(await attempt(ctx, payload));
  };

const readAsSystem = recording((ctx) =>
  ctx.dispatch.queryAs(createSystemUser(ctx.systemUser.tenantId), "identity:query:system-only", {}),
);
const readAsSelf = recording((ctx) => ctx.dispatch.query("identity:query:admin-only", {}));
const noteAsActor = recording((ctx, payload) => {
  const { tenantId } = ctx.systemUser;
  const actor = { id: ADMIN_USER_ID, tenantId, roles: [ROLES.TenantAdmin] };
  return ctx.dispatch.writeAs(actor, "identity:write:admin-note", payload);
});

const identityFeature = defineFeature("identity", (r) => {
  const noted = r.defineEvent("adminNoted", noteSchema, { piiFields: "none", version: 1 });

  r.writeHandler({
    name: "adminNote",
    schema: noteSchema,
    access: { roles: [ROLES.TenantAdmin] },
    handler: async ({ payload, user }, ctx) => {
      await ctx.events.unsafeAppend({
        aggregateId: payload.noteId,
        expectedVersion: 0,
        aggregateType: "identity-note",
        type: noted.name,
        payload,
      });
      return { isSuccess: true as const, data: { userId: user.id, roles: user.roles } };
    },
  });
  for (const [name, role] of [
    ["systemOnly", "system"],
    ["adminOnly", ROLES.TenantAdmin],
  ] as const) {
    r.queryHandler({
      name,
      schema: z.object({}),
      access: { roles: [role] },
      handler: async ({ user }) => user.roles,
    });
  }

  const noteAsSelf = recording((ctx, payload) =>
    ctx.dispatch.write("identity:write:admin-note", payload),
  );
  const runAs = { roles: [ROLES.TenantAdmin] };
  r.job({ name: "noteAsSelf", trigger: manual, handler: noteAsSelf });
  r.job({ name: "noteWithRunAs", trigger: manual, runAs, handler: noteAsSelf });
  r.job({ name: "readAsSelf", trigger: manual, handler: readAsSelf });
  r.job({ name: "readWithRunAs", trigger: manual, runAs, handler: readAsSelf });
  r.job({ name: "readAsSystem", trigger: manual, handler: readAsSystem });
  r.job({
    name: "readAsSystemGranted",
    trigger: manual,
    escapeHatch: { reason: "test job reads as the system identity", grants: ["systemIdentity"] },
    handler: readAsSystem,
  });
  r.job({ name: "noteAsActor", trigger: manual, handler: noteAsActor });
  r.job({
    name: "noteAsActorGranted",
    trigger: manual,
    escapeHatch: {
      reason: "test job acts as a tenant admin to reach a role-gated handler",
      grants: ["systemIdentity"],
    },
    handler: noteAsActor,
  });
});

const systemScopeFeature = defineFeature("identityScope", (r) => {
  r.systemScope();
  r.job({ name: "readAsSystem", trigger: manual, handler: readAsSystem });
});

const stage = jobRunnerStage();
const stack = setupTestStackForSuite(() => ({
  features: [identityFeature, systemScopeFeature],
  jobs: { consumerLane: "worker" },
  extraContext: {
    _escapeHatchAuditSink: async (event: EscapeHatchUseEvent) => {
      audits.push(event);
    },
  },
}));

const eventsOf = async (noteId: string) => {
  const rows = await selectMany<{ type: string; createdBy: string }>(stack.db, eventsTable, {
    aggregateId: noteId,
  });
  return rows.map(({ type, createdBy }) => [type, createdBy]);
};

describe("as its own system user", () => {
  test("a role-gated write is denied and writes nothing", async () => {
    const noteId = crypto.randomUUID();
    await runJob(stack, "identity:job:note-as-self", { noteId });
    expect(seen).toMatchObject([{ isSuccess: false, error: { code: "access_denied" } }]);
    expect(await eventsOf(noteId)).toEqual([]);
  });

  test("a role-gated query fails the job", async () => {
    const run = runJob(stack, "identity:job:read-as-self");
    await expect(run).rejects.toThrow("access denied for identity:query:admin-only");
    expect(seen).toStrictEqual([]);
  });

  test("runAs adds its roles for a query", async () => {
    await runJob(stack, "identity:job:read-with-run-as");
    expect(seen).toEqual([["system", ROLES.TenantAdmin]]);
  });

  test("runAs adds its roles for a write, the author stays the system user", async () => {
    const noteId = crypto.randomUUID();
    await runJob(stack, "identity:job:note-with-run-as", { noteId });
    const data = { userId: SYSTEM_USER_ID, roles: ["system", ROLES.TenantAdmin] };
    expect(seen).toMatchObject([{ isSuccess: true, data }]);
    expect(await eventsOf(noteId)).toEqual([["identity:event:admin-noted", SYSTEM_USER_ID]]);
  });
});

describe("ctx.dispatch.writeAs", () => {
  test("without a grant is refused and writes nothing", async () => {
    const noteId = crypto.randomUUID();
    const run = runJob(stack, "identity:job:note-as-actor", { noteId });
    await expect(run).rejects.toThrow("may only switch identity to its own caller");
    expect(seen).toStrictEqual([]);
    expect(await eventsOf(noteId)).toEqual([]);
  });

  test("with a grant writes as the actor and audits who initiated the switch", async () => {
    const noteId = crypto.randomUUID();
    const job = "identity:job:note-as-actor-granted";
    await stack.jobRunner?.dispatch(job, { noteId }, { triggeredById: INITIATOR_ID });
    await stack.drainJobs();
    expect(seen).toMatchObject([{ isSuccess: true, data: { userId: ADMIN_USER_ID } }]);
    expect(await eventsOf(noteId)).toEqual([["identity:event:admin-noted", ADMIN_USER_ID]]);
    await flushEscapeHatchAudits();
    const switches = audits.filter(
      ({ kind, handler }) => kind === "identity-switch" && handler === job,
    );
    expect(switches.map(({ caller, target }) => [caller, target?.id])).toEqual([
      [INITIATOR_ID, ADMIN_USER_ID],
    ]);
  });

  test("before attachDispatcher() names the missing call and writes nothing", async () => {
    const noteId = crypto.randomUUID();
    const run = await stage.startRunner(identityFeature, { context: { db: stack.db } });
    await run.dispatch("identity:job:note-as-actor-granted", { noteId });
    await run.drained();
    expect(run.errors()).toEqual([
      "JobContext.writeAs called before dispatcher attached — call attachDispatcher() first",
    ]);
    expect(await eventsOf(noteId)).toEqual([]);
  });
});

describe("ctx.dispatch.queryAs(createSystemUser(...))", () => {
  test("without a grant is refused", async () => {
    const run = runJob(stack, "identity:job:read-as-system");
    await expect(run).rejects.toThrow("may not switch identity to SYSTEM");
    expect(seen).toStrictEqual([]);
  });

  test.each([
    ["an escapeHatch systemIdentity grant", "identity:job:read-as-system-granted"],
    ["r.systemScope() on its feature", "identity-scope:job:read-as-system"],
  ])("succeeds with %s", async (_grant, job) => {
    await runJob(stack, job);
    expect(seen).toEqual([["system"]]);
  });
});
