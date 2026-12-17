import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { defineFeature } from "../../define-feature.ts";
import { defineWriteHandler } from "../../define-handler.ts";
import type { FeatureDefinition } from "../../types/index.ts";
import { BootRuleViolation } from "../boot-rule.ts";
import { validateHttpRouteSystemDispatch } from "../http-route-system-dispatch.ts";

const REASON = "Test route that mints tokens without a user session";

function ruleIdOfThrown(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof BootRuleViolation) return e.rule.id;
    throw e;
  }
  throw new Error("expected function to throw");
}

function routeFeature(systemDispatch: { reason: string; allow: readonly string[] }) {
  return defineFeature("sysDispatchProbe", (r) => {
    r.writeHandler(
      defineWriteHandler({
        name: "mint",
        schema: z.object({}),
        access: { roles: ["system"] },
        handler: async () => ({ isSuccess: true as const, data: {} }),
      }),
    );
    r.httpRoute({
      method: "POST",
      path: "/probe",
      anonymous: true,
      systemDispatch,
      handler: async (c) => c.json({}),
    });
  });
}

function check(feature: FeatureDefinition) {
  validateHttpRouteSystemDispatch(feature, new Set(["sysDispatchProbe:write:mint"]), new Map());
}

describe("httpRoute systemDispatch boot checks", () => {
  test("a registered handler in allow is accepted", () => {
    expect(() =>
      check(routeFeature({ reason: REASON, allow: ["sysDispatchProbe:write:mint"] })),
    ).not.toThrow();
  });

  test("an unknown handler name in allow is rejected", () => {
    expect(
      ruleIdOfThrown(() =>
        check(routeFeature({ reason: REASON, allow: ["sysDispatchProbe:write:mnit"] })),
      ),
    ).toBe("http-route/system-dispatch-unknown-handler");
  });

  test("an empty reason or an empty allow list is rejected at registration", () => {
    expect(
      ruleIdOfThrown(() => routeFeature({ reason: "", allow: ["sysDispatchProbe:write:mint"] })),
    ).toBe("http-route/system-dispatch-invalid");
    expect(ruleIdOfThrown(() => routeFeature({ reason: REASON, allow: [] }))).toBe(
      "http-route/system-dispatch-invalid",
    );
  });
});
