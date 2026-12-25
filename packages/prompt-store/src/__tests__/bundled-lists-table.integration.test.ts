import { afterEach, describe, expect, test } from "bun:test";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { configValuesTable } from "@cosmicdrift/kumiko-bundled-features/config";
import { tenantSecretsTable } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { tenantMembershipsTable, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import type { ListDefaultsOptions } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { promptStoreFeature } from "../index.ts";

const LIST_DEFAULTS: ListDefaultsOptions = {
  table: { columnPicker: true, pinning: true, export: { xlsx: true } },
};

type SchemaScreen = { id: string; table?: unknown };
type SchemaBody = { features: Array<{ featureName: string; screens: SchemaScreen[] }> };

function isSchemaScreen(value: unknown): value is SchemaScreen {
  return isPlainObject(value) && typeof value["id"] === "string";
}

function isSchemaBody(value: unknown): value is SchemaBody {
  return (
    isPlainObject(value) &&
    Array.isArray(value["features"]) &&
    value["features"].every(
      (feature) =>
        isPlainObject(feature) &&
        typeof feature["featureName"] === "string" &&
        Array.isArray(feature["screens"]) &&
        feature["screens"].every(isSchemaScreen),
    )
  );
}

const stacks: TestStack[] = [];

afterEach(async () => {
  while (stacks.length > 0) await stacks.pop()?.cleanup();
});

async function promptAdminScreen(listDefaults: ListDefaultsOptions | undefined) {
  const features = composeFeatures([aiFoundationFeature, promptStoreFeature], {
    includeBundled: true,
    ...(listDefaults !== undefined && { listDefaults }),
  });
  const stack = await setupAppTestStack(features, { includeBundled: false });
  stacks.push(stack);
  await unsafePushTables(stack.db, {
    config_values: configValuesTable,
    users: userTable,
    tenants: tenantTable,
    tenant_memberships: tenantMembershipsTable,
    tenant_secrets: tenantSecretsTable,
  });
  const token = await stack.jwt.sign(TestUsers.systemAdmin);
  const res = await stack.app.request("/api/schema", {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.status).toBe(200);
  const body: unknown = await res.json();
  if (!isSchemaBody(body)) throw new Error("unexpected /api/schema body");
  const screen = body.features
    .find((feature) => feature.featureName === "prompt-store")
    ?.screens.find((candidate) => candidate.id.endsWith("prompt-admin"));
  if (screen === undefined) throw new Error("schema has no prompt-store/prompt-admin screen");
  return screen;
}

describe("composeFeatures listDefaults on a package list screen", () => {
  test("the prompt-admin list carries the shared table block", async () => {
    expect((await promptAdminScreen(LIST_DEFAULTS)).table).toEqual(LIST_DEFAULTS.table);
  });

  test("without listDefaults the screen has no table block", async () => {
    expect((await promptAdminScreen(undefined)).table).toBeUndefined();
  });
});
