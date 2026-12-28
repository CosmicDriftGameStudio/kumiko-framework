// The key list shows only the caller's own tenant. RLS is off here on purpose: with it on, Postgres
// hides the system tenant's rows and the handler's own filter would go untested.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { configValuesTable } from "@cosmicdrift/kumiko-bundled-features/config";
import { tenantSecretsTable } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { tenantMembershipsTable, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import {
  PromptStoreHandlers,
  PromptStoreQueries,
  promptStoreFeature,
  promptTemplateVersionEntity,
} from "../index.ts";

const systemAdmin = createTestUser({ id: 31, tenantId: SYSTEM_TENANT_ID, roles: ["SystemAdmin"] });
const tenantAdmin = createTestUser({ id: 32, roles: ["TenantAdmin"] });

let stack: TestStack;

beforeAll(async () => {
  const features = composeFeatures([aiFoundationFeature, promptStoreFeature], {
    includeBundled: true,
  });
  stack = await setupAppTestStack(features, { includeBundled: false, rowLevelSecurity: "off" });
  await unsafePushTables(stack.db, {
    config_values: configValuesTable,
    users: userTable,
    tenants: tenantTable,
    tenant_memberships: tenantMembershipsTable,
    tenant_secrets: tenantSecretsTable,
    ai_prompt_template_versions: buildEntityTable(promptTemplateVersionEntity),
  });
});

afterAll(async () => {
  await stack?.cleanup();
});

describe("prompt-store:query:keys", () => {
  test("shows neither the system tenant's higher revision and note nor its own keys", async () => {
    await stack.http.writeOk(
      PromptStoreHandlers.edit,
      { promptKey: "shared:key", content: "tenant v1", note: "tenant note" },
      tenantAdmin,
    );
    for (const content of ["system v1", "system v2"]) {
      await stack.http.writeOk(
        PromptStoreHandlers.edit,
        { promptKey: "shared:key", content, note: "operator note" },
        systemAdmin,
      );
    }
    await stack.http.writeOk(
      PromptStoreHandlers.edit,
      { promptKey: "operator-only:key", content: "system only", note: "operator note" },
      systemAdmin,
    );

    const list = await stack.http.queryOk<{
      readonly rows: readonly { promptKey: string; revision: number; note: string | null }[];
    }>(PromptStoreQueries.keys, {}, tenantAdmin);

    expect(list.rows.map((r) => [r.promptKey, r.revision, r.note])).toEqual([
      ["shared:key", 1, "tenant note"],
    ]);
  });
});
