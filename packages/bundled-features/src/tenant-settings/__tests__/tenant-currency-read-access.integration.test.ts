// A `money` field's `currency: { kind: "tenant" }` declaration
// resolves in the renderer via config:query:values — this pins that a
// normal (non-admin) tenant user, not just an Admin, can read
// tenant-settings:config:currency through that query. Real HTTP via
// setupTestStack (never createTestDispatcher).

import { describe, expect, test } from "bun:test";
import {
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { TenantSettingsConfig } from "../constants.ts";
import { createTenantSettingsFeature } from "../feature.ts";

const stack = setupTestStackForSuite(() => {
  const resolver = createConfigResolver();

  return {
    features: [createConfigFeature(), createTenantSettingsFeature({ defaultCurrency: "GBP" })],
    extraContext: ({ registry }) => ({
      configResolver: resolver,
      configAccessorFactory: createConfigAccessorFactory(registry, resolver),
    }),
  };
});

describe("tenant-settings currency — read access", () => {
  test('a non-admin tenant user (roles: ["User"]) can read tenant-settings:config:currency via config:query:values', async () => {
    const res = await stack.http.queryOk<Record<string, { value: unknown }>>(
      "config:query:values",
      {},
      TestUsers.user,
    );
    expect(res[TenantSettingsConfig.currency]?.value).toBe("GBP");
  });
});
