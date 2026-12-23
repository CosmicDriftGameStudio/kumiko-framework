import { describe, expect, test } from "bun:test";
import type { HandlerContext } from "@cosmicdrift/kumiko-types/handlers";
import type { TenantId } from "@cosmicdrift/kumiko-types/identifiers";
import type { CrossTenantReads } from "@cosmicdrift/kumiko-types/tenant-db-types";
import * as z from "zod";
import { runAsAgentToolCallEntry } from "../../api/request-context.ts";
import { createSystemDbView, type TenantDb } from "../../db/index.ts";
import { AccessDeniedError, InternalError } from "../../errors/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import {
  definePagedQueryHandler,
  defineQueryHandler,
  defineWriteHandler,
  isPagedQueryHandler,
} from "../define-handler.ts";
import { stepsPipeline } from "../pipeline.ts";
import { buildMinimalCtx } from "./_pipeline-test-utils.ts";

const notRead = async (): Promise<never> => {
  throw new Error("these tests never read through the fake crossTenantReads");
};
const fakeReads: CrossTenantReads = {
  selectMany: notRead,
  fetchOne: notRead,
  count: notRead,
  aggregate: notRead,
};

// Only .tenantId is read by createSystemDbView.
const fakeTenantDb = (): TenantDb =>
  ({ tenantId: "tenant-a" as TenantId, mode: "system" }) as unknown as TenantDb;

// The member check reads ctx.user, so every ctx carries one (buildMinimalCtx is empty).
const ctxWith = (
  fields: Partial<Pick<HandlerContext, "crossTenantReads" | "systemDb" | "user">>,
): HandlerContext => ({ ...buildMinimalCtx(), user: TestUsers.admin, ...fields });

const schema = z.object({});
const access = { roles: ["SystemAdmin"] };
const grant = { reason: "probe", grants: ["crossTenantReads"] } as const;
const writeEvent = { type: "probe:write", payload: {}, user: TestUsers.admin };
const queryEvent = { type: "probe:query", payload: {}, user: TestUsers.admin };
const ok = async () => ({ isSuccess: true as const, data: {} });

function recordingCtx<T>(result: T) {
  const recorded: { ctx?: unknown } = {};
  const handler = async (_event: unknown, ctx: unknown) => {
    recorded.ctx = ctx;
    return result;
  };
  return { recorded, handler };
}

describe("defineWriteHandler crossTenantReads grant", () => {
  const writeDef = (name: string, rest = {}) =>
    defineWriteHandler({ name, schema, access, escapeHatch: grant, handler: ok, ...rest });

  test("throws InternalError naming the handler when the field is missing", async () => {
    const def = writeDef("probe:reads-write");
    await expect(def.handler(writeEvent, ctxWith({}))).rejects.toThrow(InternalError);
    await expect(def.handler(writeEvent, ctxWith({}))).rejects.toThrow(/probe:reads-write/);
  });

  test("hands the same ctx to the author handler when the field is present", async () => {
    const { recorded, handler } = recordingCtx({ isSuccess: true as const, data: { ok: true } });
    const def = writeDef("probe:reads-write-ok", { handler });
    const ctx = ctxWith({ crossTenantReads: fakeReads });
    const result = await def.handler(writeEvent, ctx);
    expect(recorded.ctx).toBe(ctx);
    expect(result).toEqual({ isSuccess: true, data: { ok: true } });
  });

  test.each(["unsafeRaw", "systemIdentity"] as const)("a %s grant adds no wrapper", (hatch) => {
    const def = defineWriteHandler({
      name: "probe:reads-other-grant",
      schema,
      access,
      escapeHatch: { reason: "probe", grants: [hatch] },
      handler: ok,
    });
    expect(def.handler).toBe(ok);
  });

  test("with systemScope both fields are checked, systemDb first", async () => {
    const { recorded, handler } = recordingCtx({ isSuccess: true as const, data: {} });
    const def = writeDef("probe:reads-system-write", { systemScope: true, handler });
    const systemDb = createSystemDbView(fakeTenantDb());

    const withoutReads = ctxWith({ systemDb });
    await expect(def.handler(writeEvent, withoutReads)).rejects.toThrow(/crossTenantReads/);
    await expect(def.handler(writeEvent, withoutReads)).rejects.toThrow(/probe:reads-system-write/);
    await expect(def.handler(writeEvent, ctxWith({}))).rejects.toThrow(/systemScope/);

    const complete = ctxWith({ systemDb, crossTenantReads: fakeReads });
    await def.handler(writeEvent, complete);
    expect(recorded.ctx).toBe(complete);
  });

  test("perform form throws InternalError when the field is missing", async () => {
    const def = defineWriteHandler({
      name: "probe:reads-perform",
      schema,
      access,
      escapeHatch: grant,
      perform: stepsPipeline<Record<string, never>, { ok: true }>(({ r }) => [
        r.step.return({ isSuccess: true as const, data: { ok: true } }),
      ]),
    });
    await expect(def.handler(writeEvent, ctxWith({}))).rejects.toThrow(InternalError);
  });
});

describe("defineQueryHandler crossTenantReads grant", () => {
  const queryDef = (name: string, handler: (query: unknown, ctx: unknown) => Promise<object>) =>
    defineQueryHandler({ name, schema, access, escapeHatch: grant, handler });
  const def = queryDef("probe:reads-query", async () => ({}));

  test("inside an agent tool call a missing field is access_denied", async () => {
    const call = () => runAsAgentToolCallEntry(() => def.handler(queryEvent, ctxWith({})));
    await expect(call()).rejects.toMatchObject({ code: "access_denied" });
    await expect(call()).rejects.toThrow(/probe:reads-query/);
  });

  test("a member-resolution principal without the field is access_denied", async () => {
    const ctx = ctxWith({ user: { ...TestUsers.admin, origin: "member-resolution" } });
    await expect(def.handler(queryEvent, ctx)).rejects.toThrow(AccessDeniedError);
  });

  test("hands the same ctx to the author handler when the field is present", async () => {
    const { recorded, handler } = recordingCtx({});
    const ctx = ctxWith({ crossTenantReads: fakeReads });
    await queryDef("probe:reads-query-ok", handler).handler(queryEvent, ctx);
    expect(recorded.ctx).toBe(ctx);
  });
});

describe("definePagedQueryHandler crossTenantReads grant", () => {
  test("throws naming the handler and keeps the paged brand", async () => {
    const def = definePagedQueryHandler({
      name: "probe:reads-paged",
      schema,
      access,
      escapeHatch: grant,
      handler: async () => ({ rows: [], nextCursor: null }),
    });
    expect(isPagedQueryHandler(def)).toBe(true);
    await expect(def.handler(queryEvent, ctxWith({}))).rejects.toThrow(/probe:reads-paged/);
  });
});
