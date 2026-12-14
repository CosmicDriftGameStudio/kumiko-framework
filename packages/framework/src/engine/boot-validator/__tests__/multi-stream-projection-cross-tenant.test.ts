// The crossTenant grant of r.multiStreamProjection carries a real target tenant and a real reason, and a
// table with a tenant_id column; the boot refuses anything else at registration.

import { describe, expect, test } from "bun:test";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-types/identifiers";
import { table as pgTable, text as pgText, uuid as pgUuid } from "../../../db/dialect.ts";
import { defineFeature } from "../../define-feature.ts";

const HOUSE = "00000000-0000-4000-8000-0000000000f0";
const tenantTable = pgTable("read_xt_with_tenant", {
  id: pgUuid("id").primaryKey(),
  tenantId: pgUuid("tenant_id").notNull(),
});
const plainTable = pgTable("read_xt_without_tenant", {
  id: pgUuid("id").primaryKey(),
  label: pgText("label"),
});

function featureWith(opts: {
  targetTenant: string;
  reason: string;
  table?: typeof tenantTable | typeof plainTable;
}) {
  return defineFeature("xtenant", (r) => {
    r.multiStreamProjection({
      name: "operator-counts",
      ...(opts.table && { table: opts.table }),
      crossTenant: { targetTenant: opts.targetTenant, reason: opts.reason },
      apply: { "order.created": async () => {} },
    });
  });
}

const GOOD_REASON = "operator figures per tenant";

describe("r.multiStreamProjection crossTenant", () => {
  test("accepts a real target tenant, a stated reason and a table with tenant_id", () => {
    expect(() =>
      featureWith({ targetTenant: HOUSE, reason: GOOD_REASON, table: tenantTable }),
    ).not.toThrow();
  });

  test.each(["", "todo", "TBD."])("rejects the reason %p", (reason) => {
    expect(() => featureWith({ targetTenant: HOUSE, reason })).toThrow(
      /MultiStreamProjection "operator-counts" declares an invalid crossTenant/,
    );
  });

  test.each(["", " ", "house-tenant", SYSTEM_TENANT_ID])(
    "rejects the target tenant %p",
    (target) => {
      expect(() => featureWith({ targetTenant: target, reason: GOOD_REASON })).toThrow(
        /targetTenant must be the uuid of a real tenant/,
      );
    },
  );

  test("rejects a table without a tenant_id column", () => {
    expect(() =>
      featureWith({ targetTenant: HOUSE, reason: GOOD_REASON, table: plainTable }),
    ).toThrow(/needs a "tenant_id" column/);
  });
});
