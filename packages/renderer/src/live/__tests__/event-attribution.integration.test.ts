// append() stamps metadata.feature and metadata.handler from the ambient execution scope, below
// every envelope builder, so no writer can forget it.

import { describe, expect, test } from "bun:test";
import {
  buildEntityTable,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type HandlerContext,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { append, eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { appendRaw } from "@cosmicdrift/kumiko-framework/event-store/admin-api";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  runJob,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { UNATTRIBUTED_ORIGIN } from "@cosmicdrift/kumiko-types/event-store-types";
import * as z from "zod";
import { liveSession } from "./live-stage.ts";

const orderEntity = createEntity({
  name: "attr-order",
  table: "read_attribution_orders",
  fields: { item: createTextField({ personal: false, reason: "test_fixture", required: true }) },
});
const orders = createEventStoreExecutor(buildEntityTable(orderEntity), orderEntity, {
  entityName: "attr-order",
});

const CREATED = "attr-order.created";
const PLACED = "attribution:event:placed";
const CONFIRMED = "attribution:event:confirmed";
const PLACE_HANDLER = "attribution:write:order:place";
const PROBE_HANDLER = "attribution:write:order:probe";
const EMIT_STREAMED_HANDLER = "attribution:write:order:emit-streamed";
const JOB_NAME = "attribution:job:order-seed";
const ANONYMOUS_TENANT_ID = testTenantId(2);

const attributionFeature = defineFeature("attribution", (r) => {
  r.entity(orderEntity);
  const orderRef = z.object({ orderId: z.uuid() });
  const placed = r.defineEvent("placed", orderRef, { piiFields: "none" });
  const probed = r.defineEvent("probed", orderRef, { piiFields: "none" });
  const confirmed = r.defineEvent("confirmed", orderRef, { piiFields: "none" });
  const streamed = r.defineEvent("streamed", orderRef, { piiFields: "none" });

  const factOf = (orderId: string, type: string) => ({
    aggregateId: orderId,
    blindAppendReason: "test fixture appends an independent fact; ordering is not under test",
    aggregateType: "attr-order",
    type,
    payload: { orderId },
  });

  const itemSchema = z.object({ item: z.string() });
  const storesOrderAnd =
    (type: string) =>
    async (event: { payload: { item: string }; user: SessionUser }, ctx: HandlerContext) => {
      const created = await orders.create(event.payload, event.user, ctx.db);
      if (created.isSuccess) {
        await ctx.events.unsafeAppend(factOf(String(created.data.id), type));
      }
      return created;
    };
  r.writeHandler({
    name: "order:place",
    schema: itemSchema,
    handler: storesOrderAnd(placed.name),
    access: { roles: ["Admin"] },
  });
  // Anonymous, no public-intake declared, no PII field written (nothing to gate).
  r.writeHandler({
    name: "order:probe",
    schema: itemSchema,
    handler: storesOrderAnd(probed.name),
    access: { roles: ["anonymous"] },
  });

  r.writeHandler({
    name: "order:emit-streamed",
    schema: z.object({}),
    handler: async (_event, ctx) => {
      await ctx.events.unsafeAppend(factOf(generateId(), streamed.name));
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: ["Admin"] },
  });
  // The write happens after the first yield, i.e. in a later it.next() pull; a stream holds no
  // transaction, so ctx.dispatch.write runs it as its own command.
  r.streamHandler({
    name: "order:emit-after-yield",
    schema: z.object({}),
    handler: async function* (_query, ctx) {
      yield "first";
      await ctx.dispatch.write(EMIT_STREAMED_HANDLER, {});
      yield "second";
    },
    access: { roles: ["Admin"] },
  });

  r.job({
    name: "order-seed",
    trigger: { manual: true },
    retries: 0,
    handler: async (payload, ctx) => {
      const item = String(payload["item"]);
      const created = await orders.create({ item }, ctx.systemUser, ctx.db);
      if (!created.isSuccess) throw new Error(created.error.message);
    },
  });

  r.multiStreamProjection({
    name: "confirmer",
    apply: {
      [placed.name]: async (event, _tx, ctx) => {
        if (!ctx) throw new Error("MSP-apply ctx missing");
        await ctx.unsafeAppendEvent(factOf(event.aggregateId, confirmed.name));
      },
    },
  });
});

const stack = setupTestStackForSuite(() => ({
  features: [attributionFeature],
  systemHooks: [],
  anonymousAccess: { defaultTenantId: ANONYMOUS_TENANT_ID },
  jobs: { consumerLane: "worker" },
}));

/** The metadata of the only `type` event of the tenant. */
async function originOf(type: string, tenantId: TenantId): Promise<Record<string, unknown>> {
  const where = { type, tenantId };
  const rows = await selectMany<{ metadata: Record<string, unknown> }>(
    stack.db,
    eventsTable,
    where,
  );
  expect(rows).toHaveLength(1);
  return rows[0]?.metadata ?? {};
}
const stampOf = (handler: string) => ({ feature: "attribution", handler });

describe("event attribution from the execution scope", () => {
  // The executor's event gets the stamp although nothing is passed through its signature; the
  // follow-up event belongs to the consumer that wrote it, not to the handler that triggered it.
  test("the handler's own event, the executor's event and the follow-up name their writer", async () => {
    const admin = userOfNewTenant(["Admin"]);
    await stack.http.writeOk(PLACE_HANDLER, { item: "widget" }, admin);
    await stack.eventDispatcher?.runOnce();

    const placed = await originOf(PLACED, admin.tenantId);
    expect(placed).toMatchObject(stampOf(PLACE_HANDLER));
    expect(placed["writeOrigin"]).toBeUndefined();
    expect(await originOf(CREATED, admin.tenantId)).toMatchObject(stampOf(PLACE_HANDLER));
    expect(await originOf(CONFIRMED, admin.tenantId)).toMatchObject(
      stampOf("attribution:projection:confirmer"),
    );
  });

  test("anonymous non-intake write: the event is stamped with the gated origin", async () => {
    const payload = { item: "washer" };
    const res = await stack.http.raw("POST", "/api/write", { type: PROBE_HANDLER, payload });
    expect(res.status).toBe(200);
    expect(await originOf("attribution:event:probed", ANONYMOUS_TENANT_ID)).toMatchObject({
      writeOrigin: { rootHandler: PROBE_HANDLER, anonymousRoot: true, publicIntake: false },
    });
  });

  test("stream handler: an event written after the first yield is attributed to the written command", async () => {
    const admin = userOfNewTenant(["Admin"]);
    const chunks = liveSession(stack, admin).stream(
      "attribution:stream:order:emit-after-yield",
      {},
    );
    expect(await Array.fromAsync(chunks)).toEqual(["first", "second"]);
    expect(await originOf("attribution:event:streamed", admin.tenantId)).toMatchObject(
      stampOf(EMIT_STREAMED_HANDLER),
    );
  });

  test("job: an event the job writes is attributed to the job and its feature", async () => {
    await runJob(stack, JOB_NAME, { item: "bolt" });
    expect(await originOf(CREATED, SYSTEM_TENANT_ID)).toMatchObject(stampOf(JOB_NAME));
  });

  describe("without a scope", () => {
    const factOf = ({ id, tenantId }: SessionUser, type: string) => {
      const aggregateId = generateId();
      return {
        aggregateId,
        aggregateType: "attr-order",
        tenantId,
        expectedVersion: 0,
        type,
        payload: { orderId: aggregateId },
        metadata: { userId: id },
      };
    };

    test("a bare append() stamps the sentinel instead of guessing", async () => {
      const admin = userOfNewTenant(["Admin"]);
      await append(stack.db, factOf(admin, PLACED));
      expect(await originOf(PLACED, admin.tenantId)).toMatchObject({
        feature: UNATTRIBUTED_ORIGIN,
        handler: UNATTRIBUTED_ORIGIN,
      });
    });

    test("appendRaw keeps historical metadata verbatim and stays readable", async () => {
      const admin = userOfNewTenant(["Admin"]);
      await appendRaw(stack.db, {
        ...factOf(admin, CONFIRMED),
        createdAt: Temporal.Instant.from("2023-01-15T10:00:00Z"),
        createdBy: admin.id,
      });
      expect(await originOf(CONFIRMED, admin.tenantId)).toEqual({ userId: admin.id });
    });
  });
});
