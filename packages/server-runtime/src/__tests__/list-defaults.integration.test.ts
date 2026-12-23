import { expect, test } from "bun:test";
import { createConfigResolver } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createEntity,
  createTextField,
  defineFeature,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { composeFeatures } from "../compose-features.ts";

const table = { columnPicker: true, pinning: true, export: { xlsx: true } } as const;

const shopFeature = defineFeature("shop", (r) => {
  r.entity(
    createEntity({
      name: "item",
      fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
    }),
  );
  r.screen({
    id: "item-list",
    type: "entityList",
    entity: "item",
    columns: ["name"],
    dormant: true,
  });
});

const stack = setupTestStackForSuite(() => ({
  features: composeFeatures([shopFeature], {
    includeBundled: true,
    listDefaults: { table, pinFirstColumn: true },
  }),
  extraContext: () => ({ configResolver: createConfigResolver() }),
  anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
}));

type SchemaBody = {
  features: {
    featureName: string;
    screens: { id: string; table?: unknown; columns?: unknown[] }[];
  }[];
};

test.each([
  ["user", "user-list", "email"],
  ["shop", "item-list", "name"],
])("listDefaults reach %s/%s in GET /api/schema", async (featureName, screenId, field) => {
  const token = await stack.jwt.sign(TestUsers.systemAdmin);
  const headers = { Authorization: `Bearer ${token}` };
  const res = await stack.app.request("/api/schema", { headers });
  expect(res.status).toBe(200);
  const body: SchemaBody = await res.json();
  const screen = body.features
    .find((feature) => feature.featureName === featureName)
    ?.screens.find(({ id }) => id.endsWith(screenId));

  expect(screen?.table).toEqual(table);
  expect(screen?.columns?.[0]).toEqual({ field, pinned: "left" });
});
