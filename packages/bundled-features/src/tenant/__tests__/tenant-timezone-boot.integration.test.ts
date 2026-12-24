// ctx.tz.tenant against the real tenant feature. framework/pipeline hardcodes the literal
// "tenant:config:timezone" because it cannot import this feature; its own test probes a stand-in
// and would miss a renamed key. The resolved value is cached per tenant.

import { describe, expect, test } from "bun:test";
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { setupTestStackForSuite, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { createConfigAccessorFactory, createConfigFeature } from "../../config/feature.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { ConfigHandlers } from "../../config/web/constants.ts";
import { createTenantFeature } from "../feature.ts";

const TIMEZONE = "tenant:config:timezone";
const probeAccess = {
  openToAll: { reason: "test handler callable by any signed-in test user" },
} as const;
const probeFeature = defineFeature("tz-probe", (r) => {
  r.requires({ features: ["tenant"] });
  const name = "read-tz";
  const schema = z.object({});
  r.writeHandler({
    name,
    schema,
    handler: async (_event, ctx) => ({ isSuccess: true, data: { tenant: ctx.tz.tenant } }),
    access: probeAccess,
  });
  // Only a query fills the cache: dispatcher.query() never opens a transaction.
  r.queryHandler({
    name,
    schema,
    handler: async (_query, ctx) => ({ tenant: ctx.tz.tenant }),
    access: probeAccess,
  });
});

// A cache hit never reaches the config accessor, so its calls count the resolves.
let resolves = 0;
const stack = setupTestStackForSuite(() => {
  const configResolver = createConfigResolver();
  return {
    features: [createConfigFeature(), createTenantFeature(), probeFeature],
    extraContext: ({ registry }) => {
      const realFactory = createConfigAccessorFactory(registry, configResolver);
      const configAccessorFactory: typeof realFactory = (args) => {
        const accessor = realFactory(args);
        // The probe only calls the qualified-string-key overload; the cast sidesteps re-declaring
        // ConfigAccessor's generic handle overload for a test-only wrapper.
        return ((key: string) => {
          resolves++;
          return accessor(key);
        }) as typeof accessor; // @cast-boundary test-helper
      };
      return { configResolver, configAccessorFactory };
    },
  };
});

const newAdmin = () => userOfNewTenant(["Admin"]);
const timezoneOf = async (user: SessionUser) =>
  (await stack.http.queryOk<{ tenant: string }>("tz-probe:query:read-tz", {}, user)).tenant;
const setTimezone = (user: SessionUser, value: string, scope?: "system") =>
  stack.http.writeOk(ConfigHandlers.set, { key: TIMEZONE, value, ...(scope && { scope }) }, user);

test("ctx.tz.tenant is the configured tenant:config:timezone", async () => {
  const admin = newAdmin();
  await setTimezone(admin, "Asia/Tokyo");
  const read = await stack.http.writeOk("tz-probe:write:read-tz", {}, admin);
  expect(read).toMatchObject({ tenant: "Asia/Tokyo" });
});

describe("the cache per tenant", () => {
  test("repeated reads are served from it", async () => {
    const admin = newAdmin();
    resolves = 0;
    await timezoneOf(admin);
    expect(resolves).toBe(1);
    await timezoneOf(admin);
    await timezoneOf(admin);
    expect(resolves).toBe(1);
  });

  test("config:write:set drops the entry of the written tenant", async () => {
    const admin = newAdmin();
    resolves = 0;
    expect(await timezoneOf(admin)).not.toBe("Asia/Tokyo");
    expect(resolves).toBe(1);
    await setTimezone(admin, "Asia/Tokyo");
    expect(await timezoneOf(admin)).toBe("Asia/Tokyo");
    expect(resolves).toBe(2);
  });

  test("config:write:reset drops the entry of the written tenant", async () => {
    const admin = newAdmin();
    await setTimezone(admin, "Asia/Singapore");
    expect(await timezoneOf(admin)).toBe("Asia/Singapore");
    await stack.http.writeOk(ConfigHandlers.reset, { key: TIMEZONE }, admin);
    expect(await timezoneOf(admin)).not.toBe("Asia/Singapore");
  });

  // The system value outlives this test, so no other one expects a certain default.
  test("a system-scope write drops every tenant's entry, not just the writer's", async () => {
    const admins = [newAdmin(), newAdmin()];
    const [first = newAdmin()] = admins;
    for (const admin of admins) expect(await timezoneOf(admin)).not.toBe("Australia/Sydney");
    await setTimezone({ ...first, roles: ["SystemAdmin"] }, "Australia/Sydney", "system");
    for (const admin of admins) expect(await timezoneOf(admin)).toBe("Australia/Sydney");
  });
});
