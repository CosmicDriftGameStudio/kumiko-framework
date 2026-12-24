import { expect, test } from "bun:test";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-types/identifiers";
import type { MultiStreamProjectionDefinition } from "@cosmicdrift/kumiko-types/projection";
import { table as pgTable, text as pgText, uuid as pgUuid } from "../../../db/dialect.ts";
import { booting } from "../../__tests__/boot-fixtures.ts";

const targetTenant = "00000000-0000-4000-8000-0000000000f0";
const reason = "operator figures per tenant";
const tenantTable = pgTable("read_xt_with_tenant", {
  id: pgUuid("id").primaryKey(),
  tenantId: pgUuid("tenant_id").notNull(),
});
const plainTable = pgTable("read_xt_without_tenant", {
  id: pgUuid("id").primaryKey(),
  label: pgText("label"),
});

const projecting = (options: Partial<MultiStreamProjectionDefinition>) =>
  booting("reports", (r) => {
    r.multiStreamProjection({
      name: "operator-counts",
      apply: { "order.created": async () => {} },
      ...options,
    });
  });

test.each<[string, Partial<MultiStreamProjectionDefinition>]>([
  ["per-instance delivery without a table", { delivery: "per-instance" }],
  ["shared delivery with a table", { delivery: "shared", table: plainTable }],
  [
    "crossTenant with a real target tenant, a stated reason and a table with tenant_id",
    { crossTenant: { targetTenant, reason }, table: tenantTable },
  ],
])("accepts %s", (_name, options) => {
  expect(projecting(options)).not.toThrow();
});

test("rejects per-instance delivery into a table", () => {
  expect(projecting({ delivery: "per-instance", table: plainTable })).toThrow(
    /per-instance.+table.+duplicate INSERTs|cursor divergence/i,
  );
});

test.each(["", "todo", "TBD."])("rejects the crossTenant reason %p", (badReason) => {
  expect(projecting({ crossTenant: { targetTenant, reason: badReason } })).toThrow(
    /MultiStreamProjection "operator-counts" declares an invalid crossTenant/,
  );
});

test.each(["", " ", "house-tenant", SYSTEM_TENANT_ID])(
  "rejects the crossTenant target %p",
  (badTarget) => {
    expect(projecting({ crossTenant: { targetTenant: badTarget, reason } })).toThrow(
      /targetTenant must be the uuid of a real tenant/,
    );
  },
);

test("rejects crossTenant on a table without a tenant_id column", () => {
  expect(projecting({ crossTenant: { targetTenant, reason }, table: plainTable })).toThrow(
    /needs a "tenant_id" column/,
  );
});
