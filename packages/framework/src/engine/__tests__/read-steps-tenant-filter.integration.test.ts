// r.step.read.findOne/findMany now apply the caller's tenant
// filter by default (own tenant + SYSTEM_TENANT_ID reference rows), like
// ctx.db method-form reads. Cross-tenant reads need `unsafeAllTenants:
// { reason }` on the step AND `escapeHatch: { reason }` on the handler,
// reported as an "unsafe-raw" escape-hatch audit event. Real HTTP calls +
// setupTestStack — never createTestDispatcher. Modelled on the M.1.5
// section of pipeline-handler.integration.test.ts and
// escape-hatch-audit.integration.test.ts.

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import type { EscapeHatchUseEvent } from "@cosmicdrift/kumiko-types/handlers";
import * as z from "zod";
import { table, text, uuid } from "../../db/dialect.ts";
import { insertOne } from "../../db/query.ts";
import { defineFeature, defineWriteHandler } from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { stepsPipeline } from "../pipeline.ts";

const readFilterTable = table("fw2914_read_filter_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: uuid("tenant_id").notNull(),
  label: text("label").notNull(),
});

const UNDECLARED_REASON =
  "fw#2914 integration test — cross-tenant read step without a handler grant";
const ESCAPED_REASON = "fw#2914 integration test — cross-tenant widget count for read step";
const GRANT = { reason: ESCAPED_REASON, grants: ["unsafeRaw"] } as const;

type ListResult = { count: number; ids: string[] };
type GetResult = { found: boolean; label: string | null };
type ReadOptions = { unsafeReason?: string; escapeHatch?: typeof GRANT };

const listSchema = z.object({});
const listHandler = (name: string, { unsafeReason, escapeHatch }: ReadOptions = {}) =>
  defineWriteHandler({
    name,
    schema: listSchema,
    access: { roles: ["Admin"] },
    ...(escapeHatch && { escapeHatch }),
    perform: stepsPipeline<z.infer<typeof listSchema>, ListResult>(({ r }) => [
      r.step.read.findMany("items", {
        table: readFilterTable,
        ...(unsafeReason && { unsafeAllTenants: { reason: unsafeReason } }),
      }),
      r.step.return(({ steps }) => {
        const rows = steps["items"] as readonly { id: string }[];
        return {
          isSuccess: true as const,
          data: { count: rows.length, ids: rows.map((row) => row.id) },
        };
      }),
    ]),
  });

const getSchema = z.object({ id: z.uuid() });
const getHandler = (name: string, { unsafeReason, escapeHatch }: ReadOptions = {}) =>
  defineWriteHandler({
    name,
    schema: getSchema,
    access: { roles: ["Admin"] },
    ...(escapeHatch && { escapeHatch }),
    perform: stepsPipeline<z.infer<typeof getSchema>, GetResult>(({ event, r }) => [
      r.step.read.findOne("item", {
        table: readFilterTable,
        where: () => ({ id: event.payload.id }),
        ...(unsafeReason && { unsafeAllTenants: { reason: unsafeReason } }),
      }),
      r.step.return(({ steps }) => {
        const row = steps["item"] as { label?: string } | null;
        return {
          isSuccess: true as const,
          data: { found: row !== null, label: row?.label ?? null },
        };
      }),
    ]),
  });

const escaped: ReadOptions = { unsafeReason: ESCAPED_REASON, escapeHatch: GRANT };
const readStepsTenantFilterFeature = defineFeature("read-steps-tenant-filter", (r) => {
  r.requires.projection("fw2914_read_filter_items");
  r.writeHandler(listHandler("list"));
  r.writeHandler(getHandler("get"));
  r.writeHandler(listHandler("list-unsafe-undeclared", { unsafeReason: UNDECLARED_REASON }));
  r.writeHandler(listHandler("list-escaped", escaped));
  r.writeHandler(getHandler("get-escaped", escaped));
});

const admin = TestUsers.admin;
const otherTenant = TestUsers.otherTenant;
const qn = (name: string) => `read-steps-tenant-filter:write:${name}`;
const unsafeRawEvent = (handler: string) => ({
  handler: qn(handler),
  kind: "unsafe-raw" as const,
  reason: ESCAPED_REASON,
  tenantId: admin.tenantId,
  actor: admin.id,
});

describe("r.step.read.findOne/findMany tenant-filtering", () => {
  const events: EscapeHatchUseEvent[] = [];
  const unsafeRawEvents = () => events.filter((e) => e.kind === "unsafe-raw");
  let adminRowId: string;
  let otherTenantRowId: string;

  const stack = setupTestStackForSuite(() => ({
    features: [readStepsTenantFilterFeature],
    extraContext: {
      _escapeHatchAuditSink: async (event: EscapeHatchUseEvent) => {
        events.push(event);
      },
    },
  }));

  beforeAll(async () => {
    await unsafePushTables(stack.db, { fw2914_read_filter_items: readFilterTable });
    const insert = async (tenantId: string, label: string) => {
      const row = await insertOne<{ id: string }>(stack.db, readFilterTable, { tenantId, label });
      return row!.id;
    };
    adminRowId = await insert(admin.tenantId, "admin-row");
    otherTenantRowId = await insert(otherTenant.tenantId, "other-tenant-row");
  });

  beforeEach(() => {
    events.length = 0;
  });

  test("read.findMany returns only the caller's own tenant rows", async () => {
    const data = await stack.http.writeOk<ListResult>(qn("list"), {}, admin);
    expect(data.count).toBe(1);
    expect(data.ids).toEqual([adminRowId]);
    expect(data.ids).not.toContain(otherTenantRowId);
  });

  test("read.findOne returns the row when it belongs to the caller's tenant", async () => {
    const data = await stack.http.writeOk<GetResult>(qn("get"), { id: adminRowId }, admin);
    expect(data).toEqual({ found: true, label: "admin-row" });
  });

  test("read.findOne returns null for a row belonging to a different tenant", async () => {
    const data = await stack.http.writeOk<GetResult>(qn("get"), { id: otherTenantRowId }, admin);
    expect(data).toEqual({ found: false, label: null });
  });

  test("unsafeAllTenants without escapeHatch on the handler is denied and reports nothing", async () => {
    const err = await stack.http.writeErr(qn("list-unsafe-undeclared"), {}, admin);
    expect(err.httpStatus).toBe(403);
    expect(err.code).toBe("access_denied");
    expect(unsafeRawEvents()).toEqual([]);
  });

  test("unsafeAllTenants with escapeHatch on the handler sees rows across tenants and reports unsafe-raw", async () => {
    const data = await stack.http.writeOk<ListResult>(qn("list-escaped"), {}, admin);
    expect(data.ids).toContain(adminRowId);
    expect(data.ids).toContain(otherTenantRowId);
    expect(unsafeRawEvents()).toEqual([unsafeRawEvent("list-escaped")]);
  });

  test("read.findOne with unsafeAllTenants and escapeHatch returns a foreign-tenant row and reports unsafe-raw", async () => {
    const id = otherTenantRowId;
    const data = await stack.http.writeOk<GetResult>(qn("get-escaped"), { id }, admin);
    expect(data).toEqual({ found: true, label: "other-tenant-row" });
    expect(unsafeRawEvents()).toEqual([unsafeRawEvent("get-escaped")]);
  });
});
