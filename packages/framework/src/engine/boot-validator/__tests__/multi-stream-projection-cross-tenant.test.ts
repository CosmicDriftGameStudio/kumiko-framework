// The crossTenant grant of r.multiStreamProjection carries a target tenant and a real reason; the
// boot refuses it at registration like an escapeHatch reason.

import { describe, expect, test } from "bun:test";
import { defineFeature } from "../../define-feature.ts";

function featureWith(crossTenant: { targetTenant: string; reason: string }) {
  return defineFeature("xtenant", (r) => {
    r.multiStreamProjection({
      name: "operator-counts",
      crossTenant,
      apply: { "order.created": async () => {} },
    });
  });
}

describe("r.multiStreamProjection crossTenant", () => {
  test("accepts a target tenant with a stated reason", () => {
    expect(() =>
      featureWith({ targetTenant: "house-tenant", reason: "operator figures per tenant" }),
    ).not.toThrow();
  });

  test.each(["", "todo", "TBD."])("rejects the reason %p", (reason) => {
    expect(() => featureWith({ targetTenant: "house-tenant", reason })).toThrow(
      /MultiStreamProjection "operator-counts" declares an invalid crossTenant/,
    );
  });

  test("rejects an empty target tenant", () => {
    expect(() => featureWith({ targetTenant: " ", reason: "operator figures per tenant" })).toThrow(
      /targetTenant must be a tenant id/,
    );
  });
});
