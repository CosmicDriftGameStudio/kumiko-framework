import { describe, expect, test } from "bun:test";
import type { AccessRule } from "@cosmicdrift/kumiko-types/handlers";
import { defineFeature } from "../define-feature.ts";
import {
  defineEntityCreateHandler,
  defineEntityDeleteHandler,
  defineEntityDetailHandler,
  defineEntityListHandler,
  defineEntityUpdateHandler,
  defineProjectionQueryHandler,
} from "../entity-handlers.ts";
import { CODEMOD_PLACEHOLDER_REASON_MARKER } from "../escape-hatch-reason.ts";
import { createEntity, createTextField } from "../factories.ts";

const thingEntity = createEntity({
  name: "thing",
  table: "escape_hatch_things",
  fields: {
    label: createTextField({ required: true, personal: false, reason: "test_fixture" }),
  },
});

const sysadminAccess = { access: { roles: ["SystemAdmin"] } } as const;
const adminOnly: AccessRule = { roles: ["Admin"] };

const hatch = (reason: string, access: AccessRule = sysadminAccess.access) => ({
  access,
  escapeHatch: { reason },
});

const update = (options: ReturnType<typeof hatch>) => () =>
  defineEntityUpdateHandler("thing", thingEntity, options);
const list = (options: ReturnType<typeof hatch>) => () =>
  defineEntityListHandler("thing", thingEntity, options);

describe("entity convention handlers: escapeHatch option", () => {
  test("throws when escapeHatch.reason is empty", () => {
    expect(update(hatch(""))).toThrow(/non-empty/);
  });

  test("throws when escapeHatch.reason is whitespace-only", () => {
    expect(list(hatch("   "))).toThrow(/non-empty/);
  });

  test("WriteHandlerDef from an escapeHatch update handler carries no escapeHatch field", () => {
    const def = update(hatch("operator cross-tenant write"))();
    expect("escapeHatch" in def).toBe(false);
  });

  test("QueryHandlerDef from an escapeHatch list handler carries no escapeHatch field", () => {
    const def = list(hatch("operator cross-tenant list"))();
    expect("escapeHatch" in def).toBe(false);
  });

  test.each<[string, AccessRule]>([
    ["non-SystemAdmin roles", adminOnly],
    ["SystemAdmin plus another role", { roles: ["SystemAdmin", "Admin"] }],
    ["openToAll access", { openToAll: { reason: "any signed-in user" } }],
  ])("a write handler with escapeHatch and %s throws at definition", (_name, access) => {
    expect(update(hatch("operator cross-tenant write", access))).toThrow(/SystemAdmin-only/);
  });

  test.each([defineEntityCreateHandler, defineEntityUpdateHandler, defineEntityDeleteHandler])(
    "the SystemAdmin-only rule covers write verb factory %p",
    (define) => {
      const options = hatch("operator cross-tenant write", adminOnly);
      expect(() => define("thing", thingEntity, options)).toThrow(/SystemAdmin-only/);
    },
  );

  test("a write handler with escapeHatch and SystemAdmin-only roles is accepted", () => {
    expect(update(hatch("operator cross-tenant write"))).not.toThrow();
  });

  test("a query handler with escapeHatch and non-SystemAdmin access throws at definition", () => {
    expect(list(hatch("tenant admin cross-tenant list", adminOnly))).toThrow(
      /query handler with escapeHatch.*SystemAdmin-only/,
    );
    const options = hatch("tenant admin cross-tenant detail", adminOnly);
    expect(() => defineEntityDetailHandler("thing", thingEntity, options)).toThrow(
      /SystemAdmin-only/,
    );
  });

  test("a query handler with escapeHatch and SystemAdmin-only roles is accepted", () => {
    expect(list(hatch("operator cross-tenant list"))).not.toThrow();
  });

  test("an escapeHatch reason still carrying the codemod placeholder is rejected", () => {
    const unedited = `thing:update writes thing rows across every tenant (migrated from crossTenant: true; ${CODEMOD_PLACEHOLDER_REASON_MARKER})`;
    expect(update(hatch(unedited))).toThrow(/replace the codemod placeholder/);
    expect(list(hatch(unedited))).toThrow(/replace the codemod placeholder/);
  });
});

describe("entity convention query handlers: escapeHatch added by a spread", () => {
  const registerSpread = (access: AccessRule, reason: string) => () => {
    const generated = defineEntityListHandler("thing", thingEntity, { access });
    return defineFeature("spread-hatch", (r) => {
      r.entity(thingEntity);
      r.queryHandler({ ...generated, escapeHatch: { reason, grants: ["crossTenantReads"] } });
    });
  };

  test("registering the spread with non-SystemAdmin access throws", () => {
    const access: AccessRule = { openToAll: { reason: "list callable by any signed-in user" } };
    expect(registerSpread(access, "tier lookup on the list")).toThrow(
      /escapeHatch reaches across every tenant, so its access must be SystemAdmin-only/,
    );
  });

  test("registering the spread with SystemAdmin-only access is allowed", () => {
    expect(registerSpread(sysadminAccess.access, "operator cross-tenant list")).not.toThrow();
  });
});

describe("defineProjectionQueryHandler: unsafeAllTenants object form", () => {
  test("unsafeAllTenants { reason } carries grants ['systemIdentity']", () => {
    const def = defineProjectionQueryHandler("all-things", "test:projection:things", {
      ...sysadminAccess,
      unsafeAllTenants: { reason: "operator overview across tenants" },
    });
    expect(def.escapeHatch).toEqual({
      reason: "operator overview across tenants",
      grants: ["systemIdentity"],
    });
  });
});
