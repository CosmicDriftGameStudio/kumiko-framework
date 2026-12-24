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
const crossTenantReads: CrossTenantReads = {
  selectMany: notRead,
  fetchOne: notRead,
  count: notRead,
  aggregate: notRead,
};
// Only .tenantId is read by createSystemDbView.
const fakeTenantDb = { tenantId: "tenant-a" as TenantId, mode: "system" } as unknown as TenantDb;
const systemDb = createSystemDbView(fakeTenantDb);

// The member check reads ctx.user, so every ctx carries one (buildMinimalCtx is empty).
const ctxWith = (
  fields: Partial<Pick<HandlerContext, "crossTenantReads" | "systemDb" | "user">>,
): HandlerContext => ({ ...buildMinimalCtx(), user: TestUsers.admin, ...fields });

const shape = { name: "probe:run", schema: z.object({}), access: { roles: ["SystemAdmin"] } };
const event = { type: "probe:run", payload: {}, user: TestUsers.admin };
const succeed = async () => ({ isSuccess: true as const, data: {} });
const readNothing = async () => ({});

const crossTenant = {
  escapeHatch: { reason: "probe", grants: ["crossTenantReads"] },
} as const;
const systemScope = { systemScope: true } as const;
type Marker = Partial<typeof crossTenant & typeof systemScope>;

/** Every way to define a handler; `seen` collects the ctx each author function receives. */
function handlersWith(marker: Marker) {
  const seen: unknown[] = [];
  const recordingWrite = async (_event: unknown, ctx: unknown) => {
    seen.push(ctx);
    return succeed();
  };
  const recordingQuery = async (_query: unknown, ctx: unknown) => {
    seen.push(ctx);
    return {};
  };
  const recordingPage = async (_query: unknown, ctx: unknown) => {
    seen.push(ctx);
    return { rows: [], nextCursor: null };
  };
  const perform = stepsPipeline<Record<string, never>, { ok: true }>(({ r }) => [
    r.step.return({ isSuccess: true as const, data: { ok: true } }),
  ]);
  const write = defineWriteHandler({ ...shape, ...marker, handler: recordingWrite });
  const performing = defineWriteHandler({ ...shape, ...marker, perform });
  const query = defineQueryHandler({ ...shape, ...marker, handler: recordingQuery });
  const paged = definePagedQueryHandler({ ...shape, ...marker, handler: recordingPage });
  return { seen, write, performing, query, paged };
}

describe.each<[string, Marker, Parameters<typeof ctxWith>[0]]>([
  ["crossTenantReads grant", crossTenant, { crossTenantReads }],
  ["systemScope marker", systemScope, { systemDb }],
])("%s", (_name, marker, provided) => {
  test.each(["write", "performing", "query", "paged"] as const)(
    "a %s handler without the ctx field throws InternalError and names the handler",
    async (kind) => {
      const { handler } = handlersWith(marker)[kind];
      const run = async () => handler(event, ctxWith({}));
      await expect(run()).rejects.toThrow(InternalError);
      await expect(run()).rejects.toThrow(/probe:run/);
    },
  );

  test("the author function receives the same ctx object when the field is present", async () => {
    const { seen, write, query, paged } = handlersWith(marker);
    const ctx = ctxWith(provided);
    expect(await write.handler(event, ctx)).toEqual({ isSuccess: true, data: {} });
    await query.handler(event, ctx);
    await paged.handler(event, ctx);
    expect(seen.map((given) => given === ctx)).toEqual([true, true, true]);
  });

  test("a paged query keeps its brand", () => {
    expect(isPagedQueryHandler(handlersWith(marker).paged)).toBe(true);
  });
});

test("the systemScope marker stays on the definition", () => {
  const { write, query } = handlersWith(systemScope);
  expect([write.systemScope, query.systemScope]).toStrictEqual([true, true]);
});

test("with systemScope and a crossTenantReads grant both fields are checked, systemDb first", async () => {
  const { seen, write } = handlersWith({ ...crossTenant, ...systemScope });
  await expect(write.handler(event, ctxWith({}))).rejects.toThrow(/systemScope/);
  const withoutReads = write.handler(event, ctxWith({ systemDb }));
  await expect(withoutReads).rejects.toThrow(
    /probe:run.*crossTenantReads|crossTenantReads.*probe:run/,
  );

  const complete = ctxWith({ systemDb, crossTenantReads });
  await write.handler(event, complete);
  expect(seen[0]).toBe(complete);
});

test("a missing field is access_denied in an agent tool call and for a member resolution", async () => {
  const { query } = handlersWith(crossTenant);
  const call = () => runAsAgentToolCallEntry(() => query.handler(event, ctxWith({})));
  await expect(call()).rejects.toMatchObject({ code: "access_denied" });
  await expect(call()).rejects.toThrow(/probe:run/);

  const member = ctxWith({ user: { ...TestUsers.admin, origin: "member-resolution" } });
  await expect(query.handler(event, member)).rejects.toThrow(AccessDeniedError);
});

test("without a marker the author function is used as is", () => {
  const write = defineWriteHandler({ ...shape, handler: succeed });
  const query = defineQueryHandler({ ...shape, handler: readNothing });
  expect(write.handler).toBe(succeed);
  expect(query.handler).toBe(readNothing);
  expect("systemScope" in write || "systemScope" in query).toBe(false);
});

test.each(["unsafeRaw", "systemIdentity"] as const)("a %s grant adds no wrapper", (hatch) => {
  const escapeHatch = { reason: "probe", grants: [hatch] } as const;
  expect(defineWriteHandler({ ...shape, escapeHatch, handler: succeed }).handler).toBe(succeed);
});

test("excludedFields reach the definition only when declared", () => {
  const excludedFields = ["internalNote"];
  const declared = defineWriteHandler({ ...shape, handler: succeed, excludedFields });
  expect(declared.excludedFields).toEqual(["internalNote"]);
  const plain = defineWriteHandler({ ...shape, handler: succeed });
  expect(plain.excludedFields).toBeUndefined();
});
