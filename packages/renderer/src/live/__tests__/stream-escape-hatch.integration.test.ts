// A stream handler needs its own escapeHatch to act as someone else or to read raw, same contract
// as write and query handlers.

import { expect, test } from "bun:test";
import { executeRawQuery } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type EscapeHatchUseEvent,
  type HandlerContext,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { liveSession } from "./live-stage.ts";

const { user } = TestUsers;
const { tenantId } = user;
const colleague = createTestUser({ id: 60, tenantId, roles: ["User"] });
const adminColleague = createTestUser({ id: 61, tenantId, roles: ["Admin"] });
const UNSAFE_RAW_REASON = "test: stream declares unsafeRaw";
const audited: EscapeHatchUseEvent[] = [];

const probeFeature = defineFeature("stream-probe", (r) => {
  r.queryHandler({
    name: "whoami",
    schema: z.object({}),
    handler: async (query) => ({ roles: query.user.roles, tenantId: query.user.tenantId }),
    access: { roles: ["system", "User"] },
  });
  r.queryHandler({
    name: "admin-only",
    schema: z.object({}),
    handler: async () => ({ ok: true }),
    access: { roles: ["Admin"] },
  });

  const nothing = z.object({});
  const access = { roles: ["User"] };

  async function* askAsSystem(_query: unknown, ctx: HandlerContext) {
    yield await ctx.dispatch.queryAs(createSystemUser(tenantId), "stream-probe:query:whoami", {});
  }
  r.streamHandler({ name: "as-system", schema: nothing, handler: askAsSystem, access });
  r.streamHandler({
    name: "as-system-hatched",
    schema: nothing,
    handler: askAsSystem,
    access,
    escapeHatch: {
      reason: "test: stream needs SYSTEM to look itself up",
      grants: ["systemIdentity"],
    },
  });

  async function* readRaw(_query: unknown, ctx: HandlerContext) {
    yield await executeRawQuery<{ one: number }>(ctx.db.unsafeRawAllTenants(), "SELECT 1 AS one");
  }
  r.streamHandler({ name: "raw", schema: nothing, handler: readRaw, access });
  r.streamHandler({
    name: "raw-hatched",
    schema: nothing,
    handler: readRaw,
    access,
    escapeHatch: { reason: UNSAFE_RAW_REASON, grants: ["unsafeRaw"] },
  });

  const asked = z.object({ asAdmin: z.boolean() });
  async function* askAsColleague(query: { payload: z.infer<typeof asked> }, ctx: HandlerContext) {
    const asker = query.payload.asAdmin ? adminColleague : colleague;
    yield await ctx.dispatch.queryAs(asker, "stream-probe:query:admin-only", {});
  }
  r.streamHandler({ name: "as-colleague", schema: asked, handler: askAsColleague, access });
  r.streamHandler({
    name: "as-colleague-hatched",
    schema: asked,
    handler: askAsColleague,
    access,
    escapeHatch: {
      reason: "test: stream reads admin-only data as a named colleague",
      grants: ["systemIdentity"],
    },
  });
});

const stack = setupTestStackForSuite(() => ({
  features: [probeFeature],
  extraContext: {
    _escapeHatchAuditSink: async (event: EscapeHatchUseEvent) => {
      audited.push(event);
    },
  },
}));

const chunksOf = (handler: string, payload = {}) =>
  Array.fromAsync(liveSession(stack, user).stream(`stream-probe:stream:${handler}`, payload));

const denied = { code: "access_denied" };
const switchDenied = { code: "access_denied", details: { reason: "identity_switch_denied" } };

test.each([
  ["as-system", {}, denied],
  ["raw", {}, denied],
  ["as-colleague", { asAdmin: true }, switchDenied],
])("%s without an escapeHatch is denied", async (handler, payload, error) => {
  await expect(chunksOf(handler, payload)).rejects.toMatchObject(error);
});

test("with an escapeHatch a stream asks as the system user", async () => {
  expect(await chunksOf("as-system-hatched")).toEqual([{ roles: ["system"], tenantId }]);
});

test("with an escapeHatch a stream reads raw and reports it once with the declared reason", async () => {
  audited.length = 0;
  expect(await chunksOf("raw-hatched")).toEqual([[{ one: 1 }]]);
  const rawReads = audited.filter(({ kind }) => kind === "unsafe-raw");
  expect(rawReads.map(({ handler, reason }) => ({ handler, reason }))).toEqual([
    { handler: "stream-probe:stream:raw-hatched", reason: UNSAFE_RAW_REASON },
  ]);
});

test("with an escapeHatch the asked query still checks the role of the colleague", async () => {
  await expect(chunksOf("as-colleague-hatched", { asAdmin: false })).rejects.toMatchObject(denied);
  expect(await chunksOf("as-colleague-hatched", { asAdmin: true })).toEqual([{ ok: true }]);
});
